import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isExactRuleName } from './rule-name.js';
import { setDeniedAgent, setDeniedSkill, setEntry, setSkillOverride, tmpPathFor, writeFileAtomic } from './settings-edit.js';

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
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off', null)).toBeUndefined();
    expect(json()).toEqual({ model: 'opus', hooks: { Stop: [{ command: 'x' }] }, skillOverrides: { a: 'on', pr: 'off' } });
  });

  it('writes 2-space JSON with a trailing newline', () => {
    put('{"a":1}');
    expect(setEntry(file, ['enabledPlugins', 'p@m'], true, null)).toBeUndefined();
    expect(readFileSync(file, 'utf8')).toBe('{\n  "a": 1,\n  "enabledPlugins": {\n    "p@m": true\n  }\n}\n');
    expect(leftovers()).toEqual([]);
  });

  it('setEntry removes a key with undefined', () => {
    put(JSON.stringify({ enabledPlugins: { 'p@m': false, 'q@m': true }, other: 1 }));
    expect(setEntry(file, ['enabledPlugins', 'p@m'], undefined, null)).toBeUndefined();
    expect(json()).toEqual({ enabledPlugins: { 'q@m': true }, other: 1 });
  });

  it('removing from a missing file creates nothing', () => {
    expect(setEntry(file, ['enabledPlugins', 'p@m'], undefined, null)).toBeUndefined();
    expect(existsSync(file)).toBe(false);
  });

  it('setEntry refuses invalid JSON and leaves the file byte-identical', () => {
    const text = '{ "model": "opus", // a comment\n }';
    put(text);
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off', null)).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe(text);
    expect(leftovers()).toEqual([]);
  });

  it('refuses a root that is not an object', () => {
    put('[1, 2]\n');
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off', null)).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe('[1, 2]\n');
  });

  it('refuses a path through a value that is not an object', () => {
    put('{"skillOverrides": "x"}');
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off', null)).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe('{"skillOverrides": "x"}');
  });

  it('treats __proto__ as a plain key', () => {
    put('{}');
    expect(setEntry(file, ['skillOverrides', '__proto__'], 'off', null)).toBeUndefined();
    expect(readFileSync(file, 'utf8')).toContain('"__proto__": "off"');
  });

  it('setEntry creates .claude/ when missing', () => {
    expect(existsSync(dirname(file))).toBe(false);
    expect(setEntry(file, ['skillOverrides', 'pr'], 'on', null)).toBeUndefined();
    expect(json()).toEqual({ skillOverrides: { pr: 'on' } });
  });

  it.skipIf(process.getuid?.() === 0)('setEntry returns an Error on a read-only file', () => {
    put('{"a":1}\n');
    chmodSync(file, 0o444);
    expect(setEntry(file, ['skillOverrides', 'pr'], 'on', null)).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe('{"a":1}\n');
    expect(leftovers()).toEqual([]);
  });
});

describe('setDeniedAgent', () => {
  it('setDeniedAgent adds and removes, keeps other deny rules', () => {
    put(JSON.stringify({ permissions: { allow: ['Read'], deny: ['Bash(rm:*)', 7], defaultMode: 'plan' }, model: 'x' }));
    expect(setDeniedAgent(file, 'reviewer', true, null)).toBeUndefined();
    expect(json()).toEqual({ permissions: { allow: ['Read'], deny: ['Bash(rm:*)', 7, 'Agent(reviewer)'], defaultMode: 'plan' }, model: 'x' });
    expect(setDeniedAgent(file, 'reviewer', true, null)).toBeUndefined();
    expect(json()).toEqual({ permissions: { allow: ['Read'], deny: ['Bash(rm:*)', 7, 'Agent(reviewer)'], defaultMode: 'plan' }, model: 'x' });
    expect(setDeniedAgent(file, 'reviewer', false, null)).toBeUndefined();
    expect(json()).toEqual({ permissions: { allow: ['Read'], deny: ['Bash(rm:*)', 7], defaultMode: 'plan' }, model: 'x' });
  });

  it('creates permissions.deny in a missing file', () => {
    expect(setDeniedAgent(file, 'reviewer', true, null)).toBeUndefined();
    expect(json()).toEqual({ permissions: { deny: ['Agent(reviewer)'] } });
  });

  it('refuses a deny that is not a list', () => {
    put('{"permissions":{"deny":"x"}}');
    expect(setDeniedAgent(file, 'reviewer', true, null)).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe('{"permissions":{"deny":"x"}}');
  });
});

describe('setDeniedSkill', () => {
  it('setDeniedSkill adds and removes one exact rule and keeps the others', () => {
    put(JSON.stringify({ permissions: { deny: ['Bash(rm *)', 'Skill(wizard *)', 'Agent(reviewer)'], allow: ['Read'] } }));
    expect(setDeniedSkill(file, 'mp:wizard', true, null)).toBeUndefined();
    expect(json()).toEqual({ permissions: { deny: ['Bash(rm *)', 'Skill(wizard *)', 'Agent(reviewer)', 'Skill(mp:wizard)'], allow: ['Read'] } });
    expect(setDeniedSkill(file, 'mp:wizard', false, null)).toBeUndefined();
    expect(json()).toEqual({ permissions: { deny: ['Bash(rm *)', 'Skill(wizard *)', 'Agent(reviewer)'], allow: ['Read'] } });
  });
});

describe('setDeniedSkill with a name a rule cannot hold', () => {
  it('refuses a name with *, a space or a parenthesis and leaves the file as it is', () => {
    put('{"permissions":{"deny":["Bash(rm *)"]}}');
    for (const name of ['mp:a*b', 'mp:a b', 'mp:a(b)', 'mp:a)b', '']) {
      const result = setDeniedSkill(file, name, true, null);
      expect(result?.message).toBe(`Cannot write a rule for "${name}": the name holds a character a rule cannot hold.`);
      expect(readFileSync(file, 'utf8')).toBe('{"permissions":{"deny":["Bash(rm *)"]}}');
    }
  });
  it('isExactRuleName', () => {
    expect(isExactRuleName('mp:wizard')).toBe(true);
    expect(['', 'a b', 'a*', '(a', 'a)'].map(isExactRuleName)).toEqual([false, false, false, false, false]);
  });
});

describe('temp file', () => {
  it('has a random name', () => {
    const a = tmpPathFor(file);
    expect(a).toMatch(/settings\.json\.tmp-[0-9a-f]{12}$/);
    expect(tmpPathFor(file)).not.toBe(a);
  });

  it('a symlink planted at the temp path is untouched', () => {
    put('{"a":1}\n');
    const victim = join(root, 'victim.txt');
    writeFileSync(victim, 'keep me');
    const tmp = `${file}.tmp-planted`;
    symlinkSync(victim, tmp);
    expect(writeFileAtomic(file, '{"b":2}\n', tmp)).toBeInstanceOf(Error);
    expect(readFileSync(victim, 'utf8')).toBe('keep me');
    expect(readFileSync(file, 'utf8')).toBe('{"a":1}\n');
    expect(lstatSync(tmp).isSymbolicLink()).toBe(true);
  });
});

describe('symlinks and the repository root', () => {
  const repo = (): string => join(root, 'repo');
  const outside = (): string => join(root, 'outside');

  it('refuses a settings file that links outside the repository', () => {
    mkdirSync(join(repo(), '.claude'), { recursive: true });
    mkdirSync(outside());
    const target = join(outside(), 'real.json');
    writeFileSync(target, '{"x":1}');
    symlinkSync(target, file);
    const result = setEntry(file, ['skillOverrides', 'pr'], 'off', repo());
    expect(result instanceof Error ? result.message : '').toContain('settings file points outside the repository');
    expect(readFileSync(target, 'utf8')).toBe('{"x":1}');
  });

  it('refuses a .claude folder that links outside the repository', () => {
    mkdirSync(repo());
    mkdirSync(outside());
    symlinkSync(outside(), join(repo(), '.claude'));
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off', repo())).toBeInstanceOf(Error);
    expect(readdirSync(outside())).toEqual([]);
  });

  it('refuses a dangling symlink in the repository', () => {
    mkdirSync(join(repo(), '.claude'), { recursive: true });
    symlinkSync(join(root, 'nowhere.json'), file);
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off', repo())).toBeInstanceOf(Error);
    expect(existsSync(join(root, 'nowhere.json'))).toBe(false);
  });

  it('refuses a sibling folder whose name starts with the repository name', () => {
    const evil = join(root, 'repo-evil');
    mkdirSync(join(repo(), '.claude'), { recursive: true });
    mkdirSync(evil);
    symlinkSync(join(evil, 'settings.json'), file);
    writeFileSync(join(evil, 'settings.json'), '{}');
    const result = setEntry(file, ['skillOverrides', 'pr'], 'off', repo());
    expect(result instanceof Error ? result.message : '').toContain('settings file points outside the repository');
    expect(readFileSync(join(evil, 'settings.json'), 'utf8')).toBe('{}');
    expect(setEntry(join(evil, 'settings.json'), ['skillOverrides', 'pr'], 'off', repo())).toBeInstanceOf(Error);
  });

  it('allows a file inside the repository', () => {
    expect(setEntry(file, ['skillOverrides', 'pr'], 'off', repo())).toBeUndefined();
    expect(json()).toEqual({ skillOverrides: { pr: 'off' } });
  });

  it('user scope (no root) still follows a symlink and keeps the link', () => {
    mkdirSync(dirname(file), { recursive: true });
    mkdirSync(outside());
    const target = join(outside(), 'dotfiles.json');
    writeFileSync(target, '{"x":1}');
    symlinkSync(target, file);
    expect(setEntry(file, ['skillOverrides', 'pr'], 'on', null)).toBeUndefined();
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ x: 1, skillOverrides: { pr: 'on' } });
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
  });
});

describe('setSkillOverride', () => {
  it('refuses when the file now holds a value other than on or off', () => {
    put('{"skillOverrides":{"pr":"name-only"}}');
    expect(setSkillOverride(file, 'pr', 'off', null)).toBeInstanceOf(Error);
    expect(readFileSync(file, 'utf8')).toBe('{"skillOverrides":{"pr":"name-only"}}');
  });

  it('writes on, off and removes', () => {
    expect(setSkillOverride(file, 'pr', 'off', null)).toBeUndefined();
    expect(setSkillOverride(file, 'pr', 'on', null)).toBeUndefined();
    expect(json()).toEqual({ skillOverrides: { pr: 'on' } });
    expect(setSkillOverride(file, 'pr', undefined, null)).toBeUndefined();
    expect(json()).toEqual({ skillOverrides: {} });
  });
});
