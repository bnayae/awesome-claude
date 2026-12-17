import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { loadTaskGuides, saveTaskGuides, TASK_GUIDE_MAX_AGE_MS, TASK_GUIDES_VERSION } from './task-guides-store.js';

let home: string;
const log = (): void => undefined;
const NOW = 2_000_000_000_000;
const file = (): string => path.join(home, 'task-guides.json');

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-guides-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test('guides saved and loaded back', () => {
  expect(loadTaskGuides(home, NOW, log)).toEqual({ guides: {}, writable: true });
  saveTaskGuides(home, { s1: NOW - 1000 });
  expect(loadTaskGuides(home, NOW, log)).toEqual({ guides: { s1: NOW - 1000 }, writable: true });
});

test('entries older than the limit, and entries of the wrong shape, are dropped', () => {
  writeFileSync(file(), JSON.stringify({ version: 1, guides: { old: NOW - TASK_GUIDE_MAX_AGE_MS - 1, edge: NOW - TASK_GUIDE_MAX_AGE_MS, text: 'nope', obj: {} } }));
  expect(Object.keys(loadTaskGuides(home, NOW, log).guides)).toEqual(['edge']);
});

test('a bad file is ignored and kept as .bad', () => {
  writeFileSync(file(), '{not json');
  expect(loadTaskGuides(home, NOW, log)).toEqual({ guides: {}, writable: true });
  expect(readFileSync(`${file()}.bad`, 'utf8')).toBe('{not json');
});

test('a newer file is not read and not writable', () => {
  writeFileSync(file(), JSON.stringify({ version: TASK_GUIDES_VERSION + 1, guides: { s1: NOW } }));
  expect(loadTaskGuides(home, NOW, log)).toEqual({ guides: {}, writable: false });
});
