import { isFleetState, isRecord, num, str, type FleetState, type Grouping, type Order, type ViewMode } from '@fleet/model';

export type PartState = 'missing' | 'disabled' | 'outdated' | 'ready' | 'unknown';
/** Same shape as `SetupState` in `@fleet/claude-cli` (kept here so the webview has no Node imports). */
export interface SetupState {
  readonly extension: PartState;
  readonly reporter: PartState;
  readonly mod: PartState;
}

export type KeyAction = 'next' | 'prev' | 'expand' | 'pin' | 'allow' | 'deny' | 'order' | 'mode' | 'grouping' | 'filter' | 'escape';
const KEY_ACTIONS: Readonly<Record<KeyAction, true>> = { next: true, prev: true, expand: true, pin: true, allow: true, deny: true, order: true, mode: true, grouping: true, filter: true, escape: true };
function isKeyAction(value: string): value is KeyAction {
  return Object.hasOwn(KEY_ACTIONS, value);
}

/** Header choices and open/pinned ribbons. The host stores them per window (spec 6.3). */
export interface UiState {
  readonly mode: ViewMode;
  readonly grouping: Grouping;
  readonly order: Order;
  readonly filter: string;
  readonly pinned: readonly string[];
  readonly expanded: readonly string[];
  readonly collapsedRepos: readonly string[];
}

export const DEFAULT_UI: UiState = { mode: 'sessions', grouping: 'repo', order: 'needs', filter: '', pinned: [], expanded: [], collapsedRepos: [] };

export type HostMessage =
  | {
      readonly type: 'state';
      readonly state: FleetState;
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
      /** `fleet.quietAfterSeconds`, in ms, so the view and the status bar agree. */
      readonly quietAfterMs: number;
    }
  | { readonly type: 'ui'; readonly ui: UiState }
  | { readonly type: 'permission'; readonly requestId: string; readonly sessionId: string; readonly question: string; readonly detail: string }
  | { readonly type: 'permission-cancel'; readonly requestId: string }
  | { readonly type: 'key'; readonly action: KeyAction }
  | { readonly type: 'focus-agent'; readonly id: string }
  | { readonly type: 'open-setup' };

export type ViewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'answer'; readonly requestId: string; readonly behavior: 'allow' | 'deny' }
  | { readonly type: 'open-chat'; readonly sessionId: string }
  | { readonly type: 'stop'; readonly sessionId: string }
  | { readonly type: 'ui'; readonly ui: UiState }
  | { readonly type: 'setup-install' }
  | { readonly type: 'setup-hide' }
  | { readonly type: 'copy'; readonly text: string };

const PARTS: ReadonlySet<string> = new Set(['missing', 'disabled', 'outdated', 'ready', 'unknown']);
function isSetup(value: unknown): value is SetupState {
  return isRecord(value) && ['extension', 'reporter', 'mod'].every((k) => PARTS.has(str(value, k) ?? ''));
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null;
}

function parseUi(value: unknown): UiState | null {
  if (!isRecord(value)) return null;
  const mode = str(value, 'mode');
  const grouping = str(value, 'grouping');
  const order = str(value, 'order');
  const filter = str(value, 'filter') ?? '';
  const pinned = strings(value['pinned']);
  const expanded = strings(value['expanded']);
  const collapsedRepos = strings(value['collapsedRepos']);
  if ((mode !== 'sessions' && mode !== 'agents') || (grouping !== 'repo' && grouping !== 'flat')) return null;
  if (order !== 'needs' && order !== 'near' && order !== 'started' && order !== 'active') return null;
  if (pinned === null || expanded === null || collapsedRepos === null) return null;
  return { mode, grouping, order, filter, pinned, expanded, collapsedRepos };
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
      if (!isFleetState(state) || typeof connected !== 'boolean' || typeof answerFromView !== 'boolean' || nowMs === undefined) return null;
      const hiddenAt = json['setupHiddenAt'];
      return {
        type: 'state',
        state,
        setup: isSetup(setup) ? setup : null,
        connected,
        answerFromView,
        nowMs,
        setupHiddenAt: isSetup(hiddenAt) ? hiddenAt : null,
        readyAcknowledged: json['readyAcknowledged'] === true,
        setupCommands: strings(json['setupCommands']) ?? [],
        quietAfterMs: num(json, 'quietAfterMs') ?? 25_000,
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
    case 'setup-install':
    case 'setup-hide': {
      const type = str(json, 'type');
      return type === 'ready' ? { type } : type === 'setup-install' ? { type } : { type: 'setup-hide' };
    }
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
    case 'copy': {
      const text = str(json, 'text');
      return text === undefined ? null : { type: 'copy', text };
    }
    default:
      return null;
  }
}
