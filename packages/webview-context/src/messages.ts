import type { Kind, ScopeName, Seg, SortId, Unit, Usage } from '@herd/context-model';
import { bool, isRecord, num, str } from '@herd/model';

/** The host stores these choices (per machine) and sends them back on open. */
export interface CatalogUi {
  readonly line: string;
  readonly sort: SortId | null;
  readonly favoritesOpen: boolean;
  readonly expanded: string | null;
}

export const DEFAULT_UI: CatalogUi = { line: '', sort: null, favoritesOpen: true, expanded: null };

/** Where a plugin is installed or named in `enabledPlugins`: one scope, in one repository (null for user scope). */
export interface Place {
  readonly scope: ScopeName;
  readonly repo: string | null;
  readonly installed: boolean;
  /** The `enabledPlugins` value in that scope's settings file; null when the file does not name the plugin. */
  readonly enabled: boolean | null;
}

/** A place in the Clear list, with the exact command or settings edit the host will run there. */
export interface ClearPlace extends Place {
  readonly action: string;
}

/** The webview names a place by scope and repository only. The host looks it up in the places it computed. */
export interface PlaceRef {
  readonly scope: ScopeName;
  readonly repo: string | null;
}

export type ToWebview =
  | {
      readonly type: 'data';
      readonly units: readonly Unit[];
      readonly usage: Usage | null;
      readonly repos: readonly string[];
      readonly repo: string | null;
      readonly notes: readonly string[];
      readonly refreshedAt: number;
    }
  | { readonly type: 'ui'; readonly ui: CatalogUi }
  | { readonly type: 'busy'; readonly unitId: string; readonly busy: boolean }
  /** The result of a click, shown on the row. */
  | { readonly type: 'note'; readonly unitId: string; readonly kind: 'ok' | 'error'; readonly text: string }
  | { readonly type: 'places'; readonly unitId: string; readonly places: readonly ClearPlace[]; readonly notes: readonly string[] };

export type FromWebview =
  | { readonly type: 'ready' }
  | { readonly type: 'ui'; readonly ui: CatalogUi }
  | { readonly type: 'toggle'; readonly unitId: string; readonly scope: ScopeName }
  | { readonly type: 'favorite'; readonly unitId: string }
  /** `repo`: the repository the confirm was opened for. The host refuses it when that is no longer the current one. */
  | { readonly type: 'add'; readonly unitId: string; readonly scope: ScopeName; readonly repo: string | null }
  | { readonly type: 'move'; readonly unitId: string; readonly from: ScopeName; readonly to: ScopeName; readonly repo: string | null }
  | { readonly type: 'places'; readonly unitId: string }
  | { readonly type: 'clear'; readonly unitId: string; readonly places: readonly PlaceRef[] }
  | { readonly type: 'repo'; readonly repo: string | null }
  | { readonly type: 'add-repo' }
  | { readonly type: 'refresh' }
  | { readonly type: 'import-usage' }
  /** The webview could not parse a message of this type. The host logs it. */
  | { readonly type: 'dropped'; readonly messageType: string };

const KINDS: readonly Kind[] = ['plugin', 'skill', 'mcp', 'agent'];
const SEGS: readonly Seg[] = ['on', 'off', 'unset', 'locked'];
const SCOPES: readonly ScopeName[] = ['user', 'project', 'local'];
const SORTS: readonly SortId[] = ['best', 'az', 'popularity', 'most-used', 'cost', 'least-used', 'recent'];
const NOTE_KINDS: readonly ('ok' | 'error')[] = ['ok', 'error'];
const SWITCHABLE: readonly Unit['switchable'][] = ['yes', 'plugin-only', 'read-only'];

function pick<T extends string>(all: readonly T[], value: string | undefined): T | undefined {
  return all.find((a) => a === value);
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v): v is string => typeof v === 'string') ? value : null;
}

function parseSegments(value: unknown): Partial<Record<ScopeName, Seg>> | null {
  if (!isRecord(value)) return null;
  const out: Partial<Record<ScopeName, Seg>> = {};
  for (const [key, raw] of Object.entries(value)) {
    const scope = pick(SCOPES, key);
    const seg = typeof raw === 'string' ? pick(SEGS, raw) : undefined;
    if (scope === undefined || seg === undefined) return null;
    out[scope] = seg;
  }
  return out;
}

function parseUnit(value: unknown): Unit | null {
  if (!isRecord(value)) return null;
  const id = str(value, 'id');
  const kind = pick(KINDS, str(value, 'kind'));
  const name = str(value, 'name');
  const description = str(value, 'description');
  const installed = bool(value, 'installed');
  const segments = parseSegments(value['segments']);
  const switchable = pick(SWITCHABLE, str(value, 'switchable'));
  const usageKey = str(value, 'usageKey');
  const favorite = bool(value, 'favorite');
  const effective = value['effective'];
  if (id === undefined || kind === undefined || name === undefined || description === undefined || installed === undefined) return null;
  if (segments === null || switchable === undefined || usageKey === undefined || favorite === undefined) return null;
  if (effective !== null && typeof effective !== 'boolean') return null;
  const plugin = str(value, 'plugin');
  const marketplace = str(value, 'marketplace');
  const readOnlyReason = str(value, 'readOnlyReason');
  const cost = num(value, 'cost');
  const detailsError = bool(value, 'detailsError');
  const hooks = value['hooks'] === undefined ? undefined : strings(value['hooks']);
  if (hooks === null) return null;
  const installCount = num(value, 'installCount');
  const addedAt = str(value, 'addedAt');
  return {
    id,
    kind,
    name,
    description,
    installed,
    segments,
    effective,
    switchable,
    usageKey,
    favorite,
    ...(plugin === undefined ? {} : { plugin }),
    ...(marketplace === undefined ? {} : { marketplace }),
    ...(readOnlyReason === undefined ? {} : { readOnlyReason }),
    ...(cost === undefined ? {} : { cost }),
    ...(detailsError === undefined ? {} : { detailsError }),
    ...(hooks === undefined ? {} : { hooks }),
    ...(installCount === undefined ? {} : { installCount }),
    ...(addedAt === undefined ? {} : { addedAt }),
  };
}

function parseUsage(value: unknown): Usage | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const counts = value['counts'];
  const partial = bool(value, 'partial');
  if (!isRecord(counts) || partial === undefined) return undefined;
  const out: Record<string, number> = {};
  for (const [key, n] of Object.entries(counts)) {
    if (typeof n !== 'number') return undefined;
    out[key] = n;
  }
  return { counts: out, partial };
}

function parseUi(value: unknown): CatalogUi | null {
  if (!isRecord(value)) return null;
  const line = str(value, 'line');
  const favoritesOpen = bool(value, 'favoritesOpen');
  const rawSort = value['sort'];
  const rawExpanded = value['expanded'];
  if (line === undefined || favoritesOpen === undefined) return null;
  const sort = rawSort === null ? null : typeof rawSort === 'string' ? (pick(SORTS, rawSort) ?? undefined) : undefined;
  if (sort === undefined) return null;
  if (rawExpanded !== null && typeof rawExpanded !== 'string') return null;
  return { line, sort, favoritesOpen, expanded: rawExpanded };
}

function parsePlaceRef(value: unknown): PlaceRef | null {
  if (!isRecord(value)) return null;
  const scope = pick(SCOPES, str(value, 'scope'));
  const repo = repoOf(value);
  return scope === undefined || repo === undefined ? null : { scope, repo };
}

function parseClearPlace(value: unknown): ClearPlace | null {
  const ref = parsePlaceRef(value);
  if (ref === null || !isRecord(value)) return null;
  const installed = bool(value, 'installed');
  const action = str(value, 'action');
  const enabled = value['enabled'];
  if (installed === undefined || action === undefined || (enabled !== null && typeof enabled !== 'boolean')) return null;
  return { ...ref, installed, enabled, action };
}

/** Every item parsed, or null when any item is malformed. */
function every<T>(value: unknown, parse: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const out: T[] = [];
  for (const item of value) {
    const parsed = parse(item);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

function repoOf(json: Record<string, unknown>): string | null | undefined {
  const repo = json['repo'];
  if (repo === null) return null;
  return typeof repo === 'string' ? repo : undefined;
}

/** Parses a message from the extension. Anything malformed is null and must be ignored. */
export function parseToWebview(json: unknown): ToWebview | null {
  if (!isRecord(json)) return null;
  switch (str(json, 'type')) {
    case 'data': {
      const rawUnits = json['units'];
      const usage = parseUsage(json['usage']);
      const repos = strings(json['repos']);
      const notes = strings(json['notes']);
      const repo = repoOf(json);
      const refreshedAt = num(json, 'refreshedAt');
      if (!Array.isArray(rawUnits) || usage === undefined || repos === null || notes === null || repo === undefined || refreshedAt === undefined) return null;
      const units: Unit[] = [];
      for (const raw of rawUnits) {
        const unit = parseUnit(raw);
        if (unit === null) return null;
        units.push(unit);
      }
      return { type: 'data', units, usage, repos, repo, notes, refreshedAt };
    }
    case 'ui': {
      const ui = parseUi(json['ui']);
      return ui === null ? null : { type: 'ui', ui };
    }
    case 'busy': {
      const unitId = str(json, 'unitId');
      const busy = bool(json, 'busy');
      return unitId === undefined || busy === undefined ? null : { type: 'busy', unitId, busy };
    }
    case 'note': {
      const unitId = str(json, 'unitId');
      const kind = pick(NOTE_KINDS, str(json, 'kind'));
      const text = str(json, 'text');
      return unitId === undefined || kind === undefined || text === undefined ? null : { type: 'note', unitId, kind, text };
    }
    case 'places': {
      const unitId = str(json, 'unitId');
      const places = every(json['places'], parseClearPlace);
      const notes = strings(json['notes']);
      return unitId === undefined || places === null || notes === null ? null : { type: 'places', unitId, places, notes };
    }
    default:
      return null;
  }
}

/** Parses a message from the webview, in the extension. */
export function parseFromWebview(json: unknown): FromWebview | null {
  if (!isRecord(json)) return null;
  const unitId = str(json, 'unitId');
  switch (str(json, 'type')) {
    case 'ready':
      return { type: 'ready' };
    case 'add-repo':
      return { type: 'add-repo' };
    case 'refresh':
      return { type: 'refresh' };
    case 'import-usage':
      return { type: 'import-usage' };
    case 'dropped': {
      const messageType = str(json, 'messageType');
      return messageType === undefined ? null : { type: 'dropped', messageType };
    }
    case 'ui': {
      const ui = parseUi(json['ui']);
      return ui === null ? null : { type: 'ui', ui };
    }
    case 'toggle': {
      const scope = pick(SCOPES, str(json, 'scope'));
      return unitId === undefined || scope === undefined ? null : { type: 'toggle', unitId, scope };
    }
    case 'add': {
      const scope = pick(SCOPES, str(json, 'scope'));
      const repo = repoOf(json);
      return unitId === undefined || scope === undefined || repo === undefined ? null : { type: 'add', unitId, scope, repo };
    }
    case 'move': {
      const from = pick(SCOPES, str(json, 'from'));
      const to = pick(SCOPES, str(json, 'to'));
      const repo = repoOf(json);
      return unitId === undefined || from === undefined || to === undefined || repo === undefined ? null : { type: 'move', unitId, from, to, repo };
    }
    case 'favorite':
      return unitId === undefined ? null : { type: 'favorite', unitId };
    case 'places':
      return unitId === undefined ? null : { type: 'places', unitId };
    case 'clear': {
      const places = every(json['places'], parsePlaceRef);
      return unitId === undefined || places === null ? null : { type: 'clear', unitId, places };
    }
    case 'repo': {
      const repo = repoOf(json);
      return repo === undefined ? null : { type: 'repo', repo };
    }
    default:
      return null;
  }
}
