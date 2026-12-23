import { isExactRuleName } from '@herd/claude-cli/rule-name';
import type { AvailablePlugin, InstalledPlugin, MarketplaceWeb, McpEntry, OwnItem, PluginDetails, ScopeName, ScopeSettings } from '@herd/claude-cli';

export type Kind = 'plugin' | 'skill' | 'mcp' | 'agent';
export type Seg = 'on' | 'off' | 'unset' | 'locked';
export type Merge = 'per-entry' | 'whole';

export interface Unit {
  readonly id: string;
  readonly kind: Kind;
  readonly name: string;
  readonly description: string;
  readonly plugin?: string;
  readonly marketplace?: string;
  readonly installed: boolean;
  readonly segments: Partial<Record<ScopeName, Seg>>;
  readonly effective: boolean | null;
  readonly switchable: 'yes' | 'plugin-only' | 'read-only';
  readonly readOnlyReason?: string;
  /**
   * Set only on a skill part of a plugin: one key per scope whose settings are in view. `off` means the scope
   * holds a `Skill(<plugin>:<skill>)` deny rule. It does not change `segments`, `effective` or `switchable`.
   */
  readonly block?: Partial<Record<ScopeName, 'off' | 'unset'>>;
  /**
   * Set only on a skill part of a plugin that a wider deny rule blocks (see `widerRuleFor`): the rule text per scope.
   * `block` is `off` at each of these scopes. Herd never writes or removes such a rule.
   */
  readonly blockedBy?: Partial<Record<ScopeName, string>>;
  readonly cost?: number;
  /** A plugin whose `claude plugin details` failed: its cost and parts are unknown. */
  readonly detailsError?: boolean;
  /** A plugin's hook names from its details. Listed and searched; never switched. */
  readonly hooks?: readonly string[];
  readonly installCount?: number;
  readonly addedAt?: string;
  /** A plugin's page on the web. Only on plugin units; a part uses its plugin's (see `webFor`). */
  readonly web?: string;
  readonly usageKey: string;
  readonly favorite: boolean;
}

export interface WebSources {
  /** By marketplace name. */
  readonly marketplaces: ReadonlyMap<string, MarketplaceWeb>;
  /** By installed plugin id (`name@marketplace`). */
  readonly manifests: ReadonlyMap<string, string>;
}

export interface Sources {
  readonly installed: readonly InstalledPlugin[];
  readonly available: readonly AvailablePlugin[];
  readonly details: Readonly<Record<string, PluginDetails | Error>>;
  readonly scopes: Readonly<Record<ScopeName, ScopeSettings | null>>;
  readonly ownSkills: readonly OwnItem[];
  readonly ownAgents: readonly OwnItem[];
  readonly ownMcp: readonly McpEntry[];
  /** Server names turned off for the repository, as `disabledMcp` returns them (plugin servers are `plugin:<plugin>:<server>`). */
  readonly disabledMcp: readonly string[];
  /** Unit ids. */
  readonly favorites: readonly string[];
  readonly web: WebSources;
}

const SPECIFIC_FIRST: readonly ScopeName[] = ['local', 'project', 'user'];
const SCOPES: readonly ScopeName[] = ['user', 'project', 'local'];
const MCP_REASON = 'switch it in Claude Code with /mcp (M5)';

/**
 * The state that wins across scopes. `per-entry`: the most specific scope that is not `unset` decides.
 * `whole`: the most specific scope that holds a value decides. A segment only exists for an entry,
 * so with these inputs both rules give the same answer; `locked` counts as on.
 */
export function effectiveState(segments: Partial<Record<ScopeName, Seg>>, _merge: Merge): boolean | null {
  for (const scope of SPECIFIC_FIRST) {
    const seg = segments[scope];
    if (seg === undefined || seg === 'unset') continue;
    return seg !== 'off';
  }
  return null;
}

/** The raw key the usage log uses. `plugin` is the plugin name without `@marketplace`. */
export function usageKeyFor(unit: Pick<Unit, 'kind' | 'name' | 'plugin'>): string {
  const { kind, name, plugin } = unit;
  if (kind === 'plugin') return `plugin:${name}`;
  if (kind === 'mcp') return plugin === undefined ? `mcp:${name}` : `mcp:plugin_${plugin}_${name}`;
  return plugin === undefined ? `${kind}:${name}` : `${kind}:${plugin}:${name}`;
}

interface Draft {
  readonly id: string;
  readonly kind: Kind;
  readonly name: string;
  readonly description?: string;
  readonly plugin?: string;
  readonly marketplace?: string;
  readonly installed: boolean;
  readonly segments: Partial<Record<ScopeName, Seg>>;
  readonly switchable: Unit['switchable'];
  readonly readOnlyReason?: string;
  readonly block?: Partial<Record<ScopeName, 'off' | 'unset'>>;
  readonly blockedBy?: Partial<Record<ScopeName, string>>;
  readonly cost?: number;
  readonly detailsError?: boolean;
  readonly hooks?: readonly string[];
  readonly installCount?: number;
  readonly addedAt?: string;
  readonly web?: string;
  /** Replaces the `effective` that the segments would give. */
  readonly effective?: boolean | null;
}

function unit(draft: Draft, sources: Sources, merge: Merge): Unit {
  const { description, effective, ...rest } = draft;
  return {
    ...rest,
    description: description ?? '',
    effective: effective === undefined ? effectiveState(draft.segments, merge) : effective,
    usageKey: usageKeyFor(draft),
    favorite: sources.favorites.includes(draft.id),
  };
}

function segmentsFrom(scopes: Sources['scopes'], pick: (settings: ScopeSettings) => Seg): Partial<Record<ScopeName, Seg>> {
  const out: Partial<Record<ScopeName, Seg>> = {};
  for (const scope of SCOPES) {
    const settings = scopes[scope];
    if (settings !== null) out[scope] = pick(settings);
  }
  return out;
}

/**
 * The first of `rules` that blocks the plugin skill `<plugin>:<skill>`: `Skill`, `Skill(*)`, `Skill(<plugin>:*)` or
 * `Skill(<skill>)`. Checked with Claude Code: `Skill(<plugin>)` and a partial glob such as `Skill(<plugin>:wiz*)` do not block it.
 */
export function widerRuleFor(rules: readonly string[], plugin: string, skill: string): string | undefined {
  const hits = new Set(['Skill', 'Skill(*)', `Skill(${plugin}:*)`, `Skill(${skill})`]);
  return rules.find((rule) => hits.has(rule));
}

interface SkillBlock {
  readonly block: Partial<Record<ScopeName, 'off' | 'unset'>>;
  readonly blockedBy?: Partial<Record<ScopeName, string>>;
}

/** Per scope in view: `off` when the exact rule or a wider rule blocks the skill. A wider rule is named in `blockedBy`. */
function blockFrom(scopes: Sources['scopes'], plugin: string, skill: string): SkillBlock {
  const block: Partial<Record<ScopeName, 'off' | 'unset'>> = {};
  const blockedBy: Partial<Record<ScopeName, string>> = {};
  for (const scope of SCOPES) {
    const settings = scopes[scope];
    if (settings === null) continue;
    const wider = widerRuleFor(settings.widerSkillRules, plugin, skill);
    if (wider !== undefined) blockedBy[scope] = wider;
    block[scope] = wider !== undefined || settings.deniedSkills.includes(`${plugin}:${skill}`) ? 'off' : 'unset';
  }
  return Object.keys(blockedBy).length === 0 ? { block } : { block, blockedBy };
}

function pluginSeg(settings: ScopeSettings, id: string): Seg {
  if (!Object.hasOwn(settings.enabledPlugins, id)) return 'unset';
  return settings.enabledPlugins[id] === true ? 'on' : 'off';
}

function skillSeg(settings: ScopeSettings, name: string): Seg {
  if (!Object.hasOwn(settings.skillOverrides, name)) return 'unset';
  const value = settings.skillOverrides[name];
  return value === 'on' || value === 'off' ? value : 'locked';
}

function newest(rows: readonly InstalledPlugin[]): string | undefined {
  let best = '';
  for (const row of rows) for (const stamp of [row.installedAt, row.lastUpdated]) if (stamp > best) best = stamp;
  return best === '' ? undefined : best;
}

function readOnlyFor(rows: readonly InstalledPlugin[]): string | undefined {
  if (rows.some((r) => r.scope === 'managed')) return 'managed by your organization';
  if (rows.some((r) => r.scope === 'synced')) return 'synced from claude.ai';
  return undefined;
}

function partCost(details: PluginDetails | Error | undefined, name: string): number | undefined {
  if (details === undefined || details instanceof Error || !Object.hasOwn(details.parts, name)) return undefined;
  return details.parts[name]?.alwaysOn;
}

/** A server is on only when its plugin is not off and, with a repo, the project does not turn it off. */
function mcpEffective(plugin: boolean | null, project: Seg | undefined): boolean | null {
  if (plugin === false) return false;
  return project === undefined ? plugin : project === 'on';
}

/** The page for a plugin: its marketplace entry, then its available row, then its manifest, then the marketplace page. */
function pluginWeb(sources: Sources, id: string, name: string, marketplace: string | undefined, info: AvailablePlugin | undefined): string | undefined {
  const market = marketplace === undefined ? undefined : sources.web.marketplaces.get(marketplace);
  return market?.plugins.get(name) ?? info?.web ?? sources.web.manifests.get(id) ?? market?.page;
}

function pluginUnits(sources: Sources, merge: Merge): Unit[] {
  const rowsById = new Map<string, InstalledPlugin[]>();
  for (const row of sources.installed) rowsById.set(row.id, [...(rowsById.get(row.id) ?? []), row]);
  const out: Unit[] = [];
  const seen = new Set<string>();
  const available = new Map(sources.available.map((a) => [a.id, a]));
  for (const [id, rows] of rowsById) {
    seen.add(id);
    const [name = id, marketplace] = id.split('@');
    const details = Object.hasOwn(sources.details, id) ? sources.details[id] : undefined;
    const info = available.get(id);
    const segments = segmentsFrom(sources.scopes, (s) => pluginSeg(s, id));
    const reason = readOnlyFor(rows);
    const addedAt = newest(rows);
    const web = pluginWeb(sources, id, name, marketplace, info);
    const detailed = details === undefined || details instanceof Error ? undefined : details;
    const cost = detailed?.alwaysOn;
    out.push(
      unit(
        {
          id: `plugin:${id}`,
          kind: 'plugin',
          name,
          description: info?.description ?? detailed?.description ?? '',
          ...(marketplace === undefined ? {} : { marketplace }),
          installed: true,
          segments,
          switchable: reason === undefined ? 'yes' : 'read-only',
          ...(reason === undefined ? {} : { readOnlyReason: reason }),
          ...(cost === undefined ? {} : { cost }),
          ...(details instanceof Error ? { detailsError: true } : {}),
          ...(detailed === undefined || detailed.hooks.length === 0 ? {} : { hooks: detailed.hooks }),
          ...(info?.installCount === undefined ? {} : { installCount: info.installCount }),
          ...(addedAt === undefined ? {} : { addedAt }),
          ...(web === undefined ? {} : { web }),
        },
        sources,
        merge,
      ),
    );
    const hasRepo = sources.scopes.project !== null;
    const part = (kind: 'skill' | 'agent' | 'mcp', partName: string): void => {
      const partCostValue = partCost(details, partName);
      const mcpSegments: Partial<Record<ScopeName, Seg>> = hasRepo ? { project: sources.disabledMcp.includes(`plugin:${name}:${partName}`) ? 'off' : 'on' } : {};
      const mcp = kind === 'mcp';
      out.push(
        unit(
          {
            id: `${kind}:${id}/${partName}`,
            kind,
            name: partName,
            plugin: name,
            ...(marketplace === undefined ? {} : { marketplace }),
            installed: true,
            segments: mcp ? mcpSegments : segments,
            switchable: mcp ? 'read-only' : 'plugin-only',
            ...(mcp ? { readOnlyReason: MCP_REASON } : {}),
            ...(kind === 'skill' && isExactRuleName(`${name}:${partName}`) ? blockFrom(sources.scopes, name, partName) : {}),
            ...(partCostValue === undefined ? {} : { cost: partCostValue }),
            ...(mcp ? { effective: mcpEffective(effectiveState(segments, merge), mcpSegments.project) } : {}),
          },
          sources,
          merge,
        ),
      );
    };
    for (const s of detailed?.skills ?? []) part('skill', s);
    for (const a of detailed?.agents ?? []) part('agent', a);
    for (const m of new Set(rows.flatMap((r) => r.mcpServers))) part('mcp', m);
  }
  for (const info of sources.available) {
    if (seen.has(info.id)) continue;
    seen.add(info.id);
    const web = pluginWeb(sources, info.id, info.name, info.marketplace, info);
    out.push(
      unit(
        {
          id: `plugin:${info.id}`,
          kind: 'plugin',
          name: info.name,
          description: info.description,
          marketplace: info.marketplace,
          installed: false,
          segments: {},
          switchable: 'yes',
          ...(info.installCount === undefined ? {} : { installCount: info.installCount }),
          ...(web === undefined ? {} : { web }),
        },
        sources,
        merge,
      ),
    );
  }
  return out;
}

/** Own skills and agents with no state anywhere are on. Own MCP servers follow `disabledMcpServers` with a repo, and are on without one. */
function ownUnits(sources: Sources, merge: Merge): Unit[] {
  const out: Unit[] = [];
  const hasRepo = sources.scopes.project !== null;
  for (const s of sources.ownSkills) {
    const segments = segmentsFrom(sources.scopes, (x) => skillSeg(x, s.name));
    out.push(unit({ id: `skill:own/${s.scope}/${s.name}`, kind: 'skill', name: s.name, description: s.description, installed: true, segments, switchable: 'yes', effective: effectiveState(segments, merge) ?? true }, sources, merge));
  }
  for (const a of sources.ownAgents) {
    const segments = segmentsFrom(sources.scopes, (x) => (x.deniedAgents.includes(a.name) ? 'off' : 'unset'));
    out.push(unit({ id: `agent:own/${a.scope}/${a.name}`, kind: 'agent', name: a.name, description: a.description, installed: true, segments, switchable: 'yes', effective: effectiveState(segments, merge) ?? true }, sources, merge));
  }
  for (const m of sources.ownMcp) {
    const segments: Partial<Record<ScopeName, Seg>> = m.scope === 'project' ? { project: m.disabled ? 'off' : 'on' } : {};
    out.push(unit({ id: `mcp:own/${m.scope}/${m.name}`, kind: 'mcp', name: m.name, installed: true, segments, switchable: 'read-only', readOnlyReason: MCP_REASON, effective: hasRepo ? !m.disabled : true }, sources, merge));
  }
  return out;
}

/** The flat list the catalog shows: plugins, their parts, and the user's own skills, agents and MCP servers. */
export function buildUnits(sources: Sources, merge: Merge): Unit[] {
  return [...pluginUnits(sources, merge), ...ownUnits(sources, merge)];
}
