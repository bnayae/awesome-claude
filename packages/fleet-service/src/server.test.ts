import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Exec } from '@fleet/claude-cli';
import type { FleetState } from '@fleet/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { connect, type FleetClient } from './client.js';
import { readServiceInfo, type ServiceInfo } from './discovery.js';
import type { ClientRole, ServerMessage } from './protocol.js';
import { startServer, type RunningServer } from './server.js';

let home: string;
let server: RunningServer | undefined;
let clients: FleetClient[] = [];
let polled: string = '[]';
const exec: Exec = (_file, args) => (args[0] === 'agents' ? Promise.resolve({ stdout: polled }) : Promise.resolve({ stdout: '[]' }));
const gitRun = () => null;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'fleet-home-'));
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
  return fetch(`http://127.0.0.1:${String(info.port)}${route}`, { method: 'POST', headers: { 'x-fleet-token': token, 'x-fleet-nonce': nonce, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

/** Connects and resolves with the first message that matches. */
function waitFor(info: ServiceInfo, role: ClientRole, match: (m: ServerMessage) => boolean): { client: FleetClient; message: Promise<ServerMessage> } {
  let resolve: (m: ServerMessage) => void = () => undefined;
  const message = new Promise<ServerMessage>((r) => { resolve = r; });
  const client = connect(info, role, (m) => { if (match(m)) resolve(m); });
  clients.push(client);
  return { client, message };
}

const hasAgent = (id: string) => (m: ServerMessage): boolean => (m.type === 'snapshot' || m.type === 'state') && stateOf(m).agents[id] !== undefined;
function stateOf(m: ServerMessage): FleetState {
  if (m.type === 'snapshot' || m.type === 'state') return m.state;
  throw new Error(`no state in ${m.type}`);
}

describe('fleet service', () => {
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
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/health`, { headers: { 'x-fleet-token': info.token } });
    expect(await res.json()).toEqual({ protocol: 1, pid: process.pid });
  });

  test('a hook event reaches a client snapshot', async () => {
    const info = await start();
    expect((await post(info, '/hook', { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' })).status).toBe(204);
    const { message } = waitFor(info, 'view', hasAgent('s1'));
    expect(stateOf(await message).agents['s1']?.name).toBe('api');
  });

  test('unparsable hook input still answers 204', async () => {
    const info = await start();
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/hook`, { method: 'POST', headers: { 'x-fleet-token': info.token }, body: 'nope' });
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
    expect(m.type === 'snapshot' ? m.setup : null).toEqual({ extension: 'ready', reporter: 'missing', mod: 'missing' });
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
