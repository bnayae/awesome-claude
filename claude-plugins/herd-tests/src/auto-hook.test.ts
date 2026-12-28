import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { scriptEnv } from './script-env.js';

/** Each test spawns node: on a loaded machine that alone can take seconds. */
const SLOW = 30_000;
const scripts = path.join(import.meta.dirname, '..', '..', 'herd', 'scripts');
const ANSWER_KEY = 'b'.repeat(64);
const TOKEN = 'a'.repeat(64);
const REASON = 'Answered by the owner\'s Herd rule "plan-gate" (project), not typed by the owner: approved. The owner wrote this rule so that Herd answers such questions for them. This counts as the owner\'s answer to your question, so do not wait for another one. Go on with that one step. The owner can undo this later.';

let home: string;
let fake: Server | undefined;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-auto-'));
});
afterEach(async () => {
  if (fake !== undefined) {
    const server = fake;
    fake = undefined;
    server.closeAllConnections();
    await new Promise<void>((r) => { server.close(() => { r(); }); });
  }
  rmSync(home, { recursive: true, force: true });
});

interface Seen {
  readonly route: string;
  readonly nonce: string | undefined;
  /** Filled once the request body has arrived. */
  body: string;
}

type Answer = (req: IncomingMessage, res: ServerResponse, nonce: string) => void;

/** A fake service on a free port, written to `service.json` in the temp home. Records each request. */
async function fakeService(answer: Answer): Promise<Seen[]> {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    // Recorded on arrival: on a loaded machine the hook may give up before the body is read.
    const header = req.headers['x-herd-nonce'];
    const nonce = typeof header === 'string' ? header : undefined;
    const entry: Seen = { route: req.url ?? '', nonce, body: '' };
    seen.push(entry);
    let body = '';
    req.on('data', (d: Buffer) => { body += d.toString('utf8'); });
    req.on('end', () => {
      entry.body = body;
      answer(req, res, nonce ?? '');
    });
  });
  fake = server;
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  writeFileSync(path.join(home, 'service.json'), JSON.stringify({ port: address.port, token: TOKEN, answerKey: ANSWER_KEY, pid: process.pid, protocol: 5 }));
  return seen;
}

const sign = (key: string, nonce: string, reason: string): string => createHmac('sha256', key).update(`${nonce}:continue:${reason}`).digest('hex');

const json = (res: ServerResponse, status: number, body: object): void => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
};

function runAuto(input: object, env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; stdout: string; ms: number }> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(scripts, 'auto.mjs')], { env: scriptEnv(home, env) });
    let stdout = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
    child.on('close', (code) => { resolve({ code, stdout, ms: Date.now() - started }); });
    child.stdin.end(JSON.stringify(input));
  });
}

const stop = { session_id: 's1', cwd: '/r/api', hook_event_name: 'Stop', last_assistant_message: 'Shall I go on?' };

test('auto: a signed continue prints the block decision with the reason, exit 0', async () => {
  const seen = await fakeService((_req, res, nonce) => {
    json(res, 200, { decision: 'continue', ruleId: 'plan-gate', reason: REASON, sig: sign(ANSWER_KEY, nonce, REASON) });
  });
  const r = await runAuto(stop);
  expect(r.code).toBe(0);
  expect(r.stdout).toBe(JSON.stringify({ decision: 'block', reason: REASON }));
  expect(seen).toHaveLength(1);
  expect(seen[0]?.route).toBe('/auto');
  expect(seen[0]?.nonce).toMatch(/^[0-9a-f]{32}$/);
  expect(JSON.parse(seen[0]?.body ?? '')).toEqual(stop);
}, SLOW);

test.each([
  ['a signature made with the request token', (nonce: string) => ({ decision: 'continue', ruleId: 'plan-gate', reason: REASON, sig: sign(TOKEN, nonce, REASON) })],
  ['a signature for another reason', (nonce: string) => ({ decision: 'continue', ruleId: 'plan-gate', reason: REASON, sig: sign(ANSWER_KEY, nonce, 'Continue.') })],
  ['a signature for another nonce', () => ({ decision: 'continue', ruleId: 'plan-gate', reason: REASON, sig: sign(ANSWER_KEY, 'f'.repeat(32), REASON) })],
  ['a short signature', () => ({ decision: 'continue', ruleId: 'plan-gate', reason: REASON, sig: 'ab' })],
  ['no signature', () => ({ decision: 'continue', ruleId: 'plan-gate', reason: REASON })],
  ['a reason that is not a string', (nonce: string) => ({ decision: 'continue', ruleId: 'plan-gate', reason: 5, sig: sign(ANSWER_KEY, nonce, '5') })],
  ['another decision', (nonce: string) => ({ decision: 'block', ruleId: 'plan-gate', reason: REASON, sig: sign(ANSWER_KEY, nonce, REASON) })],
  ['an empty answer', () => ({})],
])('auto: %s prints nothing, exit 0', async (_name, body) => {
  await fakeService((_req, res, nonce) => { json(res, 200, body(nonce)); });
  expect(await runAuto(stop)).toMatchObject({ code: 0, stdout: '' });
}, SLOW);

test('auto: a 500 prints nothing and posts nothing else', async () => {
  const seen = await fakeService((_req, res) => { res.writeHead(500).end(); });
  expect(await runAuto(stop)).toMatchObject({ code: 0, stdout: '' });
  expect(seen.map((s) => s.route)).toEqual(['/auto']);
}, SLOW);

test('auto: an answer that is not JSON prints nothing', async () => {
  await fakeService((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }).end('not json'); });
  expect(await runAuto(stop)).toMatchObject({ code: 0, stdout: '' });
}, SLOW);

test('auto: a service that hangs past the wait limit prints nothing and the hook ends', async () => {
  const seen = await fakeService(() => {
    // Never answers.
  });
  const r = await runAuto(stop, { HERD_AUTO_WAIT_MS: '1500' });
  expect(r).toMatchObject({ code: 0, stdout: '' });
  // Loose bound: the machine may be loaded. Far below the 620 s default.
  expect(r.ms).toBeLessThan(15_000);
  // A timeout may already have applied the Stop: no fallback to /hook.
  expect(seen.map((s) => s.route)).not.toContain('/hook');
}, SLOW);

test.each(['abc', '0', '-5', 'Infinity'])('auto: HERD_AUTO_WAIT_MS=%s falls back to the default wait; the Stop still reaches the service', async (wait) => {
  const seen = await fakeService((_req, res, nonce) => {
    json(res, 200, { decision: 'continue', ruleId: 'plan-gate', reason: REASON, sig: sign(ANSWER_KEY, nonce, REASON) });
  });
  const r = await runAuto(stop, { HERD_AUTO_WAIT_MS: wait });
  expect(seen.map((s) => s.route)).toEqual(['/auto']);
  expect(r).toMatchObject({ code: 0, stdout: JSON.stringify({ decision: 'block', reason: REASON }) });
}, SLOW);

test('auto: no service file prints nothing, exit 0', async () => {
  expect(await runAuto(stop)).toMatchObject({ code: 0, stdout: '' });
}, SLOW);

test('auto: bad stdin prints nothing, exit 0', async () => {
  await fakeService((_req, res) => { json(res, 200, {}); });
  const child = spawn(process.execPath, [path.join(scripts, 'auto.mjs')], { env: scriptEnv(home) });
  let stdout = '';
  child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
  child.stdin.end('not json');
  const code = await new Promise<number | null>((resolve) => { child.on('close', resolve); });
  expect({ code, stdout }).toEqual({ code: 0, stdout: '' });
}, SLOW);

test('auto: a subagent Stop (agent_id) never goes to /auto; it is still reported to /hook; prints nothing', async () => {
  const seen = await fakeService((_req, res, nonce) => {
    json(res, 200, { decision: 'continue', ruleId: 'plan-gate', reason: REASON, sig: sign(ANSWER_KEY, nonce, REASON) });
  });
  const sub = { ...stop, agent_id: 'a1' };
  expect(await runAuto(sub)).toMatchObject({ code: 0, stdout: '' });
  expect(seen.map((s) => s.route)).toEqual(['/hook']);
  expect(JSON.parse(seen[0]?.body ?? '')).toEqual(sub);
}, SLOW);

test('auto: an older service (/auto is 404) gets the same body on /hook; prints nothing', async () => {
  const seen = await fakeService((req, res) => {
    if (req.url === '/auto') res.writeHead(404).end();
    else res.writeHead(204).end();
  });
  expect(await runAuto(stop)).toMatchObject({ code: 0, stdout: '' });
  expect(seen.map((s) => s.route)).toEqual(['/auto', '/hook']);
  expect(seen[1]?.body).toBe(seen[0]?.body);
}, SLOW);

test('hooks.json: Stop runs auto.mjs alone, with a 630 s timeout', () => {
  const hooks: unknown = JSON.parse(readFileSync(path.join(scripts, '..', 'hooks', 'hooks.json'), 'utf8'));
  expect(hooks).toMatchObject({
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/scripts/auto.mjs"', timeout: 630 }] }] },
  });
}, SLOW);
