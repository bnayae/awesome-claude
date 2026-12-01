import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Exec, ExecOptions } from '@fleet/claude-cli';
import type { Unit } from '@fleet/context-model';
import type { Place } from '@fleet/webview-context';
import { addPlugin, chosenPlaces, clearAction, ClearablePlaces, clearPlaces, movePlugin, places, sameDialogRepo, toggle, WriteTracker, type ToggleDeps, type Toggled } from './actions.js';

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

/** A fake CLI: `plugin list` answers per cwd, install and uninstall fail for the listed `verb scope` pairs. */
function cli(lists: Readonly<Record<string, unknown[] | Error>>, failing: Readonly<Record<string, string>> = {}): Exec {
  return (_file, args, options) => {
    calls.push({ args, options });
    const cwd = options?.cwd ?? '';
    if (args[1] === 'list') {
      const answer = lists[cwd] ?? [];
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ stdout: JSON.stringify(answer) });
    }
    const fail = failing[`${args[1] ?? ''} ${args[4] ?? ''}`];
    return fail === undefined ? Promise.resolve({ stdout: '' }) : Promise.reject(new Error(fail));
  };
}

const row = (scope: string, projectPath?: string): Record<string, unknown> => ({ id: 'p@m', version: '1', scope, enabled: true, ...(projectPath === undefined ? {} : { projectPath }) });
const pluginArgs = (): string[][] => calls.filter((c) => c.args[1] !== 'list').map((c) => [...c.args]);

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

describe('movePlugin', () => {
  it('installs at the target, then uninstalls at the source', async () => {
    expect(await movePlugin('p@m', 'user', 'project', deps({ exec: cli({ [home]: [row('user')] }) }))).toBeUndefined();
    expect(calls).toEqual([
      { args: ['plugin', 'list', '--json'], options: { cwd: home } },
      { args: ['plugin', 'install', 'p@m', '--scope', 'project'], options: { cwd: repo, timeoutMs: 60_000 } },
      { args: ['plugin', 'uninstall', 'p@m', '--scope', 'user'], options: { cwd: home, timeoutMs: 60_000 } },
    ]);
  });

  it('move stops when install fails', async () => {
    const result = await movePlugin('p@m', 'user', 'local', deps({ exec: cli({ [home]: [row('user')] }, { 'install local': 'no network' }) }));
    expect(result instanceof Error ? result.message : '').toContain('no network');
    expect(pluginArgs()).toEqual([['plugin', 'install', 'p@m', '--scope', 'local']]);
  });

  it('move refuses a scope where the plugin is not installed', async () => {
    // Installed at project, but only in another repository.
    const result = await movePlugin('p@m', 'project', 'user', deps({ exec: cli({ [repo]: [row('user'), row('project', join(root, 'other'))] }) }));
    expect(result instanceof Error ? result.message : '').toBe('Not installed at project; nothing changed');
    expect(pluginArgs()).toEqual([]);
  });

  it('move from a project install of this repository goes ahead', async () => {
    expect(await movePlugin('p@m', 'project', 'local', deps({ exec: cli({ [repo]: [row('project', repo)] }) }))).toBeUndefined();
    expect(pluginArgs().map((a) => a[1])).toEqual(['install', 'uninstall']);
  });

  it('move refuses when the list fails', async () => {
    const result = await movePlugin('p@m', 'user', 'local', deps({ exec: cli({ [home]: new Error('boom') }) }));
    expect(result instanceof Error ? result.message : '').toContain('boom');
    expect(pluginArgs()).toEqual([]);
  });

  it('says where it is installed when the uninstall fails', async () => {
    const result = await movePlugin('p@m', 'user', 'local', deps({ exec: cli({ [home]: [row('user')] }, { 'uninstall user': 'busy' }) }));
    expect(result instanceof Error ? result.message : '').toBe('installed at local, but could not remove from user: busy');
  });

  it('refuses the same scope', async () => {
    expect(await movePlugin('p@m', 'user', 'user', deps())).toBeInstanceOf(Error);
    expect(calls).toEqual([]);
  });
});

describe('places', () => {
  it('lists user, project and local places where installed or enabled', async () => {
    const other = join(root, 'other');
    mkdirSync(other);
    put(join(other, '.claude', 'settings.local.json'), { enabledPlugins: { 'p@m': false, 'q@m': true } });
    const exec = cli({ [home]: [row('user')], [repo]: [row('user'), row('project', repo), row('local', join(root, 'elsewhere'))], [other]: [row('user')] });
    const found = await places('p@m', { exec, home, repos: [repo, other, repo] });
    expect(found.notes).toEqual([]);
    expect(found.places).toEqual([
      { scope: 'user', repo: null, installed: true, enabled: null },
      { scope: 'project', repo, installed: true, enabled: null },
      { scope: 'local', repo: other, installed: false, enabled: false },
    ]);
  });

  it('a repository that fails to list becomes a note', async () => {
    put(userFile(), { enabledPlugins: { 'p@m': true } });
    const exec = cli({ [home]: [], [repo]: new Error('boom') });
    const found = await places('p@m', { exec, home, repos: [repo] });
    expect(found.places).toEqual([{ scope: 'user', repo: null, installed: false, enabled: true }]);
    expect(found.notes).toEqual([`${repo}: boom`]);
  });

  it('skips managed and synced rows', async () => {
    const exec = cli({ [home]: [row('managed'), row('synced')] });
    expect((await places('p@m', { exec, home, repos: [] })).places).toEqual([]);
  });
});

describe('clearPlaces', () => {
  it('clear runs each place in its repository and reports each result', async () => {
    const other = join(root, 'other');
    mkdirSync(other);
    const exec = cli({}, { 'uninstall project': 'locked file' });
    const results = await clearPlaces(
      'p@m',
      [
        { scope: 'user', repo: null, installed: true, enabled: true },
        { scope: 'project', repo, installed: true, enabled: null },
        { scope: 'local', repo: other, installed: true, enabled: false },
      ],
      { exec, home },
    );
    expect(calls.map((c) => [c.args[1], c.args[4], c.options?.cwd])).toEqual([
      ['uninstall', 'user', home],
      ['uninstall', 'project', repo],
      ['uninstall', 'local', other],
    ]);
    expect(results.map((r) => r.error?.message)).toEqual([undefined, 'locked file', undefined]);
    expect(results.map((r) => r.place.repo)).toEqual([null, repo, other]);
  });

  it('clear removes enabled-only entries without uninstall', async () => {
    put(localFile(), { enabledPlugins: { 'p@m': false, 'q@m': true }, model: 'x' });
    put(userFile(), { enabledPlugins: { 'p@m': true } });
    const results = await clearPlaces(
      'p@m',
      [
        { scope: 'local', repo, installed: false, enabled: false },
        { scope: 'user', repo: null, installed: false, enabled: true },
      ],
      { exec, home },
    );
    expect(calls).toEqual([]);
    expect(results.map((r) => r.error)).toEqual([undefined, undefined]);
    expect(read(localFile())).toEqual({ enabledPlugins: { 'q@m': true }, model: 'x' });
    expect(read(userFile())).toEqual({ enabledPlugins: {} });
  });

  it('an enabled-only entry in a settings file that links outside the repository is refused', async () => {
    const outside = join(root, 'outside.json');
    writeFileSync(outside, '{"enabledPlugins":{"p@m":true}}');
    mkdirSync(join(repo, '.claude'), { recursive: true });
    symlinkSync(outside, localFile());
    const [result] = await clearPlaces('p@m', [{ scope: 'local', repo, installed: false, enabled: true }], { exec, home });
    expect(result?.error).toBeInstanceOf(Error);
    expect(readFileSync(outside, 'utf8')).toBe('{"enabledPlugins":{"p@m":true}}');
  });
});

describe('chosenPlaces', () => {
  it('keeps only places the host computed, with the host flags', () => {
    const computed = [
      { scope: 'user', repo: null, installed: true, enabled: null },
      { scope: 'local', repo, installed: false, enabled: true },
    ] as const;
    const chosen = chosenPlaces(computed, [
      { scope: 'local', repo },
      { scope: 'project', repo: '/somewhere/else' },
      { scope: 'user', repo: '/invented' },
    ]);
    expect(chosen).toEqual([{ scope: 'local', repo, installed: false, enabled: true }]);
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

describe('ClearablePlaces', () => {
  const user = { scope: 'user', repo: null, installed: true, enabled: null } as const;

  it('gives the checked places the host computed', () => {
    const store = new ClearablePlaces();
    store.set('u', [user]);
    expect(store.take('u', [{ scope: 'user', repo: null }])).toEqual([user]);
    // Taken once: a second clear needs a new list.
    expect(store.take('u', [{ scope: 'user', repo: null }])).toBeInstanceOf(Error);
  });

  it('after a reload, a clear posted from the old list is refused', () => {
    const store = new ClearablePlaces();
    store.set('u', [user]);
    store.reset();
    const result = store.take('u', [{ scope: 'user', repo: null }]);
    expect(result instanceof Error ? result.message : '').toBe('The list of places is out of date; open Clear again');
  });

  it('refuses when no checked place is one the host computed, and keeps the list', () => {
    const store = new ClearablePlaces();
    store.set('u', [user]);
    const refused = store.take('u', [{ scope: 'local', repo: '/invented' }]);
    expect(refused instanceof Error ? refused.message : '').toBe('Choose at least one place');
    expect(store.take('u', [{ scope: 'user', repo: null }])).toEqual([user]);
  });

  it('a list fetched before a reset is dropped', async () => {
    const store = new ClearablePlaces();
    let finish: (found: { places: Place[]; notes: string[] }) => void = () => undefined;
    const pending = store.fetch('u', () => new Promise((done) => { finish = done; }));
    store.reset();
    finish({ places: [user], notes: [] });
    expect(await pending).toBeUndefined();
    expect(store.take('u', [{ scope: 'user', repo: null }])).toBeInstanceOf(Error);
  });

  it('a list fetched with no reset is stored and returned', async () => {
    const store = new ClearablePlaces();
    const found = { places: [user], notes: ['n'] };
    expect(await store.fetch('u', () => Promise.resolve(found))).toEqual(found);
    expect(store.take('u', [{ scope: 'user', repo: null }])).toEqual([user]);
  });
});

describe('clearAction', () => {
  it('names the command and its folder, or the settings file', () => {
    expect(clearAction('p@m', { scope: 'user', repo: null, installed: true, enabled: null }, home)).toBe(`claude plugin uninstall p@m --scope user (in ${home})`);
    expect(clearAction('p@m', { scope: 'project', repo, installed: true, enabled: null }, home)).toBe(`claude plugin uninstall p@m --scope project (in ${repo})`);
    expect(clearAction('p@m', { scope: 'local', repo, installed: false, enabled: true }, home)).toBe(`remove enabledPlugins.p@m from ${localFile()}`);
  });
});

