import { describe, expect, it } from 'vitest';
import type { AvailablePlugin, InstalledPlugin, PluginDetails, ScopeName, ScopeSettings } from '@herd/claude-cli';
import { buildUnits, effectiveState, usageKeyFor, type Seg, type Sources, type Unit } from './unit.js';

const EMPTY: ScopeSettings = { enabledPlugins: {}, skillOverrides: {}, deniedAgents: [], deniedSkills: [], widerSkillRules: [] };

function row(over: Partial<InstalledPlugin> = {}): InstalledPlugin {
  return { id: 'superpowers@claude-plugins-official', version: '1.0.0', scope: 'user', enabled: true, installedAt: '2026-01-01T00:00:00Z', lastUpdated: '2026-01-02T00:00:00Z', mcpServers: [], ...over };
}

const DETAILS: PluginDetails = {
  name: 'superpowers',
  version: '1.0.0',
  description: 'Skills library',
  skills: ['writing-plans'],
  agents: ['code-reviewer'],
  hooks: [],
  mcpServers: [],
  alwaysOn: 235,
  parts: { 'writing-plans': { alwaysOn: 30, onInvoke: 2700 }, 'code-reviewer': { alwaysOn: 110, onInvoke: 1800 } },
};

function sources(over: Partial<Sources> = {}): Sources {
  const scopes: Record<ScopeName, ScopeSettings | null> = { user: EMPTY, project: EMPTY, local: EMPTY };
  return { installed: [], available: [], details: {}, scopes, ownSkills: [], ownAgents: [], ownMcp: [], disabledMcp: [], favorites: [], web: { marketplaces: new Map(), manifests: new Map() }, ...over };
}

function find(units: Unit[], id: string): Unit {
  const unit = units.find((u) => u.id === id);
  if (unit === undefined) throw new Error(`no unit ${id}; have ${units.map((u) => u.id).join(', ')}`);
  return unit;
}

describe('effectiveState', () => {
  it('per-entry: local off beats user on', () => {
    expect(effectiveState({ user: 'on', local: 'off' }, 'per-entry')).toBe(false);
  });
  it('per-entry: an unset local falls through to project, then user', () => {
    expect(effectiveState({ user: 'on', project: 'unset', local: 'unset' }, 'per-entry')).toBe(true);
    expect(effectiveState({ user: 'off', project: 'on', local: 'unset' }, 'per-entry')).toBe(true);
  });
  it('all unset gives null', () => {
    expect(effectiveState({ user: 'unset', project: 'unset', local: 'unset' }, 'per-entry')).toBeNull();
    expect(effectiveState({}, 'per-entry')).toBeNull();
    expect(effectiveState({}, 'whole')).toBeNull();
  });
  it('locked counts as on', () => {
    const locked: Seg = 'locked';
    expect(effectiveState({ user: 'off', local: locked }, 'per-entry')).toBe(true);
  });
  it('whole: the most specific scope with a set value decides', () => {
    expect(effectiveState({ user: 'on', local: 'off' }, 'whole')).toBe(false);
  });
});

describe('usageKeyFor', () => {
  it('builds the raw forms', () => {
    expect(usageKeyFor({ kind: 'skill', name: 'writing-plans', plugin: 'superpowers' })).toBe('skill:superpowers:writing-plans');
    expect(usageKeyFor({ kind: 'skill', name: 'pr' })).toBe('skill:pr');
    expect(usageKeyFor({ kind: 'agent', name: 'code-reviewer', plugin: 'superpowers' })).toBe('agent:superpowers:code-reviewer');
    expect(usageKeyFor({ kind: 'agent', name: 'helper' })).toBe('agent:helper');
    expect(usageKeyFor({ kind: 'mcp', name: 'postman', plugin: 'postman' })).toBe('mcp:plugin_postman_postman');
    expect(usageKeyFor({ kind: 'mcp', name: 'github' })).toBe('mcp:github');
    expect(usageKeyFor({ kind: 'plugin', name: 'superpowers' })).toBe('plugin:superpowers');
  });
});

describe('buildUnits', () => {
  it('one plugin installed at two scopes is one unit', () => {
    const units = buildUnits(
      sources({
        installed: [row(), row({ scope: 'project', projectPath: '/repo', installedAt: '2026-03-01T00:00:00Z', lastUpdated: '2026-02-01T00:00:00Z' }), row({ scope: 'local', projectPath: '/repo', installedAt: '' })],
        scopes: { user: { ...EMPTY, enabledPlugins: { 'superpowers@claude-plugins-official': true } }, project: EMPTY, local: { ...EMPTY, enabledPlugins: { 'superpowers@claude-plugins-official': false } } },
      }),
      'per-entry',
    );
    const plugins = units.filter((u) => u.kind === 'plugin');
    expect(plugins).toHaveLength(1);
    expect(plugins[0]).toMatchObject({
      id: 'plugin:superpowers@claude-plugins-official',
      name: 'superpowers',
      marketplace: 'claude-plugins-official',
      installed: true,
      segments: { user: 'on', project: 'unset', local: 'off' },
      effective: false,
      switchable: 'yes',
      addedAt: '2026-03-01T00:00:00Z',
      usageKey: 'plugin:superpowers',
      favorite: false,
    });
  });

  it('omits segments for scopes without settings', () => {
    const scopes = { user: EMPTY, project: null, local: null };
    const plugin = find(buildUnits(sources({ installed: [row()], scopes }), 'per-entry'), 'plugin:superpowers@claude-plugins-official');
    expect(plugin.segments).toEqual({ user: 'unset' });
  });

  it('managed and synced plugins are read-only with reason', () => {
    const units = buildUnits(sources({ installed: [row({ id: 'a@m', scope: 'managed' }), row({ id: 'b@m', scope: 'synced' })] }), 'per-entry');
    expect(find(units, 'plugin:a@m')).toMatchObject({ switchable: 'read-only', readOnlyReason: 'managed by your organization' });
    expect(find(units, 'plugin:b@m')).toMatchObject({ switchable: 'read-only', readOnlyReason: 'synced from claude.ai' });
  });

  it('plugin skills and agents are plugin-only and carry cost and usage keys', () => {
    const id = 'superpowers@claude-plugins-official';
    const units = buildUnits(sources({ installed: [row()], details: { [id]: DETAILS }, scopes: { user: { ...EMPTY, enabledPlugins: { [id]: true } }, project: EMPTY, local: EMPTY } }), 'per-entry');
    expect(find(units, 'plugin:' + id).cost).toBe(235);
    expect(find(units, 'skill:superpowers@claude-plugins-official/writing-plans')).toMatchObject({ switchable: 'plugin-only', plugin: 'superpowers', cost: 30, usageKey: 'skill:superpowers:writing-plans', effective: true, installed: true });
    expect(find(units, 'agent:superpowers@claude-plugins-official/code-reviewer')).toMatchObject({ switchable: 'plugin-only', cost: 110, usageKey: 'agent:superpowers:code-reviewer' });
  });

  it('a plugin skill has block per scope from Skill deny rules, and nothing else changes', () => {
    const id = 'superpowers@claude-plugins-official';
    const plain = buildUnits(sources({ installed: [row()], details: { [id]: DETAILS }, scopes: { user: { ...EMPTY, enabledPlugins: { [id]: true } }, project: EMPTY, local: EMPTY } }), 'per-entry');
    const blocked = buildUnits(sources({ installed: [row()], details: { [id]: DETAILS }, scopes: { user: { ...EMPTY, enabledPlugins: { [id]: true } }, project: { ...EMPTY, deniedSkills: ['superpowers:writing-plans'] }, local: EMPTY } }), 'per-entry');
    const skillId = 'skill:superpowers@claude-plugins-official/writing-plans';
    const { block: _none, ...before } = find(plain, skillId);
    const { block, ...after } = find(blocked, skillId);
    expect(block).toEqual({ user: 'unset', project: 'off', local: 'unset' });
    expect(find(plain, skillId).block).toEqual({ user: 'unset', project: 'unset', local: 'unset' });
    expect(after).toEqual(before);
    expect(find(blocked, 'agent:superpowers@claude-plugins-official/code-reviewer').block).toBeUndefined();
  });

  it('block has no key for a scope with no settings in view, and an own skill has none', () => {
    const id = 'superpowers@claude-plugins-official';
    const units = buildUnits(sources({ installed: [row()], details: { [id]: DETAILS }, ownSkills: [{ name: 'pr', description: '', scope: 'user', path: '/p' }], scopes: { user: EMPTY, project: null, local: null } }), 'per-entry');
    expect(find(units, 'skill:superpowers@claude-plugins-official/writing-plans').block).toEqual({ user: 'unset' });
    expect(find(units, 'skill:own/user/pr').block).toBeUndefined();
  });

  it('a wider Skill rule blocks the plugin skill at its scope and names the rule', () => {
    const id = 'mp@m';
    const details: PluginDetails = { ...DETAILS, name: 'mp', skills: ['wizard'], agents: [], parts: {} };
    const skillId = 'skill:mp@m/wizard';
    const at = (rule: string): Unit =>
      find(buildUnits(sources({ installed: [row({ id })], details: { [id]: details }, scopes: { user: { ...EMPTY, enabledPlugins: { [id]: true } }, project: EMPTY, local: { ...EMPTY, widerSkillRules: [rule] } } }), 'per-entry'), skillId);
    for (const rule of ['Skill(mp:*)', 'Skill(wizard)', 'Skill(*)', 'Skill']) {
      const u = at(rule);
      expect(u.blockedBy, rule).toEqual({ local: rule });
      expect(u.block, rule).toEqual({ user: 'unset', project: 'unset', local: 'off' });
      expect(u.effective, rule).toBe(true);
    }
    for (const rule of ['Skill(mp)', 'Skill(mp:wiz*)', 'Skill(other:*)', 'Skill(other)']) {
      const u = at(rule);
      expect(u.blockedBy, rule).toBeUndefined();
      expect(u.block, rule).toEqual({ user: 'unset', project: 'unset', local: 'unset' });
    }
  });

  it('a wider rule and the exact rule at one scope give one block, named by the wider rule', () => {
    const id = 'mp@m';
    const details: PluginDetails = { ...DETAILS, name: 'mp', skills: ['wizard'], agents: [], parts: {} };
    const both: ScopeSettings = { ...EMPTY, deniedSkills: ['wizard', 'mp:wizard'], widerSkillRules: ['Skill(wizard)'] };
    const u = find(buildUnits(sources({ installed: [row({ id })], details: { [id]: details }, scopes: { user: both, project: null, local: null } }), 'per-entry'), 'skill:mp@m/wizard');
    expect(u.block).toEqual({ user: 'off' });
    expect(u.blockedBy).toEqual({ user: 'Skill(wizard)' });
  });

  it('a plugin skill whose name a rule cannot hold gets no block', () => {
    const id = 'superpowers@claude-plugins-official';
    const details: PluginDetails = { ...DETAILS, skills: ['a*b', 'writing-plans'], parts: { ...DETAILS.parts, 'a*b': { alwaysOn: 1, onInvoke: 1 } } };
    const units = buildUnits(sources({ installed: [row()], details: { [id]: details } }), 'per-entry');
    expect(find(units, 'skill:superpowers@claude-plugins-official/a*b').block).toBeUndefined();
    expect(find(units, 'skill:superpowers@claude-plugins-official/writing-plans').block).toBeDefined();
  });

  it('plugin MCP servers are read-only, and follow disabledMcp for the repo', () => {
    const rows = [row({ id: 'postman@m', mcpServers: ['postman', 'other'] })];
    const scopes = { user: { ...EMPTY, enabledPlugins: { 'postman@m': true } }, project: EMPTY, local: EMPTY };
    const units = buildUnits(sources({ installed: rows, scopes, disabledMcp: ['plugin:postman:postman'] }), 'per-entry');
    expect(find(units, 'mcp:postman@m/postman')).toMatchObject({ switchable: 'read-only', readOnlyReason: 'switch it in Claude Code with /mcp (M5)', plugin: 'postman', usageKey: 'mcp:plugin_postman_postman', segments: { project: 'off' }, effective: false });
    expect(find(units, 'mcp:postman@m/other')).toMatchObject({ segments: { project: 'on' }, effective: true });
  });

  it('a plugin that is off makes its MCP servers off', () => {
    const scopes = { user: { ...EMPTY, enabledPlugins: { 'postman@m': false } }, project: EMPTY, local: EMPTY };
    const units = buildUnits(sources({ installed: [row({ id: 'postman@m', mcpServers: ['postman'] })], scopes }), 'per-entry');
    expect(find(units, 'mcp:postman@m/postman')).toMatchObject({ segments: { project: 'on' }, effective: false });
  });

  it('plugin MCP servers have no segment without a repo and follow the plugin', () => {
    const scopes = { user: { ...EMPTY, enabledPlugins: { 'postman@m': true } }, project: null, local: null };
    const units = buildUnits(sources({ installed: [row({ id: 'postman@m', mcpServers: ['postman'] })], scopes }), 'per-entry');
    expect(find(units, 'mcp:postman@m/postman')).toMatchObject({ segments: {}, effective: true, switchable: 'read-only' });
  });

  it('not-installed plugin has no parts', () => {
    const available: AvailablePlugin = { id: 'other@m', name: 'other', description: 'Does things', marketplace: 'm', installCount: 42 };
    const units = buildUnits(sources({ available: [available, { id: 'superpowers@claude-plugins-official', name: 'superpowers', description: 'x', marketplace: 'claude-plugins-official' }], installed: [row()], details: { 'other@m': DETAILS } }), 'per-entry');
    expect(units.filter((u) => u.id.includes('other'))).toHaveLength(1);
    expect(find(units, 'plugin:other@m')).toMatchObject({ installed: false, description: 'Does things', installCount: 42, effective: null, segments: {} });
    expect(units.filter((u) => u.id === 'plugin:superpowers@claude-plugins-official')).toHaveLength(1);
  });

  it('details Error leaves cost undefined and lists no parts', () => {
    const id = 'superpowers@claude-plugins-official';
    const units = buildUnits(sources({ installed: [row()], details: { [id]: new Error('boom') } }), 'per-entry');
    expect(find(units, 'plugin:' + id).cost).toBeUndefined();
    expect(find(units, 'plugin:' + id).detailsError).toBe(true);
    expect(units.filter((u) => u.kind !== 'plugin')).toEqual([]);
  });

  it('a plugin lists its hooks from details', () => {
    const id = 'superpowers@claude-plugins-official';
    const units = buildUnits(sources({ installed: [row()], details: { [id]: { ...DETAILS, hooks: ['SessionStart', 'UserPromptSubmit'] } } }), 'per-entry');
    expect(find(units, 'plugin:' + id).hooks).toEqual(['SessionStart', 'UserPromptSubmit']);
    expect(units.some((u) => u.name === 'SessionStart')).toBe(false);
  });

  it('a plugin with details, or still waiting for them, has no detailsError', () => {
    const id = 'superpowers@claude-plugins-official';
    expect(find(buildUnits(sources({ installed: [row()], details: { [id]: DETAILS } }), 'per-entry'), 'plugin:' + id).detailsError).toBeUndefined();
    expect(find(buildUnits(sources({ installed: [row()] }), 'per-entry'), 'plugin:' + id).detailsError).toBeUndefined();
  });

  it('skillOverrides name-only shows locked segment', () => {
    const units = buildUnits(
      sources({
        ownSkills: [{ name: 'pr', description: 'PR body', scope: 'user', path: '/h/.claude/skills/pr/SKILL.md' }],
        scopes: { user: { ...EMPTY, skillOverrides: { pr: 'name-only' } }, project: { ...EMPTY, skillOverrides: { pr: 'off' } }, local: { ...EMPTY, skillOverrides: { pr: 'on' } } },
      }),
      'per-entry',
    );
    expect(find(units, 'skill:own/user/pr')).toMatchObject({ segments: { user: 'locked', project: 'off', local: 'on' }, usageKey: 'skill:pr', installed: true, switchable: 'yes' });
  });

  it('own skill and own MCP cost stays undefined', () => {
    const units = buildUnits(
      sources({
        ownSkills: [{ name: 'pr', description: '', scope: 'project', path: '/r/.claude/skills/pr/SKILL.md' }],
        ownMcp: [{ name: 'github', scope: 'project', disabled: false }],
      }),
      'per-entry',
    );
    expect(find(units, 'skill:own/project/pr').cost).toBeUndefined();
    expect(find(units, 'mcp:own/project/github').cost).toBeUndefined();
  });

  it('own MCP: only project gets a segment, and it is read-only', () => {
    const units = buildUnits(
      sources({ ownMcp: [{ name: 'a', scope: 'project', disabled: true }, { name: 'b', scope: 'project', disabled: false }, { name: 'c', scope: 'user', disabled: false }, { name: 'd', scope: 'local', disabled: true }] }),
      'per-entry',
    );
    expect(find(units, 'mcp:own/project/a')).toMatchObject({ segments: { project: 'off' }, effective: false, switchable: 'read-only', readOnlyReason: 'switch it in Claude Code with /mcp (M5)', usageKey: 'mcp:a' });
    expect(find(units, 'mcp:own/project/b')).toMatchObject({ segments: { project: 'on' }, effective: true });
    expect(find(units, 'mcp:own/user/c')).toMatchObject({ segments: {}, effective: true, switchable: 'read-only' });
    expect(find(units, 'mcp:own/local/d')).toMatchObject({ segments: {}, effective: false });
  });

  it('own units are on by default: no override, no deny, not disabled', () => {
    const units = buildUnits(
      sources({
        ownSkills: [{ name: 'pr', description: '', scope: 'user', path: '/h/.claude/skills/pr/SKILL.md' }],
        ownAgents: [{ name: 'helper', description: '', scope: 'user', path: '/h/.claude/agents/helper.md' }],
        ownMcp: [{ name: 'github', scope: 'user', disabled: false }],
      }),
      'per-entry',
    );
    expect(find(units, 'skill:own/user/pr').effective).toBe(true);
    expect(find(units, 'agent:own/user/helper').effective).toBe(true);
    expect(find(units, 'mcp:own/user/github').effective).toBe(true);
  });

  it('own MCP with no repo is on, even when listed as disabled', () => {
    const units = buildUnits(sources({ scopes: { user: EMPTY, project: null, local: null }, ownMcp: [{ name: 'x', scope: 'user', disabled: true }] }), 'per-entry');
    expect(find(units, 'mcp:own/user/x').effective).toBe(true);
  });

  it('own agents: denied gives off, else unset; favorites are marked', () => {
    const units = buildUnits(
      sources({
        ownAgents: [{ name: 'helper', description: 'Helps', scope: 'user', path: '/h/.claude/agents/helper.md' }],
        scopes: { user: EMPTY, project: EMPTY, local: { ...EMPTY, deniedAgents: ['helper'] } },
        favorites: ['agent:own/user/helper'],
      }),
      'per-entry',
    );
    expect(find(units, 'agent:own/user/helper')).toMatchObject({ segments: { user: 'unset', project: 'unset', local: 'off' }, effective: false, switchable: 'yes', usageKey: 'agent:helper', favorite: true });
  });

  it('parts of two marketplaces with one plugin name get different ids', () => {
    const installed = [row({ id: 'mp@official' }), row({ id: 'mp@other' })];
    const details = { 'mp@official': { ...DETAILS, name: 'mp', skills: ['wizard'] }, 'mp@other': { ...DETAILS, name: 'mp', skills: ['wizard'] } };
    const units = buildUnits(sources({ installed, details }), 'per-entry');
    const ids = units.map((u) => u.id);
    expect(ids).toContain('skill:mp@official/wizard');
    expect(ids).toContain('skill:mp@other/wizard');
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('web links', () => {
  const ID = 'superpowers@claude-plugins-official';
  const market = (plugins: [string, string][], page?: string) => new Map([['claude-plugins-official', { ...(page === undefined ? {} : { page }), plugins: new Map(plugins) }]]);
  const avail: AvailablePlugin = { id: 'other@dir', name: 'other', description: '', marketplace: 'dir', web: 'https://github.com/o/other' };

  it('an installed plugin takes its marketplace entry; its parts carry no web', () => {
    const units = buildUnits(sources({ installed: [row()], details: { [ID]: DETAILS }, web: { marketplaces: market([['superpowers', 'https://github.com/obra/superpowers']]), manifests: new Map([[ID, 'https://manifest.example/']]) } }), 'per-entry');
    expect(find(units, `plugin:${ID}`).web).toBe('https://github.com/obra/superpowers');
    expect('web' in find(units, `skill:${ID}/writing-plans`)).toBe(false);
  });
  it('falls back in order: available row, manifest, marketplace page', () => {
    const web = (over: Partial<Sources>): string | undefined => find(buildUnits(sources({ installed: [row()], ...over }), 'per-entry'), `plugin:${ID}`).web;
    const page = 'https://github.com/anthropics/claude-plugins-official';
    expect(web({ available: [{ ...avail, id: ID, name: 'superpowers', marketplace: 'claude-plugins-official' }], web: { marketplaces: market([], page), manifests: new Map([[ID, 'https://manifest.example/']]) } })).toBe('https://github.com/o/other');
    expect(web({ web: { marketplaces: market([], page), manifests: new Map([[ID, 'https://manifest.example/']]) } })).toBe('https://manifest.example/');
    expect(web({ web: { marketplaces: market([], page), manifests: new Map() } })).toBe(page);
    expect(web({})).toBeUndefined();
  });
  it('a plugin that is not installed takes the page of its available row', () => {
    expect(find(buildUnits(sources({ available: [avail] }), 'per-entry'), 'plugin:other@dir').web).toBe('https://github.com/o/other');
  });
  it('a plugin named constructor and an own skill get no link', () => {
    const units = buildUnits(sources({ available: [{ id: 'constructor@dir', name: 'constructor', description: '', marketplace: 'dir' }], ownSkills: [{ name: 'pr', description: '', scope: 'user', path: '/h/pr/SKILL.md' }] }), 'per-entry');
    expect('web' in find(units, 'plugin:constructor@dir')).toBe(false);
    expect('web' in find(units, 'skill:own/user/pr')).toBe(false);
  });
});
