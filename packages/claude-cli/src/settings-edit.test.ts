import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setDeniedAgent, setEntry } from './settings-edit.js';

let root = '';
let file = '';

function put(text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const json = (): unknown => JSON.parse(readFileSync(file, 'utf8'));
const leftovers = (): string[] => readdirSync(dirname(file)).filter((n) => n.includes('.tmp-'));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ctx-edit-'));
  file = join(root, 'repo', '.claude', 'settings.json');
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('setEntry', () => {
  it('setEntry keeps unknown keys', () => {
    put(JSON.stringify({ model: 'opus', hooks: { Stop: [{ command: 'x' }] }, skillOverrides: { a: 'on' } }));
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off')).toBeUndefined();
    expect(json()).toEqual({ model: 'opus', hooks: { Stop: [{ command: 'x' }] }, skillOverrides: { a: 'on', pr: 'off' } });
  });

  it('writes 2-space JSON with a trailing newline', () => {
    put('{"a":1}');
    expect(setEntry(file, ['enabledPlugins', 'p@m'], true)).toBeUndefined();
    expect(readFileSync(file, 'utf8')).toBe('{\n  "a": 1,\n  "enabledPlugins": {\n    "p@m": true\n  }\n}\n');
    expect(leftovers()).toEqual([]);
  });

  it('setEntry removes a key with undefined', () => {
    put(JSON.stringify({ enabledPlugins: { 'p@m': false, 'q@m': true }, other: 1 }));
    expect(setEntry(file, ['enabledPlugins', 'p@m'], undefined)).toBeUndefined();
    expect(json()).toEqual({ enabledPlugins: { 'q@m': true }, other: 1 });
  });

  it('removing from a missing file creates nothing', () => {
    expect(setEntry(file, ['enabledPlugins', 'p@m'], undefined)).toBeUndefined();
    expect(existsSync(file)).toBe(false);
  });

  it('setEntry refuses invalid JSON and leaves the file byte-identical', () => {
    const text = '{ "model": "opus", // a comment\n }';
    put(text);
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off')).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe(text);
    expect(leftovers()).toEqual([]);
  });

  it('refuses a root that is not an object', () => {
    put('[1, 2]\n');
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off')).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe('[1, 2]\n');
  });

  it('refuses a path through a value that is not an object', () => {
    put('{"skillOverrides": "x"}');
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off')).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe('{"skillOverrides": "x"}');
  });

  it('treats __proto__ as a plain key', () => {
    put('{}');
    expect(setEntry(file, ['skillOverrides', '__proto__'], 'off')).toBeUndefined();
    expect(readFileSync(file, 'utf8')).toContain('"__proto__": "off"');
  });

  it('setEntry creates .claude/ when missing', () => {
    expect(existsSync(dirname(file))).toBe(false);
    expect(setEntry(file, ['skillOverrides', 'pr'], 'on')).toBeUndefined();
    expect(json()).toEqual({ skillOverrides: { pr: 'on' } });
  });

  it.skipIf(process.getuid?.() === 0)('setEntry returns an Error on a read-only file', () => {
    put('{"a":1}\n');
    chmodSync(file, 0o444);
    expect(setEntry(file, ['skillOverrides', 'pr'], 'on')).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe('{"a":1}\n');
    expect(leftovers()).toEqual([]);
  });
});

describe('setDeniedAgent', () => {
  it('setDeniedAgent adds and removes, keeps other deny rules', () => {
    put(JSON.stringify({ permissions: { allow: ['Read'], deny: ['Bash(rm:*)', 7], defaultMode: 'plan' }, model: 'x' }));
    expect(setDeniedAgent(file, 'reviewer', true)).toBeUndefined();
    expect(json()).toEqual({ permissions: { allow: ['Read'], deny: ['Bash(rm:*)', 7, 'Agent(reviewer)'], defaultMode: 'plan' }, model: 'x' });
    expect(setDeniedAgent(file, 'reviewer', true)).toBeUndefined();
    expect(json()).toEqual({ permissions: { allow: ['Read'], deny: ['Bash(rm:*)', 7, 'Agent(reviewer)'], defaultMode: 'plan' }, model: 'x' });
    expect(setDeniedAgent(file, 'reviewer', false)).toBeUndefined();
    expect(json()).toEqual({ permissions: { allow: ['Read'], deny: ['Bash(rm:*)', 7], defaultMode: 'plan' }, model: 'x' });
  });

  it('creates permissions.deny in a missing file', () => {
    expect(setDeniedAgent(file, 'reviewer', true)).toBeUndefined();
    expect(json()).toEqual({ permissions: { deny: ['Agent(reviewer)'] } });
  });

  it('refuses a deny that is not a list', () => {
    put('{"permissions":{"deny":"x"}}');
    expect(setDeniedAgent(file, 'reviewer', true)).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe('{"permissions":{"deny":"x"}}');
  });
});
