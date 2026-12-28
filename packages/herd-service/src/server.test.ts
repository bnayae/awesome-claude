import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Exec } from '@herd/claude-cli';
import { isRecord, parseAgent, parsePageServerMessage, sessionSummary, type Agent, type AutoChangeAnswer, type AutoRulesView, type HerdState, type HookEvent, type PageServerMessage, type ScopedRule } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { AutoVerdict, JudgeAuto } from './auto-judge.js';
import { createRuleAdmin, type RuleAdmin } from './auto-rules-admin.js';
import type { RuleScan } from './auto-rules-store.js';
import { createTrustStore } from './auto-trust-store.js';
import { connect, type HerdClient } from './client.js';
import { readServiceInfo, writeServiceInfo, type ServiceInfo } from './discovery.js';
import { parseClientMessage, parseServerMessage, PROTOCOL_VERSION, signContinue, type ClientRole, type ServerMessage } from './protocol.js';
import { buildShell, shellPolicy } from './page-shell.js';
import { startServer, type ChromeEnv, type RunningServer } from './server.js';
import type { Summarize } from './summarizer.js';
import { loadSettings, saveSettings, SETTINGS_VERSION } from './settings-store.js';
import type { JudgeTurnEnd } from './turn-judge.js';
import { rawText } from './ws-text.js';

let home: string;

/** The band test's fixture: what the mod polls from /snapshot after tasks.mjs runs (see the tasks.mjs test). */
const TASKS_FIXTURE = path.join(import.meta.dirname, '../../../claude-plugins/herd/hooks/tasks-mjs-snapshots.fixture.ts');
const PAGE_TICKET_URL = 'http://localhost:4821/m/s1?t=' + 'a'.repeat(64);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A /snapshot body made stable for a committed fixture: epoch times become 0, state-change minutes 0, days 1970-01-01,
 * and each page URL a fixed local URL with a fake ticket. The shape and every other value stay as the service sent them.
 */
function stableSnapshot(body: unknown, key = ''): unknown {
  if (Array.isArray(body)) return body.map((v) => stableSnapshot(v, key));
  if (isRecord(body)) {
    return Object.fromEntries(Object.entries(body).map(([k, v]) => {
      if (key === 'pages') return [k, typeof v === 'string' ? PAGE_TICKET_URL.replace('/m/s1', `/m/${k}`) : v];
      return [DAY.test(k) ? '1970-01-01' : k, stableSnapshot(v, k)];
    }));
  }
  if (typeof body === 'number' && (body >= 1e12 || (key === 'states' && body >= 1e6))) return 0;
  if (typeof body === 'string' && DAY.test(body)) return '1970-01-01';
  return body;
}
let server: RunningServer | undefined;
let clients: HerdClient[] = [];
let polled: string = '[]';
const exec: Exec = (_file, args) => (args[0] === 'agents' ? Promise.resolve({ stdout: polled }) : Promise.resolve({ stdout: '[]' }));
const gitRun = () => null;
/** Every Chrome command the service ran. Tests never start the real Chrome. */
let chromeRuns: (readonly string[])[] = [];
/** A fake Linux machine whose user home is `<home>/os`: no Local State until a test writes one. */
const fakeChrome = (): ChromeEnv => ({
  platform: 'linux',
  env: {},
  userHome: path.join(home, 'os'),
  exists: () => false,
  run: (argv) => {
    chromeRuns.push(argv);
    return Promise.resolve();
  },
});
/** Writes a Chrome Local State file: `[dir, name]` pairs. */
function writeLocalState(file: string, ...entries: (readonly [string, string])[]): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const cache = Object.fromEntries(entries.map(([d, name]) => [d, { name, user_name: `${name.toLowerCase()}@x.io` }]));
  writeFileSync(file, JSON.stringify({ profile: { info_cache: cache } }));
}
/** Writes Chrome's Local State on the fake Linux machine. */
function writeProfiles(...entries: (readonly [string, string])[]): void {
  writeLocalState(path.join(home, 'os', '.config', 'google-chrome', 'Local State'), ...entries);
}

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-home-'));
  polled = '[]';
  chromeRuns = [];
});
afterEach(async () => {
  for (const c of clients) c.close();
  clients = [];
  await server?.stop();
  server = undefined;
  rmSync(home, { recursive: true, force: true });
});

async function start(over: Partial<Parameters<typeof startServer>[0]> = {}): Promise<ServiceInfo> {
  server = await startServer({ home, exec, gitRun, pollMs: 20, idleStopMs: 60_000, permissionWaitMs: 2_000, chrome: fakeChrome(), ...over });
  const info = readServiceInfo(home);
  if (info === null) throw new Error('no service file');
  return info;
}

function post(info: ServiceInfo, route: string, body: object, token = info.token, nonce = 'n0'): Promise<Response> {
  return fetch(`http://127.0.0.1:${String(info.port)}${route}`, { method: 'POST', headers: { 'x-herd-token': token, 'x-herd-nonce': nonce, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

/** Connects and resolves with the first message that matches. */
function waitFor(info: ServiceInfo, role: ClientRole, match: (m: ServerMessage) => boolean): { client: HerdClient; message: Promise<ServerMessage> } {
  let resolve: (m: ServerMessage) => void = () => undefined;
  const message = new Promise<ServerMessage>((r) => { resolve = r; });
  const client = connect(info, role, (m) => { if (match(m)) resolve(m); });
  clients.push(client);
  return { client, message };
}

const hasAgent = (id: string) => (m: ServerMessage): boolean => (m.type === 'snapshot' || m.type === 'state') && stateOf(m).agents[id] !== undefined;
function stateOf(m: ServerMessage): HerdState {
  if (m.type === 'snapshot' || m.type === 'state') return m.state;
  throw new Error(`no state in ${m.type}`);
}

describe('herd service', () => {
  test('service file is private and has the token', async () => {
    const info = await start();
    expect(statSync(path.join(home, 'service.json')).mode & 0o777).toBe(0o600);
    expect(info.token).toMatch(/^[0-9a-f]{64}$/);
    expect(info.pid).toBe(process.pid);
  });

  test('requests without the token are refused', async () => {
    const info = await start();
    expect((await post(info, '/hook', {}, 'wrong')).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${String(info.port)}/health`)).status).toBe(401);
  });

  test('health answers protocol, pid and version', async () => {
    const info = await start({ pluginVersion: '1.6.0' });
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/health`, { headers: { 'x-herd-token': info.token } });
    expect(await res.json()).toEqual({ protocol: 4, pid: process.pid, version: '1.6.0' });
  });

  test('a hook event reaches a client snapshot', async () => {
    const info = await start();
    expect((await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' })).status).toBe(204);
    const { message } = waitFor(info, 'view', hasAgent('s1'));
    expect(stateOf(await message).agents['s1']?.name).toBe('api');
  });

  test('POST /monitor: 204 stores, 400 refuses a bad URL, 404 for an unknown session, 401 without token', async () => {
    const info = await start();
    const url = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17';
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
    expect((await post(info, '/monitor', { sessionId: 's1', url: 'https://claude.ai.evil.com/artifact/abc' })).status).toBe(400);
    expect((await post(info, '/monitor', { sessionId: 's1', url: 'javascript:alert(1)' })).status).toBe(400);
    expect((await post(info, '/monitor', { sessionId: 's1' })).status).toBe(400);
    expect((await post(info, '/monitor', { sessionId: 'ghost', url })).status).toBe(404);
    expect((await post(info, '/monitor', { sessionId: 's1', url }, 'wrong')).status).toBe(401);
    const snap = async (): Promise<HerdState> => ((await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json()) as { state: HerdState }).state;
    expect((await snap()).agents['s1']?.monitorUrl).toBeUndefined();
    const { message } = waitFor(info, 'view', (m) => (m.type === 'state' || m.type === 'snapshot') && stateOf(m).agents['s1']?.monitorUrl === url);
    expect((await post(info, '/monitor', { sessionId: 's1', url })).status).toBe(204);
    expect(stateOf(await message).agents['s1']?.monitorUrl).toBe(url);
    expect((await snap()).agents['s1']?.monitorUrl).toBe(url);
  });

  test('POST /task-state: 401, 400 bad body or state, 404 unknown session, 204 puts the row in the next state', async () => {
    const info = await start();
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
    expect((await post(info, '/task-state', { sessionId: 's1', taskId: '1', state: 'done' }, 'wrong')).status).toBe(401);
    expect((await post(info, '/task-state', { sessionId: 's1', taskId: '1', state: 'nope' })).status).toBe(400);
    expect((await post(info, '/task-state', { sessionId: 's1', taskId: '', state: 'done' })).status).toBe(400);
    expect((await post(info, '/task-state', { sessionId: 's1', taskId: '1', state: 'done', note: 5 })).status).toBe(400);
    expect((await post(info, '/task-state', { taskId: '1', state: 'done' })).status).toBe(400);
    expect((await post(info, '/task-state', { sessionId: 'ghost', taskId: '1', state: 'done' })).status).toBe(404);
    const hasRow = (m: ServerMessage): boolean => (m.type === 'state' || m.type === 'snapshot') && stateOf(m).agents['s1']?.taskList?.[0]?.note?.length === 200;
    const { message } = waitFor(info, 'view', hasRow);
    expect((await post(info, '/task-state', { sessionId: 's1', taskId: '1', state: 'review', note: 'x'.repeat(300) })).status).toBe(204);
    expect(stateOf(await message).agents['s1']?.taskList?.[0]).toMatchObject({ id: '1', state: 'review' });
    expect((await post(info, '/task-state', { sessionId: 's1', taskId: '2', state: 'skipped' })).status).toBe(204);
  });

  test('POST /tasks: 401, 400 bad body, 404 unknown session, 409 resend keeps the state, 204 puts the row in the next state', async () => {
    const info = await start();
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
    const item = { id: '1', title: 'Write it', group: 'Plan', status: 'running' };
    expect((await post(info, '/tasks', { sessionId: 's1', tasks: [item] }, 'wrong')).status).toBe(401);
    expect((await post(info, '/tasks', { sessionId: 's1', tasks: [] })).status).toBe(400);
    expect((await post(info, '/tasks', { tasks: [item] })).status).toBe(400);
    expect((await post(info, '/tasks', { sessionId: 'ghost', tasks: [item] })).status).toBe(404);
    const late = await post(info, '/tasks', { sessionId: 's1', tasks: [{ id: '9', status: 'done' }] });
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ resend: true });
    const snapshot = (await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json()) as { state: HerdState };
    expect(snapshot.state.agents['s1']?.taskList).toBeUndefined();
    const hasRow = (m: ServerMessage): boolean => (m.type === 'state' || m.type === 'snapshot') && stateOf(m).agents['s1']?.taskList?.length === 1;
    const { message } = waitFor(info, 'view', hasRow);
    expect((await post(info, '/tasks', { sessionId: 's1', tasks: [item] })).status).toBe(204);
    expect(stateOf(await message).agents['s1']?.taskList?.[0]).toMatchObject({ id: '1' });
  });

  test('unparsable hook input still answers 204', async () => {
    const info = await start();
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/hook`, { method: 'POST', headers: { 'x-herd-token': info.token }, body: 'nope' });
    expect(res.status).toBe(204);
  });

  test('a polled session appears in a state message', async () => {
    const info = await start();
    polled = JSON.stringify([{ pid: process.pid, cwd: '/r/web', kind: 'interactive', startedAt: 1, sessionId: 'p1', name: 'web-1', status: 'busy' }]);
    const { message } = waitFor(info, 'view', hasAgent('p1'));
    expect(stateOf(await message).sources['p1']).toBe('poll');
  });

  test('a failing claude command keeps hook data', async () => {
    const info = await start({ exec: () => Promise.reject(new Error('ENOENT')) });
    await post(info, '/hook', { session_id: 's1', cwd: '/r', hook_event_name: 'SessionStart' });
    await new Promise((r) => setTimeout(r, 60));
    const { message } = waitFor(info, 'view', hasAgent('s1'));
    expect(stateOf(await message).agents['s1']).toBeDefined();
  });

  test('snapshot carries the setup state', async () => {
    const info = await start();
    const { message } = waitFor(info, 'view', (m) => m.type === 'snapshot');
    const m = await message;
    expect(m.type === 'snapshot' ? m.setup : null).toEqual({ extension: 'ready', reporter: 'missing', mod: 'missing', legacy: false });
  });
});

describe('permission wait', () => {
  const request = { session_id: 's1', cwd: '/r', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' } };

  test('no view client: answers {} at once', async () => {
    const info = await start();
    const t = Date.now();
    expect(await (await post(info, '/permission', request)).json()).toEqual({});
    // "At once" means well before the 2 s permission wait, with room for a loaded machine.
    expect(Date.now() - t).toBeLessThan(1_000);
  });

  test('a view answer is returned; a second answer is ignored', async () => {
    const info = await start();
    const { client, message } = waitFor(info, 'view', (m) => m.type === 'permission');
    await waitFor(info, 'view', (m) => m.type === 'snapshot').message;
    const pending = post(info, '/permission', request);
    const m = await message;
    if (m.type !== 'permission') throw new Error('expected permission');
    expect(m.question).toBe('Allow Bash: rm x?');
    client.answer(m.requestId, 'allow');
    client.answer(m.requestId, 'deny');
    expect(info.answerKey).not.toBe(info.token);
    const sig = createHmac('sha256', info.answerKey).update('n0:allow').digest('hex');
    expect(await (await pending).json()).toEqual({ behavior: 'allow', sig });
  });

  test('the view gets the full, uncut tool input', async () => {
    const info = await start();
    const { client, message } = waitFor(info, 'view', (m) => m.type === 'permission');
    await waitFor(info, 'view', (m) => m.type === 'snapshot').message;
    const long = `rm -rf ${'/very/long/path'.repeat(10)}`;
    const pending = post(info, '/permission', { ...request, tool_input: { command: long, options: { force: true } } });
    const m = await message;
    if (m.type !== 'permission') throw new Error('expected permission');
    expect(JSON.parse(m.detail)).toEqual({ command: long, options: { force: true } });
    client.answer(m.requestId, 'deny');
    await pending;
  });

  test('times out with {}', async () => {
    const info = await start({ permissionWaitMs: 50 });
    await waitFor(info, 'view', (m) => m.type === 'snapshot').message;
    expect(await (await post(info, '/permission', request)).json()).toEqual({});
  });

  test('a status client alone does not count as a view', async () => {
    const info = await start();
    await waitFor(info, 'status', (m) => m.type === 'snapshot').message;
    expect(await (await post(info, '/permission', request)).json()).toEqual({});
  });

  test('only a view client can answer', async () => {
    const info = await start({ permissionWaitMs: 300 });
    const { message } = waitFor(info, 'view', (m) => m.type === 'permission');
    await waitFor(info, 'view', (m) => m.type === 'snapshot').message;
    const { client: statusClient } = waitFor(info, 'status', () => false);
    await new Promise((r) => setTimeout(r, 50));
    const pending = post(info, '/permission', request);
    const m = await message;
    if (m.type !== 'permission') throw new Error('expected permission');
    statusClient.answer(m.requestId, 'allow');
    expect(await (await pending).json()).toEqual({});
  });

  test('a mod client alone does not count as a view', async () => {
    const info = await start();
    await waitFor(info, 'mod', (m) => m.type === 'snapshot').message;
    expect(await (await post(info, '/permission', request)).json()).toEqual({});
  });

  test.each([
    ['AskUserQuestion', { questions: [{ question: 'Approve the spec?' }] }, 'Approve the spec?'],
    ['ExitPlanMode', { plan: 'do it' }, 'Approve the plan?'],
  ])('%s gets no Allow and Deny from a view, and the session shows its question', async (tool_name, tool_input, question) => {
    // A held request would never answer inside this test, so an answer proves there is no wait.
    const info = await start({ permissionWaitMs: 600_000 });
    const seen: ServerMessage[] = [];
    clients.push(connect(info, 'view', (m) => { seen.push(m); }));
    await waitFor(info, 'view', (m) => m.type === 'snapshot').message;
    expect(await (await post(info, '/permission', { ...request, tool_name, tool_input })).json()).toEqual({});
    const shownQuestion = (): string | null | undefined =>
      seen.filter((m) => m.type === 'snapshot' || m.type === 'state').map(stateOf).at(-1)?.agents['s1']?.question;
    while (shownQuestion() !== question) await new Promise((done) => setTimeout(done, 20));
    await new Promise((done) => setTimeout(done, 100));
    expect(seen.some((m) => m.type === 'permission')).toBe(false);
  }, 20_000);
});

describe('idle stop', () => {
  test('stops with no clients and no agents', async () => {
    let stopped = false;
    await start({ idleStopMs: 50, onIdleStop: () => { stopped = true; } });
    await new Promise((r) => setTimeout(r, 200));
    expect(stopped).toBe(true);
    expect(readServiceInfo(home)).toBeNull();
  });

  test('a connected client keeps it running', async () => {
    // The service's clock stands still until the client is in, so a slow connect cannot use up the
    // idle time. Real time would race: 50 ms from start to the client's hello is not always enough.
    let clock = 0;
    let running = false;
    let stopped = false;
    let resolveStop: () => void = () => undefined;
    const stop = new Promise<void>((r) => { resolveStop = r; });
    // Once running, each read of the clock is 10 s past the last: every idle check finds the idle time passed.
    const now = (): number => (running ? (clock += 10_000) : clock);
    const info = await start({ idleStopMs: 50, now, onIdleStop: () => { stopped = true; resolveStop(); } });
    const { client, message } = waitFor(info, 'view', (m) => m.type === 'snapshot');
    await message;
    running = true;
    await new Promise((r) => setTimeout(r, 200));
    expect(stopped).toBe(false);
    // The client was what kept it running: once it leaves, the service stops at its next idle check.
    client.close();
    await stop;
    expect(stopped).toBe(true);
  });
});

describe('robustness (review fixes)', () => {
  const health = async (info: ServiceInfo): Promise<number> =>
    (await fetch(`http://127.0.0.1:${String(info.port)}/health`, { headers: { 'x-herd-token': info.token } })).status;

  test('a tokenless upgrade to // does not crash the service', async () => {
    const info = await start();
    await new Promise<void>((done) => {
      const req = httpRequest({ host: '127.0.0.1', port: info.port, path: '//', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
      req.on('error', () => { done(); });
      req.on('close', () => { done(); });
      req.end();
    });
    expect(await health(info)).toBe(200);
  });

  test('a tokenless plain request to // is refused, not a crash', async () => {
    const info = await start();
    const status = await new Promise<number>((done) => {
      const req = httpRequest({ host: '127.0.0.1', port: info.port, path: '//' }, (res) => { done(res.statusCode ?? 0); });
      req.on('error', () => { done(0); });
      req.end();
    });
    expect(status).toBe(401);
    expect(await health(info)).toBe(200);
  });

  test('an oversized client message closes that client only', async () => {
    const info = await start();
    const { client } = waitFor(info, 'view', (m) => m.type === 'snapshot');
    await new Promise((r) => setTimeout(r, 100));
    const { WebSocket } = await import('ws');
    const raw = new WebSocket(`ws://127.0.0.1:${String(info.port)}/`, { headers: { 'x-herd-token': info.token } });
    await new Promise<void>((r) => { raw.on('open', () => { r(); }); });
    raw.send('x'.repeat(200_000));
    await new Promise<void>((r) => { raw.on('close', () => { r(); }); });
    expect(await health(info)).toBe(200);
    client.close();
  });

  test('health proves the answer key when asked with a challenge', async () => {
    const info = await start();
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/health`, { headers: { 'x-herd-token': info.token, 'x-herd-challenge': 'c1' } });
    const body: unknown = await res.json();
    expect(body).toMatchObject({ proof: createHmac('sha256', info.answerKey).update('challenge:c1').digest('hex') });
  });

  test('a port squatter that answers health with the right pid is not taken for a live service', async () => {
    const first = await start();
    // Stop the real service, then put a fake on its port that echoes the pid from the old file.
    await server?.stop();
    const { createServer } = await import('node:http');
    const squatter = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ protocol: 1, pid: first.pid }));
    });
    await new Promise<void>((r) => squatter.listen(first.port, '127.0.0.1', r));
    writeServiceInfo(home, first);
    try {
      server = await startServer({ home, exec, gitRun, pollMs: 20, idleStopMs: 60_000, permissionWaitMs: 2_000 });
      expect(readServiceInfo(home)?.port).toBe(server.port);
    } finally {
      squatter.close();
    }
  });

  test('a second service on the same home refuses to start while the first is alive', async () => {
    const first = await start();
    await expect(startServer({ home, exec, gitRun, pollMs: 20, idleStopMs: 60_000, permissionWaitMs: 2_000 })).rejects.toThrow(/already running/);
    expect(readServiceInfo(home)?.port).toBe(first.port);
    expect(await health(first)).toBe(200);
  });

  test('a service whose file was taken over stops itself', async () => {
    let replaced = false;
    const info = await start({ onIdleStop: () => { replaced = true; } });
    writeServiceInfo(home, { ...info, pid: info.pid + 1, port: info.port + 1 });
    await new Promise((r) => setTimeout(r, 150));
    expect(replaced).toBe(true);
  });

  test('setup is checked after the service listens', async () => {
    let releaseSetup: () => void = () => undefined;
    const slowExec: Exec = (_file, args) =>
      args[0] === 'plugin' ? new Promise((r) => { releaseSetup = () => { r({ stdout: '[]' }); }; }) : Promise.resolve({ stdout: '[]' });
    const started = start({ exec: slowExec });
    const info = await Promise.race([started, new Promise<null>((r) => setTimeout(() => { r(null); }, 500))]);
    releaseSetup();
    expect(info).not.toBeNull();
  });
});

describe('old clients (chrome profile)', () => {
  const state = { agents: {}, history: [], today: { day: '' }, sources: {}, pids: {}, turnEnded: {}, kinds: {} };
  test('old-style client without chrome field still parses', () => {
    const snapshot = { type: 'snapshot', protocol: 4, state, setup: null, days: {} };
    expect(parseServerMessage(snapshot)).toEqual(snapshot);
    expect(parseServerMessage({ ...snapshot, chrome: { profiles: 5 } })).toEqual(snapshot);
    const chrome = { profiles: [{ dir: 'Default', name: 'Work' }], defaultProfile: 'Default' };
    expect(parseServerMessage({ ...snapshot, chrome })).toEqual({ ...snapshot, chrome });
    expect(parseServerMessage({ type: 'state', state, chrome })).toEqual({ type: 'state', state, chrome });
    expect(parseServerMessage({ type: 'state', state })).toEqual({ type: 'state', state });
    expect(parseServerMessage({ type: 'open-page-result', sessionId: 's1', ok: false, message: 'm' })).toEqual({ type: 'open-page-result', sessionId: 's1', ok: false, message: 'm' });
  });
  test('client messages: open-page takes no url, set-chrome-profile needs a profile field', () => {
    expect(parseClientMessage({ type: 'open-page', sessionId: 's1', profile: 'Default', remember: true, url: 'https://evil.example/' })).toEqual({ type: 'open-page', sessionId: 's1', profile: 'Default', remember: true });
    expect(parseClientMessage({ type: 'open-page', sessionId: 's1' })).toEqual({ type: 'open-page', sessionId: 's1' });
    expect(parseClientMessage({ type: 'open-page' })).toBeNull();
    expect(parseClientMessage({ type: 'open-page', sessionId: 's1', profile: 1 })).toBeNull();
    expect(parseClientMessage({ type: 'set-chrome-profile', profile: null })).toEqual({ type: 'set-chrome-profile', profile: null });
    expect(parseClientMessage({ type: 'set-chrome-profile' })).toBeNull();
  });
  test('client messages: page-request is no longer a message', () => {
    expect(parseClientMessage({ type: 'page-request', sessionId: 's' })).toBeNull();
  });
});

describe('open the claude.ai page in a Chrome profile', () => {
  const URL_OK = 'https://claude.ai/artifact/abc123';
  const linked = async (over: Partial<Parameters<typeof startServer>[0]> = {}, link = true): Promise<ServiceInfo> => {
    const info = await start(over);
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
    if (link) await post(info, '/monitor', { sessionId: 's1', url: URL_OK });
    return info;
  };
  /** Connects, sends `act` once the snapshot is in, and resolves with the first message `until` accepts. */
  const after = (info: ServiceInfo, act: (c: HerdClient) => void, until: (m: ServerMessage) => boolean): Promise<ServerMessage> => {
    let client: HerdClient | undefined;
    return new Promise<ServerMessage>((done) => {
      client = connect(info, 'status', (m) => {
        if (m.type === 'snapshot' && client !== undefined) act(client);
        if (until(m)) done(m);
      });
      clients.push(client);
    });
  };
  const open = (info: ServiceInfo, choice: { profile?: string; remember?: boolean } = {}, sessionId = 's1'): Promise<ServerMessage> =>
    after(info, (c) => { c.openPage(sessionId, choice); }, (m) => m.type === 'open-page-result');
  const snapshotChrome = async (info: ServiceInfo): Promise<unknown> => {
    const body: unknown = await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json();
    return isRecord(body) ? body['chrome'] : undefined;
  };

  test("open runs chrome with the session's stored url", async () => {
    writeProfiles(['Default', 'Work'], ['Profile 1', 'Home']);
    const info = await linked();
    expect(await open(info, { profile: 'Profile 1' })).toEqual({ type: 'open-page-result', sessionId: 's1', ok: true });
    expect(chromeRuns).toEqual([['google-chrome', '--profile-directory=Profile 1', URL_OK]]);
  });

  test('macOS opens through open -na', async () => {
    const mac = path.join(home, 'mac');
    writeLocalState(path.join(mac, 'Library', 'Application Support', 'Google', 'Chrome', 'Local State'), ['Default', 'Work']);
    const info = await linked({ chrome: { ...fakeChrome(), platform: 'darwin', userHome: mac } });
    expect(await open(info)).toMatchObject({ ok: true });
    expect(chromeRuns).toEqual([['open', '-na', 'Google Chrome', '--args', '--profile-directory=Default', URL_OK]]);
  });

  test('Windows runs the chrome.exe it finds', async () => {
    const local = path.join(home, 'win');
    const exe = path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe');
    writeLocalState(path.join(local, 'Google', 'Chrome', 'User Data', 'Local State'), ['Default', 'Work']);
    const info = await linked({ chrome: { ...fakeChrome(), platform: 'win32', env: { LOCALAPPDATA: local }, exists: (f) => f === exe } });
    expect(await open(info)).toMatchObject({ ok: true });
    expect(chromeRuns).toEqual([[exe, '--profile-directory=Default', URL_OK]]);
  });

  test('Windows without chrome.exe: ok false, nothing runs', async () => {
    const local = path.join(home, 'win');
    writeLocalState(path.join(local, 'Google', 'Chrome', 'User Data', 'Local State'), ['Default', 'Work']);
    const info = await linked({ chrome: { ...fakeChrome(), platform: 'win32', env: { LOCALAPPDATA: local } } });
    expect(await open(info)).toMatchObject({ ok: false });
    expect(chromeRuns).toEqual([]);
  });

  test('unlisted profile refused', async () => {
    writeProfiles(['Default', 'Work'], ['Profile 1', 'Home']);
    const info = await linked();
    expect(await open(info, { profile: 'Ghost' })).toMatchObject({ type: 'open-page-result', sessionId: 's1', ok: false });
    expect(await open(info, { profile: '../x' })).toMatchObject({ ok: false });
    expect(chromeRuns).toEqual([]);
  });

  test('no profile, no default and two profiles: choose a profile; one profile is used as is', async () => {
    writeProfiles(['Default', 'Work'], ['Profile 1', 'Home']);
    const info = await linked();
    expect(await open(info)).toEqual({ type: 'open-page-result', sessionId: 's1', ok: false, message: 'choose a profile' });
    expect(chromeRuns).toEqual([]);
    writeProfiles(['Default', 'Work']);
    expect(await open(info)).toMatchObject({ ok: true });
    expect(chromeRuns).toEqual([['google-chrome', '--profile-directory=Default', URL_OK]]);
  });

  test('an open after Chrome gained a profile sends the new list with the refusal', async () => {
    writeProfiles(['Default', 'Work']);
    const info = await linked();
    // One client: a new connection would read the profiles on hello and hide the change.
    const seen: ServerMessage[] = [];
    const reply = new Promise<ServerMessage>((done) => {
      const client = connect(info, 'status', (m) => {
        seen.push(m);
        if (m.type === 'snapshot') {
          writeProfiles(['Default', 'Work'], ['Profile 1', 'Home']);
          client.openPage('s1', {});
        }
        if (m.type === 'open-page-result') done(m);
      });
      clients.push(client);
    });
    expect(await reply).toEqual({ type: 'open-page-result', sessionId: 's1', ok: false, message: 'choose a profile' });
    expect(seen.some((m) => m.type === 'state' && m.chrome?.profiles.length === 2)).toBe(true);
  });

  test('no profiles: ok false, nothing runs', async () => {
    const info = await linked();
    expect(await snapshotChrome(info)).toEqual({ profiles: [] });
    expect(await open(info)).toMatchObject({ ok: false });
    expect(chromeRuns).toEqual([]);
  });

  test('no monitorUrl refused', async () => {
    writeProfiles(['Default', 'Work']);
    const info = await linked({}, false);
    expect(await open(info, { profile: 'Default' })).toMatchObject({ type: 'open-page-result', sessionId: 's1', ok: false });
    expect(await open(info, { profile: 'Default' }, 'ghost')).toMatchObject({ type: 'open-page-result', sessionId: 'ghost', ok: false });
    expect(chromeRuns).toEqual([]);
  });

  test('a failing opener is reported', async () => {
    writeProfiles(['Default', 'Work']);
    const failing = await linked({ chrome: { ...fakeChrome(), run: () => Promise.reject(new Error('spawn google-chrome ENOENT')) } });
    expect(await open(failing)).toEqual({ type: 'open-page-result', sessionId: 's1', ok: false, message: 'spawn google-chrome ENOENT' });
  });

  test('remember saves the default', async () => {
    writeProfiles(['Default', 'Work'], ['Profile 1', 'Home']);
    const info = await linked();
    const withDefault = after(info, () => undefined, (m) => m.type === 'state' && m.chrome?.defaultProfile === 'Profile 1');
    expect(await open(info, { profile: 'Profile 1', remember: true })).toMatchObject({ ok: true });
    expect(loadSettings(home, () => undefined)).toEqual({ chromeProfile: 'Profile 1' });
    await withDefault;
    expect(await open(info)).toMatchObject({ ok: true });
    expect(chromeRuns).toEqual([
      ['google-chrome', '--profile-directory=Profile 1', URL_OK],
      ['google-chrome', '--profile-directory=Profile 1', URL_OK],
    ]);
  });

  test('remember with a refused profile saves nothing', async () => {
    writeProfiles(['Default', 'Work']);
    const info = await linked();
    expect(await open(info, { profile: 'Ghost', remember: true })).toMatchObject({ ok: false });
    expect(loadSettings(home, () => undefined)).toEqual({});
  });

  test('set-chrome-profile null clears it', async () => {
    writeProfiles(['Default', 'Work'], ['Profile 1', 'Home']);
    saveSettings(home, { chromeProfile: 'Profile 1' });
    const info = await linked();
    expect(await snapshotChrome(info)).toMatchObject({ defaultProfile: 'Profile 1' });
    const cleared = await after(info, (c) => { c.setChromeProfile(null); }, (m) => m.type === 'state' && m.chrome !== undefined && m.chrome.defaultProfile === undefined);
    expect(cleared).toMatchObject({ type: 'state' });
    expect(loadSettings(home, () => undefined)).toEqual({});
  });

  test('set-chrome-profile sets a listed profile and ignores an unlisted one', async () => {
    writeProfiles(['Default', 'Work'], ['Profile 1', 'Home']);
    const info = await linked();
    await after(info, (c) => { c.setChromeProfile('Ghost'); c.setChromeProfile('Default'); }, (m) => m.type === 'state' && m.chrome?.defaultProfile === 'Default');
    expect(loadSettings(home, () => undefined)).toEqual({ chromeProfile: 'Default' });
  });

  test('a settings file from a newer Herd stays unchanged after set-chrome-profile and a remembered open', async () => {
    writeProfiles(['Default', 'Work']);
    const file = path.join(home, 'settings.json');
    writeFileSync(file, JSON.stringify({ version: SETTINGS_VERSION + 1, chromeProfile: 'Default', future: true }));
    const before = readFileSync(file);
    const info = await linked();
    // Messages on one socket are handled in order: the set is done when the open is answered.
    const result = await after(info, (c) => { c.setChromeProfile('Default'); c.openPage('s1', { profile: 'Default', remember: true }); }, (m) => m.type === 'open-page-result');
    expect(result).toEqual({ type: 'open-page-result', sessionId: 's1', ok: true });
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  test('an unexpected throw in the opener answers ok false', async () => {
    const local = path.join(home, 'win');
    writeLocalState(path.join(local, 'Google', 'Chrome', 'User Data', 'Local State'), ['Default', 'Work']);
    const info = await linked({ chrome: { ...fakeChrome(), platform: 'win32', env: { LOCALAPPDATA: local }, exists: () => { throw new Error('boom'); } } });
    expect(await open(info)).toEqual({ type: 'open-page-result', sessionId: 's1', ok: false, message: 'could not open Chrome' });
    expect(chromeRuns).toEqual([]);
  });

  test('GET /snapshot sends the last read; polls do not read the files again', async () => {
    writeProfiles(['Default', 'Work']);
    writeFileSync(path.join(home, 'settings.json'), '{ not json');
    const lines: string[] = [];
    const info = await start({ log: (line) => { lines.push(line); } });
    const profiles = [{ dir: 'Default', name: 'Work', email: 'work@x.io' }];
    expect(await snapshotChrome(info)).toEqual({ profiles });
    const afterFirst = lines.length;
    writeProfiles(['Default', 'Work'], ['Profile 1', 'Home']);
    expect(await snapshotChrome(info)).toEqual({ profiles });
    expect(await snapshotChrome(info)).toEqual({ profiles });
    expect(lines.length).toBe(afterFirst);
  });

  test('stale default not sent', async () => {
    writeProfiles(['Default', 'Work']);
    saveSettings(home, { chromeProfile: 'Gone' });
    const info = await linked();
    const profiles = [{ dir: 'Default', name: 'Work', email: 'work@x.io' }];
    expect(await snapshotChrome(info)).toEqual({ profiles });
    const snap = await after(info, () => undefined, (m) => m.type === 'snapshot');
    expect(snap).toMatchObject({ chrome: { profiles } });
    expect(snap.type === 'snapshot' && snap.chrome !== undefined && 'defaultProfile' in snap.chrome).toBe(false);
  });
});

describe('stop and permission cancel', () => {
  const row = (kind: string) => JSON.stringify([{ pid: process.pid, cwd: '/r/web', kind, startedAt: 1, sessionId: 'p1', name: 'web-1', status: 'busy' }]);

  async function stopAndWait(kind: string): Promise<{ calls: string[][]; reply: ServerMessage }> {
    const calls: string[][] = [];
    polled = row(kind);
    const info = await start({ exec: (_f, args) => { calls.push([...args]); return Promise.resolve({ stdout: args[0] === 'agents' ? polled : '[]' }); } });
    let resolveReply: (m: ServerMessage) => void = () => undefined;
    const reply = new Promise<ServerMessage>((r) => { resolveReply = r; });
    const { client, message } = waitFor(info, 'view', hasAgent('p1'));
    const unsubscribe = connect(info, 'view', (m) => { if (m.type === 'stopped') resolveReply(m); });
    clients.push(unsubscribe);
    await message;
    await new Promise((r) => setTimeout(r, 50));
    unsubscribe.stop('p1');
    client.close();
    return { calls, reply: await reply };
  }

  test('stop runs claude stop for a background session', async () => {
    const { calls, reply } = await stopAndWait('background');
    expect(calls).toContainEqual(['stop', 'p1']);
    expect(reply).toMatchObject({ type: 'stopped', sessionId: 'p1', ok: true });
  });

  test('stop is refused for an interactive session', async () => {
    const { calls, reply } = await stopAndWait('interactive');
    expect(calls.some((c) => c[0] === 'stop')).toBe(false);
    expect(reply).toMatchObject({ type: 'stopped', sessionId: 'p1', ok: false });
  });

  test('a permission whose hook goes away is cancelled', async () => {
    const info = await start();
    let requestId = '';
    const cancelled = new Promise<string>((resolve) => {
      clients.push(connect(info, 'view', (m) => {
        if (m.type === 'permission') { requestId = m.requestId; controller.abort(); }
        if (m.type === 'permission-cancel') resolve(m.requestId);
      }));
    });
    const controller = new AbortController();
    await new Promise((r) => setTimeout(r, 100));
    const body = { session_id: 's1', cwd: '/r', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' } };
    void fetch(`http://127.0.0.1:${String(info.port)}/permission`, { method: 'POST', headers: { 'x-herd-token': info.token, 'x-herd-nonce': 'n' }, body: JSON.stringify(body), signal: controller.signal }).catch(() => undefined);
    expect(await cancelled).toBe(requestId);
  });
});

describe('review fixes (M2)', () => {
  const request = { session_id: 's1', cwd: '/r', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' } };

  test('a timed-out prompt is cancelled in every view', async () => {
    const info = await start({ permissionWaitMs: 100 });
    const cancelled = new Promise<string>((resolve) => {
      clients.push(connect(info, 'view', (m) => { if (m.type === 'permission-cancel') resolve(m.requestId); }));
    });
    await new Promise((r) => setTimeout(r, 100));
    await post(info, '/permission', request);
    expect(await cancelled).toMatch(/^[0-9a-f]+$/);
  });

  test('an answered prompt is cancelled in the other views', async () => {
    const info = await start();
    const answerer: HerdClient = connect(info, 'view', (m) => { if (m.type === 'permission') answerer.answer(m.requestId, 'deny'); });
    clients.push(answerer);
    const cancelled = new Promise<boolean>((resolve) => {
      clients.push(connect(info, 'view', (m) => { if (m.type === 'permission-cancel') resolve(true); }));
    });
    await new Promise((r) => setTimeout(r, 100));
    await post(info, '/permission', request);
    expect(await cancelled).toBe(true);
  });

  test('setup changes are pushed to clients', async () => {
    let releaseSetup: () => void = () => undefined;
    const slowExec: Exec = (_file, args) =>
      args[0] === 'plugin' ? new Promise((r) => { releaseSetup = () => { r({ stdout: '[]' }); }; }) : Promise.resolve({ stdout: '[]' });
    const info = await start({ exec: slowExec });
    let connected: () => void = () => undefined;
    const snapshot = new Promise<void>((r) => { connected = r; });
    const pushed = new Promise<ServerMessage>((resolve) => {
      clients.push(connect(info, 'view', (m) => {
        if (m.type === 'snapshot') connected();
        if (m.type === 'setup') resolve(m);
      }));
    });
    // Release only once the client is in: a push sent before it connects is folded into its snapshot.
    await snapshot;
    releaseSetup();
    expect(await pushed).toEqual({ type: 'setup', setup: { extension: 'ready', reporter: 'missing', mod: 'missing', legacy: false } });
  });
});

describe('stats (M3)', () => {
  test('a shipped turn reaches the stats file and a stats message', async () => {
    const info = await start({ statsDebounceMs: 20 });
    const got = new Promise<ServerMessage>((resolve) => {
      clients.push(connect(info, 'view', (m) => { if (m.type === 'stats' && Object.values(m.days).some((d) => d.shipped > 0)) resolve(m); }));
    });
    await new Promise((r) => setTimeout(r, 100));
    await post(info, '/hook', { session_id: 's1', cwd: '/r', hook_event_name: 'SessionStart' });
    await post(info, '/hook', { session_id: 's1', cwd: '/r', hook_event_name: 'Stop' });
    const m = await got;
    const today = m.type === 'stats' ? Object.values(m.days)[0] : undefined;
    expect(today?.shipped).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    const fileDays: unknown = JSON.parse(readFileSync(path.join(home, 'stats.json'), 'utf8'));
    expect(JSON.stringify(fileDays)).toContain('"shipped":1');
  });

  test('earlier days from the file are in the snapshot', async () => {
    writeFileSync(path.join(home, 'stats.json'), JSON.stringify({ version: 1, days: { '2026-11-29': { shipped: 4, failed: 0, agentMs: 1000 } } }));
    const info = await start();
    const { message } = waitFor(info, 'view', (m) => m.type === 'snapshot');
    const m = await message;
    expect(m.type === 'snapshot' ? m.days['2026-11-29']?.shipped : undefined).toBe(4);
  });
});

describe('stats survive a restart (M3 review)', () => {
  const todayKey = (): string => {
    const d = new Date();
    return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const readToday = (): unknown => {
    const json: unknown = JSON.parse(readFileSync(path.join(home, 'stats.json'), 'utf8'));
    if (!isRecord(json) || !isRecord(json['days'])) return undefined;
    return json['days'][todayKey()];
  };
  const seed = (): void => {
    writeFileSync(path.join(home, 'stats.json'), JSON.stringify({ version: 1, days: { [todayKey()]: { shipped: 7, failed: 1, agentMs: 9000, fastestMs: 500 } } }));
  };

  test('a restart keeps the numbers already stored for today', async () => {
    seed();
    await start({ statsDebounceMs: 10 });
    await new Promise((r) => setTimeout(r, 150));
    await server?.stop();
    server = undefined;
    expect(readToday()).toEqual({ shipped: 7, failed: 1, agentMs: 9000, fastestMs: 500 });
  });

  test('a shipped turn after a restart adds to today', async () => {
    seed();
    const info = await start({ statsDebounceMs: 10 });
    await post(info, '/hook', { session_id: 's1', cwd: '/r', hook_event_name: 'SessionStart' });
    await post(info, '/hook', { session_id: 's1', cwd: '/r', hook_event_name: 'Stop' });
    await new Promise((r) => setTimeout(r, 100));
    await server?.stop();
    server = undefined;
    expect(readToday()).toMatchObject({ shipped: 8, failed: 1 });
  });
});

describe('saved history (follow-up)', () => {
  test('history comes back after a restart; a revived session is shown once', async () => {
    const info1 = await start({ statsDebounceMs: 10 });
    await post(info1, '/hook', { session_id: 'h1', cwd: '/r', hook_event_name: 'SessionStart' });
    await post(info1, '/hook', { session_id: 'h1', cwd: '/r', hook_event_name: 'Stop' });
    await new Promise((r) => setTimeout(r, 50));
    await server?.stop();
    server = undefined;
    const info2 = await start({ statsDebounceMs: 10 });
    const { message } = waitFor(info2, 'view', (m) => m.type === 'snapshot');
    const snap = await message;
    expect(snap.type === 'snapshot' ? snap.state.history.map((a) => a.id) : []).toEqual(['h1']);
    await post(info2, '/hook', { session_id: 'h1', cwd: '/r', hook_event_name: 'UserPromptSubmit' });
    const { message: after } = waitFor(info2, 'view', (m) => m.type === 'snapshot');
    const s = await after;
    if (s.type !== 'snapshot') throw new Error('no snapshot');
    expect(Object.keys(s.state.agents)).toEqual(['h1']);
    expect(s.state.history.some((a) => a.id === 'h1')).toBe(false);
  });
});

describe('GET /snapshot (M4)', () => {
  test('answers the snapshot without type; refuses without the token', async () => {
    const info = await start();
    await post(info, '/hook', { session_id: 's1', cwd: '/r', hook_event_name: 'SessionStart' });
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } });
    const body: unknown = await res.json();
    expect(isRecord(body) && body['protocol']).toBe(4);
    expect(isRecord(body) && isRecord(body['state']) && isRecord(body['state']['agents']) && 's1' in body['state']['agents']).toBe(true);
    expect(isRecord(body) && 'days' in body && 'setup' in body && !('type' in body)).toBe(true);
    expect((await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`)).status).toBe(401);
  });
});

describe('start race (M4 review)', () => {
  test('a service whose file another starter overwrote leaves within a second, before any poll', async () => {
    let stopped = false;
    const info = await start({ pollMs: 60_000, onIdleStop: () => { stopped = true; } });
    // Another service that passed the same check wrote the file last.
    writeServiceInfo(home, { ...info, pid: info.pid + 1, port: info.port + 1 });
    await new Promise((r) => setTimeout(r, 800));
    expect(stopped).toBe(true);
  });
});

describe('usage (M5)', () => {
  const get = (info: ServiceInfo, token = info.token): Promise<Response> =>
    fetch(`http://127.0.0.1:${String(info.port)}/usage`, { headers: { 'x-herd-token': token } });
  const pre = (toolName: string, toolInput: object) => ({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: '/w', tool_name: toolName, tool_input: toolInput });

  test('GET /usage returns counts after PreToolUse hooks', async () => {
    const info = await start();
    await post(info, '/hook', pre('Skill', { skill: 'superpowers:writing-plans' }));
    await post(info, '/hook', pre('Skill', { skill: 'superpowers:writing-plans' }));
    await post(info, '/hook', pre('Bash', { command: 'ls' }));
    await post(info, '/hook', pre('mcp__plugin_postman_postman__run', {}));
    await post(info, '/hook', { ...pre('Agent', { subagent_type: 'Explore' }), hook_event_name: 'PostToolUseFailure' });
    const res = await get(info);
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(isRecord(body) ? body['protocol'] : undefined).toBe(4);
    const days = isRecord(body) && isRecord(body['days']) ? Object.values(body['days']) : [];
    expect(days).toEqual([{ 'skill:superpowers:writing-plans': 2, 'mcp:plugin_postman_postman': 1 }]);
  });

  test('GET /usage needs the token', async () => {
    const info = await start();
    expect((await get(info, 'wrong')).status).toBe(401);
  });

  test('protocol is 4', () => {
    expect(PROTOCOL_VERSION).toBe(4);
  });

  test('counts reach usage.json', async () => {
    const info = await start({ statsDebounceMs: 10 });
    await post(info, '/hook', pre('Agent', { subagent_type: 'Explore' }));
    for (let i = 0; i < 100 && !existsSync(path.join(home, 'usage.json')); i++) await new Promise((r) => setTimeout(r, 20));
    const json: unknown = JSON.parse(readFileSync(path.join(home, 'usage.json'), 'utf8'));
    expect(isRecord(json) ? json['version'] : undefined).toBe(1);
  });

  test('a newer usage.json is never overwritten', async () => {
    const newer = JSON.stringify({ version: 99, days: {} });
    writeFileSync(path.join(home, 'usage.json'), newer);
    const info = await start({ statsDebounceMs: 10 });
    await post(info, '/hook', pre('Skill', { skill: 'a:b' }));
    await server?.stop();
    server = undefined;
    expect(readFileSync(path.join(home, 'usage.json'), 'utf8')).toBe(newer);
  });
});

describe('ask and page URLs (session monitor)', () => {
  const start1 = async (): Promise<ServiceInfo> => {
    const info = await start();
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
    return info;
  };
  const snapshot = async (info: ServiceInfo): Promise<{ state: HerdState; pages?: Record<string, string> }> =>
    (await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json()) as { state: HerdState; pages?: Record<string, string> };
  const spec = { kind: 'text', question: 'Name?' };
  const askOpen = async (info: ServiceInfo, id = 's1'): Promise<boolean> => (await snapshot(info)).state.agents[id]?.ask !== undefined;
  const until = async (check: () => Promise<boolean>): Promise<void> => {
    for (let i = 0; i < 100; i += 1) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('condition not met');
  };

  /** True when this machine can bind ::1 at all (no IPv6 otherwise). */
  const hasIpv6 = async (): Promise<boolean> =>
    new Promise((done) => {
      const probe = createNetServer();
      probe.once('error', () => { done(false); });
      probe.listen(0, '::1', () => { probe.close(() => { done(true); }); });
    });

  test('the service also answers on ::1, and the page URL host is localhost', async () => {
    if (!(await hasIpv6())) return;
    const info = await start1();
    const body = await snapshot(info);
    expect(body.pages?.['s1']).toMatch(/^http:\/\/localhost:/);
    const ticket = new URL(body.pages?.['s1'] ?? '').searchParams.get('t') ?? '';
    const status = await new Promise<number>((done, fail) => {
      const req = httpRequest({ host: '::1', port: info.port, path: `/m/s1?t=${ticket}`, headers: { host: `localhost:${String(info.port)}` } }, (res) => {
        res.resume();
        done(res.statusCode ?? 0);
      });
      req.on('error', fail);
      req.end();
    });
    // The ticket is accepted: the page sets its cookie and redirects.
    expect(status).toBe(302);
  });

  test('the snapshot has a page URL per session', async () => {
    const info = await start1();
    const body = await snapshot(info);
    // localhost, or 127.0.0.1 when another process holds ::1 on this port.
    expect(body.pages?.['s1']).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):\d+\/m\/s1\?t=[0-9a-f]{64}$/);
    const { message } = waitFor(info, 'view', (m) => m.type === 'snapshot');
    const first = await message;
    expect(first.type === 'snapshot' ? first.pages?.['s1'] : undefined).toBe(body.pages?.['s1']);
  });

  test('POST /ask: 404 for an unknown session, 400 for a bad spec or body, 401 without token', async () => {
    const info = await start1();
    expect((await post(info, '/ask', { sessionId: 'ghost', spec })).status).toBe(404);
    expect((await post(info, '/ask', { sessionId: 's1', spec: { kind: 'choice', question: 'Q?', options: ['a'] } })).status).toBe(400);
    expect((await post(info, '/ask', { spec })).status).toBe(400);
    expect((await post(info, '/ask', { sessionId: 's1', spec }, 'wrong')).status).toBe(401);
  });

  test('a client that disconnects closes its ask', async () => {
    const info = await start1();
    const abort = new AbortController();
    const held = fetch(`http://127.0.0.1:${String(info.port)}/ask`, { method: 'POST', headers: { 'x-herd-token': info.token }, body: JSON.stringify({ sessionId: 's1', spec }), signal: abort.signal });
    held.catch(() => undefined);
    await until(() => askOpen(info));
    abort.abort();
    await until(async () => !(await askOpen(info)));
  });

  test('an ask its caller takes back (answered in the chat) sets the blocked task back to running', async () => {
    const info = await start1();
    const taskState = async (): Promise<string | undefined> => (await snapshot(info)).state.agents['s1']?.taskList?.[0]?.state;
    expect((await post(info, '/tasks', { sessionId: 's1', tasks: [{ id: '1', title: 'Pick a name', status: 'blocked', note: 'Waiting for you' }] })).status).toBe(204);
    const abort = new AbortController();
    const held = fetch(`http://127.0.0.1:${String(info.port)}/ask`, { method: 'POST', headers: { 'x-herd-token': info.token }, body: JSON.stringify({ sessionId: 's1', spec }), signal: abort.signal });
    held.catch(() => undefined);
    await until(() => askOpen(info));
    expect(await taskState()).toBe('blocked');
    abort.abort();
    await until(async () => !(await askOpen(info)));
    expect(await taskState()).toBe('running');
  });

  test('a second ask for the same session replaces the first', async () => {
    const info = await start1();
    const first = post(info, '/ask', { sessionId: 's1', spec });
    await until(() => askOpen(info));
    const firstId = (await snapshot(info)).state.agents['s1']?.ask?.id;
    const second = post(info, '/ask', { sessionId: 's1', spec: { kind: 'text', question: 'Again?' } });
    const replaced = await first;
    expect(replaced.status).toBe(200);
    expect(await replaced.json()).toEqual({ error: 'replaced' });
    await until(async () => (await snapshot(info)).state.agents['s1']?.ask?.spec.question === 'Again?');
    expect((await snapshot(info)).state.agents['s1']?.ask?.id).not.toBe(firstId);
    await server?.stop();
    server = undefined;
    expect(await (await second).json()).toEqual({ error: 'herd unavailable' });
  });

  test('a session that ends while its ask is held answers the ask with herd unavailable', async () => {
    const info = await start1();
    const held = post(info, '/ask', { sessionId: 's1', spec });
    await until(() => askOpen(info));
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionEnd' });
    const res = await held;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ error: 'herd unavailable' });
  });

  test('stop() answers a waiting ask with herd unavailable', async () => {
    const info = await start1();
    const held = post(info, '/ask', { sessionId: 's1', spec });
    await until(() => askOpen(info));
    await server?.stop();
    server = undefined;
    const res = await held;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ error: 'herd unavailable' });
  });
});

describe('parseServerMessage pages', () => {
  const state = { agents: {}, history: [], today: { day: '' }, sources: {}, pids: {}, turnEnded: {}, kinds: {} };
  test('keeps pages only when every value is a string', () => {
    expect(parseServerMessage({ type: 'state', state, pages: { s1: 'u' } })).toEqual({ type: 'state', state, pages: { s1: 'u' } });
    expect(parseServerMessage({ type: 'state', state, pages: { s1: 1 } })).toEqual({ type: 'state', state });
    expect(parseServerMessage({ type: 'state', state })).toEqual({ type: 'state', state });
  });
});

describe('local session page (session monitor)', () => {
  type Reply = { status: number; headers: Record<string, string | string[] | undefined>; body: string };
  /** Plain GET through node:http, so the Host header is exactly what the test says. */
  const get = (info: ServiceInfo, route: string, headers: Record<string, string> = {}): Promise<Reply> =>
    new Promise((done, fail) => {
      const req = httpRequest({ host: '127.0.0.1', port: info.port, path: route, headers: { host: `127.0.0.1:${String(info.port)}`, ...headers } }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => { body += chunk; });
        res.on('end', () => { done({ status: res.statusCode ?? 0, headers: res.headers, body }); });
      });
      req.on('error', fail);
      req.end();
    });
  const hook = (info: ServiceInfo, body: object): Promise<Response> => post(info, '/hook', body);
  const ticketOf = async (info: ServiceInfo, id: string): Promise<string> => {
    const body = (await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json()) as { pages?: Record<string, string> };
    const url = body.pages?.[id];
    if (url === undefined) throw new Error(`no page for ${id}`);
    return new URL(url).searchParams.get('t') ?? '';
  };
  const cookie = (ticket: string): string => `herd_page=${ticket}`;
  const origin = (info: ServiceInfo): string => `http://127.0.0.1:${String(info.port)}`;
  const sessions = async (...ids: string[]): Promise<ServiceInfo> => {
    const info = await start();
    for (const id of ids) await hook(info, { session_id: id, cwd: `/r/${id}-repo`, hook_event_name: 'SessionStart' });
    return info;
  };

  interface PageSocket {
    readonly messages: PageServerMessage[];
    readonly texts: string[];
    /** The first message from index `since` on that matches. */
    readonly next: (match: (m: PageServerMessage) => boolean, since?: number) => Promise<PageServerMessage>;
    readonly send: (message: object) => void;
    readonly close: () => void;
  }
  const sockets: { close: () => void }[] = [];
  afterEach(() => {
    for (const s of sockets) s.close();
    sockets.length = 0;
  });
  /** Opens a page socket; resolves once it is open, rejects when the service refuses it. */
  const openPage = async (info: ServiceInfo, id: string, headers: Record<string, string>): Promise<PageSocket> => {
    const { WebSocket } = await import('ws');
    const raw = new WebSocket(`ws://127.0.0.1:${String(info.port)}/m/${id}/ws`, { headers });
    sockets.push({ close: () => { raw.terminate(); } });
    const messages: PageServerMessage[] = [];
    const texts: string[] = [];
    const waiters: { match: (m: PageServerMessage) => boolean; done: (m: PageServerMessage) => void }[] = [];
    raw.on('message', (data) => {
      const text = rawText(data);
      texts.push(text);
      const message = parsePageServerMessage(JSON.parse(text));
      if (message === null) return;
      messages.push(message);
      for (const w of waiters.filter((x) => x.match(message))) {
        waiters.splice(waiters.indexOf(w), 1);
        w.done(message);
      }
    });
    await new Promise<void>((done, fail) => {
      raw.on('open', () => { done(); });
      raw.on('error', fail);
    });
    return {
      messages,
      texts,
      next: (match, since = 0) => {
        const seen = messages.slice(since).find(match);
        if (seen !== undefined) return Promise.resolve(seen);
        return new Promise((done) => { waiters.push({ match, done }); });
      },
      send: (message) => { raw.send(JSON.stringify(message)); },
      close: () => { raw.close(); },
    };
  };
  const pageFor = async (info: ServiceInfo, id: string): Promise<PageSocket> =>
    openPage(info, id, { origin: origin(info), cookie: cookie(await ticketOf(info, id)) });

  test('a valid ticket redirects and sets a session-scoped HttpOnly cookie', async () => {
    const info = await sessions('s1');
    const ticket = await ticketOf(info, 's1');
    const res = await get(info, `/m/s1?t=${ticket}`);
    expect(res.status).toBe(302);
    expect(res.headers['location']).toBe('/m/s1');
    expect(res.headers['location']).not.toContain('t=');
    expect(res.headers['set-cookie']).toEqual([`herd_page=${ticket}; Path=/m/s1; HttpOnly; SameSite=Strict`]);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });

  test('a wrong or missing ticket is refused; a bad session id is 404', async () => {
    const info = await sessions('s1');
    expect((await get(info, `/m/s1?t=${'0'.repeat(64)}`)).status).toBe(403);
    expect((await get(info, '/m/s1')).status).toBe(403);
    expect((await get(info, '/m/s1/app.js')).status).toBe(403);
    expect((await get(info, '/m/bad.id')).status).toBe(404);
  });

  test('the shell and the script are served with the cookie, under a strict CSP', async () => {
    const info = await start({ pageAsset: () => 'console.log("page")' });
    await hook(info, { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
    const c = cookie(await ticketOf(info, 's1'));
    const shell = await get(info, '/m/s1', { cookie: c });
    expect(shell.status).toBe(200);
    expect(shell.headers['content-type']).toBe('text/html; charset=utf-8');
    const port = String(info.port);
    expect(shell.headers['content-security-policy']).toBe(`default-src 'none'; script-src 'self'; style-src 'self'; connect-src ws://127.0.0.1:${port} ws://localhost:${port}; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    expect(shell.headers['referrer-policy']).toBe('no-referrer');
    expect(shell.headers['cache-control']).toBe('no-store');
    expect(shell.body).toContain('<title>Herd monitor</title>');
    expect(shell.body).toContain('<script type="module" src="/m/s1/app.js"></script>');
    const script = await get(info, '/m/s1/app.js', { cookie: c });
    expect(script.status).toBe(200);
    expect(script.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(script.body).toBe('console.log("page")');
    expect((await get(info, '/m/s1/app.css', { cookie: c })).status).toBe(404);
  });

  describe('with the task page template', () => {
    const template = readFileSync(path.join(import.meta.dirname, '../../../claude-plugins/herd/skills/monitor/assets/monitor.html'), 'utf8');
    const fontBytes = Uint8Array.from([0x77, 0x4f, 0x46, 0x32, 1, 2, 3]);
    const pageFonts = { css: '@font-face { font-family: "IBM Plex Sans"; src: url("fonts/sans-400.woff2") format("woff2"); }', files: { 'sans-400.woff2': fontBytes } };
    const startPage = async (): Promise<ServiceInfo> => {
      // git says /r/api is the repo `api` on branch `main`.
      const git = (args: readonly string[]): string | null => (args[0] === 'branch' ? 'main' : args.includes('--git-common-dir') ? '/r/api/.git' : '/r/api');
      const info = await start({ pageTemplate: () => template, pageFonts: () => pageFonts, gitRun: git });
      await hook(info, { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
      return info;
    };

    test('the shell is the template, titled with the session, under the template policy', async () => {
      const info = await startPage();
      const ticket = await ticketOf(info, 's1');
      const snap = (await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json()) as { state: HerdState };
      const agent = snap.state.agents['s1'];
      if (agent === undefined) throw new Error('no agent s1');
      const shell = await get(info, '/m/s1', { cookie: cookie(ticket) });
      expect(shell.status).toBe(200);
      expect(shell.body).toBe(buildShell(template, 's1', agent.name, 'api · main'));
      expect(shell.body).toContain('<script src="/m/s1/app.js"></script>');
      expect(shell.body).not.toContain(ticket);
      expect(shell.headers['content-security-policy']).toBe(shellPolicy(template, info.port));
      expect(shell.headers['referrer-policy']).toBe('no-referrer');
      expect(shell.headers['cache-control']).toBe('no-store');
    });

    test('an untracked session gets the title Herd monitor', async () => {
      const info = await startPage();
      // A cookie stays valid after its session leaves the service: here, pushed out of the history by 50 newer ones.
      await hook(info, { session_id: 'ghost', cwd: '/r/api', hook_event_name: 'SessionStart' });
      const ghost = cookie(await ticketOf(info, 'ghost'));
      for (const id of ['ghost', ...Array.from({ length: 50 }, (_, i) => `n${String(i)}`)]) {
        await hook(info, { session_id: id, cwd: '/r/api', hook_event_name: 'SessionStart' });
        await hook(info, { session_id: id, cwd: '/r/api', hook_event_name: 'SessionEnd' });
      }
      const snap = (await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json()) as { state: HerdState };
      expect(snap.state.agents['ghost']).toBeUndefined();
      expect(snap.state.history.some((h) => h.id === 'ghost')).toBe(false);
      const shell = await get(info, '/m/ghost', { cookie: ghost });
      expect(shell.status).toBe(200);
      expect(shell.body).toBe(buildShell(template, 'ghost', 'Herd monitor', ''));
    });

    test('fonts.css and the font files need the cookie; an unknown font is 404', async () => {
      const info = await startPage();
      const c = cookie(await ticketOf(info, 's1'));
      const css = await get(info, '/m/s1/fonts.css', { cookie: c });
      expect(css.status).toBe(200);
      expect(css.headers['content-type']).toBe('text/css; charset=utf-8');
      expect(css.headers['cache-control']).toBe('no-store');
      expect(css.body).toBe(pageFonts.css);
      const font = await fetch(`http://127.0.0.1:${String(info.port)}/m/s1/fonts/sans-400.woff2`, { headers: { cookie: c } });
      expect(font.status).toBe(200);
      expect(font.headers.get('content-type')).toBe('font/woff2');
      expect(new Uint8Array(await font.arrayBuffer())).toEqual(fontBytes);
      expect((await get(info, '/m/s1/fonts.css')).status).toBe(403);
      expect((await get(info, '/m/s1/fonts/sans-400.woff2')).status).toBe(403);
      expect((await get(info, '/m/s1/fonts/mono-400.woff2', { cookie: c })).status).toBe(404);
      expect((await get(info, '/m/s1/fonts/Bad.woff2', { cookie: c })).status).toBe(404);
      expect((await get(info, '/m/s1/fonts/toString', { cookie: c })).status).toBe(404);
      expect((await get(info, '/m/s1/fonts/constructor.woff2', { cookie: c })).status).toBe(404);
    });
  });

  test('the default page script is a stub', async () => {
    const info = await sessions('s1');
    expect((await get(info, '/m/s1/app.js', { cookie: cookie(await ticketOf(info, 's1')) })).body).toBe('// no page bundle');
  });

  test('a cookie for s1 is refused on /m/s2; a foreign Host is refused even with a valid cookie', async () => {
    const info = await sessions('s1', 's2');
    const c = cookie(await ticketOf(info, 's1'));
    expect((await get(info, '/m/s2', { cookie: c })).status).toBe(403);
    expect((await get(info, '/m/s1', { cookie: c, host: `evil.test:${String(info.port)}` })).status).toBe(403);
    expect((await get(info, '/m/s1', { cookie: c, host: `localhost:${String(info.port)}` })).status).toBe(200);
  });

  test('other routes still need the token', async () => {
    const info = await sessions('s1');
    expect((await get(info, '/snapshot', { cookie: cookie(await ticketOf(info, 's1')) })).status).toBe(401);
  });

  test('the page socket refuses a foreign origin, a wrong cookie and a foreign host', async () => {
    const info = await sessions('s1', 's2');
    const c = cookie(await ticketOf(info, 's1'));
    await expect(openPage(info, 's1', { origin: 'https://evil.test', cookie: c })).rejects.toThrow();
    await expect(openPage(info, 's1', { cookie: c })).rejects.toThrow();
    await expect(openPage(info, 's2', { origin: origin(info), cookie: c })).rejects.toThrow();
    await expect(openPage(info, 's1', { origin: origin(info), cookie: c, host: `evil.test:${String(info.port)}` })).rejects.toThrow();
  });

  test('a page socket gets only its own session, never the full state', async () => {
    const info = await sessions('s1', 's2');
    await hook(info, { session_id: 's1', cwd: '/r/s1-repo', hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' });
    await hook(info, { session_id: 's2', cwd: '/r/s2-repo', hook_event_name: 'SubagentStart', agent_id: 'b2', agent_type: 'Plan' });
    const page = await pageFor(info, 's1');
    const first = await page.next(() => true);
    expect(first.session?.id).toBe('s1');
    expect(first.subagents.map((a) => a.sessionId)).toEqual(['s1']);
    await hook(info, { session_id: 's2', cwd: '/r/s2-repo', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } });
    await hook(info, { session_id: 's1', cwd: '/r/s1-repo', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'pwd' } });
    await page.next((m) => m.session?.currentStep === 'Bash: pwd');
    for (const text of page.texts) {
      expect(JSON.parse(text)).toMatchObject({ type: 'page' });
      expect(text).not.toContain('s2');
    }
  });

  test('a page message sent as a view message (hello) is ignored', async () => {
    const info = await sessions('s1');
    const page = await pageFor(info, 's1');
    await page.next(() => true);
    page.send({ type: 'hello', role: 'view' });
    await hook(info, { session_id: 's1', cwd: '/r/s1-repo', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'pwd' } });
    await page.next((m) => m.session?.currentStep === 'Bash: pwd');
    expect(page.texts.every((t) => parsePageServerMessage(JSON.parse(t)) !== null)).toBe(true);
  });

  test('a page client alone does not keep the service from its idle stop', async () => {
    // The clock stands still during the setup, so a slow machine cannot reach the idle stop before
    // the page connects. Then it moves past the idle window.
    let clock = Date.now();
    let markStopped = (): void => undefined;
    const stopped = new Promise<void>((resolve) => { markStopped = resolve; });
    const info = await start({ idleStopMs: 150, now: () => clock, onIdleStop: () => { markStopped(); } });
    await hook(info, { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
    await pageFor(info, 's1');
    await hook(info, { session_id: 's1', cwd: '/r/api', hook_event_name: 'Stop' });
    clock += 1_000;
    // A page client that kept the service running would time this test out.
    await stopped;
  });

  test('a page message has no permissions, and a page `answer` does not resolve a permission', async () => {
    const info = await sessions('s1');
    const page = await pageFor(info, 's1');
    const { client, message } = waitFor(info, 'view', (m) => m.type === 'permission');
    await waitFor(info, 'view', (m) => m.type === 'snapshot').message;
    const pending = post(info, '/permission', { session_id: 's1', cwd: '/r/s1-repo', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' } });
    const m = await message;
    if (m.type !== 'permission') throw new Error('expected permission');
    page.send({ type: 'answer', requestId: m.requestId, behavior: 'allow' });
    await new Promise((r) => setTimeout(r, 100));
    expect(page.texts.every((t) => !('permissions' in JSON.parse(t)))).toBe(true);
    client.answer(m.requestId, 'deny');
    const sig = createHmac('sha256', info.answerKey).update('n0:deny').digest('hex');
    expect(await (await pending).json()).toEqual({ behavior: 'deny', sig });
  });

  test('a connected page alone does not make a permission wait', async () => {
    const info = await sessions('s1');
    await (await pageFor(info, 's1')).next(() => true);
    const t = Date.now();
    expect(await (await post(info, '/permission', { session_id: 's1', cwd: '/r/s1-repo', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: {} })).json()).toEqual({});
    expect(Date.now() - t).toBeLessThan(500);
  });

  test('a page trust-rules trusts only a file the scan of its own session lists as untrusted', async () => {
    const hash = 'b'.repeat(64);
    const own = '/r/s1-repo/.claude/herd-auto.json';
    const scanned: string[] = [];
    const trusted: (readonly [string, string])[] = [];
    const readRules = (cwd: string): RuleScan => {
      scanned.push(cwd);
      return { rules: [], untrusted: cwd === '/r/s1-repo' ? [{ path: own, scope: 'project', hash, rules: [{ id: 'plan-gate', when: 'a plan' }] }] : [] };
    };
    const info = await start({ readRules, trustRules: (file, h) => { trusted.push([file, h]); return true; } });
    for (const id of ['s1', 's2']) await hook(info, { session_id: id, cwd: `/r/${id}-repo`, hook_event_name: 'SessionStart' });
    const page = await pageFor(info, 's1');
    const first = await page.next(() => true);
    page.send({ type: 'trust-rules', path: '/r/s2-repo/.claude/herd-auto.json', hash });
    page.send({ type: 'trust-rules', path: own, hash: 'not hex' });
    page.send({ type: 'trust-rules', path: own, hash });
    await page.next(() => true, page.messages.indexOf(first) + 1);
    expect(trusted).toEqual([[own, hash]]);
    expect(scanned.every((cwd) => cwd === '/r/s1-repo')).toBe(true);
    // A page of a session whose scan lists no file trusts nothing.
    const other = await pageFor(info, 's2');
    await other.next(() => true);
    other.send({ type: 'trust-rules', path: own, hash });
    await new Promise((r) => setTimeout(r, 50));
    expect(trusted).toHaveLength(1);
  });

  test('a refused trust-rules still pushes the page once, so the page draws again and re-enables Trust', async () => {
    const hash = 'b'.repeat(64);
    const own = '/r/s1-repo/.claude/herd-auto.json';
    const readRules = (): RuleScan => ({ rules: [], untrusted: [{ path: own, scope: 'project', hash, rules: [{ id: 'plan-gate', when: 'a plan' }] }] });
    // The file changed since the page showed it: the store refuses.
    const info = await start({ readRules, trustRules: () => false });
    await hook(info, { session_id: 's1', cwd: '/r/s1-repo', hook_event_name: 'SessionStart' });
    const page = await pageFor(info, 's1');
    await page.next(() => true);
    const before = page.messages.length;
    page.send({ type: 'trust-rules', path: own, hash });
    await page.next(() => true, before);
    await new Promise((r) => setTimeout(r, 100));
    expect(page.messages.length - before).toBe(1);
    // A path the scan does not list is refused too, and pushes once.
    const unlisted = page.messages.length;
    page.send({ type: 'trust-rules', path: '/r/other/.claude/herd-auto.json', hash });
    await page.next(() => true, unlisted);
    await new Promise((r) => setTimeout(r, 100));
    expect(page.messages.length - unlisted).toBe(1);
  });

  describe('auto-rules routes', () => {
    const view: AutoRulesView = { root: '/r/s1-repo', engineOn: true, files: [], recent: [] };
    const HASH = 'b'.repeat(64);
    const OK: AutoChangeAnswer = { ok: true, view };
    const STALE: AutoChangeAnswer = { ok: false, code: 'stale', message: 'changed', view };
    const PARTIAL: AutoChangeAnswer = { ok: false, code: 'partial-write', message: 'check the files', view, paths: [] };
    const bodies = {
      list: { cwd: '/r/other' },
      change: { cwd: '/r/other', root: '/r/s1-repo', expected: { user: null }, changes: [{ kind: 'add', scope: 'user', rule: { id: 'plan-gate', when: 'a plan', enabled: true } }] },
      trust: { cwd: '/r/other', root: '/r/s1-repo', scope: 'project', hash: HASH },
    };
    const routes = ['list', 'change', 'trust'] as const;
    const fakeAdmin = (answer: AutoChangeAnswer | null = OK, calls: unknown[] = []): RuleAdmin => ({
      list: (cwd) => {
        calls.push(cwd);
        return answer === null ? null : view;
      },
      change: (request) => {
        calls.push(request);
        return answer;
      },
      trust: (request) => {
        calls.push(request);
        return answer;
      },
    });
    const call = (info: ServiceInfo, route: (typeof routes)[number], body: object = bodies[route], token = info.token): Promise<Response> =>
      post(info, `/auto-rules/${route}`, body, token);

    test('each route needs the token', async () => {
      const calls: unknown[] = [];
      const info = await start({ ruleAdmin: fakeAdmin(OK, calls) });
      for (const route of routes) expect((await call(info, route, bodies[route], 'wrong')).status).toBe(401);
      expect(calls).toEqual([]);
    });

    test('each route answers with what the admin gives for the parsed request', async () => {
      const calls: unknown[] = [];
      const info = await start({ ruleAdmin: fakeAdmin(OK, calls) });
      for (const route of routes) {
        const res = await call(info, route);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual(route === 'list' ? view : OK);
      }
      expect(calls).toEqual(['/r/other', bodies.change, bodies.trust]);
    });

    test('a body the parser refuses is 400 and never reaches the admin', async () => {
      const calls: unknown[] = [];
      const info = await start({ ruleAdmin: fakeAdmin(OK, calls) });
      for (const route of routes) expect((await call(info, route, { ...bodies[route], cwd: 'relative' })).status).toBe(400);
      expect(calls).toEqual([]);
    });

    test('a change or a trust that names no project is 400 and never reaches the admin', async () => {
      const calls: unknown[] = [];
      const info = await start({ ruleAdmin: fakeAdmin(OK, calls) });
      for (const route of ['change', 'trust'] as const) expect((await call(info, route, { ...bodies[route], root: undefined })).status).toBe(400);
      expect(calls).toEqual([]);
    });

    test('a cwd the admin does not take is 400', async () => {
      const info = await start({ ruleAdmin: fakeAdmin(null) });
      for (const route of routes) expect((await call(info, route)).status).toBe(400);
    });

    test('with no rule admin each route is 404', async () => {
      const info = await start();
      for (const route of routes) expect((await call(info, route)).status).toBe(404);
    });

    test('a refused change or trust is 200 with ok false', async () => {
      const info = await start({ ruleAdmin: fakeAdmin(STALE) });
      for (const route of ['change', 'trust'] as const) {
        const res = await call(info, route);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual(STALE);
      }
    });

    test('a throw in the admin is 500, and the log does not hold the text of the error', async () => {
      const lines: string[] = [];
      const fail = (): never => {
        throw new Error('SECRET rule text');
      };
      const info = await start({ ruleAdmin: { list: fail, change: fail, trust: fail }, log: (line) => { lines.push(line); } });
      for (const route of routes) {
        expect((await call(info, route)).status).toBe(500);
        expect(lines.some((line) => line.includes(`/auto-rules/${route}`))).toBe(true);
      }
      expect(lines.join('\n')).not.toContain('SECRET');
    });

    test('the log of a 500 holds the code of the error', async () => {
      const lines: string[] = [];
      const fail = (): never => {
        throw Object.assign(new Error('SECRET rule text'), { code: 'EACCES' });
      };
      const info = await start({ ruleAdmin: { list: fail, change: fail, trust: fail }, log: (line) => { lines.push(line); } });
      expect((await call(info, 'list')).status).toBe(500);
      expect(lines.filter((line) => line.includes('/auto-rules/list'))).toEqual(['request failed: /auto-rules/list (EACCES)']);
      expect(lines.join('\n')).not.toContain('SECRET');
    });

    const untrustedNamed = (id: string): RuleScan['untrusted'] => [{ path: '/r/s1-repo/.claude/herd-auto.json', scope: 'project', hash: HASH, rules: [{ id, when: 'a plan' }] }];
    /** An open page whose list of untrusted files the service now holds, while the reader already gives a newer one. */
    async function stalePage(answer: AutoChangeAnswer): Promise<{ info: ServiceInfo; page: PageSocket }> {
      let current = untrustedNamed('old');
      const info = await start({ readRules: () => ({ rules: [], untrusted: current }), ruleAdmin: fakeAdmin(answer) });
      await hook(info, { session_id: 's1', cwd: '/r/s1-repo', hook_event_name: 'SessionStart' });
      const page = await pageFor(info, 's1');
      expect((await page.next(() => true)).untrusted).toEqual(untrustedNamed('old'));
      current = untrustedNamed('new');
      return { info, page };
    }

    test.each([
      ['a change', 'change', OK],
      ['a trust', 'trust', OK],
      ['a partial write', 'change', PARTIAL],
    ] as const)('after %s an open session page gets a fresh untrusted list', async (_name, route, answer) => {
      const { info, page } = await stalePage(answer);
      const before = page.messages.length;
      const res = await call(info, route);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(answer);
      // Well inside the time the service keeps a list.
      for (let i = 0; i < 100 && page.messages.length === before; i += 1) await new Promise((r) => setTimeout(r, 10));
      expect(page.messages.at(-1)?.untrusted).toEqual(untrustedNamed('new'));
    });

    test('after a list, or another refusal, the page gets no message', async () => {
      const { info, page } = await stalePage(STALE);
      const before = page.messages.length;
      for (const route of routes) expect((await call(info, route)).status).toBe(200);
      await new Promise((r) => setTimeout(r, 100));
      expect(page.messages.length).toBe(before);
    });

    test('with the engine off, list and change work on the rule files and /auto answers {}', async () => {
      const root = path.join(home, 'repo');
      mkdirSync(root);
      const userFile = path.join(home, 'user', 'auto.json');
      const quiet = (): void => undefined;
      const ruleAdmin = createRuleAdmin({ userFile, home, engineOn: false, gitRun, trust: createTrustStore(home, quiet), log: quiet });
      const info = await start({ ruleAdmin });
      const listed = await call(info, 'list', { cwd: root });
      expect(listed.status).toBe(200);
      expect(await listed.json()).toMatchObject({ engineOn: false });
      const changed = await call(info, 'change', { ...bodies.change, cwd: root, root: ruleAdmin.list(root)?.root });
      expect(changed.status).toBe(200);
      expect(await changed.json()).toMatchObject({ ok: true, view: { engineOn: false } });
      expect(readFileSync(userFile, 'utf8')).toContain('plan-gate');
      await hook(info, { session_id: 's1', cwd: root, hook_event_name: 'SessionStart' });
      await hook(info, { session_id: 's1', cwd: root, hook_event_name: 'UserPromptSubmit', prompt: 'write the plan' });
      expect(await (await post(info, '/auto', { session_id: 's1', cwd: root, hook_event_name: 'Stop', last_assistant_message: 'Shall I go on?' })).json()).toEqual({});
    });
  });

  test('a page ask-answer resolves the held ask; a second answer finds no ask', async () => {
    const info = await sessions('s1');
    const page = await pageFor(info, 's1');
    const held = post(info, '/ask', { sessionId: 's1', spec: { kind: 'approval', question: 'Ship it?' } });
    const open = await page.next((m) => m.ask !== null);
    const askId = open.ask?.id ?? '';
    page.send({ type: 'ask-answer', askId: 'wrong', answer: { kind: 'approval', decision: 'approve' } });
    page.send({ type: 'ask-answer', askId, answer: { kind: 'text', text: 'not this kind' } });
    page.send({ type: 'ask-answer', askId, answer: { kind: 'approval', decision: 'reject', reason: 'too big' } });
    const res = await held;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ answer: { kind: 'approval', decision: 'reject', reason: 'too big' } });
    await page.next((m) => m.ask === null, page.messages.indexOf(open) + 1);
    const again = post(info, '/ask', { sessionId: 's1', spec: { kind: 'approval', question: 'Again?' } });
    const reopened = await page.next((m) => m.ask !== null && m.ask.id !== askId);
    page.send({ type: 'ask-answer', askId, answer: { kind: 'approval', decision: 'approve' } });
    await new Promise((r) => setTimeout(r, 50));
    expect(page.messages.at(-1)?.ask?.id).toBe(reopened.ask?.id);
    await server?.stop();
    server = undefined;
    expect(await (await again).json()).toEqual({ error: 'herd unavailable' });
  });
  test('a typed answer to a choice ask comes back as other; a too long one leaves the ask open', async () => {
    const info = await sessions('s1');
    const page = await pageFor(info, 's1');
    const held = post(info, '/ask', { sessionId: 's1', spec: { kind: 'choice', question: 'What now?', options: ['Commit', 'Not yet'] } });
    const open = await page.next((m) => m.ask !== null);
    const askId = open.ask?.id ?? '';
    page.send({ type: 'ask-answer', askId, answer: { kind: 'choice', other: 'x'.repeat(4001) } });
    page.send({ type: 'ask-answer', askId, answer: { kind: 'choice', choice: 'commit and merge' } });
    page.send({ type: 'ask-answer', askId, answer: { kind: 'choice', other: 'commit and merge' } });
    const res = await held;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ answer: { kind: 'choice', other: 'commit and merge' } });
  });
  test('a page socket cannot ask for a claude.ai page, open Chrome or set the Chrome profile', async () => {
    writeProfiles(['Default', 'Work']);
    const info = await sessions('s1');
    await post(info, '/monitor', { sessionId: 's1', url: 'https://claude.ai/artifact/one' });
    const page = await pageFor(info, 's1');
    await page.next(() => true);
    page.send({ type: 'page-request' });
    page.send({ type: 'open-page', profile: 'Default' });
    page.send({ type: 'set-chrome-profile', profile: 'Default' });
    await hook(info, { session_id: 's1', cwd: '/r/s1-repo', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'pwd' } });
    await page.next((m) => m.session?.currentStep === 'Bash: pwd');
    expect(page.texts.every((t) => parsePageServerMessage(JSON.parse(t)) !== null)).toBe(true);
    // The page has no Chrome picker: its messages carry no Chrome profiles.
    expect(page.texts.filter((t) => t.includes('"chrome"'))).toEqual([]);
    expect(chromeRuns).toEqual([]);
    const snap = (await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json()) as { state: HerdState; chrome?: { defaultProfile?: string } };
    expect(snap.state.agents['s1']).not.toHaveProperty('pageRequestedAt');
    expect(snap.chrome?.defaultProfile).toBeUndefined();
  });

  test('a task added mid-session through tasks.mjs grows the band, page and sidebar counts', async () => {
    // The band is the mod's: this test records the /snapshot bodies it polls, and the mod's own test (monitor-band.test.tsx)
    // feeds them through the real mod poll loop into the real band. A changed snapshot shape fails here until rerecorded.
    const info = await sessions('s1');
    const script = path.join(import.meta.dirname, '../../../claude-plugins/herd/scripts/tasks.mjs');
    /** Runs the plugin's own tasks.mjs against this service, as Claude does. */
    const tasksMjs = (tasks: readonly object[]): Promise<{ code: number | null; stdout: string }> => new Promise((done) => {
      const child = spawn(process.execPath, [script, 's1', JSON.stringify(tasks)], { env: { ...process.env, HERD_HOME: home } });
      let stdout = '';
      child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
      child.on('close', (code) => { done({ code, stdout }); });
    });
    const total = (a: Agent | null | undefined): number => (a === null || a === undefined ? 0 : (sessionSummary(a, [], Date.now())?.total ?? 0));
    /** The band's input: the /snapshot body the mod polls, with times, days and the page ticket made stable. */
    const bandSnapshot = async (): Promise<string> => JSON.stringify(stableSnapshot(await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json()));
    const recorded: string[] = [];
    /** The sidebar: the view socket's state, read as the session card reads it. */
    const sidebarHas = (n: number): Promise<ServerMessage> => waitFor(info, 'view', (m) => (m.type === 'state' || m.type === 'snapshot') && total(stateOf(m).agents['s1']) === n).message;
    const page = await pageFor(info, 's1');
    const pageHas = (n: number): Promise<PageServerMessage> => page.next((m) => total(m.session) === n);

    const first = { id: '1', title: 'Write it', group: 'Plan', status: 'running' };
    expect(await tasksMjs([first])).toEqual({ code: 0, stdout: '' });
    await sidebarHas(1);
    await pageHas(1);
    recorded.push(await bandSnapshot());

    // Mid-session, Claude adds a task: every surface counts it.
    const seen = page.messages.length;
    expect(await tasksMjs([first, { id: '2', title: 'Test it', group: 'Plan', status: 'pending' }])).toEqual({ code: 0, stdout: '' });
    expect(total(stateOf(await sidebarHas(2)).agents['s1'])).toBe(2);
    expect((await page.next((m) => total(m.session) === 2, seen)).session?.taskList?.map((t) => t.id)).toEqual(['1', '2']);
    recorded.push(await bandSnapshot());
    const sessionOf = (text: string): Agent | null => {
      const body: unknown = JSON.parse(text);
      const agents = isRecord(body) && isRecord(body['state']) && isRecord(body['state']['agents']) ? body['state']['agents'] : {};
      return parseAgent(agents['s1']);
    };
    expect(recorded.map((b) => total(sessionOf(b)))).toEqual([1, 2]);
    const fixture = `// Recorded by packages/herd-service/src/server.test.ts ("a task added mid-session through tasks.mjs ...") from a real
// service after the plugin's tasks.mjs reported one task, then two. Times, days and the page ticket are made stable.
// Do not edit: rerun that test with HERD_RECORD=1 to write it again.
export const TASKS_MJS_SNAPSHOTS = [
${recorded.map((b) => `  ${JSON.stringify(b)},`).join('\n')}
] as const
`;
    if (process.env['HERD_RECORD'] === '1') writeFileSync(TASKS_FIXTURE, fixture);
    expect(readFileSync(TASKS_FIXTURE, 'utf8'), 'stale fixture: rerun with HERD_RECORD=1').toBe(fixture);
  });
});

describe('task guide (the /herd:monitor advice)', () => {
  const guideOf = async (info: ServiceInfo, id: string): Promise<true | undefined> => {
    const { message } = waitFor(info, 'view', hasAgent(id));
    return stateOf(await message).agents[id]?.taskGuide;
  };
  const begin = (info: ServiceInfo, id: string) => post(info, '/hook', { session_id: id, cwd: '/r/api', hook_event_name: 'SessionStart' });
  test('POST /task-guide: 401 without token, 400 without a session id, 204 otherwise', async () => {
    const info = await start();
    expect((await post(info, '/task-guide', { sessionId: 's1' }, 'wrong')).status).toBe(401);
    expect((await post(info, '/task-guide', {})).status).toBe(400);
    expect((await post(info, '/task-guide', { sessionId: '' })).status).toBe(400);
    expect((await post(info, '/task-guide', { sessionId: 's1' })).status).toBe(204);
  });
  test('the note can arrive before SessionStart: the session gets the guide when it shows up', async () => {
    const info = await start();
    await post(info, '/task-guide', { sessionId: 's1' });
    await begin(info, 's1');
    await begin(info, 's2');
    expect(await guideOf(info, 's1')).toBe(true);
    expect(await guideOf(info, 's2')).toBeUndefined();
  });
  test('a guide from the note survives a restart', async () => {
    const first = await start();
    await begin(first, 's1');
    await post(first, '/task-guide', { sessionId: 's1' });
    await server?.stop();
    server = undefined;
    const second = await start();
    await post(second, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'UserPromptSubmit', prompt: 'go on' });
    await begin(second, 's2');
    expect(await guideOf(second, 's1')).toBe(true);
    expect(await guideOf(second, 's2')).toBeUndefined();
  });
  test('a guide from typing /herd:monitor survives a restart', async () => {
    const first = await start();
    await post(first, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'UserPromptSubmit', prompt: '/herd:monitor' });
    expect(await guideOf(first, 's1')).toBe(true);
    await server?.stop();
    server = undefined;
    const second = await start();
    await post(second, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } });
    expect(await guideOf(second, 's1')).toBe(true);
  });
});

describe('claude.ai links across a restart', () => {
  const URL_ONE = 'https://claude.ai/artifact/one';
  const monitorOf = async (info: ServiceInfo, id: string): Promise<string | undefined> => {
    const { message } = waitFor(info, 'view', hasAgent(id));
    return stateOf(await message).agents[id]?.monitorUrl;
  };
  const begin = (info: ServiceInfo, id: string) => post(info, '/hook', { session_id: id, cwd: '/r/api', hook_event_name: 'SessionStart' });
  test('link saved and re-applied after restart', async () => {
    const first = await start();
    await begin(first, 's1');
    await post(first, '/monitor', { sessionId: 's1', url: URL_ONE });
    await server?.stop();
    server = undefined;
    const second = await start();
    await begin(second, 's1');
    await begin(second, 's2');
    expect(await monitorOf(second, 's1')).toBe(URL_ONE);
    expect(await monitorOf(second, 's2')).toBeUndefined();
  });
  test('an idle session (turn ended) keeps its link after a restart, and opens', async () => {
    writeProfiles(['Default', 'Work']);
    const first = await start();
    await begin(first, 's1');
    await post(first, '/monitor', { sessionId: 's1', url: URL_ONE });
    await post(first, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'Stop' });
    await server?.stop();
    server = undefined;
    const second = await start();
    const snap = await waitFor(second, 'view', (m) => m.type === 'snapshot').message;
    const idle = stateOf(snap).history.find((h) => h.id === 's1');
    expect(idle?.monitorUrl).toBe(URL_ONE);
    expect(stateOf(snap).agents['s1']).toBeUndefined();
    const result = await new Promise<ServerMessage>((done) => {
      const client = connect(second, 'status', (m) => {
        if (m.type === 'snapshot') client.openPage('s1', {});
        if (m.type === 'open-page-result') done(m);
      });
      clients.push(client);
    });
    expect(result).toEqual({ type: 'open-page-result', sessionId: 's1', ok: true });
    expect(chromeRuns).toEqual([['google-chrome', '--profile-directory=Default', URL_ONE]]);
    // Its next turn brings it back from history with the link.
    await post(second, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'UserPromptSubmit', prompt: 'go' });
    expect(await monitorOf(second, 's1')).toBe(URL_ONE);
  });
  test('an entry older than 30 days is not re-applied', async () => {
    const first = await start();
    await begin(first, 's1');
    await post(first, '/monitor', { sessionId: 's1', url: URL_ONE });
    await server?.stop();
    server = undefined;
    const second = await start({ now: () => Date.now() + 31 * 24 * 60 * 60 * 1000 });
    await begin(second, 's1');
    expect(await monitorOf(second, 's1')).toBeUndefined();
  });
  test('a newer links file is never overwritten', async () => {
    const file = path.join(home, 'monitor-links.json');
    const newer = JSON.stringify({ version: 99, links: {} });
    writeFileSync(file, newer);
    const info = await start();
    await begin(info, 's1');
    expect((await post(info, '/monitor', { sessionId: 's1', url: URL_ONE })).status).toBe(204);
    await server?.stop();
    server = undefined;
    expect(readFileSync(file, 'utf8')).toBe(newer);
  });
});

describe('branch commits on a step change', () => {
  const pre = (command: string) => ({ session_id: 's1', cwd: '/w', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
  const commitsOf = async (info: ServiceInfo): Promise<number | undefined> => {
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } });
    const body: unknown = await res.json();
    return isRecord(body) && isRecord(body['state']) && isRecord(body['state']['agents']) && isRecord(body['state']['agents']['s1']) && typeof body['state']['agents']['s1']['commits'] === 'number' ? body['state']['agents']['s1']['commits'] : undefined;
  };

  test('git runs once a minute at most, only on a step change, and the count lands on the agent', async () => {
    let clock = 1_000_000;
    const calls: string[] = [];
    const run = (args: readonly string[]): string | null => {
      calls.push(args[0] ?? '');
      return args[0] === 'rev-list' ? '7' : args[0] === 'symbolic-ref' ? 'origin/main' : null;
    };
    const info = await start({ now: () => clock, gitRun: run });
    await post(info, '/hook', { session_id: 's1', cwd: '/w', hook_event_name: 'SessionStart' });
    await post(info, '/hook', pre('ls'));
    expect(calls.filter((c) => c === 'rev-list')).toHaveLength(1);
    expect(await commitsOf(info)).toBe(7);
    clock += 30_000;
    await post(info, '/hook', pre('pwd'));
    expect(calls.filter((c) => c === 'rev-list')).toHaveLength(1);
    clock += 31_000;
    await post(info, '/hook', pre('echo'));
    expect(calls.filter((c) => c === 'rev-list')).toHaveLength(2);
    // No step change (same step again): no git call.
    clock += 120_000;
    await post(info, '/hook', pre('echo'));
    expect(calls.filter((c) => c === 'rev-list')).toHaveLength(2);
  });

  const historyCommits = async (info: ServiceInfo): Promise<number | undefined> => {
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } });
    const body: unknown = await res.json();
    if (!isRecord(body) || !isRecord(body['state']) || !Array.isArray(body['state']['history'])) return undefined;
    const entry: unknown = body['state']['history'].find((h: unknown) => isRecord(h) && h['id'] === 's1');
    return isRecord(entry) && typeof entry['commits'] === 'number' ? entry['commits'] : undefined;
  };

  test('a Stop refreshes the count past the throttle, so history carries the last commits', async () => {
    let clock = 1_000_000;
    let count = 7;
    const calls: string[] = [];
    const run = (args: readonly string[]): string | null => {
      calls.push(args[0] ?? '');
      return args[0] === 'rev-list' ? String(count) : args[0] === 'symbolic-ref' ? 'origin/main' : null;
    };
    const info = await start({ now: () => clock, gitRun: run });
    await post(info, '/hook', { session_id: 's1', cwd: '/w', hook_event_name: 'SessionStart' });
    await post(info, '/hook', pre('ls'));
    clock += 10_000;
    await post(info, '/hook', pre('git commit'));
    expect(calls.filter((c) => c === 'rev-list')).toHaveLength(1);
    count = 9;
    clock += 10_000;
    await post(info, '/hook', { session_id: 's1', cwd: '/w', hook_event_name: 'Stop' });
    expect(calls.filter((c) => c === 'rev-list')).toHaveLength(2);
    expect(await historyCommits(info)).toBe(9);
  });

  test('a Stop for an unknown session runs no git', async () => {
    const calls: string[] = [];
    const info = await start({ gitRun: (args) => (calls.push(args[0] ?? ''), null) });
    await post(info, '/hook', { session_id: 'nope', cwd: '/w', hook_event_name: 'Stop' });
    expect(calls.filter((c) => c === 'rev-list')).toHaveLength(0);
  });

  test('a git failure leaves commits unset', async () => {
    const info = await start({ gitRun: () => null });
    await post(info, '/hook', pre('ls'));
    expect(await commitsOf(info)).toBeUndefined();
  });
});

describe('hook reply', () => {
  const hook = (info: ServiceInfo, body: object, headers: Record<string, string>): Promise<Response> =>
    fetch(`http://127.0.0.1:${String(info.port)}/hook`, { method: 'POST', headers: { 'x-herd-token': info.token, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const prompt = { session_id: 's1', cwd: '/r/api', hook_event_name: 'UserPromptSubmit' };
  const tool = { session_id: 's1', cwd: '/r/api', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } };

  test('/hook answers 204 with and without the x-herd-accepts header', async () => {
    const info = await start();
    for (const headers of [{}, { 'x-herd-accepts': 'page-request' }]) {
      expect((await hook(info, { ...prompt, hook_event_name: 'SessionStart' }, headers)).status).toBe(204);
      expect((await hook(info, prompt, headers)).status).toBe(204);
      expect((await hook(info, tool, headers)).status).toBe(204);
    }
  });
});

describe('prompt summary', () => {
  const LONG = 'one\ntwo\nthree\nfour';
  type PromptEvent = Extract<HookEvent, { event: 'UserPromptSubmit' }>;
  const hookEvent = (sessionId: string, prompt: string, extra: { readonly agentId?: string } = {}): PromptEvent => ({ event: 'UserPromptSubmit', sessionId, cwd: '/r/api', prompt, ...extra });
  /** The first snapshot a new view client gets. */
  async function snapshot(info: ServiceInfo): Promise<HerdState> {
    const { message } = waitFor(info, 'view', (m) => m.type === 'snapshot');
    return stateOf(await message);
  }
  const taskOf = (s: HerdState, id: string): string | undefined => [...Object.values(s.agents), ...s.history].find((a) => a.id === id)?.task;
  const later = (ms = 60): Promise<void> => new Promise((done) => setTimeout(done, ms));
  /** A fake summarize whose calls resolve when the test says so. */
  function deferred(): { summarize: Summarize; prompts: string[]; settle: (i: number, value: string | Error) => void; fail: (i: number) => void } {
    const prompts: string[] = [];
    const waiting: { resolve: (v: string | Error) => void; reject: (e: Error) => void }[] = [];
    return {
      prompts,
      summarize: (prompt) => new Promise((resolve, reject) => {
        prompts.push(prompt);
        waiting.push({ resolve, reject });
      }),
      settle: (i, value) => { waiting[i]?.resolve(value); },
      fail: (i) => { waiting[i]?.reject(new Error('boom')); },
    };
  }

  test('a cut prompt is summarized once and the summary replaces the excerpt', async () => {
    const fake = deferred();
    const info = await start({ summarize: fake.summarize });
    server?.emit(hookEvent('s1', LONG));
    expect(fake.prompts).toEqual([LONG]);
    expect(taskOf(await snapshot(info), 's1')).toBe('one\ntwo\nthree\n...');
    fake.settle(0, 'Fix login bug');
    await later();
    expect(taskOf(await snapshot(info), 's1')).toBe('Fix login bug');
  });

  test('stopping the service aborts every running summary', async () => {
    const signals: AbortSignal[] = [];
    await start({ summarize: (_prompt, signal) => {
      if (signal !== undefined) signals.push(signal);
      return new Promise(() => undefined);
    } });
    server?.emit(hookEvent('s1', LONG));
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
    await server?.stop();
    server = undefined;
    expect(signals[0]?.aborted).toBe(true);
  });

  test('a short prompt is not summarized', async () => {
    const fake = deferred();
    await start({ summarize: fake.summarize });
    server?.emit(hookEvent('s1', 'fix it'));
    expect(fake.prompts).toEqual([]);
  });

  test('a subagent prompt is not summarized', async () => {
    const fake = deferred();
    await start({ summarize: fake.summarize });
    server?.emit(hookEvent('s1', 'go'));
    server?.emit(hookEvent('s1', LONG, { agentId: 'a1' }));
    expect(fake.prompts).toEqual([]);
  });

  test('an older summary never replaces a newer prompt', async () => {
    const fake = deferred();
    const info = await start({ summarize: fake.summarize });
    server?.emit(hookEvent('s1', LONG));
    server?.emit(hookEvent('s1', 'short second'));
    fake.settle(0, 'Old summary');
    await later();
    expect(taskOf(await snapshot(info), 's1')).toBe('short second');
  });

  test('an older summary never replaces the newer summary', async () => {
    const fake = deferred();
    const info = await start({ summarize: fake.summarize });
    server?.emit(hookEvent('s1', LONG));
    server?.emit(hookEvent('s1', `${LONG}\nfive`));
    fake.settle(1, 'New summary');
    await later();
    fake.settle(0, 'Old summary');
    await later();
    expect(taskOf(await snapshot(info), 's1')).toBe('New summary');
  });

  test('a session that ended before the summary came gets it in history', async () => {
    const fake = deferred();
    const info = await start({ summarize: fake.summarize });
    server?.emit(hookEvent('s1', LONG));
    server?.emit({ event: 'Stop', sessionId: 's1', cwd: '/r/api' });
    expect(taskOf(await snapshot(info), 's1')).toBe('one\ntwo\nthree\n...');
    fake.settle(0, 'Fix login bug');
    await later();
    const state = await snapshot(info);
    expect(state.agents['s1']).toBeUndefined();
    expect(taskOf(state, 's1')).toBe('Fix login bug');
  });

  test('an Error result keeps the excerpt', async () => {
    const fake = deferred();
    const info = await start({ summarize: fake.summarize });
    server?.emit(hookEvent('s1', LONG));
    fake.settle(0, new Error('no claude'));
    await later();
    expect(taskOf(await snapshot(info), 's1')).toBe('one\ntwo\nthree\n...');
  });

  test('a rejection keeps the excerpt and the service runs on', async () => {
    const fake = deferred();
    const info = await start({ summarize: fake.summarize });
    server?.emit(hookEvent('s1', LONG));
    fake.fail(0);
    await later();
    expect(taskOf(await snapshot(info), 's1')).toBe('one\ntwo\nthree\n...');
    server?.emit(hookEvent('s2', 'fix it'));
    expect(taskOf(await snapshot(info), 's2')).toBe('fix it');
  });

  test('a synchronous throw keeps the excerpt too', async () => {
    const info = await start({ summarize: () => { throw new Error('sync'); } });
    server?.emit(hookEvent('s1', LONG));
    await later();
    expect(taskOf(await snapshot(info), 's1')).toBe('one\ntwo\nthree\n...');
  });

  test('without summarize the excerpt stays', async () => {
    const info = await start();
    server?.emit(hookEvent('s1', LONG));
    await later();
    expect(taskOf(await snapshot(info), 's1')).toBe('one\ntwo\nthree\n...');
  });

  test('the helper folder never makes a card: not from a poll, not from a hook', async () => {
    polled = JSON.stringify([
      { pid: process.pid, cwd: '/h/helper', kind: 'interactive', startedAt: 1, sessionId: 'helper1', name: 'helper', status: 'busy' },
      { pid: process.pid, cwd: '/r/web', kind: 'interactive', startedAt: 1, sessionId: 'p1', name: 'web-1', status: 'busy' },
    ]);
    const info = await start({ helperCwd: '/h/helper' });
    await waitFor(info, 'view', hasAgent('p1')).message;
    server?.emit({ event: 'SessionStart', sessionId: 'helper2', cwd: '/h/helper' });
    await post(info, '/hook', { session_id: 'helper3', cwd: '/h/helper', hook_event_name: 'SessionStart' });
    const state = await snapshot(info);
    expect(Object.keys(state.agents)).toEqual(['p1']);
    expect(state.history).toEqual([]);
  });
});

describe('transcript tail', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(import.meta.dirname, '../.test-tmp-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const jobOf = (m: ServerMessage): Agent['shellJobs'] => ((m.type === 'snapshot' || m.type === 'state') ? m.state.agents['s1']?.shellJobs : undefined);

  test('a background job takes its id and end from the transcript', async () => {
    const transcript = path.join(dir, 's1.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant' })}\n`);
    const info = await start();
    await post(info, '/hook', { session_id: 's1', cwd: '/w', hook_event_name: 'PreToolUse', transcript_path: transcript, tool_use_id: 'toolu_1', tool_name: 'Bash', tool_input: { command: 'make verify', description: 'Verify', run_in_background: true } });
    const content = '<task-notification>\n<task-id>j1</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<status>completed</status>\n<summary>Background command "Verify" completed (exit code 2)</summary>\n</task-notification>';
    appendFileSync(transcript, `${JSON.stringify({ type: 'user', toolUseResult: { backgroundTaskId: 'j1' }, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1' }] } })}\n`);
    appendFileSync(transcript, `${JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content })}\n`);
    const { message } = waitFor(info, 'view', (m) => jobOf(m)?.[0]?.state === 'failed');
    expect(jobOf(await message)?.[0]).toMatchObject({ jobId: 'j1', state: 'failed', exitCode: 2 });
  });
});

describe('transcript rebuild', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(import.meta.dirname, '../.test-tmp-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const fixture = path.join(import.meta.dirname, 'fixtures', 'transcript-small.jsonl');
  const hook = (transcript: string, event = 'UserPromptSubmit'): object => ({ session_id: 's1', cwd: '/w', hook_event_name: event, transcript_path: transcript, prompt: 'go' });
  const rebuiltIn = (m: ServerMessage): boolean => (m.type === 'snapshot' || m.type === 'state') && m.state.agents['s1']?.taskList?.[0]?.subject !== undefined;
  const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
  const until = async (check: () => boolean): Promise<void> => {
    for (let i = 0; i < 200 && !check(); i += 1) await pause(20);
  };

  test('the first hook of a session Herd lacks rebuilds its picture from the transcript', async () => {
    const transcript = path.join(dir, 's1.jsonl');
    copyFileSync(fixture, transcript);
    const info = await start();
    await post(info, '/hook', hook(transcript));
    const state = stateOf(await waitFor(info, 'view', rebuiltIn).message);
    expect(state.agents['s1']?.taskList).toEqual([expect.objectContaining({ id: '1', subject: 'M6 · Docs', state: 'running' })]);
    expect(state.agents['s1']?.shellJobs).toEqual([expect.objectContaining({ jobId: 'bjob1', state: 'done', exitCode: 0, link: { taskId: '1', by: 'guess' } })]);
    expect(state.history.find((h) => h.id === 's1/aag1')).toMatchObject({ kind: 'subagent', description: 'Review', link: { taskId: '1', by: 'tag' } });
  });

  test('a missing transcript (a new session) is nothing to rebuild: no log, and it runs at most once per session', async () => {
    const logs: string[] = [];
    const info = await start({ log: (line) => logs.push(line) });
    const missing = path.join(dir, 'gone.jsonl');
    await post(info, '/hook', hook(missing, 'SessionStart'));
    await post(info, '/hook', hook(missing, 'PreToolUse'));
    await pause(100);
    expect(logs.filter((line) => line.includes('could not rebuild the task picture'))).toEqual([]);
    copyFileSync(fixture, missing);
    await post(info, '/hook', hook(missing));
    await pause(100);
    const state = stateOf(await waitFor(info, 'view', hasAgent('s1')).message);
    expect(state.agents['s1']?.taskList).toBeUndefined();
  });

  test('a transcript that cannot be read logs once', async () => {
    const logs: string[] = [];
    const info = await start({ log: (line) => logs.push(line) });
    // A folder is no regular file: the rebuild refuses it.
    await post(info, '/hook', hook(dir));
    await post(info, '/hook', hook(dir, 'PreToolUse'));
    const failures = (): number => logs.filter((line) => line.includes('could not rebuild the task picture')).length;
    await until(() => failures() > 0);
    await pause(100);
    expect(failures()).toBe(1);
  });
});

describe('turn-end question', () => {
  type StopEvent = Extract<HookEvent, { event: 'Stop' }>;
  const stop = (message?: string, extra: { readonly agentId?: string; readonly cwd?: string } = {}): StopEvent =>
    ({ event: 'Stop', sessionId: 's1', cwd: '/r/api', ...(message === undefined ? {} : { lastAssistantMessage: message }), ...extra });
  const begin = (): void => { server?.emit({ event: 'SessionStart', sessionId: 's1', cwd: '/r/api' }); };
  /** The first snapshot a new view client gets. */
  async function snapshot(info: ServiceInfo): Promise<HerdState> {
    const { message } = waitFor(info, 'view', (m) => m.type === 'snapshot');
    return stateOf(await message);
  }
  const later = (ms = 60): Promise<void> => new Promise((done) => setTimeout(done, ms));
  /** A clock that gives a later time on each call, so two events never share a stamp. */
  const stepping = (): (() => number) => {
    let t = Date.now();
    return () => (t += 1);
  };
  /** A fake judge whose calls end when the test says so. */
  function deferred(): { judge: JudgeTurnEnd; messages: string[]; settle: (i: number, verdict: string | null | Error) => void; fail: (i: number) => void } {
    const messages: string[] = [];
    const waiting: { resolve: (v: string | null | Error) => void; reject: (e: Error) => void }[] = [];
    return {
      messages,
      judge: (message) => new Promise((resolve, reject) => {
        messages.push(message);
        waiting.push({ resolve, reject });
      }),
      settle: (i, verdict) => { waiting[i]?.resolve(verdict); },
      fail: (i) => { waiting[i]?.reject(new Error('boom')); },
    };
  }
  async function restart(): Promise<void> {
    await server?.stop();
    server = undefined;
  }

  test('a Stop with a message is judged once, with that message', async () => {
    const fake = deferred();
    await start({ judgeTurnEnd: fake.judge, judgeDelayMs: 0 });
    begin();
    server?.emit(stop('Approve the spec?'));
    expect(fake.messages).toEqual(['Approve the spec?']);
    await later();
    expect(fake.messages).toEqual(['Approve the spec?']);
  });

  test('a waiting verdict shows the session as Needs you', async () => {
    const fake = deferred();
    const info = await start({ judgeTurnEnd: fake.judge, judgeDelayMs: 0 });
    begin();
    server?.emit(stop('Approve the spec?'));
    fake.settle(0, 'Approve the spec?');
    await later();
    const state = await snapshot(info);
    expect(state.agents['s1']?.question).toBe('Approve the spec?');
    expect(state.history.some((h) => h.id === 's1')).toBe(false);
  });

  test('a done verdict and an Error leave the session idle', async () => {
    for (const verdict of [null, new Error('boom')]) {
      const lines: string[] = [];
      const fake = deferred();
      const info = await start({ judgeTurnEnd: fake.judge, judgeDelayMs: 0, log: (line) => { lines.push(line); } });
      begin();
      server?.emit(stop('Approve the spec?'));
      fake.settle(0, verdict);
      await later();
      const state = await snapshot(info);
      expect(state.agents['s1']).toBeUndefined();
      expect(state.history[0]?.id).toBe('s1');
      if (verdict instanceof Error) expect(lines).toContain('turn-end check failed: boom');
      await restart();
    }
  });

  test('a rejected judge call is logged and does not crash', async () => {
    const lines: string[] = [];
    const fake = deferred();
    const info = await start({ judgeTurnEnd: fake.judge, judgeDelayMs: 0, log: (line) => { lines.push(line); } });
    begin();
    server?.emit(stop('Approve the spec?'));
    fake.fail(0);
    await later();
    expect(lines).toContain('turn-end check failed: boom');
    const state = await snapshot(info);
    expect(state.history[0]?.id).toBe('s1');
  });

  test('no log line holds the message text', async () => {
    const lines: string[] = [];
    const fake = deferred();
    await start({ judgeTurnEnd: fake.judge, judgeDelayMs: 0, log: (line) => { lines.push(line); } });
    begin();
    server?.emit(stop('Approve the spec?'));
    fake.settle(0, 'Approve the spec?');
    await later();
    server?.emit({ event: 'UserPromptSubmit', sessionId: 's1', cwd: '/r/api', prompt: 'yes' });
    server?.emit(stop('Approve the spec?'));
    fake.settle(1, new Error('boom'));
    await later();
    expect(fake.messages).toHaveLength(2);
    expect(lines.filter((line) => line.includes('Approve the spec?'))).toEqual([]);
  });

  test('these Stops are not judged', async () => {
    // No judge: the Stop is applied and nothing throws.
    const plain = await start({ judgeDelayMs: 0 });
    begin();
    server?.emit(stop('Approve the spec?'));
    expect((await snapshot(plain)).history[0]?.id).toBe('s1');
    await restart();

    const fake = deferred();
    const info = await start({ judgeTurnEnd: fake.judge, judgeDelayMs: 0, helperCwd: '/helper' });
    begin();
    server?.emit(stop('Approve the spec?', { agentId: 'a1' }));
    server?.emit(stop());
    begin();
    server?.emit(stop('   \n '));
    server?.emit({ event: 'SessionStart', sessionId: 'h1', cwd: '/helper' });
    server?.emit({ event: 'Stop', sessionId: 'h1', cwd: '/helper', lastAssistantMessage: 'Approve the spec?' });
    // A session with an open ask.
    begin();
    const held = fetch(`http://127.0.0.1:${String(info.port)}/ask`, { method: 'POST', headers: { 'x-herd-token': info.token }, body: JSON.stringify({ sessionId: 's1', spec: { kind: 'text', question: 'Name?' } }) });
    held.catch(() => undefined);
    for (let i = 0; i < 100 && (await snapshot(info)).agents['s1']?.ask === undefined; i += 1) await later(20);
    expect((await snapshot(info)).agents['s1']?.ask).toBeDefined();
    server?.emit(stop('Approve the spec?'));
    await later();
    expect(fake.messages).toEqual([]);
  });

  test('a verdict after a new prompt is dropped', async () => {
    const fake = deferred();
    const info = await start({ judgeTurnEnd: fake.judge, judgeDelayMs: 0 });
    begin();
    server?.emit(stop('Approve the spec?'));
    server?.emit({ event: 'UserPromptSubmit', sessionId: 's1', cwd: '/r/api', prompt: 'yes' });
    expect(fake.messages).toEqual(['Approve the spec?']);
    fake.settle(0, 'Q?');
    await later();
    expect((await snapshot(info)).agents['s1']?.question).toBeUndefined();
  });

  test('of two Stops in a row the second message is judged and the first verdict is dropped', async () => {
    const fake = deferred();
    const info = await start({ judgeTurnEnd: fake.judge, judgeDelayMs: 0, now: stepping() });
    begin();
    server?.emit(stop('The spec is written.'));
    server?.emit(stop('Do you approve the spec?'));
    expect(fake.messages).toEqual(['The spec is written.', 'Do you approve the spec?']);
    fake.settle(0, 'Old?');
    await later();
    const before = await snapshot(info);
    expect(before.agents['s1']).toBeUndefined();
    expect(before.history[0]?.id).toBe('s1');
    fake.settle(1, 'Do you approve the spec?');
    await later();
    expect((await snapshot(info)).agents['s1']?.question).toBe('Do you approve the spec?');
  });

  test('a raw Stop posted to /hook is judged', async () => {
    const fake = deferred();
    const info = await start({ judgeTurnEnd: fake.judge, judgeDelayMs: 0 });
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'Stop', last_assistant_message: 'Approve the spec?' });
    expect(fake.messages).toEqual(['Approve the spec?']);
  });

  test('a session that closes within the wait is not judged', async () => {
    const closed = deferred();
    await start({ judgeTurnEnd: closed.judge, judgeDelayMs: 50 });
    begin();
    server?.emit(stop('Approve the spec?'));
    server?.emit({ event: 'SessionEnd', sessionId: 's1', cwd: '/r/api' });
    await later(150);
    expect(closed.messages).toEqual([]);
    await restart();

    const open = deferred();
    await start({ judgeTurnEnd: open.judge, judgeDelayMs: 50 });
    begin();
    server?.emit(stop('Approve the spec?'));
    expect(open.messages).toEqual([]);
    await later(150);
    expect(open.messages).toEqual(['Approve the spec?']);
  });

  test('stopping the service aborts a running judge call', async () => {
    const signals: AbortSignal[] = [];
    await start({ judgeDelayMs: 0, judgeTurnEnd: (_message, signal) => {
      if (signal !== undefined) signals.push(signal);
      return new Promise(() => undefined);
    } });
    begin();
    server?.emit(stop('Approve the spec?'));
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
    await server?.stop();
    server = undefined;
    expect(signals[0]?.aborted).toBe(true);
  });

  test('stopping the service clears a waiting judge call', async () => {
    const fake = deferred();
    await start({ judgeTurnEnd: fake.judge, judgeDelayMs: 50 });
    begin();
    server?.emit(stop('Approve the spec?'));
    await restart();
    await later(150);
    expect(fake.messages).toEqual([]);
  });
});

describe('auto-continue (/auto)', () => {
  const rule: ScopedRule = { id: 'plan-gate', when: 'the plan is written and asks to go on', action: 'approve', enabled: true, scope: 'project' };
  const REASON = 'Herd auto-approved this by the rule "plan-gate" (project): the plan is written and asks to go on. Continue with the next step. Do not ask again for this approval.';
  const MESSAGE = 'The plan is written. Shall I go on?';
  const withRules = (rules: readonly ScopedRule[] = [rule]) => (): RuleScan => ({ rules, untrusted: [] });
  const later = (ms = 60): Promise<void> => new Promise((done) => setTimeout(done, ms));
  /** A fake auto judge whose calls end when the test says so. */
  function deferred(): { judge: JudgeAuto; messages: string[]; signals: (AbortSignal | undefined)[]; settle: (i: number, verdict: AutoVerdict | Error) => void } {
    const messages: string[] = [];
    const signals: (AbortSignal | undefined)[] = [];
    const waiting: ((v: AutoVerdict | Error) => void)[] = [];
    return {
      messages,
      signals,
      judge: (message, _rules, signal) => new Promise((resolve) => {
        messages.push(message);
        signals.push(signal);
        waiting.push(resolve);
      }),
      settle: (i, verdict) => { waiting[i]?.(verdict); },
    };
  }
  /** A turn-end judge that counts its calls and gives `verdict`. */
  function turnJudge(verdict: string | null = null): { judge: JudgeTurnEnd; calls: () => number } {
    let calls = 0;
    return { judge: () => { calls += 1; return Promise.resolve(verdict); }, calls: () => calls };
  }
  const stopBody = (extra: object = {}): object => ({ session_id: 's1', cwd: '/r/api', hook_event_name: 'Stop', last_assistant_message: MESSAGE, ...extra });
  /** A session this service run saw a prompt of: only such a session is auto-judged. */
  const begin = async (info: ServiceInfo): Promise<void> => {
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'UserPromptSubmit', prompt: 'write the plan' });
  };
  const shippedOf = async (info: ServiceInfo): Promise<number> => (await snapshot(info)).today.shipped;
  const auto = async (info: ServiceInfo, body: object = stopBody(), nonce = 'n0'): Promise<unknown> => (await post(info, '/auto', body, info.token, nonce)).json();
  async function snapshot(info: ServiceInfo): Promise<HerdState> {
    const body = (await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json()) as { state: HerdState };
    return body.state;
  }
  const logLines = (): string[] => (existsSync(path.join(home, 'auto-log.jsonl')) ? readFileSync(path.join(home, 'auto-log.jsonl'), 'utf8').trim().split('\n') : []);

  const decideRule: ScopedRule = { id: 'answer-gate', when: 'a question', how: 'say yes', action: 'decide', enabled: true, scope: 'user' };

  test('the auto judge gets only the approve rules', async () => {
    const given: (readonly ScopedRule[])[] = [];
    const judge: JudgeAuto = (_message, rules) => { given.push(rules); return Promise.resolve({ kind: 'done' }); };
    const info = await start({ judgeAuto: judge, readRules: withRules([decideRule, rule]), judgeDelayMs: 0 });
    await begin(info);
    expect(await auto(info)).toEqual({});
    expect(given).toEqual([[rule]]);
  });

  test('with only decide rules the auto judge is not called, and the turn-end judge runs', async () => {
    const fake = deferred();
    const turn = turnJudge();
    const info = await start({ judgeAuto: fake.judge, readRules: withRules([decideRule]), judgeTurnEnd: turn.judge, judgeDelayMs: 0 });
    await begin(info);
    expect(await auto(info)).toEqual({});
    await later();
    expect(fake.messages).toEqual([]);
    expect(turn.calls()).toBe(1);
  });

  test('no rules, or only untrusted ones: {} at once, no auto judge, the turn-end judge once', async () => {
    const scans: (() => RuleScan)[] = [withRules([]), () => ({ rules: [], untrusted: [{ path: '/r/api/.claude/herd-auto.json', scope: 'project', hash: 'c'.repeat(64), rules: [{ id: 'plan-gate', when: 'a plan' }] }] })];
    for (const readRules of scans) {
      const fake = deferred();
      const turn = turnJudge();
      const info = await start({ judgeAuto: fake.judge, readRules, judgeTurnEnd: turn.judge, judgeDelayMs: 0 });
      await begin(info);
      const shipped = await shippedOf(info);
      const t = Date.now();
      expect(await auto(info)).toEqual({});
      expect(Date.now() - t).toBeLessThan(1_000);
      expect(await shippedOf(info)).toBe(shipped + 1);
      expect(fake.messages).toEqual([]);
      expect(turn.calls()).toBe(1);
      await server?.stop();
      server = undefined;
    }
  });

  test('a match continues the session with a signed reason and one log line', async () => {
    const fake = deferred();
    const turn = turnJudge();
    const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeTurnEnd: turn.judge, judgeDelayMs: 0 });
    await begin(info);
    const shipped = (await snapshot(info)).today.shipped;
    const answer = auto(info);
    for (let i = 0; i < 100 && fake.messages.length === 0; i += 1) await later(10);
    expect(fake.messages).toEqual([MESSAGE]);
    fake.settle(0, { kind: 'match', ruleId: 'plan-gate', question: 'Go on?' });
    const sig = createHmac('sha256', info.answerKey).update(`n0:continue:${REASON}`).digest('hex');
    expect(await answer).toEqual({ decision: 'continue', ruleId: 'plan-gate', reason: REASON, sig });
    expect(signContinue(info.answerKey, 'n0', REASON)).toBe(sig);
    const state = await snapshot(info);
    expect(state.agents['s1']?.autoContinues).toMatchObject([{ ruleId: 'plan-gate', scope: 'project', question: 'Go on?', kind: 'chat', answer: 'Approved' }]);
    expect(state.agents['s1']?.endedAt).toBeUndefined();
    expect(state.today.shipped).toBe(shipped + 1);
    expect(logLines()).toHaveLength(1);
    expect(JSON.parse(logLines()[0] ?? '')).toMatchObject({ sessionId: 's1', root: '/r/api', ruleId: 'plan-gate', scope: 'project' });
    expect(turn.calls()).toBe(0);
  });

  test('waiting shows the question; done leaves the session idle; neither calls the turn-end judge', async () => {
    const fake = deferred();
    const turn = turnJudge();
    const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeTurnEnd: turn.judge, judgeDelayMs: 0 });
    await begin(info);
    const waiting = auto(info);
    for (let i = 0; i < 100 && fake.messages.length < 1; i += 1) await later(10);
    fake.settle(0, { kind: 'waiting', question: '' });
    expect(await waiting).toEqual({});
    expect((await snapshot(info)).agents['s1']?.question).toBe('Claude is waiting for you');
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'UserPromptSubmit', prompt: 'yes' });
    const shipped = (await snapshot(info)).today.shipped;
    const done = auto(info);
    for (let i = 0; i < 100 && fake.messages.length < 2; i += 1) await later(10);
    fake.settle(1, { kind: 'done' });
    expect(await done).toEqual({});
    const state = await snapshot(info);
    expect(state.agents['s1']).toBeUndefined();
    expect(state.history[0]?.id).toBe('s1');
    expect(state.today.shipped).toBe(shipped + 1);
    expect(turn.calls()).toBe(0);
    expect(logLines()).toEqual([]);
  });

  test('an Error answers {} and the turn-end judge runs once for that Stop', async () => {
    const fake = deferred();
    const turn = turnJudge('Approve the plan?');
    const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeTurnEnd: turn.judge, judgeDelayMs: 0 });
    await begin(info);
    const shipped = await shippedOf(info);
    const answer = auto(info);
    for (let i = 0; i < 100 && fake.messages.length === 0; i += 1) await later(10);
    expect(turn.calls()).toBe(0);
    fake.settle(0, new Error('timed out'));
    expect(await answer).toEqual({});
    expect(await shippedOf(info)).toBe(shipped + 1);
    await later();
    expect(turn.calls()).toBe(1);
    expect((await snapshot(info)).agents['s1']?.question).toBe('Approve the plan?');
  });

  test('these Stops answer {} without an auto judge call', async () => {
    const fake = deferred();
    const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeDelayMs: 0, helperCwd: '/helper' });
    await begin(info);
    expect(await auto(info, stopBody({ agent_id: 'a1', agent_type: 'Plan' }))).toEqual({});
    expect(await auto(info, stopBody({ last_assistant_message: '  \n ' }))).toEqual({});
    expect(await auto(info, { session_id: 'h1', cwd: '/helper', hook_event_name: 'Stop', last_assistant_message: MESSAGE })).toEqual({});
    await begin(info);
    const held = fetch(`http://127.0.0.1:${String(info.port)}/ask`, { method: 'POST', headers: { 'x-herd-token': info.token }, body: JSON.stringify({ sessionId: 's1', spec: { kind: 'text', question: 'Name?' } }) });
    held.catch(() => undefined);
    for (let i = 0; i < 100 && (await snapshot(info)).agents['s1']?.ask === undefined; i += 1) await later(20);
    expect(await auto(info)).toEqual({});
    expect(fake.messages).toEqual([]);
    await server?.stop();
    server = undefined;

    // No auto judge: the Stop is still applied.
    const plain = await start({ readRules: withRules(), judgeDelayMs: 0 });
    await begin(plain);
    expect(await auto(plain)).toEqual({});
    expect((await snapshot(plain)).history[0]?.id).toBe('s1');
  });

  test('a Stop without a nonce is applied but not judged', async () => {
    const fake = deferred();
    const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeDelayMs: 0 });
    await begin(info);
    const shipped = await shippedOf(info);
    expect(await auto(info, stopBody(), '')).toEqual({});
    expect(fake.messages).toEqual([]);
    expect(await shippedOf(info)).toBe(shipped + 1);
    expect((await snapshot(info)).history[0]?.id).toBe('s1');
  });

  test('after 5 auto-continues the next Stop is not judged; a prompt starts the count again', async () => {
    let calls = 0;
    const judge: JudgeAuto = () => { calls += 1; return Promise.resolve({ kind: 'match', ruleId: 'plan-gate', question: 'Go on?' }); };
    const turn = turnJudge();
    const info = await start({ judgeAuto: judge, readRules: withRules(), judgeTurnEnd: turn.judge, judgeDelayMs: 0 });
    await begin(info);
    for (let i = 0; i < 5; i += 1) expect(await auto(info)).toMatchObject({ decision: 'continue' });
    expect((await snapshot(info)).agents['s1']?.autoSincePrompt).toBe(5);
    const shipped = await shippedOf(info);
    expect(await auto(info)).toEqual({});
    expect(await shippedOf(info)).toBe(shipped + 1);
    expect(calls).toBe(5);
    expect(turn.calls()).toBe(1);
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'UserPromptSubmit', prompt: 'go' });
    expect(await auto(info)).toMatchObject({ decision: 'continue' });
    expect(calls).toBe(6);
  });

  test('a prompt while the judge runs drops a late match', async () => {
    const fake = deferred();
    const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeDelayMs: 0 });
    await begin(info);
    const answer = auto(info);
    for (let i = 0; i < 100 && fake.messages.length === 0; i += 1) await later(10);
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'UserPromptSubmit', prompt: 'stop there' });
    fake.settle(0, { kind: 'match', ruleId: 'plan-gate', question: 'Go on?' });
    expect(await answer).toEqual({});
    expect(logLines()).toEqual([]);
    expect((await snapshot(info)).agents['s1']?.autoContinues).toBeUndefined();
  });

  test('stopping the service answers {} and aborts the judge', async () => {
    const fake = deferred();
    const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeDelayMs: 0 });
    await begin(info);
    const answer = auto(info);
    for (let i = 0; i < 100 && fake.messages.length === 0; i += 1) await later(10);
    expect(fake.signals[0]?.aborted).toBe(false);
    await server?.stop();
    server = undefined;
    expect(await answer).toEqual({});
    expect(fake.signals[0]?.aborted).toBe(true);
  });

  test('no log line holds the message text', async () => {
    const lines: string[] = [];
    const fake = deferred();
    const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeDelayMs: 0, log: (line) => { lines.push(line); } });
    await begin(info);
    const answer = auto(info);
    for (let i = 0; i < 100 && fake.messages.length === 0; i += 1) await later(10);
    fake.settle(0, new Error('boom'));
    await answer;
    expect(lines.filter((line) => line.includes('Shall I go on'))).toEqual([]);
  });
  test('a hook that went away gets no continue: a match shows as Needs you, an Error runs the turn-end judge', async () => {
    for (const verdict of [{ kind: 'match', ruleId: 'plan-gate', question: 'Go on with the build?' }, new Error('timed out')] as const) {
      const fake = deferred();
      const turn = turnJudge('Approve the plan?');
      const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeTurnEnd: turn.judge, judgeDelayMs: 0 });
      await begin(info);
      const controller = new AbortController();
      const answer = fetch(`http://127.0.0.1:${String(info.port)}/auto`, { method: 'POST', headers: { 'x-herd-token': info.token, 'x-herd-nonce': 'n0' }, body: JSON.stringify(stopBody()), signal: controller.signal });
      answer.catch(() => undefined);
      for (let i = 0; i < 100 && fake.messages.length === 0; i += 1) await later(10);
      controller.abort();
      await later();
      fake.settle(0, verdict);
      await later();
      const state = await snapshot(info);
      expect(state.agents['s1']?.autoContinues).toBeUndefined();
      expect(logLines()).toEqual([]);
      if (verdict instanceof Error) {
        expect(turn.calls()).toBe(1);
        expect(state.agents['s1']?.question).toBe('Approve the plan?');
      } else {
        expect(turn.calls()).toBe(0);
        expect(state.agents['s1']?.question).toBe('Go on with the build?');
      }
      await server?.stop();
      server = undefined;
    }
  });

  test('a match the service cannot apply shows the question as Needs you', async () => {
    const fake = deferred();
    const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeDelayMs: 0 });
    await begin(info);
    const answer = auto(info);
    for (let i = 0; i < 100 && fake.messages.length === 0; i += 1) await later(10);
    // A rule id the service did not pass: the continue cannot apply.
    fake.settle(0, { kind: 'match', ruleId: 'other-rule', question: 'Go on?' });
    expect(await answer).toEqual({});
    const state = await snapshot(info);
    expect(state.agents['s1']?.question).toBe('Go on?');
    expect(state.agents['s1']?.autoContinues).toBeUndefined();
    expect(logLines()).toEqual([]);
  });

  test('a pending claim does not block the turn-end judge for a newer Stop', async () => {
    const fake = deferred();
    const turn = turnJudge();
    let rules: readonly ScopedRule[] = [rule];
    const info = await start({ judgeAuto: fake.judge, readRules: () => ({ rules, untrusted: [] }), judgeTurnEnd: turn.judge, judgeDelayMs: 0 });
    await begin(info);
    const first = auto(info);
    for (let i = 0; i < 100 && fake.messages.length === 0; i += 1) await later(10);
    await later(5);
    rules = [];
    expect(await auto(info)).toEqual({});
    expect(turn.calls()).toBe(1);
    fake.settle(0, { kind: 'match', ruleId: 'plan-gate', question: 'Go on?' });
    expect(await first).toEqual({});
  });

  test('a session with no prompt seen by this service run is not auto-judged', async () => {
    const fake = deferred();
    const turn = turnJudge();
    const info = await start({ judgeAuto: fake.judge, readRules: withRules(), judgeTurnEnd: turn.judge, judgeDelayMs: 0 });
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });
    const shipped = await shippedOf(info);
    expect(await auto(info)).toEqual({});
    expect(fake.messages).toEqual([]);
    expect(turn.calls()).toBe(1);
    expect(await shippedOf(info)).toBe(shipped + 1);
    await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'UserPromptSubmit', prompt: 'go' });
    const answer = auto(info);
    for (let i = 0; i < 100 && fake.messages.length === 0; i += 1) await later(10);
    expect(fake.messages).toEqual([MESSAGE]);
    fake.settle(0, { kind: 'done' });
    expect(await answer).toEqual({});
  });
});
