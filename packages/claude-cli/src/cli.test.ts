import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { computeSetup, HERD_PLUGIN_VERSION, installCommands, legacyRemoveCommands, setupCommands, listAgents, listPlugins, parseAgentsList, parseAvailable, parseMarketplaceList, parsePluginList, type Exec, type ExecOptions } from './index.js';

const agentRow = { pid: 4126, cwd: '/r/herd', kind: 'interactive', startedAt: 1795700707528, sessionId: 'b877', name: 'herd-67', status: 'busy' };
const pluginRow = { id: 'herd@awesome-claude', version: '0.0.1', scope: 'user', enabled: true, installPath: '/x', installedAt: '2026', lastUpdated: '2026', projectEnabled: false };

describe('parsers', () => {
  test('parseAgentsList reads real rows and drops malformed ones', () => {
    expect(parseAgentsList([agentRow, { pid: 'x' }, 7])).toEqual([
      { sessionId: 'b877', cwd: '/r/herd', name: 'herd-67', status: 'busy', startedAt: 1795700707528, pid: 4126, kind: 'interactive' },
    ]);
    expect(parseAgentsList({})).toEqual([]);
  });
  test('parsePluginList reads id, version, scope, enabled, dates', () => {
    expect(parsePluginList([pluginRow, { id: 3 }])).toEqual([
      { id: 'herd@awesome-claude', version: '0.0.1', scope: 'user', enabled: true, installedAt: '2026', lastUpdated: '2026', installPath: '/x', mcpServers: [] },
    ]);
  });
  test('parsePluginList keeps duplicate ids and reads projectPath and mcpServers keys', () => {
    const project = { ...pluginRow, scope: 'project', projectPath: '/r/app', mcpServers: { github: { command: 'x' }, db: {} } };
    const list = parsePluginList([pluginRow, project]);
    expect(list.map((p) => p.id)).toEqual(['herd@awesome-claude', 'herd@awesome-claude']);
    expect(list[0]).not.toHaveProperty('projectPath');
    expect(list[1]).toMatchObject({ scope: 'project', projectPath: '/r/app', mcpServers: ['github', 'db'] });
  });
  test('parseAvailable keeps installCount only when a number', () => {
    const row = { pluginId: 'a@m', name: 'a', description: 'd', marketplaceName: 'm', source: 's' };
    expect(parseAvailable({ installed: [], available: [{ ...row, installCount: 12 }, { ...row, pluginId: 'b@m', installCount: 'many' }, { name: 'no id' }] })).toEqual([
      { id: 'a@m', name: 'a', description: 'd', marketplace: 'm', installCount: 12 },
      { id: 'b@m', name: 'a', description: 'd', marketplace: 'm' },
    ]);
    expect(parseAvailable([])).toEqual([]);
  });
  test('parseMarketplaceList reads name, source, repo, url and installLocation', () => {
    expect(parseMarketplaceList([{ name: 'awesome-claude', source: 'directory', installLocation: '/x' }, { name: 'caveman', source: 'github', repo: 'JuliusBrussee/caveman', installLocation: '/y' }, { name: 'animate', source: 'git', url: 'https://github.com/cth9191/animate.git' }, null])).toEqual([
      { name: 'awesome-claude', source: 'directory', installLocation: '/x' },
      { name: 'caveman', source: 'github', repo: 'JuliusBrussee/caveman', installLocation: '/y' },
      { name: 'animate', source: 'git', url: 'https://github.com/cth9191/animate.git' },
    ]);
  });
  test('parseAvailable keeps the page of an object source as web, never the source', () => {
    const row = { pluginId: 'fd@dir', name: 'fd', description: 'd', marketplaceName: 'dir', source: { source: 'git-subdir', url: 'https://github.com/anthropics/claude-plugins-official', path: 'plugins/frontend-design', sha: 'c93' } };
    expect(parseAvailable({ installed: [], available: [row] })).toEqual([{ id: 'fd@dir', name: 'fd', description: 'd', marketplace: 'dir', web: 'https://github.com/anthropics/claude-plugins-official/tree/HEAD/plugins/frontend-design' }]);
  });
});

describe('runners never throw', () => {
  const ok = (stdout: string): Exec => () => Promise.resolve({ stdout });
  test('listAgents calls claude agents --json --all', async () => {
    const calls: (readonly string[])[] = [];
    const exec: Exec = (file, args) => {
      calls.push([file, ...args]);
      return Promise.resolve({ stdout: JSON.stringify([agentRow]) });
    };
    expect(await listAgents(exec)).toHaveLength(1);
    expect(calls).toEqual([['claude', 'agents', '--json', '--all']]);
  });
  test('listPlugins passes cwd to exec only when given', async () => {
    const seen: (ExecOptions | undefined)[] = [];
    const exec: Exec = (_file, _args, options) => {
      seen.push(options);
      return Promise.resolve({ stdout: '[]' });
    };
    await listPlugins(exec, '/r/app');
    await listPlugins(exec);
    expect(seen).toEqual([{ cwd: '/r/app' }, undefined]);
  });
  test('bad JSON gives an Error', async () => {
    expect(await listAgents(ok('not json'))).toBeInstanceOf(Error);
  });
  test('a failing process gives an Error', async () => {
    expect(await listPlugins(() => Promise.reject(new Error('ENOENT')))).toBeInstanceOf(Error);
  });
});

describe('computeSetup', () => {
  const plugin = (over: Partial<{ id: string; version: string; enabled: boolean }> = {}) => [
    { id: 'herd@awesome-claude', version: '0.0.1', scope: 'user', enabled: true, installedAt: '', lastUpdated: '', mcpServers: [], ...over },
  ];
  test('missing', () => {
    expect(computeSetup([], '0.0.1')).toEqual({ extension: 'ready', reporter: 'missing', mod: 'missing', legacy: false });
  });
  test('disabled', () => {
    expect(computeSetup(plugin({ enabled: false }), '0.0.1').reporter).toBe('disabled');
  });
  test('older than expected', () => {
    expect(computeSetup(plugin({ version: '0.0.1' }), '0.2.0').reporter).toBe('outdated');
  });
  test('newer counts as ready', () => {
    expect(computeSetup(plugin({ version: '0.10.0' }), '0.2.0').reporter).toBe('ready');
  });
  test('ready', () => {
    expect(computeSetup(plugin(), '0.0.1')).toEqual({ extension: 'ready', reporter: 'ready', mod: 'ready', legacy: false });
  });
  test('expects the version in the plugin manifest', () => {
    const manifest: unknown = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../../claude-plugins/herd/.claude-plugin/plugin.json'), 'utf8'));
    expect(manifest).toMatchObject({ version: HERD_PLUGIN_VERSION });
  });
  test('by default an installed 1.11.0 is ready and an older one, 1.10.0, 1.9.1, 1.9.0, 1.8.2, 1.8.1, 1.8.0, 1.7.0, 1.6.1, 1.6.0 and 1.5.0 included, needs an update', () => {
    expect(computeSetup(plugin({ version: '1.11.0' })).reporter).toBe('ready');
    expect(computeSetup(plugin({ version: '1.10.0' })).reporter).toBe('outdated');
    expect(computeSetup(plugin({ version: '1.9.1' })).reporter).toBe('outdated');
    expect(computeSetup(plugin({ version: '1.9.0' })).reporter).toBe('outdated');
    expect(computeSetup(plugin({ version: '1.8.2' })).reporter).toBe('outdated');
    expect(computeSetup(plugin({ version: '1.8.1' })).reporter).toBe('outdated');
    expect(computeSetup(plugin({ version: '1.8.0' })).reporter).toBe('outdated');
    expect(computeSetup(plugin({ version: '1.7.0' })).reporter).toBe('outdated');
    expect(computeSetup(plugin({ version: '1.6.1' })).reporter).toBe('outdated');
    expect(computeSetup(plugin({ version: '1.6.0' })).reporter).toBe('outdated');
    expect(computeSetup(plugin({ version: '1.5.0' })).reporter).toBe('outdated');
    expect(computeSetup(plugin({ version: '0.0.1' })).reporter).toBe('outdated');
  });
  test('unknown when the list failed', () => {
    expect(computeSetup(new Error('no claude'), '0.0.1')).toEqual({ extension: 'ready', reporter: 'unknown', mod: 'unknown', legacy: false });
  });
});

test('installCommands adds the marketplace then installs the plugin', () => {
  expect(installCommands('/r/herd')).toEqual([
    ['claude', 'plugin', 'marketplace', 'add', '/r/herd'],
    ['claude', 'plugin', 'install', 'herd@awesome-claude'],
  ]);
});

describe('setupCommands per plugin state', () => {
  test('missing: add the marketplace, then install', () => {
    expect(setupCommands('missing', '/r/herd', false)).toEqual([
      ['claude', 'plugin', 'marketplace', 'add', '/r/herd'],
      ['claude', 'plugin', 'install', 'herd@awesome-claude'],
    ]);
  });
  test('disabled: enable', () => {
    expect(setupCommands('disabled', '/r/herd', false)).toEqual([['claude', 'plugin', 'enable', 'herd@awesome-claude']]);
  });
  test('outdated: refresh the marketplace, then update', () => {
    expect(setupCommands('outdated', '/r/herd', false)).toEqual([
      ['claude', 'plugin', 'marketplace', 'update', 'awesome-claude'],
      ['claude', 'plugin', 'update', 'herd@awesome-claude'],
    ]);
  });
  test('ready and unknown: nothing to run', () => {
    expect(setupCommands('ready', '/r/herd', false)).toEqual([]);
    expect(setupCommands('unknown', '/r/herd', false)).toEqual([]);
  });
});

describe('moving from Fleet', () => {
  const old = (over: Partial<{ id: string }> = {}) => [
    { id: 'fleet@fleet-local', version: '0.0.1', scope: 'user', enabled: true, installedAt: '', lastUpdated: '', mcpServers: [], ...over },
  ];
  test('computeSetup marks legacy', () => {
    expect(computeSetup(old(), '1.0.0').legacy).toBe(true);
  });
  test('legacy plugin does not count as the new plugin', () => {
    expect(computeSetup(old(), '1.0.0').reporter).toBe('missing');
  });
  test('legacyRemoveCommands uninstalls the plugin, then removes its marketplace', () => {
    expect(legacyRemoveCommands()).toEqual([
      ['claude', 'plugin', 'uninstall', 'fleet@fleet-local'],
      ['claude', 'plugin', 'marketplace', 'remove', 'fleet-local'],
    ]);
  });
  test('legacy plugin: removal comes before the new install', () => {
    expect(setupCommands('missing', 'bnayae/awesome-claude', true)).toEqual([
      ['claude', 'plugin', 'uninstall', 'fleet@fleet-local'],
      ['claude', 'plugin', 'marketplace', 'remove', 'fleet-local'],
      ['claude', 'plugin', 'marketplace', 'add', 'bnayae/awesome-claude'],
      ['claude', 'plugin', 'install', 'herd@awesome-claude'],
    ]);
  });
});
