import { describe, expect, test } from 'vitest';
import { computeSetup, installCommands, setupCommands, listAgents, listPlugins, parseAgentsList, parseAvailable, parseMarketplaceList, parsePluginList, type Exec, type ExecOptions } from './index.js';

const agentRow = { pid: 4126, cwd: '/r/fleet', kind: 'interactive', startedAt: 1795700707528, sessionId: 'b877', name: 'fleet-67', status: 'busy' };
const pluginRow = { id: 'fleet@fleet-local', version: '0.0.1', scope: 'user', enabled: true, installPath: '/x', installedAt: '2026', lastUpdated: '2026', projectEnabled: false };

describe('parsers', () => {
  test('parseAgentsList reads real rows and drops malformed ones', () => {
    expect(parseAgentsList([agentRow, { pid: 'x' }, 7])).toEqual([
      { sessionId: 'b877', cwd: '/r/fleet', name: 'fleet-67', status: 'busy', startedAt: 1795700707528, pid: 4126, kind: 'interactive' },
    ]);
    expect(parseAgentsList({})).toEqual([]);
  });
  test('parsePluginList reads id, version, scope, enabled, dates', () => {
    expect(parsePluginList([pluginRow, { id: 3 }])).toEqual([
      { id: 'fleet@fleet-local', version: '0.0.1', scope: 'user', enabled: true, installedAt: '2026', lastUpdated: '2026', mcpServers: [] },
    ]);
  });
  test('parsePluginList keeps duplicate ids and reads projectPath and mcpServers keys', () => {
    const project = { ...pluginRow, scope: 'project', projectPath: '/r/app', mcpServers: { github: { command: 'x' }, db: {} } };
    const list = parsePluginList([pluginRow, project]);
    expect(list.map((p) => p.id)).toEqual(['fleet@fleet-local', 'fleet@fleet-local']);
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
  test('parseMarketplaceList reads name and source', () => {
    expect(parseMarketplaceList([{ name: 'fleet-local', source: 'directory', installLocation: '/x' }, null])).toEqual([{ name: 'fleet-local', source: 'directory' }]);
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
  const plugin = (over: Partial<{ version: string; enabled: boolean }> = {}) => [
    { id: 'fleet@fleet-local', version: '0.0.1', scope: 'user', enabled: true, installedAt: '', lastUpdated: '', mcpServers: [], ...over },
  ];
  test('missing', () => {
    expect(computeSetup([], '0.0.1')).toEqual({ extension: 'ready', reporter: 'missing', mod: 'missing' });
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
    expect(computeSetup(plugin(), '0.0.1')).toEqual({ extension: 'ready', reporter: 'ready', mod: 'ready' });
  });
  test('unknown when the list failed', () => {
    expect(computeSetup(new Error('no claude'), '0.0.1')).toEqual({ extension: 'ready', reporter: 'unknown', mod: 'unknown' });
  });
});

test('installCommands adds the marketplace then installs the plugin', () => {
  expect(installCommands('/r/fleet')).toEqual([
    ['claude', 'plugin', 'marketplace', 'add', '/r/fleet'],
    ['claude', 'plugin', 'install', 'fleet@fleet-local'],
  ]);
});

describe('setupCommands per plugin state', () => {
  test('missing: add the marketplace, then install', () => {
    expect(setupCommands('missing', '/r/fleet')).toEqual([
      ['claude', 'plugin', 'marketplace', 'add', '/r/fleet'],
      ['claude', 'plugin', 'install', 'fleet@fleet-local'],
    ]);
  });
  test('disabled: enable', () => {
    expect(setupCommands('disabled', '/r/fleet')).toEqual([['claude', 'plugin', 'enable', 'fleet@fleet-local']]);
  });
  test('outdated: refresh the marketplace, then update', () => {
    expect(setupCommands('outdated', '/r/fleet')).toEqual([
      ['claude', 'plugin', 'marketplace', 'update', 'fleet-local'],
      ['claude', 'plugin', 'update', 'fleet@fleet-local'],
    ]);
  });
  test('ready and unknown: nothing to run', () => {
    expect(setupCommands('ready', '/r/fleet')).toEqual([]);
    expect(setupCommands('unknown', '/r/fleet')).toEqual([]);
  });
});
