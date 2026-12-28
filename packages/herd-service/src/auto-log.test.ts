import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { appendAutoLog, AUTO_LOG_MAX, readAutoLog } from './auto-log.js';

let home: string;
const file = (): string => path.join(home, 'auto-log.jsonl');
const entry = (i: number) => ({ at: i, sessionId: `s${String(i)}`, root: '/r/api', ruleId: 'plan-gate', scope: 'project' as const, kind: 'dialog' as const, event: 'answer' as const });

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-auto-log-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test('one JSON line per call, exactly the seven keys, mode 0600', () => {
  appendAutoLog(home, { ...entry(1), ...{ question: 'never saved' } });
  appendAutoLog(home, entry(2));
  const lines = readFileSync(file(), 'utf8').trim().split('\n');
  expect(lines).toHaveLength(2);
  expect(JSON.parse(lines[0] ?? '')).toEqual(entry(1));
  expect(Object.keys(JSON.parse(lines[1] ?? '') as object).sort()).toEqual(['at', 'event', 'kind', 'root', 'ruleId', 'scope', 'sessionId']);
  expect(statSync(file()).mode & 0o777).toBe(0o600);
});

// 1,001 file writes: slow file systems (or a scanner on writes) need more than the default 5 s.
test('1,001 calls keep the newest 1,000 lines', { timeout: 60_000 }, () => {
  expect(AUTO_LOG_MAX).toBe(1_000);
  for (let i = 0; i < 1_001; i += 1) appendAutoLog(home, entry(i));
  const lines = readFileSync(file(), 'utf8').trim().split('\n');
  expect(lines).toHaveLength(1_000);
  expect(JSON.parse(lines[0] ?? '')).toMatchObject({ at: 1 });
  expect(JSON.parse(lines.at(-1) ?? '')).toMatchObject({ at: 1_000 });
});

test('read gives the newest first, at most the limit', () => {
  for (let i = 0; i < 3; i += 1) appendAutoLog(home, entry(i));
  expect(readAutoLog(home, 2)).toEqual([entry(2), entry(1)]);
  expect(readAutoLog(home, 0)).toEqual([]);
});

test('read of a missing file gives nothing', () => {
  expect(readAutoLog(home, 10)).toEqual([]);
});

test('a line from before the kinds reads as an answer in the chat; an unknown kind or event is skipped', () => {
  const { kind: _kind, event: _event, ...old } = entry(1);
  appendFileSync(file(), `${JSON.stringify(old)}\n${JSON.stringify({ ...entry(2), kind: 'form' })}\n${JSON.stringify({ ...entry(3), event: 'other' })}\n`);
  appendAutoLog(home, { ...entry(4), event: 'undo' });
  expect(readAutoLog(home, 5)).toEqual([{ ...entry(4), event: 'undo' }, { ...old, kind: 'chat', event: 'answer' }]);
});

test('read skips a broken line', () => {
  appendAutoLog(home, entry(1));
  appendFileSync(file(), `{nope\nnull\n${JSON.stringify({ ...entry(2), scope: 'other' })}\n${JSON.stringify({ at: 3 })}\n`);
  appendAutoLog(home, entry(4));
  expect(readAutoLog(home, 2)).toEqual([entry(4), entry(1)]);
});
