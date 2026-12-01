import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { loadUsage, saveUsage, USAGE_VERSION } from './usage-store.js';

let home: string;
const logs: string[] = [];
const log = (line: string): void => { logs.push(line); };
const file = (): string => path.join(home, 'usage.json');

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'fleet-usage-'));
  logs.length = 0;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test('round trip with mode 0600', () => {
  saveUsage(home, { '2026-11-29': { 'skill:x': 2 } });
  expect(statSync(file()).mode & 0o777).toBe(0o600);
  expect(loadUsage(home, log)).toEqual({ days: { '2026-11-29': { 'skill:x': 2 } }, writable: true });
});

test('missing file: empty usage', () => {
  expect(loadUsage(home, log)).toEqual({ days: {}, writable: true });
});

test('corrupt file: kept as .bad, empty usage', () => {
  writeFileSync(file(), '{ not json');
  expect(loadUsage(home, log)).toEqual({ days: {}, writable: true });
  expect(readFileSync(`${file()}.bad`, 'utf8')).toBe('{ not json');
  expect(logs).toHaveLength(1);
});

test('usage.json newer version is never overwritten', () => {
  writeFileSync(file(), JSON.stringify({ version: USAGE_VERSION + 1, days: {} }));
  expect(loadUsage(home, log)).toEqual({ days: {}, writable: false });
  expect(existsSync(`${file()}.bad`)).toBe(false);
});

test('a file that cannot be read is never overwritten', () => {
  writeFileSync(file(), JSON.stringify({ version: USAGE_VERSION, days: { '2026-11-28': { a: 1 } } }));
  chmodSync(file(), 0o000);
  try {
    expect(loadUsage(home, log).writable).toBe(false);
  } finally {
    chmodSync(file(), 0o600);
  }
});

test('a failed .bad copy does not stop loading', () => {
  writeFileSync(file(), '{ not json');
  mkdirSync(`${file()}.bad`);
  expect(loadUsage(home, log)).toEqual({ days: {}, writable: false });
});
