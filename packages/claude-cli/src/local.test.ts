import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { disabledMcp, listOwnAgents, listOwnMcp, listOwnSkills, readMarketplaceWeb, readPluginManifestWeb, readScopeSettings, settingsPath, userPlaces, type UserPlaces } from './local.js';

let root = '';
let home = '';
let repo = '';

/** The default places: no CLAUDE_CONFIG_DIR. */
function user(): UserPlaces {
  return userPlaces(home, undefined);
}

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ctx-local-'));
  home = join(root, 'home');
  repo = join(root, 'repo');
  mkdirSync(home);
  mkdirSync(repo);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('readScopeSettings', () => {
  it('reads the three files', () => {
    put(join(home, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'a@m': true }, other: 1 }));
    put(join(repo, '.claude/settings.json'), JSON.stringify({ skillOverrides: { pr: 'off', x: 3 } }));
    put(join(repo, '.claude/settings.local.json'), JSON.stringify({ enabledPlugins: { 'a@m': false, 'b@m': 'yes' }, permissions: { deny: ['Agent(reviewer)', 'Bash(rm)', 7] } }));
    const s = readScopeSettings(user(), repo);
    expect(s.user).toEqual({ enabledPlugins: { 'a@m': true }, skillOverrides: {}, deniedAgents: [], deniedSkills: [], widerSkillRules: [] });
    expect(s.project).toEqual({ enabledPlugins: {}, skillOverrides: { pr: 'off' }, deniedAgents: [], deniedSkills: [], widerSkillRules: [] });
    expect(s.local).toEqual({ enabledPlugins: { 'a@m': false }, skillOverrides: {}, deniedAgents: ['reviewer'], deniedSkills: [], widerSkillRules: [] });
  });

  it('reads only exact Skill deny rules into deniedSkills', () => {
    put(join(repo, '.claude/settings.json'), JSON.stringify({ permissions: { deny: ['Skill(mp:wizard)', 'Skill(wizard *)', 'Skill(a)b)', 'Agent(x)'] } }));
    const s = readScopeSettings(user(), repo);
    expect(s.project?.deniedSkills).toEqual(['mp:wizard']);
    expect(s.project?.deniedAgents).toEqual(['x']);
  });

  it('reads the wider Skill deny rules as written, and no partial glob', () => {
    const deny = ['Skill(mp:*)', 'Skill(wizard)', 'Skill(*)', 'Skill', 'Skill(mp:wiz*)', 'Skill(wiz*)', 'Skill(mp:wizard)', 'Skill(*:*)', 'Skill()', 'Agent(x)'];
    put(join(repo, '.claude/settings.local.json'), JSON.stringify({ permissions: { deny } }));
    const s = readScopeSettings(user(), repo);
    expect(s.local?.widerSkillRules).toEqual(['Skill(mp:*)', 'Skill(wizard)', 'Skill(*)', 'Skill']);
    expect(s.local?.deniedSkills).toEqual(['wizard', 'mp:wizard']);
  });

  it('gives empty settings for a missing file', () => {
    expect(readScopeSettings(user(), repo).user).toEqual({ enabledPlugins: {}, skillOverrides: {}, deniedAgents: [], deniedSkills: [], widerSkillRules: [] });
  });

  it('bad JSON gives error and keeps other scopes', () => {
    put(join(home, '.claude/settings.json'), '{ nope');
    put(join(repo, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'a@m': true } }));
    const s = readScopeSettings(user(), repo);
    expect(s.user?.error).toBeTypeOf('string');
    expect(s.user?.enabledPlugins).toEqual({});
    expect(s.project?.enabledPlugins).toEqual({ 'a@m': true });
    expect(s.project?.error).toBeUndefined();
  });

  it('a non-object file gives error', () => {
    put(join(home, '.claude/settings.json'), '[]');
    expect(readScopeSettings(user(), repo).user?.error).toBeTypeOf('string');
  });

  it('no repo gives null project and local', () => {
    const s = readScopeSettings(user(), null);
    expect(s.project).toBeNull();
    expect(s.local).toBeNull();
    expect(s.user).not.toBeNull();
  });

  it('settingsPath names the three files', () => {
    expect(settingsPath(user(), repo, 'user')).toBe(join(home, '.claude/settings.json'));
    expect(settingsPath(user(), repo, 'project')).toBe(join(repo, '.claude/settings.json'));
    expect(settingsPath(user(), repo, 'local')).toBe(join(repo, '.claude/settings.local.json'));
  });
});

describe('own skills and agents', () => {
  it('listOwnSkills reads frontmatter', () => {
    put(join(home, '.claude/skills/pr/SKILL.md'), '---\nname: pr\ndescription: "Write a PR body"\n---\nBody\n');
    put(join(home, '.claude/skills/nodesc/SKILL.md'), '---\nname: nodesc\n---\nBody\n');
    put(join(home, '.claude/skills/plain/SKILL.md'), 'No frontmatter\n');
    put(join(home, '.claude/skills/empty/notskill.md'), 'x');
    put(join(repo, '.claude/skills/local-one/SKILL.md'), '---\ndescription: Repo skill\n---\n');
    const items = listOwnSkills(home, repo);
    const byName = Object.fromEntries(items.map((i) => [i.name, i]));
    expect(byName['pr']).toMatchObject({ description: 'Write a PR body', scope: 'user', path: join(home, '.claude/skills/pr/SKILL.md') });
    expect(byName['nodesc']?.description).toBe('');
    expect(byName['plain']).toMatchObject({ name: 'plain', description: '' });
    expect(byName['local-one']).toMatchObject({ description: 'Repo skill', scope: 'project' });
    expect(items).toHaveLength(4);
  });

  it('listOwnSkills with no folders or no repo gives empty', () => {
    expect(listOwnSkills(home, null)).toEqual([]);
  });

  it('listOwnAgents reads agents/*.md frontmatter', () => {
    put(join(repo, '.claude/agents/reviewer.md'), '---\nname: code-reviewer\ndescription: Reviews code\n---\n');
    put(join(home, '.claude/agents/helper.md'), 'text');
    put(join(home, '.claude/agents/ignore.txt'), 'x');
    const items = listOwnAgents(home, repo);
    expect(items.map((i) => [i.name, i.scope, i.description])).toEqual([
      ['helper', 'user', ''],
      ['code-reviewer', 'project', 'Reviews code'],
    ]);
  });
});

describe('frontmatter block scalars', () => {
  it('reads | and > descriptions from the indented lines', () => {
    put(join(home, '.claude/skills/lit/SKILL.md'), '---\nname: lit\ndescription: |\n  line one\n  line two\nother: x\n---\n');
    put(join(home, '.claude/skills/fold/SKILL.md'), '---\nname: fold\ndescription: >-\n  part one\n  part two\n---\n');
    const byName = Object.fromEntries(listOwnSkills(home, null).map((i) => [i.name, i.description]));
    expect(byName['lit']).toBe('line one\nline two');
    expect(byName['fold']).toBe('part one part two');
  });
});

describe('blank lines in block scalars', () => {
  it('keeps paragraphs and trims trailing blanks', () => {
    put(join(home, '.claude/skills/lit/SKILL.md'), '---\nname: lit\ndescription: |\n  one\n\n  two\n\nother: x\n---\n');
    put(join(home, '.claude/skills/fold/SKILL.md'), '---\nname: fold\ndescription: >\n  a\n  b\n\n  c\n\n---\n');
    const byName = Object.fromEntries(listOwnSkills(home, null).map((i) => [i.name, i.description]));
    expect(byName['lit']).toBe('one\n\ntwo');
    expect(byName['fold']).toBe('a b\nc');
  });
});

describe('unreadable ~/.claude.json', () => {
  it.skipIf(process.getuid?.() === 0)('gives no entries and never throws', () => {
    const file = join(home, '.claude.json');
    put(file, JSON.stringify({ mcpServers: { u1: {} }, projects: { [repo]: { disabledMcpServers: ['x'] } } }));
    chmodSync(file, 0o000);
    try {
      expect(listOwnMcp(user(), repo)).toEqual([]);
      expect(disabledMcp(user(), repo)).toEqual([]);
    } finally {
      chmodSync(file, 0o600);
    }
  });
});

describe('unreadable settings', () => {
  it.skipIf(process.getuid?.() === 0)('a file that cannot be read gives error, not empty settings', () => {
    const file = join(home, '.claude/settings.json');
    put(file, '{}');
    chmodSync(file, 0o000);
    try {
      expect(readScopeSettings(user(), null).user?.error).toBeTypeOf('string');
    } finally {
      chmodSync(file, 0o600);
    }
  });
});

describe('own MCP', () => {
  it('listOwnMcp reads user, local and project, and marks disabled', () => {
    put(
      join(home, '.claude.json'),
      JSON.stringify({
        mcpServers: { u1: {} },
        projects: {
          [repo]: { mcpServers: { l1: {} }, disabledMcpServers: ['p1', 'plugin:x:y', 'claude.ai Gmail'], mcpContextUris: ['ignored'] },
          '/other': { mcpServers: { nope: {} } },
        },
      }),
    );
    put(join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { p1: {}, p2: {} } }));
    expect(listOwnMcp(user(), repo)).toEqual([
      { name: 'u1', scope: 'user', disabled: false },
      { name: 'l1', scope: 'local', disabled: false },
      { name: 'p1', scope: 'project', disabled: true },
      { name: 'p2', scope: 'project', disabled: false },
    ]);
    expect(disabledMcp(user(), repo)).toEqual(['p1', 'plugin:x:y']);
  });

  it('never throws on broken files', () => {
    put(join(home, '.claude.json'), '{ nope');
    put(join(repo, '.mcp.json'), '[]');
    expect(listOwnMcp(user(), repo)).toEqual([]);
    expect(disabledMcp(user(), repo)).toEqual([]);
    expect(listOwnMcp(user(), null)).toEqual([]);
  });
});

describe('userPlaces', () => {
  it('unset or empty: settings in <home>/.claude, .claude.json in home', () => {
    const expected = { home, configDir: join(home, '.claude'), claudeJson: join(home, '.claude.json') };
    expect(userPlaces(home, undefined)).toEqual(expected);
    expect(userPlaces(home, '')).toEqual(expected);
  });

  it('another folder holds settings and .claude.json, home stays', () => {
    const dir = join(root, 'cfg');
    expect(userPlaces(home, dir)).toEqual({ home, configDir: dir, claudeJson: join(dir, '.claude.json') });
  });

  it('<home>/.claude itself moves .claude.json into it', () => {
    const dir = join(home, '.claude');
    expect(userPlaces(home, dir)).toEqual({ home, configDir: dir, claudeJson: join(home, '.claude', '.claude.json') });
    expect(userPlaces(home, `${dir}/`).claudeJson).toBe(join(home, '.claude', '.claude.json'));
  });

  it('a relative or trailing-separator home is resolved in both branches', () => {
    const rel = userPlaces('rel/home', undefined);
    expect(rel).toEqual({ home: resolve('rel/home'), configDir: join(resolve('rel/home'), '.claude'), claudeJson: join(resolve('rel/home'), '.claude.json') });
    expect(userPlaces(`${home}/`, undefined).home).toBe(home);
    expect(userPlaces(`${home}/`, join(root, 'cfg')).home).toBe(home);
  });

  it('a relative folder is resolved', () => {
    expect(userPlaces(home, 'rel/cfg')).toEqual({ home, configDir: resolve('rel/cfg'), claudeJson: join(resolve('rel/cfg'), '.claude.json') });
  });
});

describe('CLAUDE_CONFIG_DIR set to another folder', () => {
  let dir = '';
  let moved: UserPlaces = userPlaces('', undefined);
  beforeEach(() => {
    dir = join(root, 'cfg');
    moved = userPlaces(home, dir);
  });

  it('settingsPath and readScopeSettings use <configDir>/settings.json', () => {
    expect(settingsPath(moved, repo, 'user')).toBe(join(dir, 'settings.json'));
    expect(settingsPath(moved, repo, 'project')).toBe(join(repo, '.claude/settings.json'));
    put(join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'a@m': true } }));
    put(join(home, '.claude/settings.json'), '{ nope');
    const s = readScopeSettings(moved, repo);
    expect(s.user).toEqual({ enabledPlugins: { 'a@m': true }, skillOverrides: {}, deniedAgents: [], deniedSkills: [], widerSkillRules: [] });
  });

  it('listOwnMcp and disabledMcp read <configDir>/.claude.json, not <home>/.claude.json', () => {
    put(join(home, '.claude.json'), JSON.stringify({ mcpServers: { wrong: {} }, projects: { [repo]: { disabledMcpServers: ['wrong'] } } }));
    put(join(dir, '.claude.json'), JSON.stringify({ mcpServers: { u1: {} }, projects: { [repo]: { disabledMcpServers: ['u1'] } } }));
    expect(listOwnMcp(moved, repo)).toEqual([{ name: 'u1', scope: 'user', disabled: true }]);
    expect(disabledMcp(moved, repo)).toEqual(['u1']);
  });

  it('listOwnSkills and listOwnAgents still read <home>/.claude', () => {
    put(join(home, '.claude/skills/pr/SKILL.md'), '---\nname: pr\n---\n');
    put(join(dir, 'skills/moved/SKILL.md'), '---\nname: moved\n---\n');
    put(join(home, '.claude/agents/helper.md'), 'text');
    put(join(dir, 'agents/moved.md'), 'text');
    expect(listOwnSkills(home, null).map((i) => i.name)).toEqual(['pr']);
    expect(listOwnAgents(home, null).map((i) => i.name)).toEqual(['helper']);
  });
});

describe('web link readers', () => {
  it('readMarketplaceWeb reads <installLocation>/.claude-plugin/marketplace.json', () => {
    const at = join(root, 'mk');
    put(join(at, '.claude-plugin', 'marketplace.json'), JSON.stringify({ plugins: [{ name: 'herd', source: './claude-plugins/herd' }] }));
    const row = { name: 'awesome-claude', source: 'github', repo: 'bnayae/awesome-claude', installLocation: at };
    expect(readMarketplaceWeb(row).plugins.get('herd')).toBe('https://github.com/bnayae/awesome-claude/tree/HEAD/claude-plugins/herd');
  });
  it('readMarketplaceWeb gives only the page with no location, no file or a broken file', () => {
    const page = { page: 'https://github.com/o/r', plugins: new Map() };
    expect(readMarketplaceWeb({ name: 'm', source: 'github', repo: 'o/r' })).toEqual(page);
    expect(readMarketplaceWeb({ name: 'm', source: 'github', repo: 'o/r', installLocation: join(root, 'none') })).toEqual(page);
    put(join(root, 'bad', '.claude-plugin', 'marketplace.json'), '{ not json');
    expect(readMarketplaceWeb({ name: 'm', source: 'github', repo: 'o/r', installLocation: join(root, 'bad') })).toEqual(page);
  });
  it('readPluginManifestWeb reads <installPath>/.claude-plugin/plugin.json', () => {
    put(join(root, 'p', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'p', repository: 'https://github.com/vercel/vercel-plugin' }));
    expect(readPluginManifestWeb(join(root, 'p'))).toBe('https://github.com/vercel/vercel-plugin');
    expect(readPluginManifestWeb(join(root, 'none'))).toBeUndefined();
  });
});
