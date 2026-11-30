import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AvailablePlugin, Exec, ExecOptions, PluginDetails } from '@fleet/claude-cli';
import { load, type AvailableCache, type DetailsCache, type LoadDeps, type LoadResult } from './loader.js';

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
function fakeExec(calls: Call[], opts: { availableFails?: boolean } = {}): Exec {
  return (_file, args, options) => {
    calls.push({ args, options });
    const key = args.join(' ');
    if (key === 'plugin list --json') {
      return Promise.resolve({ stdout: JSON.stringify([{ id: ID, version: '1.0.1', scope: 'user', enabled: true, installedAt: '2026-01-01T00:00:00Z', lastUpdated: '2026-01-01T00:00:00Z' }]) });
    }
    if (key === 'plugin list --available --json') {
      if (opts.availableFails === true) return Promise.reject(new Error('offline'));
      return Promise.resolve({ stdout: JSON.stringify({ installed: [], available: [{ pluginId: 'other@claude-plugins-official', name: 'other', description: 'Another one', marketplaceName: 'claude-plugins-official' }] }) });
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
  return { exec, home, repo, cache: new MapCache(), now: () => 1_000, favorites: [], ...over };
}

function unitIds(result: LoadResult): string[] {
  return result.units.map((u) => u.id);
}

describe('load', () => {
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
    expect(unitIds(first)).toContain('skill:agent-sdk-dev/new-sdk-app');
    const detailCalls = (): number => calls.filter((c) => c.args[1] === 'details').length;
    expect(detailCalls()).toBe(1);
    const second = await load(deps(fakeExec(calls), { cache }));
    expect(detailCalls()).toBe(1);
    expect(unitIds(second)).toContain('skill:agent-sdk-dev/new-sdk-app');
  });

  it('posts a first result before details arrive', async () => {
    const seen: string[][] = [];
    const final = await load(deps(fakeExec([]), { onProgress: (r) => seen.push(unitIds(r)) }));
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[0]).not.toContain('skill:agent-sdk-dev/new-sdk-app');
    expect(seen.at(-1)).toContain('skill:agent-sdk-dev/new-sdk-app');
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
