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
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 2, files: { [target]: hash } });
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

const recorded = (): unknown => JSON.parse(readFileSync(path.join(home, 'auto-trust.json'), 'utf8'));

test('trustAhead trusts bytes that are not on disk yet; its undo puts the old record back', () => {
  const store = createTrustStore(home, log);
  const missing = path.join(home, 'missing.json');
  const other = path.join(home, 'other.json');
  const old = current();
  writeFileSync(other, 'other');
  store.trust(target, old);
  store.trust(other, hashFile(Buffer.from('other')));
  const before = recorded();

  const undo = store.trustAhead([
    { path: target, hash: 'new-1' },
    { path: missing, hash: 'new-2' },
  ]);
  expect(store.isTrusted(target, 'new-1')).toBe(true);
  expect(store.isTrusted(target, old)).toBe(false);
  expect(store.isTrusted(missing, 'new-2')).toBe(true);
  expect(store.isTrusted(other, hashFile(Buffer.from('other')))).toBe(true);

  undo?.([target, missing]);
  expect(recorded()).toEqual(before);
});

test('the undo of trustAhead leaves the trust of the paths it is not given', () => {
  const store = createTrustStore(home, log);
  const other = path.join(home, 'other.json');
  const old = current();
  store.trust(target, old);
  const undo = store.trustAhead([
    { path: target, hash: 'new-1' },
    { path: other, hash: 'new-2' },
  ]);
  undo?.([target]);
  expect(store.isTrusted(target, old)).toBe(true);
  expect(store.isTrusted(other, 'new-2')).toBe(true);
});

test('trustAhead with a record that cannot be written gives null and trusts nothing', () => {
  // A record from a newer Herd is never written.
  const newer = JSON.stringify({ version: 99, files: {} });
  writeFileSync(path.join(home, 'auto-trust.json'), newer);
  const store = createTrustStore(home, log);
  expect(store.trustAhead([{ path: target, hash: 'new' }])).toBeNull();
  expect(readFileSync(path.join(home, 'auto-trust.json'), 'utf8')).toBe(newer);
});

test('trustAhead with a failed save gives null', () => {
  const store = createTrustStore(home, log);
  chmodSync(home, 0o500);
  try {
    expect(store.trustAhead([{ path: target, hash: 'new' }])).toBeNull();
  } finally {
    chmodSync(home, 0o700);
  }
  expect(store.isTrusted(target, 'new')).toBe(false);
});

test('an undo that cannot be saved throws', () => {
  const store = createTrustStore(home, log);
  const undo = store.trustAhead([{ path: target, hash: 'new' }]);
  chmodSync(home, 0o500);
  try {
    expect(() => undo?.([target])).toThrow('auto-trust.json');
  } finally {
    chmodSync(home, 0o700);
  }
});

test('trustAhead of no files saves nothing', () => {
  expect(createTrustStore(home, log).trustAhead([])).not.toBeNull();
  expect(() => statSync(path.join(home, 'auto-trust.json'))).toThrow();
});

test('a record of the older version trusts nothing, and a new yes is saved in the new version', () => {
  const lines: string[] = [];
  const other = path.join(home, 'other.json');
  writeFileSync(path.join(home, 'auto-trust.json'), JSON.stringify({ version: 1, files: { [target]: current(), [other]: 'x' }, extra: { keep: true } }));
  const store = createTrustStore(home, (line) => lines.push(line));
  expect(store.isTrusted(target, current())).toBe(false);
  expect(store.isTrusted(other, 'x')).toBe(false);
  expect(store.trust(target, current())).toBe(true);
  expect(store.isTrusted(target, current())).toBe(true);
  // Only the old yes goes: other data in the record stays.
  expect(recorded()).toEqual({ version: 2, files: { [target]: current() }, extra: { keep: true } });
  expect(lines).toEqual([]);
});
