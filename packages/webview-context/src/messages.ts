import type { Kind, ScopeName, Seg, SortId, Target, Unit, Usage } from '@herd/context-model';
import { bool, isDocsSection, isRecord, num, str, type DocsSection } from '@herd/model';

/** The host stores these choices (per machine) and sends them back on open. */
export interface CatalogUi {
  readonly line: string;
  readonly sort: SortId | null;
  readonly favoritesOpen: boolean;
  readonly expanded: string | null;
}

export const DEFAULT_UI: CatalogUi = { line: '', sort: null, favoritesOpen: true, expanded: null };

/** One scope that Undo will put back. `from` is the value now, `to` the recorded value. */
export interface UndoChange {
  readonly scope: ScopeName;
  readonly from: Target;
  readonly to: Target;
  /** Set when the scope cannot be written now. Undo skips it. */
  readonly cannot?: string;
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
      /** Why a scope's settings file cannot be changed. Only scopes in view with a problem appear. */
      readonly scopeErrors: Partial<Record<ScopeName, string>>;
      /** Unit id to the scopes Undo would restore. Rows with no change are absent. */
      readonly undo: Readonly<Record<string, readonly UndoChange[]>>;
      /** The user settings file as text to show: `~/.claude/settings.json`, or the real file when `CLAUDE_CONFIG_DIR` moves it. */
      readonly userFile: string;
    }
  | { readonly type: 'ui'; readonly ui: CatalogUi }
  | { readonly type: 'busy'; readonly unitId: string; readonly busy: boolean }
  /** The result of a click, shown on the row. */
  | { readonly type: 'note'; readonly unitId: string; readonly kind: 'ok' | 'error'; readonly text: string };

export type FromWebview =
  | { readonly type: 'ready' }
  | { readonly type: 'ui'; readonly ui: CatalogUi }
  /** `repo`: the repository shown when the pick was made. The host refuses it when that is no longer the current one. */
  | { readonly type: 'set'; readonly unitId: string; readonly scope: ScopeName; readonly target: Target; readonly repo: string | null }
  | { readonly type: 'favorite'; readonly unitId: string }
  /** `repo`: the repository the confirm was opened for. The host refuses it when that is no longer the current one. */
  | { readonly type: 'add'; readonly unitId: string; readonly scope: ScopeName; readonly repo: string | null }
  | { readonly type: 'repo'; readonly repo: string | null }
  | { readonly type: 'add-repo' }
  | { readonly type: 'refresh' }
  | { readonly type: 'import-usage' }
  /** `repo`: the repository the confirm was opened for. The host refuses it when that is no longer the current one. */
  | { readonly type: 'undo'; readonly unitId: string; readonly repo: string | null }
  /** Open the web page of this unit. The host looks the URL up; the webview never sends one. */
  | { readonly type: 'open-link'; readonly unitId: string }
  /** Opens a part of the guide. The host has its address; the webview never sends one. */
  | { readonly type: 'open-docs'; readonly section: DocsSection }
  /** The webview could not parse a message of this type. The host logs it. */
  | { readonly type: 'dropped'; readonly messageType: string };

const KINDS: readonly Kind[] = ['plugin', 'skill', 'mcp', 'agent'];
const SEGS: readonly Seg[] = ['on', 'off', 'unset', 'locked'];
const SCOPES: readonly ScopeName[] = ['user', 'project', 'local'];
const TARGETS: readonly Target[] = ['on', 'off', 'unset'];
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

function parseBlock(value: unknown): Partial<Record<ScopeName, 'off' | 'unset'>> | null {
  if (!isRecord(value)) return null;
  const out: Partial<Record<ScopeName, 'off' | 'unset'>> = {};
  for (const [key, raw] of Object.entries(value)) {
    const scope = pick(SCOPES, key);
    if (scope === undefined || (raw !== 'off' && raw !== 'unset')) return null;
    out[scope] = raw;
  }
  return out;
}

/** One text per scope, such as `blockedBy` or `scopeErrors`. */
function parseScopeTexts(value: unknown): Partial<Record<ScopeName, string>> | null {
  if (!isRecord(value)) return null;
  const out: Partial<Record<ScopeName, string>> = {};
  for (const [key, raw] of Object.entries(value)) {
    const scope = pick(SCOPES, key);
    if (scope === undefined || typeof raw !== 'string') return null;
    out[scope] = raw;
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
  const block = value['block'] === undefined ? undefined : parseBlock(value['block']);
  if (block === null) return null;
  const blockedBy = value['blockedBy'] === undefined ? undefined : parseScopeTexts(value['blockedBy']);
  if (blockedBy === null) return null;
  const cost = num(value, 'cost');
  const detailsError = bool(value, 'detailsError');
  const hooks = value['hooks'] === undefined ? undefined : strings(value['hooks']);
  if (hooks === null) return null;
  const installCount = num(value, 'installCount');
  const addedAt = str(value, 'addedAt');
  const web = str(value, 'web');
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
    ...(block === undefined ? {} : { block }),
    ...(blockedBy === undefined ? {} : { blockedBy }),
    ...(cost === undefined ? {} : { cost }),
    ...(detailsError === undefined ? {} : { detailsError }),
    ...(hooks === undefined ? {} : { hooks }),
    ...(installCount === undefined ? {} : { installCount }),
    ...(addedAt === undefined ? {} : { addedAt }),
    ...(web === undefined ? {} : { web }),
  };
}

function parseScopeErrors(value: unknown): Partial<Record<ScopeName, string>> | null {
  return value === undefined ? {} : parseScopeTexts(value);
}

function parseUndoChange(value: unknown): UndoChange | null {
  if (!isRecord(value)) return null;
  const scope = pick(SCOPES, str(value, 'scope'));
  const from = pick(TARGETS, str(value, 'from'));
  const to = pick(TARGETS, str(value, 'to'));
  const cannot = value['cannot'];
  if (scope === undefined || from === undefined || to === undefined) return null;
  if (cannot !== undefined && typeof cannot !== 'string') return null;
  return { scope, from, to, ...(cannot === undefined ? {} : { cannot }) };
}

function parseUndo(value: unknown): Record<string, readonly UndoChange[]> | null {
  if (value === undefined) return {};
  if (!isRecord(value)) return null;
  const out: Record<string, readonly UndoChange[]> = {};
  for (const [unitId, raw] of Object.entries(value)) {
    if (!Array.isArray(raw)) return null;
    const changes: UndoChange[] = [];
    for (const item of raw) {
      const change = parseUndoChange(item);
      if (change === null) return null;
      changes.push(change);
    }
    out[unitId] = changes;
  }
  return out;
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
      const scopeErrors = parseScopeErrors(json['scopeErrors']);
      const undo = parseUndo(json['undo']);
      const userFile = str(json, 'userFile');
      if (userFile === undefined || scopeErrors === null || undo === null || !Array.isArray(rawUnits) || usage === undefined || repos === null || notes === null || repo === undefined || refreshedAt === undefined) return null;
      const units: Unit[] = [];
      for (const raw of rawUnits) {
        const unit = parseUnit(raw);
        if (unit === null) return null;
        units.push(unit);
      }
      return { type: 'data', units, usage, repos, repo, notes, refreshedAt, scopeErrors, undo, userFile };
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
    case 'set': {
      const scope = pick(SCOPES, str(json, 'scope'));
      const target = pick(TARGETS, str(json, 'target'));
      const repo = repoOf(json);
      return unitId === undefined || scope === undefined || target === undefined || repo === undefined ? null : { type: 'set', unitId, scope, target, repo };
    }
    case 'add': {
      const scope = pick(SCOPES, str(json, 'scope'));
      const repo = repoOf(json);
      return unitId === undefined || scope === undefined || repo === undefined ? null : { type: 'add', unitId, scope, repo };
    }
    case 'undo': {
      const repo = repoOf(json);
      return unitId === undefined || repo === undefined ? null : { type: 'undo', unitId, repo };
    }
    case 'favorite':
      return unitId === undefined ? null : { type: 'favorite', unitId };
    case 'open-link':
      return unitId === undefined ? null : { type: 'open-link', unitId };
    case 'open-docs': {
      const section = str(json, 'section');
      return section === undefined || !isDocsSection(section) ? null : { type: 'open-docs', section };
    }
    case 'repo': {
      const repo = repoOf(json);
      return repo === undefined ? null : { type: 'repo', repo };
    }
    default:
      return null;
  }
}
