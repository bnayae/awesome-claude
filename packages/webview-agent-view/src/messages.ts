import { isDocsSection, isHerdState, isRecord, num, parseAnswerId, parseChromeInfo, parseOpenChoice, parseProfileSetting, parseSessionSensitivity, parseUndoRequest, str, type DocsSection, WINDOWS, type BadgeStats, type ArchivedEntry, type ChromeInfo, type HerdState, type Grouping, type Order, type SensitivityRequest, type UndoRequest } from '@herd/model';

export type PartState = 'missing' | 'disabled' | 'outdated' | 'ready' | 'unknown';
/** Same shape as `SetupState` in `@herd/claude-cli` (kept here so the webview has no Node imports). */
export interface SetupState {
  readonly extension: PartState;
  readonly reporter: PartState;
  readonly mod: PartState;
  /** True while the old Fleet plugin is installed. */
  readonly legacy: boolean;
}

export type KeyAction = 'next' | 'prev' | 'expand' | 'pin' | 'allow' | 'deny' | 'order' | 'grouping' | 'filter' | 'escape';
const KEY_ACTIONS: Readonly<Record<KeyAction, true>> = { next: true, prev: true, expand: true, pin: true, allow: true, deny: true, order: true, grouping: true, filter: true, escape: true };
function isKeyAction(value: string): value is KeyAction {
  return Object.hasOwn(KEY_ACTIONS, value);
}

/** What add-ons contribute, computed by the extension from the public API registries (spec 8). */
export interface Extras {
  readonly actions: Readonly<Record<string, readonly { readonly id: string; readonly label: string; readonly danger: boolean }[]>>;
  /** Openers other than the default, shown as "Open in <label>". */
  readonly openers: Readonly<Record<string, readonly { readonly id: string; readonly label: string }[]>>;
  readonly avatars: Readonly<Record<string, string>>;
  readonly stats: readonly { readonly id: string; readonly label: string; readonly value: string }[];
}

export const NO_EXTRAS: Extras = { actions: {}, openers: {}, avatars: {}, stats: [] };

/** Header choices and open/pinned ribbons. The host stores them per window (spec 6.3). */
export interface UiState {
  readonly grouping: Grouping;
  readonly order: Order;
  readonly filter: string;
  readonly pinned: readonly string[];
  readonly expanded: readonly string[];
  readonly collapsedRepos: readonly string[];
  /** The "active within" window, a `WINDOWS` id. */
  readonly activeWithin: string;
  /** Whether the Archived group at the bottom is open. */
  readonly archivedOpen: boolean;
}

export const DEFAULT_UI: UiState = { grouping: 'repo', order: 'needs', filter: '', pinned: [], expanded: [], collapsedRepos: [], activeWithin: '24h', archivedOpen: false };

export type HostMessage =
  | {
      readonly type: 'state';
      readonly state: HerdState;
      readonly setup: SetupState | null;
      readonly connected: boolean;
      readonly answerFromView: boolean;
      readonly nowMs: number;
      /** The setup the user hid the chip at, or null (spec 5.5 step 7). */
      readonly setupHiddenAt: SetupState | null;
      /** True once "✓ ready" was shown in an earlier session (spec 5.5 step 6). */
      readonly readyAcknowledged: boolean;
      /** The exact install commands, for the setup card. */
      readonly setupCommands: readonly string[];
      /** The commands that remove the old Fleet plugin, shown while `setup.legacy` is true. */
      readonly legacyCommands: readonly string[];
      /** `herd.quietAfterSeconds`, in ms, so the view and the status bar agree. */
      readonly quietAfterMs: number;
      /** The badge card's numbers (spec 6.5). */
      readonly badge: BadgeStats | null;
      readonly extras: Extras;
      /** Sessions the user archived, by session id (kept by the host across windows). */
      readonly archived: Readonly<Record<string, ArchivedEntry>>;
      /** Chrome profiles for the claude.ai page picker. Left out while the service is too old to send them. */
      readonly chrome?: ChromeInfo;
    }
  | { readonly type: 'ui'; readonly ui: UiState }
  | { readonly type: 'permission'; readonly requestId: string; readonly sessionId: string; readonly question: string; readonly detail: string }
  | { readonly type: 'permission-cancel'; readonly requestId: string }
  | { readonly type: 'key'; readonly action: KeyAction }
  | { readonly type: 'focus-agent'; readonly id: string }
  | { readonly type: 'open-setup' }
  | { readonly type: 'toggle-pin'; readonly id: string };

export type ViewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'answer'; readonly requestId: string; readonly behavior: 'allow' | 'deny' }
  | { readonly type: 'open-chat'; readonly sessionId: string }
  | { readonly type: 'stop'; readonly sessionId: string }
  | { readonly type: 'ui'; readonly ui: UiState }
  | { readonly type: 'setup-install' }
  | { readonly type: 'setup-remove-legacy' }
  | { readonly type: 'setup-hide' }
  | { readonly type: 'copy'; readonly text: string }
  | { readonly type: 'action'; readonly agentId: string; readonly actionId: string }
  | { readonly type: 'open-with'; readonly agentId: string; readonly openerId: string }
  /** Open the session's Herd page. No `where`: the external browser. `integrated`: the VS Code integrated browser. */
  | { readonly type: 'open-monitor'; readonly agentId: string; readonly where?: 'integrated' }
  /** Open the claude.ai page in Chrome. No profile: the service uses the default. `remember` stores `profile` as the default. */
  | { readonly type: 'open-page'; readonly agentId: string; readonly profile?: string; readonly remember?: boolean }
  /** `null` clears the default Chrome profile. */
  | { readonly type: 'set-chrome-profile'; readonly profile: string | null }
  /** `I'll answer`: this one wait ends and the user answers. */
  | { readonly type: 'auto-hold'; readonly sessionId: string; readonly waitId: string }
  /** Undoes an automatic answer: `text` goes to Claude as a prompt. */
  | ({ readonly type: 'auto-undo'; readonly sessionId: string } & UndoRequest)
  /** Closes the card of an automatic answer, in every view. The answer stays. */
  | { readonly type: 'auto-close'; readonly sessionId: string; readonly answerId: string }
  /** Changes the level of the rule behind an answer or a stop. The service finds the rule. */
  | ({ readonly type: 'auto-sensitivity'; readonly sessionId: string } & SensitivityRequest)
  /** Opens a part of the guide. The host has its address; the webview never sends one. */
  | { readonly type: 'open-docs'; readonly section: DocsSection }
  | { readonly type: 'archive'; readonly sessionId: string }
  | { readonly type: 'restore'; readonly sessionId: string };

const PARTS: ReadonlySet<string> = new Set(['missing', 'disabled', 'outdated', 'ready', 'unknown']);
/** A message from an older sender has no `legacy`: that reads as false. */
function parseSetup(value: unknown): SetupState | null {
  if (!isRecord(value) || !['extension', 'reporter', 'mod'].every((k) => PARTS.has(str(value, k) ?? ''))) return null;
  return { extension: value['extension'] as PartState, reporter: value['reporter'] as PartState, mod: value['mod'] as PartState, legacy: value['legacy'] === true };
}

function parseBadge(value: unknown): BadgeStats | null {
  if (!isRecord(value)) return null;
  const shipped = num(value, 'shipped');
  const streak = num(value, 'streak');
  const agentMs = num(value, 'agentMs');
  const success = value['successPercent'];
  if (shipped === undefined || streak === undefined || agentMs === undefined || (success !== null && typeof success !== 'number')) return null;
  const fastestMs = num(value, 'fastestMs');
  const tokens = num(value, 'tokens');
  return { shipped, streak, agentMs, successPercent: success, ...(fastestMs === undefined ? {} : { fastestMs }), ...(tokens === undefined ? {} : { tokens }) };
}

function recordOfLists<T>(value: unknown, item: (v: unknown) => T | null): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  if (!isRecord(value)) return out;
  for (const [key, list] of Object.entries(value)) {
    if (!Array.isArray(list)) continue;
    out[key] = list.map(item).filter((x): x is T => x !== null);
  }
  return out;
}

function parseExtras(value: unknown): Extras {
  if (!isRecord(value)) return NO_EXTRAS;
  const actions = recordOfLists(value['actions'], (v) => {
    if (!isRecord(v)) return null;
    const id = str(v, 'id');
    const label = str(v, 'label');
    return id === undefined || label === undefined ? null : { id, label, danger: v['danger'] === true };
  });
  const openers = recordOfLists(value['openers'], (v) => {
    if (!isRecord(v)) return null;
    const id = str(v, 'id');
    const label = str(v, 'label');
    return id === undefined || label === undefined ? null : { id, label };
  });
  const avatars: Record<string, string> = {};
  const rawAvatars = value['avatars'];
  if (isRecord(rawAvatars)) for (const [k, v] of Object.entries(rawAvatars)) if (typeof v === 'string') avatars[k] = v;
  const rawStats = value['stats'];
  const stats = Array.isArray(rawStats)
    ? rawStats.flatMap((s) => {
        if (!isRecord(s)) return [];
        const id = str(s, 'id') ?? '';
        const label = str(s, 'label');
        const v = str(s, 'value');
        return label === undefined || v === undefined ? [] : [{ id, label, value: v }];
      })
    : [];
  return { actions, openers, avatars, stats };
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null;
}

function parseUi(value: unknown): UiState | null {
  if (!isRecord(value)) return null;
  const grouping = str(value, 'grouping');
  const order = str(value, 'order');
  const filter = str(value, 'filter') ?? '';
  const pinned = strings(value['pinned']);
  const expanded = strings(value['expanded']);
  const collapsedRepos = strings(value['collapsedRepos']);
  if (grouping !== 'repo' && grouping !== 'flat') return null;
  if (order !== 'needs' && order !== 'near' && order !== 'started' && order !== 'active') return null;
  if (pinned === null || expanded === null || collapsedRepos === null) return null;
  // Fields added later are read leniently: a value stored before them keeps its pins and choices.
  const window = str(value, 'activeWithin');
  const activeWithin = window !== undefined && WINDOWS.some((w) => w.id === window) ? window : DEFAULT_UI.activeWithin;
  // A stored `mode` (the old Sessions/Agents toggle) is ignored.
  return { grouping, order, filter, pinned, expanded, collapsedRepos, activeWithin, archivedOpen: value['archivedOpen'] === true };
}

/** The host's archived sessions; bad entries are dropped one by one. */
export function parseArchived(value: unknown): Record<string, ArchivedEntry> {
  const out: Record<string, ArchivedEntry> = {};
  if (!isRecord(value)) return out;
  for (const [id, entry] of Object.entries(value)) {
    if (!isRecord(entry)) continue;
    const at = num(entry, 'at');
    const activityAt = num(entry, 'activityAt');
    if (at !== undefined && activityAt !== undefined) out[id] = { at, activityAt };
  }
  return out;
}

/** Parses a message from the extension. Anything malformed is null and must be ignored. */
export function parseHostMessage(json: unknown): HostMessage | null {
  if (!isRecord(json)) return null;
  switch (str(json, 'type')) {
    case 'state': {
      const state = json['state'];
      const setup = json['setup'];
      const connected = json['connected'];
      const answerFromView = json['answerFromView'];
      const nowMs = num(json, 'nowMs');
      if (!isHerdState(state) || typeof connected !== 'boolean' || typeof answerFromView !== 'boolean' || nowMs === undefined) return null;
      const hiddenAt = json['setupHiddenAt'];
      const chrome = parseChromeInfo(json['chrome']);
      return {
        type: 'state',
        state,
        setup: parseSetup(setup),
        connected,
        answerFromView,
        nowMs,
        setupHiddenAt: parseSetup(hiddenAt),
        readyAcknowledged: json['readyAcknowledged'] === true,
        setupCommands: strings(json['setupCommands']) ?? [],
        legacyCommands: strings(json['legacyCommands']) ?? [],
        quietAfterMs: num(json, 'quietAfterMs') ?? 25_000,
        badge: parseBadge(json['badge']),
        extras: parseExtras(json['extras']),
        archived: parseArchived(json['archived']),
        ...(chrome === undefined ? {} : { chrome }),
      };
    }
    case 'ui': {
      const ui = parseUi(json['ui']);
      return ui === null ? null : { type: 'ui', ui };
    }
    case 'permission': {
      const requestId = str(json, 'requestId');
      const sessionId = str(json, 'sessionId');
      const question = str(json, 'question');
      const detail = str(json, 'detail');
      if (requestId === undefined || sessionId === undefined || question === undefined || detail === undefined) return null;
      return { type: 'permission', requestId, sessionId, question, detail };
    }
    case 'permission-cancel': {
      const requestId = str(json, 'requestId');
      return requestId === undefined ? null : { type: 'permission-cancel', requestId };
    }
    case 'key': {
      const action = str(json, 'action');
      return action !== undefined && isKeyAction(action) ? { type: 'key', action } : null;
    }
    case 'open-setup':
      return { type: 'open-setup' };
    case 'toggle-pin': {
      const id = str(json, 'id');
      return id === undefined ? null : { type: 'toggle-pin', id };
    }
    case 'focus-agent': {
      const id = str(json, 'id');
      return id === undefined ? null : { type: 'focus-agent', id };
    }
    default:
      return null;
  }
}

/** Parses a message from the webview, in the extension. */
export function parseViewMessage(json: unknown): ViewMessage | null {
  if (!isRecord(json)) return null;
  switch (str(json, 'type')) {
    case 'ready':
      return { type: 'ready' };
    case 'setup-install':
      return { type: 'setup-install' };
    case 'setup-remove-legacy':
      return { type: 'setup-remove-legacy' };
    case 'setup-hide':
      return { type: 'setup-hide' };
    case 'answer': {
      const requestId = str(json, 'requestId');
      const behavior = str(json, 'behavior');
      if (requestId === undefined || (behavior !== 'allow' && behavior !== 'deny')) return null;
      return { type: 'answer', requestId, behavior };
    }
    case 'open-chat':
    case 'stop': {
      const sessionId = str(json, 'sessionId');
      if (sessionId === undefined) return null;
      return str(json, 'type') === 'stop' ? { type: 'stop', sessionId } : { type: 'open-chat', sessionId };
    }
    case 'ui': {
      const ui = parseUi(json['ui']);
      return ui === null ? null : { type: 'ui', ui };
    }
    case 'action': {
      const agentId = str(json, 'agentId');
      const actionId = str(json, 'actionId');
      return agentId === undefined || actionId === undefined ? null : { type: 'action', agentId, actionId };
    }
    case 'open-with': {
      const agentId = str(json, 'agentId');
      const openerId = str(json, 'openerId');
      return agentId === undefined || openerId === undefined ? null : { type: 'open-with', agentId, openerId };
    }
    case 'open-monitor': {
      const agentId = str(json, 'agentId');
      const where = json['where'];
      if (agentId === undefined || (where !== undefined && where !== 'integrated')) return null;
      return where === undefined ? { type: 'open-monitor', agentId } : { type: 'open-monitor', agentId, where };
    }
    case 'open-page': {
      const agentId = str(json, 'agentId');
      const choice = parseOpenChoice(json);
      return agentId === undefined || choice === null ? null : { ...choice, agentId };
    }
    case 'set-chrome-profile': {
      const profile = parseProfileSetting(json);
      return profile === undefined ? null : { type: 'set-chrome-profile', profile };
    }
    case 'copy': {
      const text = str(json, 'text');
      return text === undefined ? null : { type: 'copy', text };
    }
    case 'open-docs': {
      const section = str(json, 'section');
      return section === undefined || !isDocsSection(section) ? null : { type: 'open-docs', section };
    }
    case 'auto-hold': {
      const sessionId = str(json, 'sessionId');
      const waitId = str(json, 'waitId');
      return sessionId === undefined || waitId === undefined ? null : { type: 'auto-hold', sessionId, waitId };
    }
    case 'auto-undo': {
      const sessionId = str(json, 'sessionId');
      const undo = parseUndoRequest(json);
      return sessionId === undefined || undo === null ? null : { type: 'auto-undo', sessionId, ...undo };
    }
    case 'auto-close': {
      const sessionId = str(json, 'sessionId');
      const answerId = parseAnswerId(json);
      return sessionId === undefined || answerId === null ? null : { type: 'auto-close', sessionId, answerId };
    }
    case 'auto-sensitivity': {
      const change = parseSessionSensitivity(json);
      return change === null ? null : { type: 'auto-sensitivity', ...change };
    }
    case 'archive':
    case 'restore': {
      const sessionId = str(json, 'sessionId');
      if (sessionId === undefined) return null;
      return str(json, 'type') === 'archive' ? { type: 'archive', sessionId } : { type: 'restore', sessionId };
    }
    default:
      return null;
  }
}
