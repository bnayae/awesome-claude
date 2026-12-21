import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Exec, ExecOptions } from '@herd/claude-cli';
import type { Unit } from '@herd/context-model';
import { addPlugin, sameDialogRepo, scopeErrors, setSegment, toggle, WriteTracker, type ToggleDeps, type Toggled } from './actions.js';

interface Call {
  readonly args: readonly string[];
  readonly options: ExecOptions | undefined;
}

let root = '';
let home = '';
let repo = '';
let calls: Call[] = [];

const exec: Exec = (_file, args, options) => {
  calls.push({ args, options });
  return Promise.resolve({ stdout: '' });
};

function deps(over: Partial<ToggleDeps> = {}): ToggleDeps {
  return { exec, home, repo, ...over };
}

function put(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}

const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const projectFile = (): string => join(repo, '.claude', 'settings.json');
const localFile = (): string => join(repo, '.claude', 'settings.local.json');
const userFile = (): string => join(home, '.claude', 'settings.json');

function unitOf(over: Partial<Unit> & Pick<Unit, 'id' | 'kind' | 'name'>): Unit {
  return {
    description: '',
    installed: true,
    segments: { user: 'unset', project: 'unset', local: 'unset' },
    effective: null,
    switchable: 'yes',
    usageKey: 'k',
    favorite: false,
    ...over,
  };
}

const plugin = (over: Partial<Unit> = {}): Unit => unitOf({ id: 'plugin:p@m', kind: 'plugin', name: 'p', marketplace: 'm', ...over });
const skill = (over: Partial<Unit> = {}): Unit => unitOf({ id: 'skill:own/user/pr', kind: 'skill', name: 'pr', ...over });
const agent = (over: Partial<Unit> = {}): Unit => unitOf({ id: 'agent:own/user/reviewer', kind: 'agent', name: 'reviewer', ...over });

function done(result: Awaited<ReturnType<typeof toggle>>): Toggled {
  if (result instanceof Error) throw result;
  return result;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ctx-actions-'));
  home = join(root, 'home');
  repo = join(root, 'repo');
  mkdirSync(home);
  mkdirSync(repo);
  calls = [];
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('toggle: plugins', () => {
  it('refuses when the scope settings file does not parse, and runs nothing', async () => {
    mkdirSync(join(repo, '.claude'), { recursive: true });
    writeFileSync(localFile(), '{ nope');
    const result = await toggle(plugin({ segments: { user: 'unset', project: 'unset', local: 'on' }, effective: true }), 'local', deps());
    expect(result).toBeInstanceOf(Error);
    expect(result instanceof Error ? result.message : '').toContain('local settings');
    expect(calls).toEqual([]);
  });

  it.skipIf(process.getuid?.() === 0)('refuses a settings file that is not writable, and runs nothing', async () => {
    put(localFile(), {});
    chmodSync(localFile(), 0o444);
    try {
      const result = await toggle(plugin({ segments: { user: 'unset', project: 'unset', local: 'on' }, effective: true }), 'local', deps());
      expect(result).toBeInstanceOf(Error);
      expect(result instanceof Error ? result.message : '').toContain('not writable');
      expect(calls).toEqual([]);
    } finally {
      chmodSync(localFile(), 0o644);
    }
  });

  it('a click on on disables in that scope, in the repo', async () => {
    const t = done(await toggle(plugin({ segments: { user: 'unset', project: 'on', local: 'unset' }, effective: true }), 'project', deps()));
    expect(t.on).toBe(false);
    expect(calls).toEqual([{ args: ['plugin', 'disable', 'p@m', '--scope', 'project'], options: { cwd: repo, timeoutMs: 60_000 } }]);
    expect(await t.undo()).toBeUndefined();
    expect(calls[1]?.args).toEqual(['plugin', 'enable', 'p@m', '--scope', 'project']);
  });

  it('user scope runs in the home folder', async () => {
    done(await toggle(plugin({ segments: { user: 'off', project: 'unset', local: 'unset' }, effective: false }), 'user', deps()));
    expect(calls[0]?.args).toEqual(['plugin', 'enable', 'p@m', '--scope', 'user']);
    expect(calls[0]?.options?.cwd).toBe(home);
  });

  it('toggle on unset writes opposite of effective', async () => {
    const on = done(await toggle(plugin({ effective: true }), 'local', deps()));
    expect(on.on).toBe(false);
    expect(calls[0]?.args).toEqual(['plugin', 'disable', 'p@m', '--scope', 'local']);
    const off = done(await toggle(plugin({ effective: false }), 'local', deps()));
    expect(off.on).toBe(true);
    expect(calls[1]?.args).toEqual(['plugin', 'enable', 'p@m', '--scope', 'local']);
    // No state anywhere counts as on, so the click turns it off.
    const none = done(await toggle(plugin({ effective: null }), 'local', deps()));
    expect(none.on).toBe(false);
  });

  it('undo of a write from unset removes the key', async () => {
    const t = done(await toggle(plugin({ effective: true }), 'local', deps()));
    // What the CLI would have written.
    put(localFile(), { enabledPlugins: { 'p@m': false, 'q@m': true }, model: 'x' });
    expect(await t.undo()).toBeUndefined();
    expect(read(localFile())).toEqual({ enabledPlugins: { 'q@m': true }, model: 'x' });
    expect(calls).toHaveLength(1);
  });

  it('toggle refuses managed plugin', async () => {
    const result = await toggle(plugin({ switchable: 'read-only', readOnlyReason: 'managed by your organization', segments: { user: 'on' } }), 'user', deps());
    expect(result).toBeInstanceOf(Error);
    expect(result instanceof Error ? result.message : '').toContain('managed by your organization');
    expect(calls).toEqual([]);
  });

  it('refuses a plugin that is not installed', async () => {
    expect(await toggle(plugin({ installed: false, segments: {} }), 'user', deps())).toBeInstanceOf(Error);
    expect(calls).toEqual([]);
  });

  it('refuses a plugin part', async () => {
    const part = unitOf({ id: 'skill:p/s', kind: 'skill', name: 's', plugin: 'p', switchable: 'plugin-only' });
    expect(await toggle(part, 'user', deps())).toBeInstanceOf(Error);
    expect(calls).toEqual([]);
  });

  it('returns the CLI error', async () => {
    const failing: Exec = () => Promise.reject(new Error('plugin not found'));
    const result = await toggle(plugin({ segments: { user: 'on' } }), 'user', deps({ exec: failing }));
    expect(result instanceof Error ? result.message : '').toContain('plugin not found');
  });
});

describe('toggle: own skills', () => {
  it('a click on off writes on, undo writes off back', async () => {
    put(projectFile(), { skillOverrides: { pr: 'off' }, other: true });
    const t = done(await toggle(skill({ segments: { user: 'unset', project: 'off', local: 'unset' }, effective: false }), 'project', deps()));
    expect(t.on).toBe(true);
    expect(read(projectFile())).toEqual({ skillOverrides: { pr: 'on' }, other: true });
    expect(await t.undo()).toBeUndefined();
    expect(read(projectFile())).toEqual({ skillOverrides: { pr: 'off' }, other: true });
  });

  it('a write from unset is undone by removing the key', async () => {
    const t = done(await toggle(skill({ effective: null }), 'user', deps()));
    expect(read(userFile())).toEqual({ skillOverrides: { pr: 'off' } });
    expect(await t.undo()).toBeUndefined();
    expect(read(userFile())).toEqual({ skillOverrides: {} });
  });

  it('toggle refuses locked name-only skill', async () => {
    put(userFile(), { skillOverrides: { pr: 'name-only' } });
    const result = await toggle(skill({ segments: { user: 'locked', project: 'unset', local: 'unset' }, effective: true }), 'user', deps());
    expect(result).toBeInstanceOf(Error);
    expect(read(userFile())).toEqual({ skillOverrides: { pr: 'name-only' } });
  });

  it('refuses when the file now holds a locked value the cache did not see', async () => {
    put(userFile(), { skillOverrides: { pr: 'name-only' } });
    const result = await toggle(skill({ segments: { user: 'on', project: 'unset', local: 'unset' }, effective: true }), 'user', deps());
    expect(result).toBeInstanceOf(Error);
    expect(read(userFile())).toEqual({ skillOverrides: { pr: 'name-only' } });
  });

  it('refuses project and local scope with no repo', async () => {
    const result = await toggle(skill({ segments: { user: 'unset' } }), 'local', deps({ repo: null }));
    expect(result).toBeInstanceOf(Error);
  });

  it('returns an Error for a settings file that does not parse', async () => {
    mkdirSync(join(repo, '.claude'), { recursive: true });
    writeFileSync(localFile(), '{ nope');
    expect(await toggle(skill(), 'local', deps())).toBeInstanceOf(Error);
    expect(readFileSync(localFile(), 'utf8')).toBe('{ nope');
  });
});

describe('toggle: own agents', () => {
  it('names no empty scope when the deny comes from outside the catalog', async () => {
    const result = await toggle(agent({ effective: false }), 'local', deps());
    const text = result instanceof Error ? result.message : '';
    expect(text).toContain('turned off by settings outside the catalog');
    expect(text).not.toContain('in  settings');
  });

  it('refuses a local settings file that links outside the repository', async () => {
    const outside = join(root, 'outside.json');
    writeFileSync(outside, '{}');
    mkdirSync(join(repo, '.claude'), { recursive: true });
    symlinkSync(outside, localFile());
    expect(await toggle(agent(), 'local', deps())).toBeInstanceOf(Error);
    expect(readFileSync(outside, 'utf8')).toBe('{}');
  });

  it('a click on unset adds the deny, undo removes it', async () => {
    put(localFile(), { permissions: { deny: ['Bash(rm:*)'], allow: ['Read'] } });
    const t = done(await toggle(agent(), 'local', deps()));
    expect(t.on).toBe(false);
    expect(read(localFile())).toEqual({ permissions: { deny: ['Bash(rm:*)', 'Agent(reviewer)'], allow: ['Read'] } });
    expect(await t.undo()).toBeUndefined();
    expect(read(localFile())).toEqual({ permissions: { deny: ['Bash(rm:*)'], allow: ['Read'] } });
  });

  it('a click on off removes the deny, undo adds it back', async () => {
    put(userFile(), { permissions: { deny: ['Agent(reviewer)'] } });
    const t = done(await toggle(agent({ segments: { user: 'off', project: 'unset', local: 'unset' }, effective: false }), 'user', deps()));
    expect(t.on).toBe(true);
    expect(read(userFile())).toEqual({ permissions: { deny: [] } });
    expect(await t.undo()).toBeUndefined();
    expect(read(userFile())).toEqual({ permissions: { deny: ['Agent(reviewer)'] } });
  });

  it('refuses to turn on in a scope with no deny when another scope denies it', async () => {
    const result = await toggle(agent({ segments: { user: 'off', project: 'unset', local: 'unset' }, effective: false }), 'local', deps());
    expect(result).toBeInstanceOf(Error);
    expect(result instanceof Error ? result.message : '').toContain('user');
  });
});

describe('setSegment', () => {
  it('writes a plugin entry itself for on, off and unset, with no CLI call', () => {
    expect(setSegment(plugin(), 'project', 'off', deps())).toBeUndefined();
    expect(read(projectFile())).toEqual({ enabledPlugins: { 'p@m': false } });
    expect(setSegment(plugin({ segments: { user: 'on', project: 'off', local: 'unset' } }), 'project', 'on', deps())).toBeUndefined();
    expect(read(projectFile())).toEqual({ enabledPlugins: { 'p@m': true } });
    expect(setSegment(plugin({ segments: { user: 'on', project: 'on', local: 'unset' } }), 'project', 'unset', deps())).toBeUndefined();
    expect(read(projectFile())).toEqual({ enabledPlugins: {} });
    expect(calls).toEqual([]);
  });
  it('writes a project entry while local already decides', () => {
    expect(setSegment(plugin({ segments: { user: 'on', project: 'unset', local: 'off' } }), 'project', 'on', deps())).toBeUndefined();
    expect(read(projectFile())).toEqual({ enabledPlugins: { 'p@m': true } });
  });
  it('writes a user entry outside the repository', () => {
    expect(setSegment(plugin(), 'user', 'on', deps({ repo: null }))).toBeUndefined();
    expect(read(userFile())).toEqual({ enabledPlugins: { 'p@m': true } });
  });
  it('sets and removes a skill override and an agent deny rule', () => {
    expect(setSegment(skill(), 'user', 'off', deps())).toBeUndefined();
    expect(read(userFile())).toEqual({ skillOverrides: { pr: 'off' } });
    expect(setSegment(skill({ segments: { user: 'off', project: 'unset', local: 'unset' } }), 'user', 'on', deps())).toBeUndefined();
    expect(read(userFile())).toEqual({ skillOverrides: { pr: 'on' } });
    expect(setSegment(skill({ segments: { user: 'on', project: 'unset', local: 'unset' } }), 'user', 'unset', deps())).toBeUndefined();
    expect(read(userFile())).toEqual({ skillOverrides: {} });
    expect(setSegment(agent(), 'local', 'off', deps())).toBeUndefined();
    expect(read(localFile())).toEqual({ permissions: { deny: ['Agent(reviewer)'] } });
    expect(setSegment(agent({ segments: { user: 'unset', project: 'unset', local: 'off' } }), 'local', 'unset', deps())).toBeUndefined();
    expect(read(localFile())).toEqual({ permissions: { deny: [] } });
    expect(calls).toEqual([]);
  });
  it('a value the scope holds already writes nothing', () => {
    expect(setSegment(plugin({ segments: { user: 'unset', project: 'on', local: 'unset' } }), 'project', 'on', deps())).toBeUndefined();
    expect(existsSync(projectFile())).toBe(false);
  });
  it('refuses agent On, no repository, a locked value and a file that does not parse, and writes nothing', () => {
    const agentOn = setSegment(agent(), 'user', 'on', deps());
    expect(agentOn?.message).toBe('Claude Code has no setting that forces an agent on. "Not set" removes the block.');
    expect(setSegment(plugin(), 'project', 'on', deps({ repo: null }))?.message).toBe('Choose a repository first.');
    const locked = setSegment(skill({ segments: { user: 'locked', project: 'unset', local: 'unset' } }), 'user', 'off', deps());
    expect(locked?.message).toBe('The file holds a value Herd does not change.');
    mkdirSync(join(repo, '.claude'), { recursive: true });
    writeFileSync(localFile(), '{ nope');
    const broken = setSegment(plugin(), 'local', 'on', deps());
    expect(broken?.message).toContain('local settings');
    expect(readFileSync(localFile(), 'utf8')).toBe('{ nope');
    expect(existsSync(userFile())).toBe(false);
    expect(existsSync(projectFile())).toBe(false);
    expect(calls).toEqual([]);
  });
  it('refuses a read-only unit and a plugin part', () => {
    const mcp = unitOf({ id: 'mcp:own/user/x', kind: 'mcp', name: 'x', switchable: 'read-only', readOnlyReason: 'managed' });
    expect(setSegment(mcp, 'user', 'off', deps())?.message).toBe('managed');
    expect(setSegment(skill({ switchable: 'plugin-only', plugin: 'p' }), 'user', 'off', deps())?.message).toBe('It turns on and off with its plugin.');
  });
});

describe('scopeErrors', () => {
  it('names a file that does not parse and a file that is not writable', () => {
    expect(scopeErrors(home, repo)).toEqual({});
    mkdirSync(join(repo, '.claude'), { recursive: true });
    writeFileSync(projectFile(), '{ nope');
    put(localFile(), {});
    chmodSync(localFile(), 0o444);
    const errors = scopeErrors(home, repo);
    expect(errors.user).toBeUndefined();
    expect(errors.project).toContain('project settings');
    if (process.getuid?.() !== 0) expect(errors.local).toContain('is not writable');
  });
  it('covers the user scope only without a repository', () => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(userFile(), '{ nope');
    expect(Object.keys(scopeErrors(home, null))).toEqual(['user']);
  });
});

describe('WriteTracker', () => {
  it('knows the busy unit and the newest write', () => {
    const t = new WriteTracker();
    const first = t.begin('u');
    expect(t.isBusy('u')).toBe(true);
    expect(t.end('u', first)).toBe(true);
    expect(t.isBusy('u')).toBe(false);
    expect(t.isLatest('u', first)).toBe(true);
    const second = t.begin('u');
    expect(t.isLatest('u', first)).toBe(false);
    expect(t.end('u', second)).toBe(true);
  });

  it('an older write ending does not clear a newer one', () => {
    const t = new WriteTracker();
    const first = t.begin('u');
    const second = t.begin('u');
    expect(t.end('u', first)).toBe(false);
    expect(t.isBusy('u')).toBe(true);
    expect(t.end('u', second)).toBe(true);
    expect(t.isBusy('u')).toBe(false);
  });
});

describe('addPlugin', () => {
  it('installs at the scope in the repository', async () => {
    expect(await addPlugin('p@m', 'project', deps())).toBeUndefined();
    expect(calls).toEqual([{ args: ['plugin', 'install', 'p@m', '--scope', 'project'], options: { cwd: repo, timeoutMs: 60_000 } }]);
  });

  it('user scope installs in the home folder', async () => {
    expect(await addPlugin('p@m', 'user', deps())).toBeUndefined();
    expect(calls[0]?.options?.cwd).toBe(home);
  });
});

describe('dialog repository', () => {
  it('refuses a dialog opened for another repository', () => {
    expect(sameDialogRepo('/a', '/a')).toBeUndefined();
    expect(sameDialogRepo(null, null)).toBeUndefined();
    expect(sameDialogRepo('/a', '/b')?.message).toBe('The repository changed; open the dialog again');
    expect(sameDialogRepo(null, '/b')).toBeInstanceOf(Error);
  });
});
