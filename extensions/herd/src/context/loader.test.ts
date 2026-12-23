import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userPlaces, type AvailablePlugin, type Exec, type ExecOptions, type InstalledPlugin, type PluginDetails } from '@herd/claude-cli';
import type { Unit } from '@herd/context-model';
import { applyCliEnabled, load, type AvailableCache, type DetailsCache, type LoadDeps, type LoadResult } from './loader.js';

const ID = 'agent-sdk-dev@claude-plugins-official';
const DETAILS_TEXT = `agent-sdk-dev 1.0.1
  Description: Development kit for working with the Claude Agent SDK

Component inventory
  Skills (1)  new-sdk-app
  Agents (0)
  Hooks (0)
  MCP servers (0)
  LSP servers (0)

Projected token cost
  Always-on:   ~235 tok   added to every session

Per-component (rounded)
  component              always-on  on-invoke
  new-sdk-app                  ~30      ~2.7k
`;

interface Call {
  readonly args: readonly string[];
  readonly options: ExecOptions | undefined;
}

/** A fake `claude`: plugin list, plugin list --available (can fail) and plugin details. */
function fakeExec(calls: Call[], opts: { availableFails?: boolean; rows?: readonly object[]; marketplaces?: readonly object[]; marketplacesFail?: boolean } = {}): Exec {
  return (_file, args, options) => {
    calls.push({ args, options });
    const key = args.join(' ');
    if (key === 'plugin list --json') {
      const rows = opts.rows ?? [{ id: ID, version: '1.0.1', scope: 'user', enabled: true, installedAt: '2026-01-01T00:00:00Z', lastUpdated: '2026-01-01T00:00:00Z' }];
      return Promise.resolve({ stdout: JSON.stringify(rows) });
    }
    if (key === 'plugin list --available --json') {
      if (opts.availableFails === true) return Promise.reject(new Error('offline'));
      return Promise.resolve({ stdout: JSON.stringify({ installed: [], available: [{ pluginId: 'other@claude-plugins-official', name: 'other', description: 'Another one', marketplaceName: 'claude-plugins-official' }] }) });
    }
    if (key === 'plugin marketplace list --json') {
      if (opts.marketplacesFail === true) return Promise.reject(new Error('offline'));
      return Promise.resolve({ stdout: JSON.stringify(opts.marketplaces ?? []) });
    }
    if (key === `plugin details ${ID}`) return Promise.resolve({ stdout: DETAILS_TEXT });
    return Promise.reject(new Error(`unexpected: ${key}`));
  };
}

class MapCache implements DetailsCache {
  readonly map = new Map<string, PluginDetails>();
  get(key: string): PluginDetails | undefined {
    return this.map.get(key);
  }
  set(key: string, value: PluginDetails): void {
    this.map.set(key, value);
  }
}

let root = '';
let home = '';
let repo = '';

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ctx-loader-'));
  home = join(root, 'home');
  repo = join(root, 'repo');
  mkdirSync(home);
  mkdirSync(repo);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function deps(exec: Exec, over: Partial<LoadDeps> = {}): LoadDeps {
  return { exec, user: userPlaces(home, undefined), repo, cache: new MapCache(), now: () => 1_000, favorites: [], ...over };
}

function unitIds(result: LoadResult): string[] {
  return result.units.map((u) => u.id);
}

describe('load', () => {
  it('links an installed plugin through its marketplace file', async () => {
    const at = join(root, 'mk');
    put(join(at, '.claude-plugin', 'marketplace.json'), JSON.stringify({ plugins: [{ name: 'agent-sdk-dev', source: './plugins/agent-sdk-dev' }] }));
    const result = await load(deps(fakeExec([], { marketplaces: [{ name: 'claude-plugins-official', source: 'github', repo: 'anthropics/claude-plugins-official', installLocation: at }] })));
    expect(result.units.find((u) => u.id === `plugin:${ID}`)?.web).toBe('https://github.com/anthropics/claude-plugins-official/tree/HEAD/plugins/agent-sdk-dev');
    expect(result.notes).toEqual([]);
  });

  it('reads plugin.json for an installed plugin whose marketplace gives no link', async () => {
    const installPath = join(root, 'cache', 'agent-sdk-dev');
    put(join(installPath, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'agent-sdk-dev', homepage: 'https://example.com/sdk' }));
    const rows = [{ id: ID, version: '1.0.1', scope: 'user', enabled: true, installedAt: '2026-01-01T00:00:00Z', lastUpdated: '2026-01-01T00:00:00Z', installPath }];
    const result = await load(deps(fakeExec([], { rows })));
    expect(result.units.find((u) => u.id === `plugin:${ID}`)?.web).toBe('https://example.com/sdk');
  });

  it('a failed marketplace list is a note and the units still load', async () => {
    const result = await load(deps(fakeExec([], { marketplacesFail: true })));
    expect(result.notes).toEqual(['Marketplaces: offline']);
    expect(result.units.some((u) => u.id === `plugin:${ID}`)).toBe(true);
  });

  it('a failing available list leaves installed units and adds a note', async () => {
    const result = await load(deps(fakeExec([], { availableFails: true })));
    expect(unitIds(result)).toContain(`plugin:${ID}`);
    expect(result.notes.some((n) => n.startsWith('Available plugins: ') && n.includes('offline'))).toBe(true);
  });

  it('lists available plugins that are not installed', async () => {
    const result = await load(deps(fakeExec([])));
    expect(unitIds(result)).toContain('plugin:other@claude-plugins-official');
    expect(result.notes).toEqual([]);
  });

  it('details are cached by id@version', async () => {
    const calls: Call[] = [];
    const cache = new MapCache();
    const first = await load(deps(fakeExec(calls), { cache }));
    expect(cache.get(`${ID}@1.0.1`)?.skills).toEqual(['new-sdk-app']);
    expect(unitIds(first)).toContain(`skill:${ID}/new-sdk-app`);
    const detailCalls = (): number => calls.filter((c) => c.args[1] === 'details').length;
    expect(detailCalls()).toBe(1);
    const second = await load(deps(fakeExec(calls), { cache }));
    expect(detailCalls()).toBe(1);
    expect(unitIds(second)).toContain(`skill:${ID}/new-sdk-app`);
  });

  it('failed details are kept in memory per id@version until Refresh', async () => {
    const calls: Call[] = [];
    const failing: Exec = (file, args, options) => {
      if (args[1] !== 'details') return fakeExec([])(file, args, options);
      calls.push({ args, options });
      return Promise.resolve({ stdout: 'garbage' });
    };
    const failedDetails = new Map<string, Error>();
    const cache = new MapCache();
    const first = await load(deps(failing, { cache, failedDetails }));
    expect(first.units.find((u) => u.id === `plugin:${ID}`)?.detailsError).toBe(true);
    expect(calls).toHaveLength(1);
    expect(cache.map.size).toBe(0);
    const second = await load(deps(failing, { cache, failedDetails }));
    expect(calls).toHaveLength(1);
    expect(second.units.find((u) => u.id === `plugin:${ID}`)?.detailsError).toBe(true);
    await load(deps(failing, { cache, failedDetails, forceRefresh: true }));
    expect(calls).toHaveLength(2);
  });

  it('posts a first result before details arrive', async () => {
    const seen: string[][] = [];
    const final = await load(deps(fakeExec([]), { onProgress: (r) => seen.push(unitIds(r)) }));
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[0]).not.toContain(`skill:${ID}/new-sdk-app`);
    expect(seen.at(-1)).toContain(`skill:${ID}/new-sdk-app`);
    expect(unitIds(final)).toEqual(seen.at(-1));
  });

  it('no repo gives user scope only', async () => {
    put(join(home, '.claude/skills/pr/SKILL.md'), '---\nname: pr\ndescription: Write a PR\n---\n');
    put(join(repo, '.claude/skills/local-only/SKILL.md'), '---\nname: local-only\ndescription: Repo skill\n---\n');
    const calls: Call[] = [];
    const result = await load(deps(fakeExec(calls), { repo: null }));
    const pr = result.units.find((u) => u.id === 'skill:own/user/pr');
    expect(pr?.segments).toEqual({ user: 'unset' });
    expect(unitIds(result)).not.toContain('skill:own/project/local-only');
    expect(calls.find((c) => c.args.join(' ') === 'plugin list --json')?.options?.cwd).toBe(home);
  });

  it('with a repo, runs plugin list in the repo and reads its skills', async () => {
    put(join(repo, '.claude/skills/local-only/SKILL.md'), '---\nname: local-only\ndescription: Repo skill\n---\n');
    const calls: Call[] = [];
    const result = await load(deps(fakeExec(calls)));
    expect(unitIds(result)).toContain('skill:own/project/local-only');
    expect(calls.find((c) => c.args.join(' ') === 'plugin list --json')?.options?.cwd).toBe(repo);
  });

  it('plugin details run in the repo, or in home with no repo', async () => {
    const withRepo: Call[] = [];
    await load(deps(fakeExec(withRepo)));
    expect(withRepo.find((c) => c.args[1] === 'details')?.options?.cwd).toBe(repo);
    const noRepo: Call[] = [];
    await load(deps(fakeExec(noRepo), { repo: null }));
    expect(noRepo.find((c) => c.args[1] === 'details')?.options?.cwd).toBe(home);
  });

  it('a settings file that does not parse becomes a note', async () => {
    put(join(home, '.claude/settings.json'), '{ nope');
    const result = await load(deps(fakeExec([])));
    expect(result.notes.some((n) => n.startsWith('User settings: '))).toBe(true);
  });

  it('available list: fresh cache skips the CLI, refresh forces it', async () => {
    const calls: Call[] = [];
    let stored: { at: number; list: readonly AvailablePlugin[] } | undefined;
    const availableCache: AvailableCache = {
      get: () => stored,
      set: (at, list) => {
        stored = { at, list: [...list, { id: 'cached@m', name: 'cached', description: '', marketplace: 'm' }] };
      },
    };
    const availableCalls = (): number => calls.filter((c) => c.args.includes('--available')).length;
    await load(deps(fakeExec(calls), { availableCache, now: () => 1_000 }));
    expect(availableCalls()).toBe(1);
    const second = await load(deps(fakeExec(calls), { availableCache, now: () => 2_000 }));
    expect(availableCalls()).toBe(1);
    expect(unitIds(second)).toContain('plugin:cached@m');
    await load(deps(fakeExec(calls), { availableCache, now: () => 2_000, forceRefresh: true }));
    expect(availableCalls()).toBe(2);
    await load(deps(fakeExec(calls), { availableCache, now: () => 1_000 + 25 * 3_600_000 }));
    expect(availableCalls()).toBe(3);
  });
});

const ROW = { id: ID, version: '1.0.1', scope: 'user', enabled: true, installedAt: '2026-01-01T00:00:00Z', lastUpdated: '2026-01-01T00:00:00Z' };

function installedRow(over: Partial<InstalledPlugin> = {}): InstalledPlugin {
  return { ...ROW, mcpServers: [], ...over };
}

function effectiveOf(units: readonly { id: string; effective: boolean | null }[], id: string): boolean | null | undefined {
  return units.find((u) => u.id === id)?.effective;
}

describe('effective state from Claude Code', () => {
  it('plugin effective state prefers the CLI flag over computed segments', async () => {
    // Settings say on at user scope, but the CLI (run in the repo) says off, and its parts follow.
    put(join(home, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { [ID]: true } }));
    put(join(repo, '.claude/settings.local.json'), JSON.stringify({ enabledPlugins: {} }));
    const exec = fakeExec([], { rows: [{ ...ROW, enabled: false, mcpServers: { srv: {} } }] });
    const { units } = await load(deps(exec));
    expect(effectiveOf(units, `plugin:${ID}`)).toBe(false);
    expect(effectiveOf(units, `skill:${ID}/new-sdk-app`)).toBe(false);
    expect(effectiveOf(units, `mcp:${ID}/srv`)).toBe(false);
  });

  it('CLI on beats a computed off', async () => {
    put(join(home, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { [ID]: false } }));
    const { units } = await load(deps(fakeExec([])));
    expect(effectiveOf(units, `plugin:${ID}`)).toBe(true);
    expect(effectiveOf(units, `skill:${ID}/new-sdk-app`)).toBe(true);
  });

  it('plugin MCP also follows its project segment', async () => {
    put(join(home, '.claude.json'), JSON.stringify({ projects: { [repo]: { disabledMcpServers: ['plugin:agent-sdk-dev:srv'] } } }));
    const exec = fakeExec([], { rows: [{ ...ROW, mcpServers: { srv: {} } }] });
    const { units } = await load(deps(exec));
    expect(effectiveOf(units, `plugin:${ID}`)).toBe(true);
    expect(effectiveOf(units, `mcp:${ID}/srv`)).toBe(false);
  });
});

describe('CLAUDE_CONFIG_DIR', () => {
  it('reads user settings and .claude.json from the config folder, own skills from <home>/.claude', async () => {
    const cfg = join(root, 'cfg');
    put(join(home, '.claude/settings.json'), '{ nope');
    put(join(cfg, 'settings.json'), JSON.stringify({ enabledPlugins: { [ID]: true } }));
    put(join(home, '.claude.json'), JSON.stringify({ mcpServers: { wrong: {} } }));
    put(join(cfg, '.claude.json'), JSON.stringify({ mcpServers: { right: {} } }));
    put(join(home, '.claude/skills/pr/SKILL.md'), '---\nname: pr\n---\n');
    const result = await load(deps(fakeExec([]), { user: userPlaces(home, cfg) }));
    expect(result.notes.filter((n) => n.startsWith('User settings'))).toEqual([]);
    expect(result.units.find((u) => u.id === `plugin:${ID}`)?.segments.user).toBe('on');
    expect(result.units.map((u) => u.name)).toEqual(expect.arrayContaining(['pr', 'right']));
    expect(result.units.map((u) => u.name)).not.toContain('wrong');
  });
});

function pluginUnit(over: Partial<Unit> = {}): Unit {
  return { id: `plugin:${ID}`, kind: 'plugin', name: 'agent-sdk-dev', description: '', marketplace: 'claude-plugins-official', installed: true, segments: {}, effective: false, switchable: 'yes', usageKey: 'plugin:agent-sdk-dev', favorite: false, ...over };
}

describe('applyCliEnabled', () => {
  it('any enabled row makes the plugin on', () => {
    const rows = [installedRow({ enabled: false, scope: 'user' }), installedRow({ enabled: true, scope: 'project' })];
    expect(applyCliEnabled([pluginUnit()], rows)[0]?.effective).toBe(true);
  });

  it('leaves a plugin with no CLI row as computed', () => {
    expect(applyCliEnabled([pluginUnit({ effective: null })], [])[0]?.effective).toBeNull();
  });

  it('parts follow the plugin; MCP also needs its project segment', () => {
    const part = (kind: 'skill' | 'mcp', over: Partial<Unit> = {}): Unit =>
      pluginUnit({ id: `${kind}:agent-sdk-dev/x`, kind, name: 'x', plugin: 'agent-sdk-dev', switchable: 'plugin-only', ...over });
    const units = [pluginUnit(), part('skill'), part('mcp', { segments: { project: 'on' } }), part('mcp', { id: 'mcp:agent-sdk-dev/y', segments: { project: 'off' } })];
    const out = applyCliEnabled(units, [installedRow({ enabled: true })]);
    expect(out.map((u) => u.effective)).toEqual([true, true, true, false]);
    expect(applyCliEnabled(units, [installedRow({ enabled: false })]).map((u) => u.effective)).toEqual([false, false, false, false]);
  });
});

describe('row ownership by projectPath', () => {
  const at = (scope: string, projectPath: string | undefined, enabled: boolean): object => ({ id: ID, version: '1.0.1', scope, enabled, installedAt: '', lastUpdated: '', ...(projectPath === undefined ? {} : { projectPath }) });

  it('a project row for another repository is not installed here', async () => {
    const exec = fakeExec([], { rows: [at('project', join(root, 'other'), true)] });
    const { units } = await load(deps(exec));
    expect(units.find((u) => u.id === `plugin:${ID}`)).toBeUndefined();
  });

  it("another repository's enabled flag is ignored", async () => {
    const exec = fakeExec([], { rows: [at('user', undefined, false), at('project', join(root, 'other'), true), at('local', join(root, 'other'), true)] });
    const { units } = await load(deps(exec));
    expect(units.find((u) => u.id === `plugin:${ID}`)?.effective).toBe(false);
  });

  it('a row for this repository counts, also through a path that is not normalised', async () => {
    const exec = fakeExec([], { rows: [at('local', `${repo}/./`, true)] });
    const { units } = await load(deps(exec));
    expect(units.find((u) => u.id === `plugin:${ID}`)?.effective).toBe(true);
  });

  it('with no repository, project and local rows with a projectPath are dropped', async () => {
    const exec = fakeExec([], { rows: [at('project', repo, true), at('managed', undefined, true)] });
    const { units } = await load(deps(exec, { repo: null }));
    const unit = units.find((u) => u.id === `plugin:${ID}`);
    expect(unit?.readOnlyReason).toBe('managed by your organization');
    const projectOnly = await load(deps(fakeExec([], { rows: [at('project', repo, true)] }), { repo: null }));
    expect(projectOnly.units.find((u) => u.id === `plugin:${ID}`)).toBeUndefined();
  });
});

