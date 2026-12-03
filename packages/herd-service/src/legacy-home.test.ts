import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { migrateLegacyHome } from './legacy-home.js';

let root = '';
let home = '';
let legacy = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'herd-legacy-'));
  home = join(root, '.claude-herd');
  legacy = join(root, '.claude-fleet');
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function seedLegacy(): void {
  mkdirSync(join(legacy, 'agents'), { recursive: true });
  writeFileSync(join(legacy, 'stats.json'), '{"a":1}');
  writeFileSync(join(legacy, 'history.json'), '[]');
  writeFileSync(join(legacy, 'agents', 'x.json'), '{}');
}

test('moves the legacy folder when the new one is missing', () => {
  seedLegacy();
  expect(migrateLegacyHome(home, legacy, () => false)).toBe('moved');
  expect(readFileSync(join(home, 'stats.json'), 'utf8')).toBe('{"a":1}');
  expect(existsSync(join(home, 'agents', 'x.json'))).toBe(true);
  expect(existsSync(legacy)).toBe(false);
});

test('never merges: an existing new folder wins and the legacy one stays', () => {
  seedLegacy();
  mkdirSync(home, { recursive: true });
  expect(migrateLegacyHome(home, legacy, () => false)).toBe('exists');
  expect(existsSync(join(legacy, 'stats.json'))).toBe(true);
});

test('does nothing without a legacy folder', () => {
  expect(migrateLegacyHome(home, legacy, () => false)).toBe('no-legacy');
});

test('skips a folder whose service still runs, and moves it on a later start', () => {
  seedLegacy();
  writeFileSync(
    join(legacy, 'service.json'),
    JSON.stringify({ port: 1, token: 't', answerKey: 'k', pid: 4242, protocol: 1 }),
  );
  expect(migrateLegacyHome(home, legacy, (pid) => pid === 4242)).toBe('busy');
  expect(existsSync(home)).toBe(false);
  expect(migrateLegacyHome(home, legacy, () => false)).toBe('moved');
});
