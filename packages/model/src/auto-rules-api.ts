/** The contract of the automation rule routes: the service reads the requests, the mod's pane reads the answers. */
import { type AutoAction, isSensitivity, isWaitSeconds, type AutoRule, type AutoScope, AUTO_SCOPES, type AutoRuleStatus, HIDDEN_CHAR } from './auto-rules.js';
import { type AutoRuleChange, type EditCode, type NewRule, type RulePatch, type RuleRef, touchedScopes } from './auto-rules-edit.js';
import { bool, isRecord, type JsonRecord, num, str } from './guards.js';
import { SHA256_HEX } from './page-protocol.js';

export interface AutoRulesView {
  readonly root: string;
  readonly engineOn: boolean;
  readonly files: readonly AutoFileView[]; // user, project, local
  readonly recent: readonly AutoLogView[]; // newest first, at most 10, all projects
}

export interface AutoLogView {
  readonly at: number;
  readonly ruleId: string;
  readonly scope: AutoScope;
  readonly root: string;
}

export interface AutoFileView {
  readonly scope: AutoScope;
  readonly path: string;
  readonly state: 'missing' | 'ok' | 'bad'; // bad: not a regular file, not readable, over a limit, not JSON, or an unknown version
  readonly hash: string | null; // null when missing or not readable
  readonly trusted: boolean; // always true for user, and for a missing file
  readonly gitIgnored?: boolean; // local only, and only inside git
  readonly rules: readonly AutoRuleView[];
  readonly unreadable: number;
}

export interface AutoRuleView extends AutoRule {
  readonly status: 'on' | 'off' | 'untrusted' | 'overridden' | 'turned-off';
  readonly by?: AutoScope; // for overridden and turned-off
  readonly complete: boolean; // false: an off entry that cannot be turned on as it is
}

export type AutoChangeCode =
  | EditCode
  | 'stale'
  | 'untrusted'
  | 'bad-file'
  | 'activates'
  | 'trust-not-saved'
  | 'write-failed'
  | 'partial-write'
  | 'unsafe-path';

/** Most changes in one call. */
export const AUTO_CHANGES_MAX = 50;

export interface AutoListRequest {
  readonly cwd: string;
}

export interface AutoChangeRequest {
  readonly cwd: string;
  /** The root of the list the caller was shown. The session can move to another project, where the hashes can be equal. */
  readonly root: string;
  /** For each file the changes touch, and each file of a rule in `accept`, the hash the caller was shown; null for a missing file. */
  readonly expected: Readonly<Partial<Record<AutoScope, string | null>>>;
  readonly changes: readonly AutoRuleChange[];
  readonly accept?: readonly RuleRef[];
}

export interface AutoTrustRequest {
  readonly cwd: string;
  /** The root of the list the caller was shown. The session can move to another project, where the hashes can be equal. */
  readonly root: string;
  readonly scope: 'project' | 'local';
  readonly hash: string;
}

export type AutoChangeAnswer =
  | { readonly ok: true; readonly view: AutoRulesView }
  | {
      readonly ok: false;
      readonly code: AutoChangeCode;
      readonly message: string;
      readonly view: AutoRulesView;
      readonly change?: number;
      readonly activates?: readonly RuleRef[];
      readonly paths?: readonly string[];
    };

/** A POSIX, drive letter or UNC path. No `node:path` here: the mod bundles this file. */
const ABSOLUTE_PATH = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/;

/** One key per code, and below per status, so the compiler finds a missing one. */
const CHANGE_CODES: Readonly<Record<AutoChangeCode, true>> = {
  'duplicate-id': true,
  'not-found': true,
  'bad-id': true,
  'bad-when': true,
  'bad-how': true,
  'bad-wait': true,
  'bad-sensitivity': true,
  'bad-note': true,
  'incomplete-rule': true,
  'unreadable-twin': true,
  stale: true,
  untrusted: true,
  'bad-file': true,
  activates: true,
  'trust-not-saved': true,
  'write-failed': true,
  'partial-write': true,
  'unsafe-path': true,
};

const RULE_STATUSES: Readonly<Record<AutoRuleStatus, true>> = { on: true, off: true, untrusted: true, overridden: true, 'turned-off': true };

function isChangeCode(value: string): value is AutoChangeCode {
  return Object.hasOwn(CHANGE_CODES, value);
}

function isRuleStatus(value: string): value is AutoRuleStatus {
  return Object.hasOwn(RULE_STATUSES, value);
}

function isScope(value: unknown): value is AutoScope {
  return AUTO_SCOPES.some((scope) => scope === value);
}

/** Every item parsed, or null when the value is no array or one item is bad. */
function listOf<T>(value: unknown, parse: (item: unknown) => T | null): readonly T[] | null {
  if (!Array.isArray(value)) return null;
  const items: readonly unknown[] = value;
  const parsed: T[] = [];
  for (const item of items) {
    const next = parse(item);
    if (next === null) return null;
    parsed.push(next);
  }
  return parsed;
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function pathOf(json: JsonRecord, key: 'cwd' | 'root'): string | null {
  const path = str(json, key);
  return path !== undefined && ABSOLUTE_PATH.test(path) ? path : null;
}

function parseRef(json: unknown): RuleRef | null {
  if (!isRecord(json)) return null;
  const { scope } = json;
  const id = str(json, 'id');
  return isScope(scope) && id !== undefined ? { scope, id } : null;
}

/** The keys a new rule and a patch may have. */
const RULE_KEYS: readonly string[] = ['id', 'when', 'action', 'how', 'waitSeconds', 'sensitivity', 'enabled', 'note'];

/** The keys a change of each kind may have. */
const CHANGE_KEYS: Readonly<Record<AutoRuleChange['kind'], readonly string[]>> = {
  add: ['kind', 'scope', 'rule'],
  edit: ['kind', 'scope', 'id', 'set'],
  delete: ['kind', 'scope', 'id'],
  move: ['kind', 'scope', 'id', 'to', 'set'],
};

function isKind(value: unknown): value is AutoRuleChange['kind'] {
  return typeof value === 'string' && Object.hasOwn(CHANGE_KEYS, value);
}

/** A change, its new rule and its patch refuse an unknown key: a part of what the caller meant must not be lost. */
function hasOnly(json: JsonRecord, keys: readonly string[]): boolean {
  return Object.keys(json).every((key) => keys.includes(key));
}

function isAction(value: unknown): value is AutoAction {
  return value === 'approve' || value === 'decide';
}

function parsePatch(json: unknown): RulePatch | null {
  if (!isRecord(json) || !hasOnly(json, RULE_KEYS)) return null;
  const { id, when, action, how, waitSeconds, sensitivity, enabled, note } = json;
  if (id !== undefined && typeof id !== 'string') return null;
  if (when !== undefined && typeof when !== 'string') return null;
  if (enabled !== undefined && typeof enabled !== 'boolean') return null;
  if (note !== undefined && note !== null && typeof note !== 'string') return null;
  if (action !== undefined && !isAction(action)) return null;
  if (how !== undefined && how !== null && typeof how !== 'string') return null;
  if (waitSeconds !== undefined && waitSeconds !== null && typeof waitSeconds !== 'number') return null;
  if (sensitivity !== undefined && sensitivity !== null && !isSensitivity(sensitivity)) return null;
  return {
    ...(id === undefined ? {} : { id }),
    ...(when === undefined ? {} : { when }),
    ...(action === undefined ? {} : { action }),
    ...(how === undefined ? {} : { how }),
    ...(waitSeconds === undefined ? {} : { waitSeconds }),
    ...(sensitivity === undefined ? {} : { sensitivity }),
    ...(enabled === undefined ? {} : { enabled }),
    ...(note === undefined ? {} : { note }),
  };
}

function parseNewRule(json: unknown): NewRule | null {
  if (!isRecord(json) || !hasOnly(json, RULE_KEYS)) return null;
  const { action, sensitivity } = json;
  const how = str(json, 'how');
  const waitSeconds = num(json, 'waitSeconds');
  if (action !== undefined && !isAction(action)) return null;
  if (json['how'] !== undefined && how === undefined) return null;
  if (json['waitSeconds'] !== undefined && waitSeconds === undefined) return null;
  if (sensitivity !== undefined && !isSensitivity(sensitivity)) return null;
  const id = str(json, 'id');
  const when = str(json, 'when');
  const enabled = bool(json, 'enabled');
  const note = str(json, 'note');
  if (id === undefined || when === undefined || enabled === undefined) return null;
  if (json['note'] !== undefined && note === undefined) return null;
  return {
    id,
    when,
    enabled,
    ...(note === undefined ? {} : { note }),
    ...(action === undefined ? {} : { action }),
    ...(how === undefined ? {} : { how }),
    ...(waitSeconds === undefined ? {} : { waitSeconds }),
    ...(sensitivity === undefined ? {} : { sensitivity }),
  };
}

/** Shape and types only, as in `parseAutoChangeRequest`. */
export function parseAutoRuleChange(json: unknown): AutoRuleChange | null {
  if (!isRecord(json)) return null;
  const { kind, scope } = json;
  if (!isKind(kind) || !isScope(scope) || !hasOnly(json, CHANGE_KEYS[kind])) return null;
  if (kind === 'add') {
    const rule = parseNewRule(json['rule']);
    return rule === null ? null : { kind, scope, rule };
  }
  const id = str(json, 'id');
  if (id === undefined) return null;
  if (kind === 'delete') return { kind, scope, id };
  if (kind === 'edit') {
    const set = parsePatch(json['set']);
    return set === null ? null : { kind, scope, id, set };
  }
  const { to } = json;
  if (!isScope(to) || to === scope) return null;
  if (json['set'] === undefined) return { kind, scope, id, to };
  const set = parsePatch(json['set']);
  return set === null ? null : { kind, scope, id, to, set };
}

/** Must name every scope in `needed`. A key that is no scope is dropped. */
function parseExpected(json: unknown, needed: readonly AutoScope[]): AutoChangeRequest['expected'] | null {
  if (!isRecord(json) || !needed.every((scope) => Object.hasOwn(json, scope))) return null;
  const expected: Partial<Record<AutoScope, string | null>> = {};
  for (const scope of AUTO_SCOPES) {
    if (!Object.hasOwn(json, scope)) continue;
    const hash = json[scope];
    if (hash !== null && (typeof hash !== 'string' || !SHA256_HEX.test(hash))) return null;
    expected[scope] = hash;
  }
  return expected;
}

export function parseAutoListRequest(json: unknown): AutoListRequest | null {
  if (!isRecord(json)) return null;
  const cwd = pathOf(json, 'cwd');
  return cwd === null ? null : { cwd };
}

/** Shape and types only. `applyRuleChanges` checks ids and texts, so the pane gets an error code for the field. */
export function parseAutoChangeRequest(json: unknown): AutoChangeRequest | null {
  if (!isRecord(json)) return null;
  const cwd = pathOf(json, 'cwd');
  const root = pathOf(json, 'root');
  const changes = listOf(json['changes'], parseAutoRuleChange);
  if (cwd === null || root === null || changes === null || changes.length === 0 || changes.length > AUTO_CHANGES_MAX) return null;
  const accept = json['accept'] === undefined ? undefined : listOf(json['accept'], parseRef);
  if (accept === null) return null;
  // Without the hash of its file, an accepted rule could turn on with a text the owner never saw.
  const expected = parseExpected(json['expected'], [...touchedScopes(changes), ...(accept ?? []).map(({ scope }) => scope)]);
  return expected === null ? null : { cwd, root, expected, changes, ...(accept === undefined ? {} : { accept }) };
}

export function parseAutoTrustRequest(json: unknown): AutoTrustRequest | null {
  if (!isRecord(json)) return null;
  const cwd = pathOf(json, 'cwd');
  const root = pathOf(json, 'root');
  const { scope } = json;
  const hash = str(json, 'hash');
  if (cwd === null || root === null || (scope !== 'project' && scope !== 'local') || hash === undefined || !SHA256_HEX.test(hash)) return null;
  return { cwd, root, scope, hash };
}

function parseRuleView(json: unknown): AutoRuleView | null {
  if (!isRecord(json)) return null;
  const id = str(json, 'id');
  const when = str(json, 'when');
  const enabled = bool(json, 'enabled');
  const status = str(json, 'status');
  const complete = bool(json, 'complete');
  const note = str(json, 'note');
  const createdAt = str(json, 'createdAt');
  const updatedAt = str(json, 'updatedAt');
  const how = str(json, 'how');
  const { action, by, waitSeconds, sensitivity } = json;
  if (id === undefined || when === undefined || !isAction(action) || enabled === undefined) return null;
  // A rule that answers never comes without its how, so no list draws it as if it had none.
  if (action === 'decide' ? how === undefined : json['how'] !== undefined) return null;
  if (waitSeconds !== undefined && !isWaitSeconds(waitSeconds)) return null;
  if (sensitivity !== undefined && !isSensitivity(sensitivity)) return null;
  if (status === undefined || !isRuleStatus(status) || complete === undefined) return null;
  if (by !== undefined && !isScope(by)) return null;
  if (json['note'] !== undefined && note === undefined) return null;
  if (json['createdAt'] !== undefined && createdAt === undefined) return null;
  if (json['updatedAt'] !== undefined && updatedAt === undefined) return null;
  return {
    id,
    when,
    action,
    ...(how === undefined ? {} : { how }),
    ...(waitSeconds === undefined ? {} : { waitSeconds }),
    ...(sensitivity === undefined ? {} : { sensitivity }),
    enabled,
    ...(note === undefined ? {} : { note }),
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    status,
    ...(by === undefined ? {} : { by }),
    complete,
  };
}

function parseFileView(json: unknown): AutoFileView | null {
  if (!isRecord(json)) return null;
  const { scope, state, hash } = json;
  const path = str(json, 'path');
  const trusted = bool(json, 'trusted');
  const gitIgnored = bool(json, 'gitIgnored');
  const rules = listOf(json['rules'], parseRuleView);
  const unreadable = num(json, 'unreadable');
  if (!isScope(scope) || path === undefined || (state !== 'missing' && state !== 'ok' && state !== 'bad')) return null;
  if ((hash !== null && typeof hash !== 'string') || trusted === undefined || rules === null || unreadable === undefined) return null;
  if (json['gitIgnored'] !== undefined && gitIgnored === undefined) return null;
  return { scope, path, state, hash, trusted, ...(gitIgnored === undefined ? {} : { gitIgnored }), rules, unreadable };
}

function parseLogView(json: unknown): AutoLogView | null {
  if (!isRecord(json)) return null;
  const at = num(json, 'at');
  const ruleId = str(json, 'ruleId');
  const { scope } = json;
  const root = str(json, 'root');
  return at === undefined || ruleId === undefined || !isScope(scope) || root === undefined ? null : { at, ruleId, scope, root };
}

export function parseAutoRulesView(json: unknown): AutoRulesView | null {
  if (!isRecord(json)) return null;
  const root = str(json, 'root');
  const engineOn = bool(json, 'engineOn');
  const files = listOf(json['files'], parseFileView);
  const recent = listOf(json['recent'], parseLogView);
  return root === undefined || engineOn === undefined || files === null || recent === null ? null : { root, engineOn, files, recent };
}

export function parseAutoChangeAnswer(json: unknown): AutoChangeAnswer | null {
  if (!isRecord(json)) return null;
  const ok = bool(json, 'ok');
  const view = parseAutoRulesView(json['view']);
  if (ok === undefined || view === null) return null;
  if (ok) return { ok, view };
  const code = str(json, 'code');
  const message = str(json, 'message');
  if (code === undefined || !isChangeCode(code) || message === undefined) return null;
  const change = num(json, 'change');
  const activates = json['activates'] === undefined ? undefined : listOf(json['activates'], parseRef);
  const paths = json['paths'] === undefined ? undefined : listOf(json['paths'], text);
  if ((json['change'] !== undefined && change === undefined) || activates === null || paths === null) return null;
  return {
    ok,
    code,
    message,
    view,
    ...(change === undefined ? {} : { change }),
    ...(activates === undefined ? {} : { activates }),
    ...(paths === undefined ? {} : { paths }),
  };
}

/** Text that is safe to draw: each hidden character becomes U+FFFD. For paths, which no rule check covers. */
export function drawableText(text: string): string {
  // A global copy, made here: a module-level one would stay in every bundle that imports the model.
  return text.replace(new RegExp(HIDDEN_CHAR.source, 'gu'), '\uFFFD');
}
