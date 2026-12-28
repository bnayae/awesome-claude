import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { isAlive } from './alive.js';
import { readServiceInfo, writeServiceInfo } from './discovery.js';
import { proveChallenge } from './protocol.js';
import { startServer, type RunningServer } from './server.js';
import { ensureService } from './start.js';

let home: string;
let script: string;

// The page script, template and fonts come from esbuild.mjs; these tests do not serve them.
// The stub template still has the two inline blocks the service hashes at start.
const PAGE_STUBS: Readonly<Record<string, esbuild.OnLoadResult>> = {
  'session-page-bundle': { contents: '', loader: 'text' },
  'monitor-template': { contents: '<style></style><script></script>', loader: 'text' },
  'page-fonts': { contents: 'export default { css: "", files: {} };', loader: 'js' },
};
const pageStub: esbuild.Plugin = {
  name: 'page-stubs',
  setup(build) {
    build.onResolve({ filter: /^(session-page-bundle|monitor-template|page-fonts)$/ }, (args) => ({ path: args.path, namespace: 'page-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'page-stub' }, (args) => PAGE_STUBS[args.path] ?? null);
  },
};

beforeAll(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-start-'));
  script = path.join(home, 'herd-service.cjs');
  await esbuild.build({ entryPoints: [path.join(import.meta.dirname, 'main.ts')], outfile: script, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent', external: ['bufferutil', 'utf-8-validate'], plugins: [pageStub] });
}, 30_000);

/** No model call, no list of the real sessions, and an early end for a service that a test could not stop. */
const envFor = (dir: string): NodeJS.ProcessEnv => ({ ...process.env, HERD_HOME: dir, HERD_CLAUDE: 'false', HERD_SUMMARY: 'off', HERD_IDLE_STOP_MS: '5000' });

/** Stops the service that a test started in `dir`, and waits until its process is gone: it writes files while it stops. */
async function stopIn(dir: string): Promise<void> {
  const info = readServiceInfo(dir);
  if (info === null || info.pid === process.pid) return;
  await fetch(`http://127.0.0.1:${String(info.port)}/shutdown`, { method: 'POST', headers: { 'x-herd-token': info.token }, signal: AbortSignal.timeout(2_000) }).catch(() => undefined);
  const deadline = Date.now() + 5_000;
  while (isAlive(info.pid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
}

afterAll(async () => {
  await stopIn(home);
  rmSync(home, { recursive: true, force: true });
}, 10_000);

test('two parallel starts end with one service that both callers use', async () => {
  const env = envFor(home);
  const [a, b] = await Promise.all([ensureService(home, script, env), ensureService(home, script, env)]);
  expect(a.port).toBe(b.port);
  expect(a.pid).not.toBe(process.pid);
  await new Promise((r) => setTimeout(r, 600));
  const info = readServiceInfo(home);
  expect(info?.pid).toBe(a.pid);
  const health = await fetch(`http://127.0.0.1:${String(a.port)}/health`, { headers: { 'x-herd-token': a.token } });
  expect(health.status).toBe(200);
}, 20_000);

test('a service that stood still for 3.5 s keeps its place, and the new one leaves', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'herd-stall-'));
  try {
    const old = await ensureService(dir, script, envFor(dir), 10_000);
    process.kill(old.pid, 'SIGSTOP');
    const second = spawn(process.execPath, [script], { env: envFor(dir), stdio: 'ignore' });
    const left = new Promise((done) => second.on('close', done));
    await new Promise((r) => setTimeout(r, 3_500));
    process.kill(old.pid, 'SIGCONT');
    await left;
    expect(readServiceInfo(dir)?.pid).toBe(old.pid);
    expect(isAlive(old.pid)).toBe(true);
  } finally {
    await stopIn(dir);
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

describe('version takeover', () => {
  let other: string | undefined;
  let running: RunningServer | undefined;
  let fake: Server | undefined;

  afterEach(async () => {
    if (other !== undefined) {
      // Only a service this test spawned: the in-process one and the fake are stopped below.
      await stopIn(other);
      rmSync(other, { recursive: true, force: true });
    }
    await running?.stop();
    fake?.closeAllConnections();
    fake?.close();
    other = undefined;
    running = undefined;
    fake = undefined;
  });

  async function runningAt(pluginVersion: string): Promise<string> {
    const dir = mkdtempSync(path.join(tmpdir(), 'herd-takeover-'));
    other = dir;
    const exec = (): Promise<{ stdout: string }> => Promise.resolve({ stdout: '[]' });
    running = await startServer({ home: dir, exec, gitRun: () => null, pollMs: 60_000, idleStopMs: 60_000, permissionWaitMs: 1_000, pluginVersion });
    return dir;
  }

  test('an older running service is replaced', async () => {
    const dir = await runningAt('1.5.0');
    const info = await ensureService(dir, script, envFor(dir), 10_000, '1.6.0');
    expect(info.pid).not.toBe(process.pid);
    expect(readServiceInfo(dir)?.pid).toBe(info.pid);
  }, 20_000);

  test('a newer running service is kept', async () => {
    const dir = await runningAt('1.7.0');
    const info = await ensureService(dir, script, envFor(dir), 10_000, '1.6.0');
    expect(info.pid).toBe(process.pid);
    expect(readServiceInfo(dir)?.pid).toBe(process.pid);
  }, 20_000);

  test('a running service whose health has no version is replaced', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'herd-takeover-'));
    other = dir;
    const token = randomBytes(32).toString('hex');
    const answerKey = randomBytes(32).toString('hex');
    const shutdowns: string[] = [];
    const server = createServer((req, res) => {
      if (req.url === '/shutdown') {
        shutdowns.push(req.headers['x-herd-token'] === token ? 'ok' : 'bad token');
        res.writeHead(204).end();
        server.closeAllConnections();
        server.close();
        return;
      }
      const challenge = req.headers['x-herd-challenge'];
      // An older service: protocol and pid, but no version.
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ protocol: 5, pid: process.pid, ...(typeof challenge === 'string' ? { proof: proveChallenge(answerKey, challenge) } : {}) }));
    });
    fake = server;
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    writeServiceInfo(dir, { port: address.port, token, answerKey, pid: process.pid, protocol: 5 });
    const info = await ensureService(dir, script, envFor(dir), 10_000, '1.6.0');
    expect(shutdowns).toEqual(['ok']);
    expect(info.pid).not.toBe(process.pid);
    expect(readServiceInfo(dir)?.pid).toBe(info.pid);
  }, 20_000);

  // Under load a health answer can miss the 500 ms check. The older service is then not dead:
  // it answers on the next check and must still be replaced, not returned as the new one.
  test('an older service whose first health answer is slow is still replaced', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'herd-takeover-'));
    other = dir;
    const token = randomBytes(32).toString('hex');
    const answerKey = randomBytes(32).toString('hex');
    const shutdowns: string[] = [];
    let healthChecks = 0;
    const server = createServer((req, res) => {
      if (req.url === '/shutdown') {
        shutdowns.push(req.headers['x-herd-token'] === token ? 'ok' : 'bad token');
        res.writeHead(204).end();
        server.closeAllConnections();
        server.close();
        return;
      }
      const challenge = req.headers['x-herd-challenge'];
      const body = JSON.stringify({ protocol: 3, pid: process.pid, version: '1.5.0', ...(typeof challenge === 'string' ? { proof: proveChallenge(answerKey, challenge) } : {}) });
      const delayMs = healthChecks++ === 0 ? 800 : 0;
      setTimeout(() => {
        if (!res.destroyed) res.writeHead(200, { 'content-type': 'application/json' }).end(body);
      }, delayMs);
    });
    fake = server;
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    writeServiceInfo(dir, { port: address.port, token, answerKey, pid: process.pid, protocol: 3 });
    const info = await ensureService(dir, script, envFor(dir), 10_000, '1.6.0');
    expect(shutdowns).toEqual(['ok']);
    expect(info.pid).not.toBe(process.pid);
    expect(readServiceInfo(dir)?.pid).toBe(info.pid);
  }, 20_000);
});
