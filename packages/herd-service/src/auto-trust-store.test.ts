import { mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createTrustStore, hashFile } from './auto-trust-store.js';

let home: string;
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
  const store = createTrustStore(home);
  expect(store.trust(target, 'deadbeef')).toBe(false);
  expect(store.isTrusted(target, 'deadbeef')).toBe(false);
  expect(() => statSync(path.join(home, 'auto-trust.json'))).toThrow();
});

test('trust with the current hash saves a 0600 file a new store sees', () => {
  const hash = current();
  expect(createTrustStore(home).trust(target, hash)).toBe(true);
  const file = path.join(home, 'auto-trust.json');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, files: { [target]: hash } });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  const other = createTrustStore(home);
  expect(other.isTrusted(target, hash)).toBe(true);
  expect(other.isTrusted(target, 'other')).toBe(false);
});

test('trust of a missing file returns false', () => {
  expect(createTrustStore(home).trust(path.join(home, 'nope.json'), 'x')).toBe(false);
});

test('a corrupt trust file is treated as empty', () => {
  writeFileSync(path.join(home, 'auto-trust.json'), '{nope');
  const store = createTrustStore(home);
  expect(store.isTrusted(target, current())).toBe(false);
  expect(store.trust(target, current())).toBe(true);
  expect(store.isTrusted(target, current())).toBe(true);
});
