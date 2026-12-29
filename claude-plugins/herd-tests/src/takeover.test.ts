import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { scriptEnv } from './script-env.js';

const TOKEN = 'a'.repeat(64);
const INPUT = JSON.stringify({ session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });

let home: string;
let fake: Server | undefined;
let shutdownTokens: (string | string[] | undefined)[] = [];
/** Set by a test whose script starts the real service while the fake still listens. */
let startedOne = false;

beforeEach(() => {
  shutdownTokens = [];
  home = mkdtempSync(path.join(tmpdir(), 'herd-takeover-'));
});

function isAlive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

/** The service file's port, token and pid, or null. */
function serviceFile(): { port: number; token: string; pid: number } | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path.join(home, 'service.json'), 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const port = 'port' in parsed ? parsed.port : undefined;
    const token = 'token' in parsed ? parsed.token : undefined;
    const pid = 'pid' in parsed ? parsed.pid : undefined;
    return typeof port === 'number' && typeof token === 'string' && typeof pid === 'number' ? { port, token, pid } : null;
  } catch {
    return null;
  }
}

afterEach(async () => {
  // A fake that stopped, or that is not Herd, leaves room for the service the script started.
  const replaced = startedOne || (fake !== undefined && !fake.listening);
  startedOne = false;
  fake?.closeAllConnections();
  fake?.close();
  fake = undefined;
  // Stop the real service the script started in this temp home, if any. Never one it did not start.
  const deadline = Date.now() + (replaced ? 3_000 : 0);
  let info = serviceFile();
  while ((info === null || info.pid === process.pid) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    info = serviceFile();
  }
  if (info !== null && info.pid !== process.pid) {
    await fetch(`http://127.0.0.1:${String(info.port)}/shutdown`, { method: 'POST', headers: { 'x-herd-token': info.token }, signal: AbortSignal.timeout(2_000) }).catch(() => undefined);
    // It writes files while it stops.
    while (isAlive(info.pid) && Date.now() < deadline + 3_000) await new Promise((r) => setTimeout(r, 20));
  }
  rmSync(home, { recursive: true, force: true });
}, 10_000);

interface FakeOptions {
  /** The `/health` body (default: a Herd answer at `version`). */
  readonly health?: string;
  /**
   * Never stops after `/shutdown`: it answers `/health` slowly through the plugin's 1 s stop wait,
   * then holds every request without an answer. The hook's waits all run to their limits.
   */
  readonly neverStops?: boolean;
  /** Delays only the first `/health` answer, past the plugin's 300 ms check, as on a loaded machine. */
  readonly firstHealthDelayMs?: number;
}

/** A fake service at `version`. It records each request and stops answering after `/shutdown`. */
async function fakeService(version: string, options: FakeOptions = {}): Promise<string[]> {
  const seen: string[] = [];
  let shutdownAt: number | undefined;
  let healthAnswers = 0;
  const server = createServer((req, res) => {
    seen.push(`${req.method ?? ''} ${req.url ?? ''}`);
    if (shutdownAt !== undefined && options.neverStops === true && Date.now() - shutdownAt > 1_000) return;
    if (req.method === 'POST' && req.url === '/shutdown') {
      shutdownTokens.push(req.headers['x-herd-token']);
      shutdownAt = Date.now();
      res.writeHead(204).end();
      if (options.neverStops === true) return;
      server.closeAllConnections();
      server.close();
      return;
    }
    if (req.url === '/health') {
      const answer = (): void => {
        res.writeHead(200, { 'content-type': 'application/json' }).end(options.health ?? JSON.stringify({ protocol: 5, pid: process.pid, version }));
      };
      const firstDelay = healthAnswers++ === 0 ? options.firstHealthDelayMs : undefined;
      // A slow old service: each answer comes just inside the plugin's waits.
      if (options.neverStops === true) setTimeout(answer, 150);
      else if (firstDelay !== undefined) setTimeout(() => { if (!res.destroyed) answer(); }, firstDelay);
      else answer();
      return;
    }
    res.writeHead(404).end();
  });
  fake = server;
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  writeFileSync(path.join(home, 'service.json'), JSON.stringify({ port: address.port, token: TOKEN, answerKey: 'b'.repeat(64), pid: process.pid, protocol: 5 }));
  return seen;
}

/** Resolves true when `service.json` names a process other than this one (the real service started). */
async function serviceStarted(): Promise<boolean> {
  const deadline = Date.now() + 3_000;
  for (;;) {
    const info = serviceFile();
    if (info !== null && info.pid !== process.pid) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Runs `session-note.mjs` from `pluginDir` (default: the real plugin). */
function run(pluginDir = path.join(import.meta.dirname, '..', '..', 'herd')): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(pluginDir, 'scripts', 'session-note.mjs')], { env: scriptEnv(home), stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('close', (code) => { resolve(code); });
    child.stdin.end(INPUT);
  });
}

describe('session-note.mjs version takeover', () => {
  test('an older service is asked to shut down', async () => {
    const seen = await fakeService('0.0.1');
    expect(await run()).toBe(0);
    expect(seen).toContain('POST /shutdown');
    // Only ever with the token from service.json.
    expect(shutdownTokens).toEqual([TOKEN]);
  }, 15_000);

  test('an older service whose first health answer is slow is still asked to shut down', async () => {
    const seen = await fakeService('0.0.1', { firstHealthDelayMs: 500 });
    expect(await run()).toBe(0);
    expect(seen).toContain('POST /shutdown');
    expect(seen).not.toContain('POST /task-guide');
  }, 15_000);

  test.each([
    ['a body that is not JSON', 'hello'],
    ['JSON without a numeric protocol', JSON.stringify({ ok: true, version: '0.0.1' })],
  ])('a program that is not Herd (%s) gets no shutdown, and a service starts', async (_name, health) => {
    startedOne = true;
    const seen = await fakeService('0.0.1', { health });
    expect(await run()).toBe(0);
    expect(seen).not.toContain('POST /shutdown');
    expect(await serviceStarted()).toBe(true);
  }, 15_000);

  test('an old service that never stops: the hook still ends within 4 s', async () => {
    // A copy of the plugin whose bundled service does nothing, so no real service answers.
    const plugin = mkdtempSync(path.join(tmpdir(), 'herd-takeover-plugin-'));
    try {
      const real = path.join(import.meta.dirname, '..', '..', 'herd');
      for (const dir of ['scripts', 'bin', '.claude-plugin']) mkdirSync(path.join(plugin, dir));
      for (const f of ['lib.mjs', 'session-note.mjs']) copyFileSync(path.join(real, 'scripts', f), path.join(plugin, 'scripts', f));
      copyFileSync(path.join(real, '.claude-plugin', 'plugin.json'), path.join(plugin, '.claude-plugin', 'plugin.json'));
      writeFileSync(path.join(plugin, 'bin', 'herd-service.cjs'), '');
      const seen = await fakeService('0.0.1', { neverStops: true });
      const started = Date.now();
      expect(await run(plugin)).toBe(0);
      // The hook timeout is 5 s: one 3 s deadline from the hook's start bounds every wait.
      expect(Date.now() - started).toBeLessThan(4_000);
      expect(seen).toContain('POST /shutdown');
    } finally {
      rmSync(plugin, { recursive: true, force: true });
    }
  }, 15_000);

  test('a newer service is left alone', async () => {
    const seen = await fakeService('99.0.0');
    expect(await run()).toBe(0);
    expect(seen).not.toContain('POST /shutdown');
  }, 15_000);
});
