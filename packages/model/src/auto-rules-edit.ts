/** Rule changes on raw JSON. The parser drops what it cannot read, and a save must not lose it. */
import {
  AUTO_SCOPES,
  type AutoAction,
  type AutoRule,
  type AutoScope,
  type AutoSensitivity,
  isSensitivity,
  isWaitSeconds,
  parseAutoRuleFile,
  type RuleWithStatus,
  usedRecordIndex,
  usedRecords,
  validRuleId,
  validText,
} from './auto-rules.js';
import { isRecord, type JsonRecord, str } from './guards.js';

/** `null` removes the note, the how, the wait or the sensitivity. */
export interface RulePatch {
  readonly id?: string;
  readonly when?: string;
  readonly action?: AutoAction;
  readonly how?: string | null;
  readonly waitSeconds?: number | null;
  readonly sensitivity?: AutoSensitivity | null;
  readonly enabled?: boolean;
  readonly note?: string | null;
}

/** A rule to add. No `action`: `approve`. */
export interface NewRule {
  readonly id: string;
  readonly when: string;
  readonly enabled: boolean;
  readonly note?: string;
  readonly action?: AutoAction;
  readonly how?: string;
  readonly waitSeconds?: number;
  readonly sensitivity?: AutoSensitivity;
}

export type AutoRuleChange =
  | { readonly kind: 'add'; readonly scope: AutoScope; readonly rule: NewRule }
  | { readonly kind: 'edit'; readonly scope: AutoScope; readonly id: string; readonly set: RulePatch }
  | { readonly kind: 'delete'; readonly scope: AutoScope; readonly id: string }
  | { readonly kind: 'move'; readonly scope: AutoScope; readonly id: string; readonly to: AutoScope; readonly set?: RulePatch };

export interface RuleRef {
  readonly scope: AutoScope;
  readonly id: string;
}

export type EditCode = 'duplicate-id' | 'not-found' | 'bad-id' | 'bad-when' | 'bad-how' | 'bad-wait' | 'bad-sensitivity' | 'bad-note' | 'incomplete-rule' | 'unreadable-twin';

/** One raw rule file per scope; null when the file is missing. */
export type RawRuleFiles = Readonly<Record<AutoScope, JsonRecord | null>>;

export type EditResult =
  | { readonly ok: true; readonly files: RawRuleFiles; readonly touched: readonly AutoScope[] }
  | { readonly ok: false; readonly code: EditCode; readonly change: number };

function recordsOf(file: JsonRecord | null): readonly unknown[] {
  const rules = file?.['rules'];
  return Array.isArray(rules) ? rules : [];
}

function withRecords(file: JsonRecord | null, rules: readonly unknown[]): JsonRecord {
  return { ...(file ?? { version: 1 }), rules };
}

/** What phase 1 reads from one record on its own. */
function readRecord(record: unknown): AutoRule | undefined {
  const file = parseAutoRuleFile({ version: 1, rules: [record] });
  return file instanceof Error ? undefined : file.rules[0];
}

/** Also true for a record that phase 1 cannot read. `id` is in lowercase. */
function hasId(record: unknown, id: string): boolean {
  return isRecord(record) && str(record, 'id')?.toLowerCase() === id;
}

/** Phase 1 reads it, and a rule that is on has a text. */
function isValid(record: JsonRecord): boolean {
  const rule = readRecord(record);
  return rule !== undefined && (!rule.enabled || rule.when.trim() !== '');
}

/**
 * Phase 1 shows no text for this record. The raw record can still hold one: phase 1 reads the text of a broken off
 * entry as empty.
 */
function showsNoText(record: JsonRecord): boolean {
  return (readRecord(record)?.when ?? '').trim() === '';
}

/** The record with the patch on it. Keys that the patch does not name stay as they are. */
function patched(record: JsonRecord, set: RulePatch, nowIso: string): JsonRecord | EditCode {
  const when = set.when?.trim();
  if (when !== undefined && !validText(when)) return 'bad-when';
  const how = typeof set.how === 'string' ? set.how.trim() : set.how;
  if (typeof how === 'string' && !validText(how)) return 'bad-how';
  const { waitSeconds, sensitivity } = set;
  if (typeof waitSeconds === 'number' && !isWaitSeconds(waitSeconds)) return 'bad-wait';
  if (sensitivity !== undefined && sensitivity !== null && !isSensitivity(sensitivity)) return 'bad-sensitivity';
  if (typeof set.note === 'string' && !validText(set.note)) return 'bad-note';
  const removed: readonly string[] = [
    ...(set.note === null ? ['note'] : []),
    ...(how === null ? ['how'] : []),
    ...(waitSeconds === null ? ['waitSeconds'] : []),
    ...(sensitivity === null ? ['sensitivity'] : []),
  ];
  const next: JsonRecord = {
    ...Object.fromEntries(Object.entries(record).filter(([key]) => !removed.includes(key))),
    ...(set.id === undefined ? {} : { id: set.id.toLowerCase() }),
    ...(when === undefined ? {} : { when }),
    ...(set.action === undefined ? {} : { action: set.action }),
    ...(typeof how === 'string' ? { how } : {}),
    ...(typeof waitSeconds === 'number' ? { waitSeconds } : {}),
    ...(sensitivity === undefined || sensitivity === null ? {} : { sensitivity }),
    ...(set.enabled === undefined ? {} : { enabled: set.enabled }),
    ...(typeof set.note === 'string' ? { note: set.note } : {}),
    updatedAt: nowIso,
  };
  // Off too: an action and a how that do not fit would make the record a disable entry with no text.
  const isHalf = (set.action !== undefined || how !== undefined) && readRecord({ ...next, enabled: true }) === undefined;
  return !isHalf && isValid(next) ? next : 'incomplete-rule';
}

/** The patched record, when its id is valid and free among `others`. */
function placed(record: JsonRecord, id: string, set: RulePatch, others: readonly unknown[], nowIso: string): JsonRecord | EditCode {
  if (!validRuleId(id)) return 'bad-id';
  if (others.some((other) => hasId(other, id.toLowerCase()))) return 'duplicate-id';
  return patched(record, set, nowIso);
}

/** What no caller was shown of a record, and must not turn on unread. */
const HIDDEN_PARTS = ['when', 'how', 'waitSeconds', 'sensitivity'] as const;
type HiddenPart = (typeof HIDDEN_PARTS)[number];

/** True when `set` brings no `part` of its own, and the record holds one that no list showed. */
function keepsUnseen(part: HiddenPart, record: JsonRecord, next: JsonRecord, set: RulePatch, unseen: ReadonlySet<HiddenPart>): boolean {
  if (set[part] !== undefined) return false;
  // Every rule needs a `when`, so a record that shows none counts too.
  if (part === 'when') return unseen.has(part) || showsNoText(record);
  return next[part] !== undefined && (unseen.has(part) || readRecord(record)?.[part] === undefined);
}

/**
 * `unseen` grows with this change. A change that repairs such a record makes its text readable, but a later change in the
 * same call still must not turn the rule on with it.
 */
function applyChange(files: RawRuleFiles, change: AutoRuleChange, nowIso: string, unseen: Map<JsonRecord, ReadonlySet<HiddenPart>>): RawRuleFiles | EditCode {
  // A file that phase 1 rejects as a whole takes no change: new records would replace what is in it.
  const broken = touchedScopes([change]).some((scope) => files[scope] !== null && parseAutoRuleFile(files[scope]) instanceof Error);
  if (broken) return 'incomplete-rule';

  const file = files[change.scope];
  const records = recordsOf(file);

  if (change.kind === 'add') {
    const { id, when, enabled, note, action = 'approve', how, waitSeconds, sensitivity } = change.rule;
    const base = { id: id.toLowerCase(), when, action, enabled, createdAt: nowIso };
    const set: RulePatch = {
      when,
      action,
      ...(how === undefined ? {} : { how }),
      ...(waitSeconds === undefined ? {} : { waitSeconds }),
      ...(sensitivity === undefined ? {} : { sensitivity }),
      ...(note === undefined ? {} : { note }),
    };
    const next = placed(base, id, set, records, nowIso);
    return typeof next === 'string' ? next : { ...files, [change.scope]: withRecords(file, [...records, next]) };
  }

  const id = change.id.toLowerCase();
  const index = usedRecordIndex(records, id);
  const record = records[index];
  if (!isRecord(record)) return 'not-found';
  if (records.some((item) => hasId(item, id) && readRecord(item) === undefined)) return 'unreadable-twin';
  const rest = records.filter((item) => !hasId(item, id));
  if (change.kind === 'delete') return { ...files, [change.scope]: withRecords(file, rest) };

  const to = change.kind === 'move' ? change.to : change.scope;
  const set = change.set ?? {};
  const others = to === change.scope ? rest : recordsOf(files[to]);
  const next = placed(record, set.id ?? id, set, others, nowIso);
  if (typeof next === 'string') return next;
  const hidden = HIDDEN_PARTS.filter((part) => keepsUnseen(part, record, next, set, unseen.get(record) ?? new Set()));
  if (hidden.length > 0) {
    if (set.enabled === true) return 'incomplete-rule';
    unseen.set(next, new Set(hidden));
  }
  if (change.kind === 'move') {
    const source = { ...files, [change.scope]: withRecords(file, rest) };
    return { ...source, [to]: withRecords(source[to], [...others, next]) };
  }
  // In place, without the other records of the id, so an old duplicate cannot come back.
  const edited = records.flatMap((item, at) => (at === index ? [next] : hasId(item, id) ? [] : [item]));
  return { ...files, [change.scope]: withRecords(file, edited) };
}

export function touchedScopes(changes: readonly AutoRuleChange[]): readonly AutoScope[] {
  return AUTO_SCOPES.filter((scope) =>
    changes.some((change) => change.scope === scope || (change.kind === 'move' && change.to === scope)),
  );
}

/** Each change works on the result of the one before, and is checked there. One failure refuses all. */
export function applyRuleChanges(files: RawRuleFiles, changes: readonly AutoRuleChange[], nowIso: string): EditResult {
  let current = files;
  const unseen = new Map<JsonRecord, ReadonlySet<HiddenPart>>();
  for (const [index, change] of changes.entries()) {
    const next = applyChange(current, change, nowIso, unseen);
    if (typeof next === 'string') return { ok: false, code: next, change: index };
    current = next;
  }
  return { ok: true, files: current, touched: touchedScopes(changes) };
}

const refKey = (scope: AutoScope, id: string): string => `${scope}:${id.toLowerCase()}`;

/** Moves the meant refs on by one change. */
function followChange(meant: Set<string>, change: AutoRuleChange): void {
  if (change.kind === 'add') {
    meant.add(refKey(change.scope, change.rule.id));
    return;
  }
  const source = refKey(change.scope, change.id);
  if (change.kind === 'delete') {
    meant.delete(source);
    return;
  }
  const set: RulePatch = change.set ?? {};
  const stays = set.enabled === true || (set.enabled !== false && meant.has(source));
  meant.delete(source);
  if (stays) meant.add(refKey(change.kind === 'move' ? change.to : change.scope, set.id ?? change.id));
}

/**
 * Rules that are `on` after and that the owner did not mean to be on. A ref counts only while the same rule holds it,
 * so the changes are followed in order, from the refs that were `on` before. An add puts its ref in, a delete takes it
 * out. An edit or a move takes its source ref out, and puts the target ref in when it sets `enabled: true`, or does not
 * set `enabled: false` and the source ref was in.
 */
export function newlyActive(
  before: readonly RuleWithStatus[],
  after: readonly RuleWithStatus[],
  changes: readonly AutoRuleChange[],
): readonly RuleRef[] {
  const meant = new Set(before.filter((item) => item.status === 'on').map((item) => refKey(item.scope, item.rule.id)));
  for (const change of changes) followChange(meant, change);
  return after
    .filter((item) => item.status === 'on' && !meant.has(refKey(item.scope, item.rule.id)))
    .map(({ scope, rule }) => ({ scope, id: rule.id }));
}

/** Records that phase 1 cannot read: `parseAutoRuleFile` drops them for more than being a duplicate. */
export function unreadableCount(file: JsonRecord): number {
  return recordsOf(file).filter((record) => readRecord(record) === undefined).length;
}

/**
 * The ids whose used record can be turned on as it is: it would be a valid rule, and its text is one that phase 1 shows.
 * One pass over the records, as a list asks this for each of its rules.
 */
export function completeIds(file: JsonRecord): ReadonlySet<string> {
  const records = recordsOf(file);
  const complete = [...usedRecords(records)].filter(([, { index }]) => {
    const record = records[index];
    return isRecord(record) && !showsNoText(record) && isValid({ ...record, enabled: true });
  });
  return new Set(complete.map(([id]) => id));
}

/** `completeIds` for one id. */
export function isComplete(file: JsonRecord, id: string): boolean {
  return completeIds(file).has(id.toLowerCase());
}
