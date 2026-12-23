import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isRecord, type JsonRecord } from '@herd/model';
import { isExactRuleName } from './rule-name.js';
import type { Marketplace } from './plugins.js';
import type { McpEntry, OwnItem, ScopeName, ScopeSettings } from './types.js';
import { manifestPage, marketplaceWeb, type MarketplaceWeb } from './web.js';

const EMPTY: ScopeSettings = { enabledPlugins: {}, skillOverrides: {}, deniedAgents: [], deniedSkills: [], widerSkillRules: [] };
const AGENT_DENY = /^Agent\((.+)\)$/;
const SKILL_DENY = /^Skill\((.+)\)$/;
/** `Skill(<plugin>:*)`: a name with no colon, then `:*`. */
const PLUGIN_WILDCARD = /^([^:]+):\*$/;
const CLAUDE_AI_CONNECTOR = 'claude.ai ';

/** Where Claude Code keeps user-level files. `CLAUDE_CONFIG_DIR`, when set and not empty, moves the settings folder and `.claude.json`. */
export interface UserPlaces {
  /** The real home folder. Own skills and agents are read from `<home>/.claude`. */
  readonly home: string;
  /** The folder of `settings.json` and `projects/`. */
  readonly configDir: string;
  /** The `.claude.json` file. */
  readonly claudeJson: string;
}

/**
 * The user places for a home folder and the value of `CLAUDE_CONFIG_DIR`. An empty value counts as not set. All paths are resolved.
 * When set, `.claude.json` moves into that folder, also when the folder is `<home>/.claude` itself.
 */
export function userPlaces(home: string, configDir: string | undefined): UserPlaces {
  const root = resolve(home);
  if (configDir === undefined || configDir === '') return { home: root, configDir: join(root, '.claude'), claudeJson: join(root, '.claude.json') };
  const dir = resolve(configDir);
  return { home: root, configDir: dir, claudeJson: join(dir, '.claude.json') };
}

export function settingsPath(user: UserPlaces, repo: string, scope: ScopeName): string {
  if (scope === 'user') return join(user.configDir, 'settings.json');
  return join(repo, '.claude', scope === 'project' ? 'settings.json' : 'settings.local.json');
}

/** Missing file gives undefined. Any other read error (such as EACCES) gives the Error. */
function readText(path: string): string | Error | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return undefined;
    return e instanceof Error ? e : new Error(String(e));
  }
}

/** Reads a JSON object. A missing file gives undefined; a file that does not parse to an object gives an Error. */
function readJsonObject(path: string): JsonRecord | Error | undefined {
  const text = readText(path);
  if (text === undefined || text instanceof Error) return text;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : new Error(`${path} is not a JSON object`);
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

function pick<T>(source: unknown, keep: (value: unknown) => value is T): Record<string, T> {
  const out: Record<string, T> = {};
  if (!isRecord(source)) return out;
  for (const [key, value] of Object.entries(source)) if (keep(value)) out[key] = value;
  return out;
}

const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isString = (v: unknown): v is string => typeof v === 'string';

/**
 * True for a deny rule that blocks plugin skills beyond one exact name: `Skill`, `Skill(*)`, `Skill(<plugin>:*)` and
 * `Skill(<skill>)` (a name with no colon). Claude Code (checked 2026-12-21) does not block a plugin skill with any other glob.
 */
function isWiderSkillRule(entry: string): boolean {
  if (entry === 'Skill' || entry === 'Skill(*)') return true;
  const inner = SKILL_DENY.exec(entry)?.[1];
  if (inner === undefined) return false;
  const plugin = PLUGIN_WILDCARD.exec(inner)?.[1];
  if (plugin !== undefined) return isExactRuleName(plugin);
  return !inner.includes(':') && isExactRuleName(inner);
}

function readOne(path: string): ScopeSettings {
  const json = readJsonObject(path);
  if (json === undefined) return EMPTY;
  if (json instanceof Error) return { ...EMPTY, error: json.message };
  const permissions = json['permissions'];
  const deny = isRecord(permissions) && Array.isArray(permissions['deny']) ? permissions['deny'] : [];
  const deniedAgents: string[] = [];
  const deniedSkills: string[] = [];
  const widerSkillRules: string[] = [];
  for (const entry of deny) {
    if (typeof entry !== 'string') continue;
    const agent = AGENT_DENY.exec(entry)?.[1];
    if (agent !== undefined) deniedAgents.push(agent);
    const skill = SKILL_DENY.exec(entry)?.[1];
    if (skill !== undefined && isExactRuleName(skill)) deniedSkills.push(skill);
    if (isWiderSkillRule(entry)) widerSkillRules.push(entry);
  }
  return { enabledPlugins: pick(json['enabledPlugins'], isBool), skillOverrides: pick(json['skillOverrides'], isString), deniedAgents, deniedSkills, widerSkillRules };
}

/** Reads the three settings files. Never throws. No repo gives null for project and local. */
export function readScopeSettings(user: UserPlaces, repo: string | null): Record<ScopeName, ScopeSettings | null> {
  return {
    user: readOne(settingsPath(user, '', 'user')),
    project: repo === null ? null : readOne(settingsPath(user, repo, 'project')),
    local: repo === null ? null : readOne(settingsPath(user, repo, 'local')),
  };
}

/** Folds a `>` block: lines join with spaces, a blank line becomes a newline. */
function fold(body: readonly string[]): string {
  let text = '';
  for (const line of body) {
    if (line === '') text += '\n';
    else text += text === '' || text.endsWith('\n') ? line : ` ${line}`;
  }
  return text;
}

/** Reads `key: value` lines between the leading `---` lines. No YAML: quotes are stripped and `|` or `>` blocks are read. */
function frontmatter(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return out;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.trim() === '---') break;
    const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    const key = match?.[1];
    const raw = match?.[2]?.trim();
    if (key === undefined || raw === undefined) continue;
    const block = /^([|>])[+-]?$/.exec(raw)?.[1];
    if (block === undefined) {
      out[key] = /^(["']).*\1$/.test(raw) && raw.length >= 2 ? raw.slice(1, -1) : raw;
      continue;
    }
    const body: string[] = [];
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1] ?? '') || (lines[i + 1] ?? '').trim() === '')) {
      i++;
      body.push((lines[i] ?? '').trim());
    }
    while (body.length > 0 && body[body.length - 1] === '') body.pop();
    out[key] = block === '|' ? body.join('\n') : fold(body);
  }
  return out;
}

function listDir(path: string): string[] {
  try {
    return readdirSync(path).sort();
  } catch {
    return [];
  }
}

function item(file: string, fallbackName: string, scope: OwnItem['scope']): OwnItem | undefined {
  const text = readText(file);
  if (typeof text !== 'string') return undefined;
  const meta = frontmatter(text);
  const name = meta['name'];
  return { name: name === undefined || name === '' ? fallbackName : name, description: meta['description'] ?? '', scope, path: file };
}

function roots(home: string, repo: string | null): [OwnItem['scope'], string][] {
  return repo === null ? [['user', join(home, '.claude')]] : [['user', join(home, '.claude')], ['project', join(repo, '.claude')]];
}

/** Own skills from `<home>/.claude/skills` and `<repo>/.claude/skills`. `CLAUDE_CONFIG_DIR` does not move them. */
export function listOwnSkills(home: string, repo: string | null): OwnItem[] {
  const out: OwnItem[] = [];
  for (const [scope, base] of roots(home, repo)) {
    for (const folder of listDir(join(base, 'skills'))) {
      const found = item(join(base, 'skills', folder, 'SKILL.md'), folder, scope);
      if (found !== undefined) out.push(found);
    }
  }
  return out;
}

/** Own agents from `<home>/.claude/agents` and `<repo>/.claude/agents`. `CLAUDE_CONFIG_DIR` does not move them. */
export function listOwnAgents(home: string, repo: string | null): OwnItem[] {
  const out: OwnItem[] = [];
  for (const [scope, base] of roots(home, repo)) {
    for (const file of listDir(join(base, 'agents'))) {
      if (!file.endsWith('.md')) continue;
      const found = item(join(base, 'agents', file), file.slice(0, -3), scope);
      if (found !== undefined) out.push(found);
    }
  }
  return out;
}

function serverNames(source: unknown): string[] {
  return isRecord(source) ? Object.keys(source) : [];
}

function claudeJsonProject(places: UserPlaces, repo: string | null): { user: JsonRecord | undefined; project: JsonRecord | undefined } {
  const json = readJsonObject(places.claudeJson);
  if (json === undefined || json instanceof Error) return { user: undefined, project: undefined };
  const projects = json['projects'];
  const entry = repo !== null && isRecord(projects) && Object.hasOwn(projects, repo) ? projects[repo] : undefined;
  return { user: json, project: isRecord(entry) ? entry : undefined };
}

/** Server names turned off for this repository: own names as written, plugin servers as `plugin:<plugin>:<server>`. */
export function disabledMcp(user: UserPlaces, repo: string | null): readonly string[] {
  const list = claudeJsonProject(user, repo).project?.['disabledMcpServers'];
  if (!Array.isArray(list)) return [];
  return list.filter(isString).filter((n) => !n.startsWith(CLAUDE_AI_CONNECTOR));
}

/** Own MCP servers: user and local from `.claude.json` (see `UserPlaces`), project from <repo>/.mcp.json. */
export function listOwnMcp(places: UserPlaces, repo: string | null): McpEntry[] {
  const { user, project } = claudeJsonProject(places, repo);
  const off = new Set(disabledMcp(places, repo));
  const out: McpEntry[] = serverNames(user?.['mcpServers']).map((name) => ({ name, scope: 'user', disabled: off.has(name) }));
  for (const name of serverNames(project?.['mcpServers'])) out.push({ name, scope: 'local', disabled: off.has(name) });
  if (repo !== null) {
    const file = readJsonObject(join(repo, '.mcp.json'));
    if (file !== undefined && !(file instanceof Error)) {
      for (const name of serverNames(file['mcpServers'])) out.push({ name, scope: 'project', disabled: off.has(name) });
    }
  }
  return out;
}

/** The plugin pages of a marketplace, from its cloned `marketplace.json`. A missing or broken file gives only the page. */
export function readMarketplaceWeb(marketplace: Marketplace): MarketplaceWeb {
  if (marketplace.installLocation === undefined) return marketplaceWeb(marketplace, undefined);
  const json = readJsonObject(join(marketplace.installLocation, '.claude-plugin', 'marketplace.json'));
  return marketplaceWeb(marketplace, json instanceof Error ? undefined : json);
}

/** The page named in an installed plugin's `plugin.json`. A missing or broken file gives undefined. */
export function readPluginManifestWeb(installPath: string): string | undefined {
  const json = readJsonObject(join(installPath, '.claude-plugin', 'plugin.json'));
  return json instanceof Error ? undefined : manifestPage(json);
}
