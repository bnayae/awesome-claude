import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connect, readServiceInfo, startServer, type HerdClient, type RunningServer } from '@herd/herd-service';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const scripts = path.join(import.meta.dirname, '..', '..', 'herd', 'scripts');
let home: string;
let server: RunningServer | undefined;
let client: HerdClient | undefined;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-plugin-'));
});
afterEach(async () => {
  client?.close();
  client = undefined;
  await server?.stop();
  server = undefined;
  rmSync(home, { recursive: true, force: true });
});

function runScript(name: string, input: object, env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; stdout: string; ms: number }> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(scripts, name)], { env: { ...process.env, HERD_HOME: home, ...env } });
    let stdout = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
    child.on('close', (code) => { resolve({ code, stdout, ms: Date.now() - started }); });
    child.stdin.end(JSON.stringify(input));
  });
}

const startTestServer = async (): Promise<RunningServer> =>
  startServer({ home, exec: () => Promise.resolve({ stdout: '[]' }), gitRun: () => null, pollMs: 1_000, idleStopMs: 60_000, permissionWaitMs: 2_000 });

const sessionStart = { session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' };
const permission = { session_id: 's1', cwd: '/r/api', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' } };

test('report: no service, exits 0 fast and prints nothing', async () => {
  // Not SessionStart: that one would start the real bundled service from bin/ (tested below with a fake).
  const r = await runScript('report.mjs', { ...sessionStart, hook_event_name: 'UserPromptSubmit' });
  expect(r).toMatchObject({ code: 0, stdout: '' });
  expect(r.ms).toBeLessThan(1_000);
});

test('report: a live service receives the event', async () => {
  server = await startTestServer();
  const info = readServiceInfo(home);
  if (info === null) throw new Error('no info');
  const r = await runScript('report.mjs', sessionStart);
  expect(r).toMatchObject({ code: 0, stdout: '' });
  const seen = await new Promise<boolean>((resolve) => {
    client = connect(info, 'mod', (m) => { if (m.type === 'snapshot') resolve(m.state.agents['s1'] !== undefined); });
  });
  expect(seen).toBe(true);
});

describe('report: a page request from Herd', () => {
  const INSTRUCTION = "The user asked for a claude.ai task page for this session. Make it with the herd monitor skill, section 'Only when asked: the claude.ai page', then run monitor-link.mjs.";
  const prompt = { session_id: 's1', cwd: '/r/api', hook_event_name: 'UserPromptSubmit', prompt: 'go on' };
  const tool = { session_id: 's1', cwd: '/r/api', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } };
  const requestPage = async (): Promise<void> => {
    server = await startTestServer();
    const info = readServiceInfo(home);
    if (info === null) throw new Error('no info');
    await runScript('report.mjs', sessionStart);
    await new Promise<void>((resolve) => {
      let asked = false;
      client = connect(info, 'mod', (m) => {
        if (m.type !== 'snapshot' && m.type !== 'state') return;
        if (m.state.agents['s1']?.pageRequestedAt !== undefined) resolve();
        else if (!asked) {
          asked = true;
          client?.requestPage('s1');
        }
      });
    });
  };

  test('nothing requested: prints nothing', async () => {
    server = await startTestServer();
    expect(await runScript('report.mjs', prompt)).toMatchObject({ code: 0, stdout: '' });
  });

  test('prints the instruction once on the next prompt, then nothing', async () => {
    await requestPage();
    const first = await runScript('report.mjs', prompt);
    expect(first.code).toBe(0);
    expect(JSON.parse(first.stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: INSTRUCTION } });
    expect(await runScript('report.mjs', prompt)).toMatchObject({ code: 0, stdout: '' });
    expect(await runScript('report.mjs', tool)).toMatchObject({ code: 0, stdout: '' });
  });

  test('a subagent tool call prints nothing and leaves it for the main session tool call', async () => {
    await requestPage();
    expect(await runScript('report.mjs', { ...tool, agent_id: 'a1', agent_type: 'Explore' })).toMatchObject({ code: 0, stdout: '' });
    const r = await runScript('report.mjs', tool);
    expect(JSON.parse(r.stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: INSTRUCTION } });
  });

  test('a Stop event prints nothing and keeps the request', async () => {
    await requestPage();
    expect(await runScript('report.mjs', { ...prompt, hook_event_name: 'Stop' })).toMatchObject({ code: 0, stdout: '' });
    expect(JSON.parse((await runScript('report.mjs', prompt)).stdout)).toMatchObject({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit' } });
  });
});

test('report: bad stdin still exits 0 silently', async () => {
  server = await startTestServer();
  const child = spawn(process.execPath, [path.join(scripts, 'report.mjs')], { env: { ...process.env, HERD_HOME: home } });
  child.stdin.end('not json');
  const code = await new Promise<number | null>((resolve) => { child.on('close', resolve); });
  expect(code).toBe(0);
});

test('permission: no service prints nothing and exits 0', async () => {
  expect(await runScript('permission.mjs', permission)).toMatchObject({ code: 0, stdout: '' });
});

test('permission: a view answer prints the hook decision', async () => {
  server = await startTestServer();
  const info = readServiceInfo(home);
  if (info === null) throw new Error('no info');
  let ready: () => void = () => undefined;
  const snapshot = new Promise<void>((r) => { ready = r; });
  const view = connect(info, 'view', (m) => {
    if (m.type === 'snapshot') ready();
    if (m.type === 'permission') view.answer(m.requestId, 'deny');
  });
  client = view;
  await snapshot;
  const r = await runScript('permission.mjs', permission);
  expect(r.code).toBe(0);
  expect(JSON.parse(r.stdout)).toEqual({
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'Denied from Herd' } },
  });
});

test('permission: an answer signed with the request token is ignored (fail closed)', async () => {
  // A squatter on the port sees the token the hook sends, so it can sign with it; that must not count.
  const fake = createServer((req, res) => {
    const token = String(req.headers['x-herd-token']);
    const nonce = String(req.headers['x-herd-nonce']);
    const sig = createHmac('sha256', token).update(`${nonce}:allow`).digest('hex');
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ behavior: 'allow', sig }));
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const address = fake.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  writeFileSync(path.join(home, 'service.json'), JSON.stringify({ port: address.port, token: 'a'.repeat(64), answerKey: 'b'.repeat(64), pid: process.pid, protocol: 1 }));
  try {
    expect(await runScript('permission.mjs', permission)).toMatchObject({ code: 0, stdout: '' });
  } finally {
    fake.close();
  }
});

describe('auto-start on SessionStart', () => {
  let plugin: string;
  beforeEach(() => {
    // A copy of the plugin with a fake service that only leaves a marker file.
    plugin = mkdtempSync(path.join(tmpdir(), 'herd-plugin-copy-'));
    mkdirSync(path.join(plugin, 'scripts'));
    mkdirSync(path.join(plugin, 'bin'));
    for (const f of ['lib.mjs', 'report.mjs']) copyFileSync(path.join(scripts, f), path.join(plugin, 'scripts', f));
    writeFileSync(path.join(plugin, 'bin', 'herd-service.cjs'), `require('node:fs').writeFileSync(require('node:path').join(process.env.HERD_HOME, 'started'), 'x');`);
  });
  afterEach(() => {
    rmSync(plugin, { recursive: true, force: true });
  });

  async function runCopy(input: object): Promise<void> {
    const child = spawn(process.execPath, [path.join(plugin, 'scripts', 'report.mjs')], { env: { ...process.env, HERD_HOME: home } });
    child.stdin.end(JSON.stringify(input));
    await new Promise((r) => { child.on('close', r); });
    await new Promise((r) => setTimeout(r, 300));
  }

  test('SessionStart with no service starts the bundled service', async () => {
    await runCopy(sessionStart);
    expect(existsSync(path.join(home, 'started'))).toBe(true);
  });

  test('another event whose title is SessionStart does not', async () => {
    await runCopy({ session_id: 's1', cwd: '/r', hook_event_name: 'UserPromptSubmit', session_title: 'SessionStart' });
    expect(existsSync(path.join(home, 'started'))).toBe(false);
  });
});
