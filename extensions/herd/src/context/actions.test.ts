import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userPlaces, type Exec, type ExecOptions, type UserPlaces } from '@herd/claude-cli';
import type { Unit } from '@herd/context-model';
import { addPlugin, linkToOpen, sameDialogRepo, scopeErrors, setSegment, WriteTracker, type WriteDeps } from './actions.js';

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

/** The default places: no CLAUDE_CONFIG_DIR. */
function places(): UserPlaces {
  return userPlaces(home, undefined);
}

function deps(over: Partial<WriteDeps> = {}): WriteDeps {
  return { exec, user: places(), repo, ...over };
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

describe('setSegment', () => {
  it('after a hand edit writes the recorded value; with a broken file it returns the file error and leaves the file', () => {
    put(userFile(), { skillOverrides: { pr: 'off' } });
    expect(setSegment(skill({ segments: { user: 'off' } }), 'user', 'unset', deps())).toBeUndefined();
    expect(read(userFile())).toEqual({ skillOverrides: {} });
    writeFileSync(userFile(), '{ not json');
    const error = setSegment(skill({ segments: { user: 'unset' } }), 'user', 'on', deps());
    expect(error).toBeInstanceOf(Error);
    expect(readFileSync(userFile(), 'utf8')).toBe('{ not json');
  });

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
  it('blocks and unblocks a plugin skill with a Skill deny rule, and refuses On', () => {
    const part = (project: 'off' | 'unset'): Unit => unitOf({ id: 'skill:mp@m/wizard', kind: 'skill', name: 'wizard', plugin: 'mp', marketplace: 'm', switchable: 'plugin-only', block: { user: 'unset', project, local: 'unset' } });
    expect(setSegment(part('unset'), 'project', 'off', deps())).toBeUndefined();
    expect(read(projectFile())).toEqual({ permissions: { deny: ['Skill(mp:wizard)'] } });
    expect(setSegment(part('off'), 'project', 'unset', deps())).toBeUndefined();
    expect(read(projectFile())).toEqual({ permissions: { deny: [] } });
    expect(setSegment(part('unset'), 'project', 'on', deps())?.message).toBe('A plugin skill turns on with its plugin. Here it can only be blocked.');
    expect(setSegment(part('unset'), 'user', 'off', deps())).toBeUndefined();
    expect(read(userFile())).toEqual({ permissions: { deny: ['Skill(mp:wizard)'] } });
    expect(existsSync(join(repo, '.claude', 'skillOverrides'))).toBe(false);
    expect(calls).toEqual([]);
  });
  it('refuses every value at a scope a wider Skill rule blocks, and writes nothing', () => {
    put(localFile(), { permissions: { deny: ['Skill(mp:*)'] } });
    const part = unitOf({ id: 'skill:mp@m/wizard', kind: 'skill', name: 'wizard', plugin: 'mp', marketplace: 'm', switchable: 'plugin-only', block: { user: 'unset', project: 'unset', local: 'off' }, blockedBy: { local: 'Skill(mp:*)' } });
    const why = 'Blocked by the rule Skill(mp:*) in .claude/settings.local.json. Herd does not change that rule.';
    for (const target of ['on', 'off', 'unset'] as const) expect(setSegment(part, 'local', target, deps())?.message).toBe(why);
    expect(read(localFile())).toEqual({ permissions: { deny: ['Skill(mp:*)'] } });
    const atUser = unitOf({ ...part, block: { user: 'off' }, blockedBy: { user: 'Skill' } });
    const moved = deps({ user: userPlaces(home, join(root, 'cfg')) });
    expect(setSegment(atUser, 'user', 'unset', moved)?.message).toBe(`Blocked by the rule Skill in ${join(root, 'cfg', 'settings.json')}. Herd does not change that rule.`);
    expect(existsSync(join(root, 'cfg', 'settings.json'))).toBe(false);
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
  it.skipIf(process.getuid?.() === 0)('refuses a settings file that is not writable, and writes nothing', () => {
    put(localFile(), {});
    chmodSync(localFile(), 0o444);
    try {
      expect(setSegment(plugin(), 'local', 'on', deps())?.message).toContain('not writable');
      expect(read(localFile())).toEqual({});
    } finally {
      chmodSync(localFile(), 0o644);
    }
  });
  it('refuses a local settings file that links outside the repository', () => {
    const outside = join(root, 'outside.json');
    writeFileSync(outside, '{}');
    mkdirSync(join(repo, '.claude'), { recursive: true });
    symlinkSync(outside, localFile());
    expect(setSegment(agent(), 'local', 'off', deps())).toBeInstanceOf(Error);
    expect(readFileSync(outside, 'utf8')).toBe('{}');
  });
  it('refuses a read-only unit and a plugin part', () => {
    const mcp = unitOf({ id: 'mcp:own/user/x', kind: 'mcp', name: 'x', switchable: 'read-only', readOnlyReason: 'managed' });
    expect(setSegment(mcp, 'user', 'off', deps())?.message).toBe('managed');
    expect(setSegment(skill({ switchable: 'plugin-only', plugin: 'p' }), 'user', 'off', deps())?.message).toBe('It turns on and off with its plugin.');
  });
});

describe('scopeErrors', () => {
  it('names a file that does not parse and a file that is not writable', () => {
    expect(scopeErrors(places(), repo)).toEqual({});
    mkdirSync(join(repo, '.claude'), { recursive: true });
    writeFileSync(projectFile(), '{ nope');
    put(localFile(), {});
    chmodSync(localFile(), 0o444);
    const errors = scopeErrors(places(), repo);
    expect(errors.user).toBeUndefined();
    expect(errors.project).toContain('project settings');
    if (process.getuid?.() !== 0) expect(errors.local).toContain('is not writable');
  });
  it('covers the user scope only without a repository', () => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(userFile(), '{ nope');
    expect(Object.keys(scopeErrors(places(), null))).toEqual(['user']);
  });
});

describe('CLAUDE_CONFIG_DIR', () => {
  const configDir = (): string => join(root, 'cfg');
  const moved = (): WriteDeps => deps({ user: userPlaces(home, configDir()) });

  it('User scope writes <configDir>/settings.json and leaves <home>/.claude alone', () => {
    expect(setSegment(plugin(), 'user', 'on', moved())).toBeUndefined();
    expect(read(join(configDir(), 'settings.json'))).toEqual({ enabledPlugins: { 'p@m': true } });
    expect(existsSync(userFile())).toBe(false);
  });

  it('a broken <configDir>/settings.json is the User scope error, a broken <home>/.claude/settings.json is none', () => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(userFile(), '{ nope');
    expect(scopeErrors(moved().user, repo)).toEqual({});
    mkdirSync(configDir(), { recursive: true });
    writeFileSync(join(configDir(), 'settings.json'), '{ nope');
    expect(Object.keys(scopeErrors(moved().user, repo))).toEqual(['user']);
    expect(scopeErrors(moved().user, repo).user).toContain('user settings');
    expect(setSegment(plugin(), 'user', 'on', moved())?.message).toContain('user settings');
  });

  it('leaves Project and Local alone', () => {
    expect(setSegment(plugin(), 'project', 'on', moved())).toBeUndefined();
    expect(setSegment(plugin(), 'local', 'off', moved())).toBeUndefined();
    expect(read(projectFile())).toEqual({ enabledPlugins: { 'p@m': true } });
    expect(read(localFile())).toEqual({ enabledPlugins: { 'p@m': false } });
    expect(existsSync(join(configDir(), 'settings.json'))).toBe(false);
  });

  it('Add for User scope still runs in the real home folder', async () => {
    expect(await addPlugin('p@m', 'user', moved())).toBeUndefined();
    expect(calls[0]?.options?.cwd).toBe(home);
  });
});

describe('WriteTracker', () => {
  it('knows the busy unit', () => {
    const t = new WriteTracker();
    const first = t.begin('u');
    expect(t.isBusy('u')).toBe(true);
    expect(t.end('u', first)).toBe(true);
    expect(t.isBusy('u')).toBe(false);
    const second = t.begin('u');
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

describe('linkToOpen', () => {
  const page = plugin({ web: 'https://github.com/JuliusBrussee/caveman' });
  const part = unitOf({ id: 'skill:p@m/pr', kind: 'skill', name: 'pr', plugin: 'p', marketplace: 'm' });
  it('gives the page of a plugin, and of a part through its plugin', () => {
    expect(linkToOpen([page, part], page.id)).toBe('https://github.com/JuliusBrussee/caveman');
    expect(linkToOpen([page, part], part.id)).toBe('https://github.com/JuliusBrussee/caveman');
  });
  it('gives nothing for an unknown unit, an own unit, or a page that is not https', () => {
    expect(linkToOpen([page], 'plugin:none@mk')).toBeUndefined();
    expect(linkToOpen([page, skill()], skill().id)).toBeUndefined();
    for (const web of ['http://x.y', 'javascript:alert(1)', 'file:///etc/passwd']) expect(linkToOpen([{ ...page, web }], page.id)).toBeUndefined();
  });
});
