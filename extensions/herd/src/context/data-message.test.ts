import { join } from 'node:path';
import { userPlaces, type PluginDetails, type ScopeName, type ScopeSettings } from '@herd/claude-cli';
import { buildUnits, type Sources, type Unit } from '@herd/context-model';
import { parseToWebview } from '@herd/webview-context';
import { describe, expect, test } from 'vitest';
import { dataMessage, noteText, projectsFolderText, userFileText, type DataInput } from './data-message.js';

const EMPTY: ScopeSettings = { enabledPlugins: {}, skillOverrides: {}, deniedAgents: [], deniedSkills: [], widerSkillRules: [] };
const DETAILS: PluginDetails = {
  name: 'superpowers',
  version: '1.0.0',
  description: 'Skills library',
  skills: ['writing-plans'],
  agents: ['code-reviewer'],
  hooks: ['SessionStart'],
  mcpServers: [],
  alwaysOn: 235,
  parts: { 'writing-plans': { alwaysOn: 30, onInvoke: 2700 }, 'code-reviewer': { alwaysOn: 110, onInvoke: 1800 } },
};
const scopes: Record<ScopeName, ScopeSettings | null> = { user: EMPTY, project: EMPTY, local: EMPTY };
const sources: Sources = {
  installed: [{ id: 'superpowers@mk', version: '1.0.0', scope: 'user', enabled: true, installedAt: '2026-01-01T00:00:00Z', lastUpdated: '2026-01-02T00:00:00Z', mcpServers: [] }],
  available: [],
  details: { 'superpowers@mk': DETAILS },
  scopes,
  ownSkills: [{ name: 'pr', description: 'PR body', scope: 'user', path: '/h/s/pr/SKILL.md' }],
  ownAgents: [],
  ownMcp: [{ name: 'github', scope: 'project', disabled: false }],
  disabledMcp: [],
  favorites: [],
  web: { marketplaces: new Map(), manifests: new Map() },
};

function input(over: Partial<DataInput> = {}): DataInput {
  return { units: buildUnits(sources, 'per-entry'), notes: [], refreshedAt: 1, favorites: [], usage: null, repos: ['/r/api'], repo: '/r/api', importedAt: undefined, scopeErrors: {}, undo: {}, userFile: '~/.claude/settings.json', ...over };
}

describe('userFileText', () => {
  const home = join('/', 'h', 'me');
  test('is ~/.claude/settings.json with no CLAUDE_CONFIG_DIR', () => {
    expect(userFileText(userPlaces(home, undefined))).toBe('~/.claude/settings.json');
    expect(userFileText(userPlaces(home, ''))).toBe('~/.claude/settings.json');
    expect(userFileText(userPlaces(home, join(home, '.claude')))).toBe('~/.claude/settings.json');
  });
  test('is the real path, with a leading home folder shortened to ~', () => {
    expect(userFileText(userPlaces(home, join(home, 'cfg')))).toBe(`~${join('/', 'cfg', 'settings.json')}`);
    expect(userFileText(userPlaces(home, join('/', 'x', 'cfg')))).toBe(join('/', 'x', 'cfg', 'settings.json'));
    expect(userFileText(userPlaces(home, `${home}-other`))).toBe(join(`${home}-other`, 'settings.json'));
  });
});

describe('a home with a trailing separator', () => {
  const home = join('/', 'h', 'me');
  const places = { home: `${home}/`, configDir: join(home, 'cfg'), claudeJson: join(home, 'cfg', '.claude.json') };
  test('still shortens to ~', () => {
    expect(userFileText(places)).toBe(`~${join('/', 'cfg', 'settings.json')}`);
    expect(projectsFolderText(places)).toBe(`~${join('/', 'cfg', 'projects')}`);
  });
});

describe('projectsFolderText', () => {
  const home = join('/', 'h', 'me');
  test('is ~/.claude/projects with no CLAUDE_CONFIG_DIR', () => {
    expect(projectsFolderText(userPlaces(home, undefined))).toBe('~/.claude/projects');
    expect(projectsFolderText(userPlaces(home, join(home, '.claude')))).toBe('~/.claude/projects');
  });
  test('is the real folder, with a leading home folder shortened to ~', () => {
    expect(projectsFolderText(userPlaces(home, join(home, 'cfg')))).toBe(`~${join('/', 'cfg', 'projects')}`);
    expect(projectsFolderText(userPlaces(home, join('/', 'x', 'cfg')))).toBe(join('/', 'x', 'cfg', 'projects'));
  });
});

describe('dataMessage', () => {
  test('the user file passes through', () => {
    expect(dataMessage(input({ userFile: '/x/cfg/settings.json' })).userFile).toBe('/x/cfg/settings.json');
  });

  test('the webview accepts what the host sends', () => {
    const cases: DataInput[] = [
      input({ usage: null }),
      input({ usage: { counts: { 'skill:pr': 2 }, partial: true }, importedAt: 1_700_000_000_000 }),
      input({ repo: null }),
    ];
    for (const c of cases) expect(parseToWebview(JSON.parse(JSON.stringify(dataMessage(c))))).not.toBeNull();
  });

  test('partial usage adds exactly one imported note', () => {
    const message = dataMessage(input({ usage: { counts: {}, partial: true }, importedAt: 1_700_000_000_000, notes: ['Usage: partial, stale', 'other'] }));
    const partial = message.notes.filter((n) => n.startsWith('Usage: partial'));
    expect(partial).toHaveLength(1);
    expect(partial[0]?.startsWith('Usage: partial, imported ')).toBe(true);
    expect(message.notes).toContain('other');
  });

  test('scope errors pass through and the webview accepts them', () => {
    const message = dataMessage(input({ scopeErrors: { project: 'bad json' } }));
    expect(message.scopeErrors).toEqual({ project: 'bad json' });
    expect(parseToWebview(JSON.parse(JSON.stringify(message)))).toEqual(message);
  });

  test('undo changes pass through and the webview accepts them', () => {
    const undo = { 'skill:own/user/pr': [{ scope: 'project' as const, from: 'off' as const, to: 'unset' as const }, { scope: 'user' as const, from: 'on' as const, to: 'off' as const, cannot: 'why' }] };
    const message = dataMessage(input({ undo }));
    expect(message.undo).toEqual(undo);
    expect(parseToWebview(JSON.parse(JSON.stringify(message)))).toEqual(message);
  });

  test('favorites come from the input', () => {
    const units = buildUnits(sources, 'per-entry');
    const id = units[0]?.id ?? '';
    const message = dataMessage(input({ units, favorites: [id] }));
    expect(message.units.find((u) => u.id === id)?.favorite).toBe(true);
  });
});

describe('noteText', () => {
  const base: Unit = { id: 'u', kind: 'skill', name: 'n', description: '', installed: true, segments: {}, effective: null, switchable: 'plugin-only', usageKey: 'k', favorite: false };
  test('says blocked, not off, for a unit with block', () => {
    const blockable: Unit = { ...base, block: { project: 'unset' } };
    expect(noteText(blockable, 'project', 'off')).toBe('Project: blocked');
    expect(noteText(blockable, 'project', 'unset')).toBe('Project: not set');
  });
  test('says off for a unit without block', () => {
    expect(noteText(base, 'user', 'off')).toBe('User: off');
  });
});
