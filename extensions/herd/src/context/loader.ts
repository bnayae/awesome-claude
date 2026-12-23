import { resolve } from 'node:path';
import {
  disabledMcp,
  listAvailable,
  listMarketplaces,
  listOwnAgents,
  listOwnMcp,
  listOwnSkills,
  listPlugins,
  pluginDetails,
  readMarketplaceWeb,
  readPluginManifestWeb,
  readScopeSettings,
  type AvailablePlugin,
  type Exec,
  type InstalledPlugin,
  type Marketplace,
  type PluginDetails,
  type ScopeName,
  type UserPlaces,
} from '@herd/claude-cli';
import { buildUnits, type Merge, type Sources, type Unit, type WebSources } from '@herd/context-model';

/** Spike S15 verdict: a scope's entry overrides only that entry. See docs/spikes/s15-scope-merge.md. */
const MERGE: Merge = 'per-entry';

const AVAILABLE_MAX_AGE_MS = 24 * 3_600_000;
const DETAILS_AT_ONCE = 4;
const SCOPE_LABEL: Readonly<Record<ScopeName, string>> = { user: 'User settings', project: 'Project settings', local: 'Local settings' };

/** Plugin details by `id@version`. The extension backs it with `globalState`. */
export interface DetailsCache {
  get(key: string): PluginDetails | undefined;
  set(key: string, value: PluginDetails): void;
}

/** The last successful `plugin list --available`, and when it was read. */
export interface AvailableCache {
  get(): { readonly at: number; readonly list: readonly AvailablePlugin[] } | undefined;
  set(at: number, list: readonly AvailablePlugin[]): void;
}

export interface LoadResult {
  readonly units: Unit[];
  readonly notes: string[];
  /** When the available list was read (or now, when there is none). */
  readonly refreshedAt: number;
}

export interface LoadDeps {
  readonly exec: Exec;
  /** The real home folder and where Claude Code keeps user settings and `.claude.json` (`CLAUDE_CONFIG_DIR`). */
  readonly user: UserPlaces;
  readonly repo: string | null;
  readonly cache: DetailsCache;
  readonly now: () => number;
  readonly favorites: readonly string[];
  readonly availableCache?: AvailableCache;
  /** Failed details by `id@version`, kept in memory so reloads do not run them again. Refresh clears it. */
  readonly failedDetails?: Map<string, Error>;
  /** Skips the 24 h rule: Refresh. */
  readonly forceRefresh?: boolean;
  /** Called with the first result (before details) and again as each plugin's details arrive. */
  readonly onProgress?: (result: LoadResult) => void;
}

const message = (e: Error): string => e.message.split('\n')[0] ?? e.message;

function detailsKey(row: InstalledPlugin): string {
  return `${row.id}@${row.version}`;
}

/** True when two paths name the same folder once normalised. */
export function samePath(a: string, b: string): boolean {
  return resolve(a) === resolve(b);
}

/**
 * Whether a `claude plugin list` row applies to `repo`. The list holds project and local rows of every
 * repository, each with its own `projectPath`. User, managed and synced rows apply everywhere; project and
 * local rows only with no `projectPath` or the same path as `repo`. With no repo, those with a path never apply.
 */
export function rowAppliesTo(row: InstalledPlugin, repo: string | null): boolean {
  if (row.scope !== 'project' && row.scope !== 'local') return true;
  if (row.projectPath === undefined) return true;
  return repo !== null && samePath(row.projectPath, repo);
}

/** One row per plugin id is enough to key its details: the first. */
function firstRows(installed: readonly InstalledPlugin[]): InstalledPlugin[] {
  const seen = new Set<string>();
  return installed.filter((row) => !seen.has(row.id) && seen.add(row.id));
}

/**
 * Where each installed plugin's page comes from. One read per marketplace. A plugin.json is read only for an
 * installed plugin whose marketplace gives no link for its name.
 */
export function webSources(marketplaces: readonly Marketplace[], installed: readonly InstalledPlugin[]): WebSources {
  const byMarketplace = new Map(marketplaces.map((m) => [m.name, readMarketplaceWeb(m)] as const));
  const manifests = new Map<string, string>();
  for (const row of firstRows(installed)) {
    if (row.installPath === undefined) continue;
    const at = row.id.lastIndexOf('@');
    const marketplace = byMarketplace.get(row.id.slice(at + 1));
    if (marketplace?.plugins.has(row.id.slice(0, at)) === true) continue;
    const url = readPluginManifestWeb(row.installPath);
    if (url !== undefined) manifests.set(row.id, url);
  }
  return { marketplaces: byMarketplace, manifests };
}

async function available(deps: LoadDeps, notes: string[]): Promise<{ list: readonly AvailablePlugin[]; at: number }> {
  const now = deps.now();
  const cached = deps.availableCache?.get();
  if (cached !== undefined && deps.forceRefresh !== true && now - cached.at < AVAILABLE_MAX_AGE_MS) return { list: cached.list, at: cached.at };
  const fresh = await listAvailable(deps.exec);
  if (fresh instanceof Error) {
    notes.push(`Available plugins: ${message(fresh)}`);
    return cached === undefined ? { list: [], at: now } : { list: cached.list, at: cached.at };
  }
  deps.availableCache?.set(now, fresh);
  return { list: fresh, at: now };
}

/** Runs `work` for each item, at most `limit` at once. */
async function pool<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    for (let item = items[next++]; item !== undefined; item = items[next++]) await work(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

function pluginIdOf(unit: Unit): string {
  return unit.marketplace === undefined ? (unit.plugin ?? unit.name) : `${unit.plugin ?? unit.name}@${unit.marketplace}`;
}

/** A plugin server is on only when its plugin is on and, with a repository, the project does not turn it off. */
function mcpFollows(plugin: boolean, project: Unit['segments']['project']): boolean {
  return project === undefined ? plugin : plugin && project === 'on';
}

/**
 * Claude Code's own `enabled` on the `plugin list` row (run in the repository) wins over the state computed
 * from settings segments. Several rows for one plugin: any enabled row makes it on. A plugin's skills and
 * subagents follow its state; its MCP servers follow it and their own project segment. A plugin with no
 * row keeps the computed state.
 */
export function applyCliEnabled(units: readonly Unit[], installed: readonly InstalledPlugin[]): Unit[] {
  const flags = new Map<string, boolean>();
  for (const row of installed) flags.set(row.id, (flags.get(row.id) ?? false) || row.enabled);
  return units.map((u) => {
    if (u.kind === 'plugin') {
      const flag = u.installed ? flags.get(u.id.slice('plugin:'.length)) : undefined;
      return flag === undefined ? u : { ...u, effective: flag };
    }
    const flag = u.plugin === undefined ? undefined : flags.get(pluginIdOf(u));
    if (flag === undefined) return u;
    return { ...u, effective: u.kind === 'mcp' ? mcpFollows(flag, u.segments.project) : flag };
  });
}

/**
 * Reads every source in parallel. A source that fails becomes a note and the others still show.
 * Details load only for installed plugins and only on a cache miss; the first result does not wait for them.
 */
export async function load(deps: LoadDeps): Promise<LoadResult> {
  const notes: string[] = [];
  const cwd = deps.repo ?? deps.user.home;
  const [installedOrError, avail, marketplacesOrError] = await Promise.all([listPlugins(deps.exec, cwd), available(deps, notes), listMarketplaces(deps.exec)]);
  if (marketplacesOrError instanceof Error) notes.push(`Marketplaces: ${message(marketplacesOrError)}`);
  const marketplaces = marketplacesOrError instanceof Error ? [] : marketplacesOrError;
  const installed = installedOrError instanceof Error ? [] : installedOrError.filter((row) => rowAppliesTo(row, deps.repo));
  if (installedOrError instanceof Error) notes.push(`Installed plugins: ${message(installedOrError)}`);
  const scopes = readScopeSettings(deps.user, deps.repo);
  for (const scope of ['user', 'project', 'local'] as const) {
    const error = scopes[scope]?.error;
    if (error !== undefined) notes.push(`${SCOPE_LABEL[scope]}: ${error}`);
  }
  const details: Record<string, PluginDetails | Error> = {};
  const rows = firstRows(installed);
  const misses: InstalledPlugin[] = [];
  if (deps.forceRefresh === true) deps.failedDetails?.clear();
  for (const row of rows) {
    const hit = deps.cache.get(detailsKey(row)) ?? deps.failedDetails?.get(detailsKey(row));
    if (hit === undefined) misses.push(row);
    else details[row.id] = hit;
  }
  // Own skills, agents and MCP servers are read once: they do not change while details load.
  const base: Sources = {
    installed,
    available: avail.list,
    details,
    scopes,
    ownSkills: listOwnSkills(deps.user.home, deps.repo),
    ownAgents: listOwnAgents(deps.user.home, deps.repo),
    ownMcp: listOwnMcp(deps.user, deps.repo),
    disabledMcp: disabledMcp(deps.user, deps.repo),
    favorites: deps.favorites,
    web: webSources(marketplaces, installed),
  };
  const result = (): LoadResult => ({ units: applyCliEnabled(buildUnits({ ...base, details }, MERGE), installed), notes: [...notes], refreshedAt: avail.at });
  const first = result();
  if (misses.length > 0) deps.onProgress?.(first);
  await pool(misses, DETAILS_AT_ONCE, async (row) => {
    const found = await pluginDetails(deps.exec, row.id, cwd);
    if (found instanceof Error) deps.failedDetails?.set(detailsKey(row), found);
    else deps.cache.set(detailsKey(row), found);
    details[row.id] = found;
    deps.onProgress?.(result());
  });
  return misses.length === 0 ? first : result();
}
