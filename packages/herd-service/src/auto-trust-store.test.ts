import { chmodSync, mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createTrustStore, hashFile } from './auto-trust-store.js';

let home: string;
const log = (): void => undefined;
let target: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-trust-'));
  target = path.join(home, 'rules.json');
  writeFileSync(target, '{"version":1,"rules":[]}');
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const current = (): string => hashFile(readFileSync(target));

test('hashFile is SHA-256 hex', () => {
  expect(hashFile(Buffer.from('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('trust with a stale hash returns false and saves nothing', () => {
  const store = createTrustStore(home, log);
  expect(store.trust(target, 'deadbeef')).toBe(false);
  expect(store.isTrusted(target, 'deadbeef')).toBe(false);
  expect(() => statSync(path.join(home, 'auto-trust.json'))).toThrow();
});

test('trust with the current hash saves a 0600 file a new store sees', () => {
  const hash = current();
  expect(createTrustStore(home, log).trust(target, hash)).toBe(true);
  const file = path.join(home, 'auto-trust.json');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, files: { [target]: hash } });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  const other = createTrustStore(home, log);
  expect(other.isTrusted(target, hash)).toBe(true);
  expect(other.isTrusted(target, 'other')).toBe(false);
});

test('trust of a missing file returns false', () => {
  expect(createTrustStore(home, log).trust(path.join(home, 'nope.json'), 'x')).toBe(false);
});

test('a corrupt trust file is treated as empty', () => {
  writeFileSync(path.join(home, 'auto-trust.json'), '{nope');
  const store = createTrustStore(home, log);
  expect(store.isTrusted(target, current())).toBe(false);
  expect(store.trust(target, current())).toBe(true);
  expect(store.isTrusted(target, current())).toBe(true);
});

test('trust for one path does not trust another path with the same content', () => {
  const copy = path.join(home, 'copy.json');
  writeFileSync(copy, readFileSync(target));
  const store = createTrustStore(home, log);
  store.trust(target, current());
  expect(store.isTrusted(copy, current())).toBe(false);
});

test('a corrupt trust file logs once', () => {
  writeFileSync(path.join(home, 'auto-trust.json'), '{nope');
  const lines: string[] = [];
  const store = createTrustStore(home, (line) => lines.push(line));
  store.isTrusted(target, current());
  expect(lines).toHaveLength(1);
});

test('a failed save returns false, logs a fixed line and trusts nothing', () => {
  const lines: string[] = [];
  const store = createTrustStore(home, (line) => lines.push(line));
  const hash = current();
  chmodSync(home, 0o500);
  try {
    expect(() => store.trust(target, hash)).not.toThrow();
    expect(store.trust(target, hash)).toBe(false);
  } finally {
    chmodSync(home, 0o700);
  }
  expect(store.isTrusted(target, hash)).toBe(false);
  expect(lines).toContain('auto-trust.json could not be saved');
});
