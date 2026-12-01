import type { Query, StateChip } from './query.js';
import type { Kind, Unit } from './unit.js';

export type SortId = 'best' | 'az' | 'popularity' | 'most-used' | 'cost' | 'least-used' | 'recent';

export interface Usage {
  /** Calls per usage key (see `Unit.usageKey`). */
  readonly counts: Readonly<Record<string, number>>;
  readonly partial: boolean;
}

export interface Row {
  readonly unit: Unit;
  readonly metric: string;
  readonly score: number;
}

export interface ListView {
  readonly favorites: Row[];
  readonly rest: Row[];
  readonly counts: { readonly kinds: Record<Kind | 'all', number>; readonly states: Record<StateChip, number> };
  readonly sort: SortId;
}

const NONE = '—';
const NON_WORD = /[^\p{L}\p{N}]+/u;
const ALL_STATES: readonly StateChip[] = ['active', 'inactive', 'not-installed'];

function stateOf(unit: Unit): StateChip {
  if (!unit.installed) return 'not-installed';
  return unit.effective === true ? 'active' : 'inactive';
}

/** The text a search matches besides the name: the description, and a plugin's hook names. */
function searchText(unit: Unit): string {
  return unit.hooks === undefined || unit.hooks.length === 0 ? unit.description : `${unit.description} ${unit.hooks.join(' ')}`;
}

/** Not-installed units stay off by default. They switch on when the text has no installed match. */
export function defaultStates(units: readonly Unit[], text: string): Query['states'] {
  const matcher = textMatcher(text);
  if (matcher === null) return ['active', 'inactive'];
  const installedMatch = units.some((u) => u.installed && matcher(u.name.toLowerCase(), searchText(u)) > 0);
  return installedMatch ? ['active', 'inactive'] : ALL_STATES;
}

/** Returns null when there is no text. Otherwise a scorer: 100 exact name, 80 name prefix, 60 name substring, 50 every word a prefix of a name token, 30 every word in name tokens or description, 0 no match. */
function textMatcher(text: string): ((lowerName: string, description: string) => number) | null {
  const t = text.trim().toLowerCase();
  if (t === '') return null;
  const tokens = t.split(/\s+/);
  return (lowerName, description) => {
    if (lowerName === t) return 100;
    if (lowerName.startsWith(t)) return 80;
    if (lowerName.includes(t)) return 60;
    const nameTokens = lowerName.split(NON_WORD).filter((w) => w !== '');
    const inName = (tok: string): boolean => nameTokens.some((w) => w.startsWith(tok));
    if (tokens.every(inName)) return 50;
    if (description === '') return 0;
    const words = description.toLowerCase().split(NON_WORD);
    return tokens.every((tok) => inName(tok) || words.some((w) => w.startsWith(tok))) ? 30 : 0;
  };
}

interface Entry {
  readonly unit: Unit;
  readonly lowerName: string;
  readonly score: number;
  /** The number the sort orders by. `undefined` goes last. */
  num?: number;
}

function formatTokens(n: number): string {
  if (n < 1000) return `~${String(Math.round(n))} tok`;
  return `~${(n / 1000).toFixed(1).replace(/\.0$/, '')}k tok`;
}

function formatInstalls(n: number): string {
  return `${n.toLocaleString('en-US')} installs`;
}

function byName(a: Entry, b: Entry): number {
  if (a.lowerName !== b.lowerName) return a.lowerName < b.lowerName ? -1 : 1;
  return a.unit.id < b.unit.id ? -1 : a.unit.id > b.unit.id ? 1 : 0;
}

/** Larger numbers first, `undefined` last, ties by name. */
function byNumDesc(a: Entry, b: Entry): number {
  if (a.num !== b.num) {
    if (a.num === undefined) return 1;
    if (b.num === undefined) return -1;
    return b.num - a.num;
  }
  return byName(a, b);
}

function byBest(a: Entry, b: Entry): number {
  if (a.score !== b.score) return b.score - a.score;
  if (a.unit.favorite !== b.unit.favorite) return a.unit.favorite ? -1 : 1;
  const aActive = stateOf(a.unit) === 'active';
  if (aActive !== (stateOf(b.unit) === 'active')) return aActive ? -1 : 1;
  return byName(a, b);
}

function byRecent(a: Entry, b: Entry): number {
  const x = a.unit.addedAt;
  const y = b.unit.addedAt;
  if (x !== y) {
    if (x === undefined) return 1;
    if (y === undefined) return -1;
    return x < y ? 1 : -1;
  }
  return byName(a, b);
}

function callsFor(unit: Unit, usage: Usage, partsByPlugin: ReadonlyMap<string, number>): number {
  const own = usage.counts[unit.usageKey] ?? 0;
  return unit.kind === 'plugin' ? own + (partsByPlugin.get(unit.name) ?? 0) : own;
}

function partCalls(units: readonly Unit[], usage: Usage): Map<string, number> {
  const sums = new Map<string, number>();
  for (const u of units) {
    if (u.plugin === undefined) continue;
    sums.set(u.plugin, (sums.get(u.plugin) ?? 0) + (usage.counts[u.usageKey] ?? 0));
  }
  return sums;
}

/**
 * Filters, scores and sorts the units.
 * Kinds combine with OR, states with OR, groups with AND. An empty `kinds` or `states` list means no filter on that group.
 * Each chip count applies every other filter but its own group.
 * `least-used` has no answer without usage, so it returns no rows then.
 */
export function listView(units: readonly Unit[], q: Query, sort: SortId | null, usage: Usage | null): ListView {
  const matcher = textMatcher(q.text);
  const resolved: SortId = sort ?? (matcher === null ? 'az' : 'best');
  const pluginMarketplace = new Map<string, string>();
  if (q.marketplace !== undefined) {
    for (const u of units) if (u.kind === 'plugin' && u.marketplace !== undefined && !pluginMarketplace.has(u.name)) pluginMarketplace.set(u.name, u.marketplace);
  }
  const kinds: Record<Kind | 'all', number> = { all: 0, plugin: 0, skill: 0, mcp: 0, agent: 0 };
  const states: Record<StateChip, number> = { active: 0, inactive: 0, 'not-installed': 0 };
  const entries: Entry[] = [];

  for (const unit of units) {
    const lowerName = unit.name.toLowerCase();
    const score = matcher === null ? 0 : matcher(lowerName, searchText(unit));
    if (matcher !== null && score === 0) continue;
    if (q.plugin !== undefined && !(unit.kind === 'plugin' ? unit.name === q.plugin : unit.plugin === q.plugin)) continue;
    if (q.marketplace !== undefined) {
      const market = unit.marketplace ?? (unit.plugin === undefined ? undefined : pluginMarketplace.get(unit.plugin));
      if (market !== q.marketplace) continue;
    }
    if (q.scope !== undefined) {
      const seg = unit.segments[q.scope];
      if (seg !== 'on' && seg !== 'off' && seg !== 'locked') continue;
    }
    if (q.favOnly && !unit.favorite) continue;
    const state = stateOf(unit);
    const kindOk = q.kinds.length === 0 || q.kinds.includes(unit.kind);
    const stateOk = q.states.length === 0 || q.states.includes(state);
    if (stateOk) {
      kinds.all++;
      kinds[unit.kind]++;
    }
    if (kindOk) states[state]++;
    if (kindOk && stateOk) entries.push({ unit, lowerName, score });
  }

  const partsByPlugin = usage !== null && (resolved === 'most-used' || resolved === 'least-used') ? partCalls(units, usage) : new Map<string, number>();
  const pluginInstalls = new Map<string, number>();
  if (resolved === 'popularity') {
    for (const u of units) if (u.kind === 'plugin' && u.installCount !== undefined && !pluginInstalls.has(u.name)) pluginInstalls.set(u.name, u.installCount);
  }

  let ordered = entries;
  const metrics = new Map<Entry, string>();
  switch (resolved) {
    case 'best':
      ordered.sort(byBest);
      break;
    case 'az':
      ordered.sort(byName);
      break;
    case 'popularity':
      for (const e of ordered) {
        const n = e.unit.plugin === undefined ? e.unit.installCount : pluginInstalls.get(e.unit.plugin);
        if (n !== undefined) e.num = n;
        metrics.set(e, n === undefined ? NONE : formatInstalls(n));
      }
      ordered.sort(byNumDesc);
      break;
    case 'most-used':
      for (const e of ordered) {
        if (usage !== null) e.num = callsFor(e.unit, usage, partsByPlugin);
        metrics.set(e, e.num === undefined ? NONE : `${String(e.num)} calls`);
      }
      ordered.sort(byNumDesc);
      break;
    case 'cost':
      for (const e of ordered) {
        if (e.unit.cost !== undefined) e.num = e.unit.cost;
        metrics.set(e, e.unit.cost === undefined ? NONE : formatTokens(e.unit.cost));
      }
      ordered.sort(byNumDesc);
      break;
    case 'least-used':
      ordered = usage === null ? [] : ordered.filter((e) => stateOf(e.unit) === 'active' && callsFor(e.unit, usage, partsByPlugin) === 0);
      for (const e of ordered) {
        if (e.unit.cost !== undefined) e.num = e.unit.cost;
        metrics.set(e, e.unit.cost === undefined ? NONE : formatTokens(e.unit.cost));
      }
      ordered.sort(byNumDesc);
      break;
    case 'recent':
      for (const e of ordered) metrics.set(e, e.unit.addedAt === undefined ? NONE : e.unit.addedAt.slice(0, 10));
      ordered.sort(byRecent);
      break;
  }

  const favorites: Row[] = [];
  const rest: Row[] = [];
  for (const e of ordered) {
    const row: Row = { unit: e.unit, metric: metrics.get(e) ?? '', score: e.score };
    (e.unit.favorite ? favorites : rest).push(row);
  }
  return { favorites, rest, counts: { kinds, states }, sort: resolved };
}
