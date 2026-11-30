import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { loadStats, migrate, saveStats, STATS_VERSION } from './stats-store.js';

let home: string;
const logs: string[] = [];
const log = (line: string): void => { logs.push(line); };
const file = (): string => path.join(home, 'stats.json');

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'fleet-stats-'));
  logs.length = 0;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test('round trip with mode 0600', () => {
  saveStats(home, { '2026-11-29': { shipped: 2, failed: 1, agentMs: 5000, fastestMs: 1000 } });
  expect(statSync(file()).mode & 0o777).toBe(0o600);
  expect(loadStats(home, log)).toEqual({ days: { '2026-11-29': { shipped: 2, failed: 1, agentMs: 5000, fastestMs: 1000 } }, writable: true });
});

test('missing or empty file: empty stats', () => {
  expect(loadStats(home, log)).toEqual({ days: {}, writable: true });
  writeFileSync(file(), '');
  expect(loadStats(home, log)).toEqual({ days: {}, writable: true });
});

test('corrupt file: kept as .bad, empty stats, one log line', () => {
  writeFileSync(file(), '{ not json');
  expect(loadStats(home, log)).toEqual({ days: {}, writable: true });
  expect(readFileSync(`${file()}.bad`, 'utf8')).toBe('{ not json');
  expect(logs).toHaveLength(1);
});

test('malformed day entries are dropped', () => {
  writeFileSync(file(), JSON.stringify({ version: STATS_VERSION, days: { '2026-11-29': { shipped: 'x' }, '2026-11-28': { shipped: 1, failed: 0, agentMs: 0 } } }));
  expect(loadStats(home, log).days).toEqual({ '2026-11-28': { shipped: 1, failed: 0, agentMs: 0 } });
});

test('a newer version is read-only: never overwritten', () => {
  writeFileSync(file(), JSON.stringify({ version: STATS_VERSION + 1, days: {} }));
  expect(loadStats(home, log)).toEqual({ days: {}, writable: false });
  expect(existsSync(`${file()}.bad`)).toBe(false);
});

test('migrations run in order from the file version', () => {
  const seen: number[] = [];
  const migrations = [
    (d: Record<string, unknown>) => { seen.push(0); return { ...d, a: 1 }; },
    (d: Record<string, unknown>) => { seen.push(1); return { ...d, b: 2 }; },
  ];
  expect(migrate({ version: 0 }, migrations)).toEqual({ version: 2, a: 1, b: 2 });
  expect(migrate({ version: 1 }, migrations)).toEqual({ version: 2, b: 2 });
  expect(seen).toEqual([0, 1, 1]);
});

test('valid JSON of the wrong shape is kept as .bad', () => {
  writeFileSync(file(), '[]');
  expect(loadStats(home, log)).toEqual({ days: {}, writable: true });
  expect(readFileSync(`${file()}.bad`, 'utf8')).toBe('[]');
});

test('a file that cannot be read is never overwritten', () => {
  writeFileSync(file(), JSON.stringify({ version: STATS_VERSION, days: { '2026-11-28': { shipped: 1, failed: 0, agentMs: 0 } } }));
  chmodSync(file(), 0o000);
  try {
    expect(loadStats(home, log).writable).toBe(false);
  } finally {
    chmodSync(file(), 0o600);
  }
});

test('a failed .bad copy does not stop loading', () => {
  writeFileSync(file(), '{ not json');
  mkdirSync(`${file()}.bad`);
  expect(loadStats(home, log)).toEqual({ days: {}, writable: false });
});
