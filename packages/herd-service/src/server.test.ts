import { createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Exec } from '@herd/claude-cli';
import { isRecord, type HerdState } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { connect, type HerdClient } from './client.js';
import { readServiceInfo, writeServiceInfo, type ServiceInfo } from './discovery.js';
import { parseServerMessage, PROTOCOL_VERSION, type ClientRole, type ServerMessage } from './protocol.js';
import { startServer, type RunningServer } from './server.js';

let home: string;
let server: RunningServer | undefined;
let clients: HerdClient[] = [];
let polled: string = '[]';
const exec: Exec = (_file, args) => (args[0] === 'agents' ? Promise.resolve({ stdout: polled }) : Promise.resolve({ stdout: '[]' }));
const gitRun = () => null;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-home-'));
  polled = '[]';
});
afterEach(async () => {
  for (const c of clients) c.close();
  clients = [];
  await server?.stop();
  server = undefined;
  rmSync(home, { recursive: true, force: true });
});

async function start(over: Partial<Parameters<typeof startServer>[0]> = {}): Promise<ServiceInfo> {
  server = await startServer({ home, exec, gitRun, pollMs: 20, idleStopMs: 60_000, permissionWaitMs: 2_000, ...over });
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

  test('health answers protocol and pid', async () => {
    const info = await start();
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/health`, { headers: { 'x-herd-token': info.token } });
    expect(await res.json()).toEqual({ protocol: 3, pid: process.pid });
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
    expect(Date.now() - t).toBeLessThan(100);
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
    let stopped = false;
    const info = await start({ idleStopMs: 50, onIdleStop: () => { stopped = true; } });
    await waitFor(info, 'view', (m) => m.type === 'snapshot').message;
    await new Promise((r) => setTimeout(r, 200));
    expect(stopped).toBe(false);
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
    const pushed = new Promise<ServerMessage>((resolve) => {
      clients.push(connect(info, 'view', (m) => { if (m.type === 'setup') resolve(m); }));
    });
    await new Promise((r) => setTimeout(r, 100));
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
    expect(isRecord(body) && body['protocol']).toBe(3);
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
    expect(isRecord(body) ? body['protocol'] : undefined).toBe(3);
    const days = isRecord(body) && isRecord(body['days']) ? Object.values(body['days']) : [];
    expect(days).toEqual([{ 'skill:superpowers:writing-plans': 2, 'mcp:plugin_postman_postman': 1 }]);
  });

  test('GET /usage needs the token', async () => {
    const info = await start();
    expect((await get(info, 'wrong')).status).toBe(401);
  });

  test('protocol stays 2', () => {
    expect(PROTOCOL_VERSION).toBe(3);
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

  test('the snapshot has a page URL per session', async () => {
    const info = await start1();
    const body = await snapshot(info);
    expect(body.pages?.['s1']).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/m\/s1\?t=[0-9a-f]{64}$/);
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
