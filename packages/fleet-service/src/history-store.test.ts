import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Agent } from '@fleet/model';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { HISTORY_VERSION, loadHistory, saveHistory } from './history-store.js';

let home: string;
const log = (): void => undefined;
const file = (): string => path.join(home, 'history.json');
const ended = (id: string): Agent => ({
  id, kind: 'session', sessionId: id, name: id, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
  startedAt: 1, endedAt: 2, lastStepAt: 2, toolCalls: 3, errors: 0, recentSteps: ['Bash: ls'], activity: [],
});

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'fleet-history-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test('round trip, newest first, mode 0600', () => {
  saveHistory(home, [ended('b'), ended('a')]);
  expect(statSync(file()).mode & 0o777).toBe(0o600);
  expect(loadHistory(home, log)).toEqual({ history: [ended('b'), ended('a')], writable: true });
});

test('at most 50 entries are kept', () => {
  saveHistory(home, Array.from({ length: 60 }, (_, i) => ended(`s${String(i)}`)));
  expect(loadHistory(home, log).history).toHaveLength(50);
});

test('corrupt file: .bad copy, empty; malformed entries dropped', () => {
  writeFileSync(file(), 'nope');
  expect(loadHistory(home, log)).toEqual({ history: [], writable: true });
  expect(readFileSync(`${file()}.bad`, 'utf8')).toBe('nope');
  writeFileSync(file(), JSON.stringify({ version: HISTORY_VERSION, history: [{ id: 'x' }, ended('ok')] }));
  expect(loadHistory(home, log).history.map((a) => a.id)).toEqual(['ok']);
});

test('a newer version is never overwritten', () => {
  writeFileSync(file(), JSON.stringify({ version: HISTORY_VERSION + 1, history: [] }));
  expect(loadHistory(home, log).writable).toBe(false);
});
