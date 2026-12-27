/** Rule changes on raw JSON. The parser drops what it cannot read, and a save must not lose it. */
import {
  AUTO_SCOPES,
  type AutoRule,
  type AutoScope,
  parseAutoRuleFile,
  type RuleWithStatus,
  usedRecordIndex,
  validRuleId,
  validText,
} from './auto-rules.js';
import { isRecord, type JsonRecord, str } from './guards.js';

/** `note: null` removes the note. */
export interface RulePatch {
  readonly id?: string;
  readonly when?: string;
  readonly enabled?: boolean;
  readonly note?: string | null;
}

export type AutoRuleChange =
  | { readonly kind: 'add'; readonly scope: AutoScope; readonly rule: { readonly id: string; readonly when: string; readonly enabled: boolean; readonly note?: string } }
  | { readonly kind: 'edit'; readonly scope: AutoScope; readonly id: string; readonly set: RulePatch }
  | { readonly kind: 'delete'; readonly scope: AutoScope; readonly id: string }
  | { readonly kind: 'move'; readonly scope: AutoScope; readonly id: string; readonly to: AutoScope; readonly set?: RulePatch };

export interface RuleRef {
  readonly scope: AutoScope;
  readonly id: string;
}

export type EditCode = 'duplicate-id' | 'not-found' | 'bad-id' | 'bad-when' | 'bad-note' | 'incomplete-rule' | 'unreadable-twin';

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

/** The record with the patch on it. Keys that the patch does not name stay as they are. */
function patched(record: JsonRecord, set: RulePatch, nowIso: string): JsonRecord | EditCode {
  const when = set.when?.trim();
  if (when !== undefined && !validText(when)) return 'bad-when';
  if (typeof set.note === 'string' && !validText(set.note)) return 'bad-note';
  const { note: _note, ...noteless } = record;
  const next = {
    ...(set.note === null ? noteless : record),
    ...(set.id === undefined ? {} : { id: set.id.toLowerCase() }),
    ...(when === undefined ? {} : { when }),
    ...(set.enabled === undefined ? {} : { enabled: set.enabled }),
    ...(typeof set.note === 'string' ? { note: set.note } : {}),
    updatedAt: nowIso,
  };
  return isValid(next) ? next : 'incomplete-rule';
}

/** The patched record, when its id is valid and free among `others`. */
function placed(record: JsonRecord, id: string, set: RulePatch, others: readonly unknown[], nowIso: string): JsonRecord | EditCode {
  if (!validRuleId(id)) return 'bad-id';
  if (others.some((other) => hasId(other, id.toLowerCase()))) return 'duplicate-id';
  return patched(record, set, nowIso);
}

function applyChange(files: RawRuleFiles, change: AutoRuleChange, nowIso: string): RawRuleFiles | EditCode {
  // A file that phase 1 rejects as a whole takes no change: new records would replace what is in it.
  const broken = touchedScopes([change]).some((scope) => files[scope] !== null && parseAutoRuleFile(files[scope]) instanceof Error);
  if (broken) return 'incomplete-rule';

  const file = files[change.scope];
  const records = recordsOf(file);

  if (change.kind === 'add') {
    const { id, when, enabled, note } = change.rule;
    const base = { id: id.toLowerCase(), when, action: 'approve', enabled, createdAt: nowIso };
    const next = placed(base, id, { when, ...(note === undefined ? {} : { note }) }, records, nowIso);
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
  for (const [index, change] of changes.entries()) {
    const next = applyChange(current, change, nowIso);
    if (typeof next === 'string') return { ok: false, code: next, change: index };
    current = next;
  }
  return { ok: true, files: current, touched: touchedScopes(changes) };
}

const refKey = (scope: AutoScope, id: string): string => `${scope}:${id.toLowerCase()}`;

/** The ref that a change writes and that the owner meant to be on; a delete writes none. */
function meantToBeOn(change: AutoRuleChange, onBefore: ReadonlySet<string>): readonly string[] {
  if (change.kind === 'add') return [refKey(change.scope, change.rule.id)];
  if (change.kind === 'delete') return [];
  if (change.set?.enabled !== true && !onBefore.has(refKey(change.scope, change.id))) return [];
  return [refKey(change.kind === 'move' ? change.to : change.scope, change.set?.id ?? change.id)];
}

/**
 * Rules that are `on` after and were not `on` before. A change exempts at most one, the one it writes: an add always,
 * an edit or a move only when it sets `enabled: true` or the rule it reads from was `on`.
 */
export function newlyActive(
  before: readonly RuleWithStatus[],
  after: readonly RuleWithStatus[],
  changes: readonly AutoRuleChange[],
): readonly RuleRef[] {
  const onBefore = new Set(before.filter((item) => item.status === 'on').map((item) => refKey(item.scope, item.rule.id)));
  const exempt = new Set(changes.flatMap((change) => meantToBeOn(change, onBefore)));
  return after
    .filter((item) => {
      const key = refKey(item.scope, item.rule.id);
      return item.status === 'on' && !onBefore.has(key) && !exempt.has(key);
    })
    .map(({ scope, rule }) => ({ scope, id: rule.id }));
}

/** Records that phase 1 cannot read: `parseAutoRuleFile` drops them for more than being a duplicate. */
export function unreadableCount(file: JsonRecord): number {
  return recordsOf(file).filter((record) => readRecord(record) === undefined).length;
}

/** True when the used record of this id would be a valid rule if it were turned on. */
export function isComplete(file: JsonRecord, id: string): boolean {
  const records = recordsOf(file);
  const record = records[usedRecordIndex(records, id)];
  return isRecord(record) && isValid({ ...record, enabled: true });
}
