import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { logService, SERVICE_LOG_MAX } from './service-log.js';

let home: string;
beforeEach(() => { home = mkdtempSync(path.join(tmpdir(), 'herd-log-')); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });
const file = (): string => path.join(home, 'service.log');
const lines = (): unknown[] => readFileSync(file(), 'utf8').trim().split('\n').map((line): unknown => JSON.parse(line));

test('one line for each event, for the owner alone', () => {
  logService(home, { at: 5, pid: 7, event: 'start', reason: 'dead', from: 6 });
  logService(home, { at: 9, pid: 7, event: 'stop', reason: 'idle' });
  expect(lines()).toEqual([{ at: 5, pid: 7, event: 'start', reason: 'dead', from: 6 }, { at: 9, pid: 7, event: 'stop', reason: 'idle' }]);
  expect(statSync(file()).mode & 0o777).toBe(0o600);
});

test('keeps the newest lines when it is full', () => {
  writeFileSync(file(), `${JSON.stringify({ at: 0 })}\n`.repeat(SERVICE_LOG_MAX));
  logService(home, { at: 1, pid: 7, event: 'stop', reason: 'idle' });
  expect(lines()).toHaveLength(SERVICE_LOG_MAX);
  expect(lines().at(-1)).toMatchObject({ at: 1 });
  expect(statSync(file()).mode & 0o777).toBe(0o600);
});

test('a home that is gone is not made again, and nothing is thrown', () => {
  rmSync(home, { recursive: true });
  logService(home, { at: 1, pid: 7, event: 'stop', reason: 'idle' });
  expect(existsSync(home)).toBe(false);
});
