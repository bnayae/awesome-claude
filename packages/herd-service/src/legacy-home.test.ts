import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Exec } from '@herd/claude-cli';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { readServiceInfo, writeServiceInfo, type ServiceInfo } from './discovery.js';
import { askLegacyToStop, LEGACY_MARKER, migrateLegacyHome, prepareHome } from './legacy-home.js';
import { startServer } from './server.js';

let root = '';
let home = '';
let legacy = '';
let lines: string[] = [];
const log = (line: string): void => {
  lines.push(line);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'herd-legacy-'));
  home = join(root, '.claude-herd');
  legacy = join(root, '.claude-fleet');
  lines = [];
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const LEGACY_PID = 4242;
const HERD_PID = 5151;

function seedLegacy(withService = false): void {
  mkdirSync(join(legacy, 'agents'), { recursive: true });
  writeFileSync(join(legacy, 'stats.json'), '{"a":1}');
  writeFileSync(join(legacy, 'history.json'), '[]');
  writeFileSync(join(legacy, 'agents', 'x.json'), '{}');
  if (withService) writeServiceInfo(legacy, { port: 1, token: 't', answerKey: 'k', pid: LEGACY_PID, protocol: 1 });
}

/** The new home as a service started while the legacy one was busy leaves it. */
function seedPendingHome(withService = false): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, LEGACY_MARKER), '');
  writeFileSync(join(home, 'stats.json'), '{"since":1}');
  if (withService) writeServiceInfo(home, { port: 2, token: 't', answerKey: 'k', pid: HERD_PID, protocol: 4 });
}

const asides = (): string[] => readdirSync(root).filter((name) => name.startsWith('.claude-herd.pending-'));

describe('migrateLegacyHome', () => {
  test('moves the legacy folder when the new one is missing', () => {
    seedLegacy();
    expect(migrateLegacyHome(home, legacy, () => false)).toBe('moved');
    expect(readFileSync(join(home, 'stats.json'), 'utf8')).toBe('{"a":1}');
    expect(existsSync(join(home, 'agents', 'x.json'))).toBe(true);
    expect(existsSync(legacy)).toBe(false);
  });

  test('never merges: an existing new folder without the marker wins and the legacy one stays', () => {
    seedLegacy();
    mkdirSync(home, { recursive: true });
    expect(migrateLegacyHome(home, legacy, () => false)).toBe('exists');
    expect(existsSync(join(legacy, 'stats.json'))).toBe(true);
  });

  test('does nothing without a legacy folder', () => {
    expect(migrateLegacyHome(home, legacy, () => false)).toBe('no-legacy');
  });

  test('a busy legacy folder stays, and moves on a later start even though the new home exists by then', () => {
    seedLegacy(true);
    expect(migrateLegacyHome(home, legacy, (pid) => pid === LEGACY_PID)).toBe('legacy-busy');
    expect(existsSync(home)).toBe(false);
    // Real life: the service starts anyway and creates the home, with the marker (see prepareHome).
    seedPendingHome();
    expect(migrateLegacyHome(home, legacy, () => false, { now: () => 7, log })).toBe('moved');
    expect(readFileSync(join(home, 'stats.json'), 'utf8')).toBe('{"a":1}');
    expect(existsSync(legacy)).toBe(false);
    expect(readFileSync(join(root, '.claude-herd.pending-7', 'stats.json'), 'utf8')).toBe('{"since":1}');
    expect(lines.join('\n')).toContain('.claude-herd.pending-7');
  });

  test('with the marker, waits while a herd service owns the new home', () => {
    seedLegacy();
    seedPendingHome(true);
    expect(migrateLegacyHome(home, legacy, (pid) => pid === HERD_PID)).toBe('home-busy');
    expect(readFileSync(join(home, 'stats.json'), 'utf8')).toBe('{"since":1}');
    expect(existsSync(join(legacy, 'stats.json'))).toBe(true);
    expect(asides()).toEqual([]);
  });

  test('with the marker, waits while the legacy service runs', () => {
    seedLegacy(true);
    seedPendingHome();
    expect(migrateLegacyHome(home, legacy, (pid) => pid === LEGACY_PID)).toBe('legacy-busy');
    expect(readFileSync(join(home, 'stats.json'), 'utf8')).toBe('{"since":1}');
    expect(asides()).toEqual([]);
  });

  test('with the marker, a failed move puts the new home back', () => {
    seedLegacy();
    seedPendingHome();
    let calls = 0;
    const rename = (from: string, to: string): void => {
      calls += 1;
      if (calls === 2) throw new Error('EXDEV');
      renameSync(from, to);
    };
    expect(migrateLegacyHome(home, legacy, () => false, { now: () => 7, rename, log })).toBe('failed');
    expect(readFileSync(join(home, 'stats.json'), 'utf8')).toBe('{"since":1}');
    expect(existsSync(join(home, LEGACY_MARKER))).toBe(true);
    expect(readFileSync(join(legacy, 'stats.json'), 'utf8')).toBe('{"a":1}');
    expect(asides()).toEqual([]);
  });

  test('with the marker, when even the way back fails the set-aside folder is kept and named', () => {
    seedLegacy();
    seedPendingHome();
    let calls = 0;
    const rename = (from: string, to: string): void => {
      calls += 1;
      if (calls >= 2) throw new Error('EIO');
      renameSync(from, to);
    };
    expect(migrateLegacyHome(home, legacy, () => false, { now: () => 7, rename, log })).toBe('failed');
    expect(readFileSync(join(root, '.claude-herd.pending-7', 'stats.json'), 'utf8')).toBe('{"since":1}');
    expect(readFileSync(join(legacy, 'stats.json'), 'utf8')).toBe('{"a":1}');
    expect(lines.join('\n')).toContain('.claude-herd.pending-7');
  });
});

describe('prepareHome', () => {
  const never = (): Promise<void> => Promise.resolve();

  test('skips a home that is not the default one (tests and dev)', async () => {
    seedLegacy();
    const other = join(root, 'elsewhere');
    expect(await prepareHome({ home: other, defaultHome: home, legacy, alive: () => false, stopLegacy: never, log })).toBe('skipped');
    expect(existsSync(join(legacy, 'stats.json'))).toBe(true);
    expect(existsSync(other)).toBe(false);
  });

  test('runs for the default home even when given as HERD_HOME (the extension starts the service so)', async () => {
    seedLegacy();
    const asGiven = join(root, 'sub', '..', '.claude-herd') + '/';
    expect(await prepareHome({ home: asGiven, defaultHome: home, legacy, alive: () => false, stopLegacy: never, log })).toBe('moved');
    expect(readFileSync(join(home, 'stats.json'), 'utf8')).toBe('{"a":1}');
    expect(lines).toEqual(['data folder: moved from ~/.claude-fleet']);
  });

  test('asks a running legacy service to stop, then moves the folder', async () => {
    seedLegacy(true);
    let running = true;
    const asked: ServiceInfo[] = [];
    const stopLegacy = (info: ServiceInfo): Promise<void> => {
      asked.push(info);
      running = false;
      return Promise.resolve();
    };
    expect(await prepareHome({ home, defaultHome: home, legacy, alive: (pid) => running && pid === LEGACY_PID, stopLegacy, pollMs: 5, log })).toBe('moved');
    expect(asked.map((i) => i.pid)).toEqual([LEGACY_PID]);
    expect(readFileSync(join(home, 'stats.json'), 'utf8')).toBe('{"a":1}');
  });

  test('a legacy service that does not stop leaves a marker in the new home', async () => {
    seedLegacy(true);
    const alive = (pid: number): boolean => pid === LEGACY_PID;
    expect(await prepareHome({ home, defaultHome: home, legacy, alive, stopLegacy: never, waitMs: 30, pollMs: 5, log })).toBe('legacy-busy');
    expect(existsSync(join(home, LEGACY_MARKER))).toBe(true);
    expect(existsSync(join(legacy, 'stats.json'))).toBe(true);
    expect(lines).toEqual(['data folder: not moved yet from ~/.claude-fleet']);
  });

  test("main's order: busy, start, stop, later start after the legacy service is gone", async () => {
    seedLegacy(true);
    let legacyRunning = true;
    const alive = (pid: number): boolean => (pid === LEGACY_PID ? legacyRunning : pid === process.pid);
    const exec: Exec = () => Promise.resolve({ stdout: '[]' });
    const options = { home, defaultHome: home, legacy, alive, stopLegacy: never, waitMs: 30, pollMs: 5, now: () => 99, log };

    expect(await prepareHome(options)).toBe('legacy-busy');
    const first = await startServer({ home, exec, gitRun: () => null, pollMs: 60_000, idleStopMs: 60_000, permissionWaitMs: 1_000 });
    expect(existsSync(join(home, LEGACY_MARKER))).toBe(true);
    expect(readServiceInfo(home)?.pid).toBe(process.pid);
    // A second start while that service runs does not touch either folder.
    expect(await prepareHome(options)).toBe('home-busy');
    await first.stop();

    legacyRunning = false;
    expect(await prepareHome(options)).toBe('moved');
    const second = await startServer({ home, exec, gitRun: () => null, pollMs: 60_000, idleStopMs: 60_000, permissionWaitMs: 1_000 });
    await second.stop();
    expect(existsSync(join(home, 'agents', 'x.json'))).toBe(true);
    expect(existsSync(join(home, LEGACY_MARKER))).toBe(false);
    expect(existsSync(legacy)).toBe(false);
    expect(existsSync(join(root, '.claude-herd.pending-99', LEGACY_MARKER))).toBe(true);
    expect(lines).toEqual([
      'data folder: not moved yet from ~/.claude-fleet',
      'data folder: moved from ~/.claude-fleet',
      `data folder: earlier data kept in ${join(root, '.claude-herd.pending-99')}`,
    ]);
  });
});

describe('askLegacyToStop', () => {
  test('posts /shutdown to 127.0.0.1 with the legacy token header', async () => {
    const seen: { method: string | undefined; url: string | undefined; headers: IncomingHttpHeaders }[] = [];
    const server = createServer((req, res) => {
      seen.push({ method: req.method, url: req.url, headers: req.headers });
      res.writeHead(204).end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    await askLegacyToStop({ port: address.port, token: 'tok', answerKey: 'k', pid: 1, protocol: 1 });
    await new Promise<void>((done) => {
      server.close(() => {
        done();
      });
    });
    expect(seen.map((s) => [s.method, s.url, s.headers['x-fleet-token']])).toEqual([['POST', '/shutdown', 'tok']]);
  });

  test('ignores a service that does not answer', async () => {
    await expect(askLegacyToStop({ port: 1, token: 'tok', answerKey: 'k', pid: 1, protocol: 1 })).resolves.toBeUndefined();
  });
});
