import { bool, isRecord, str } from './guards.js';

/** Where a rule file lives. Narrowest last: a later scope wins over an earlier one. */
export type AutoScope = 'user' | 'project' | 'local';
export const AUTO_SCOPES: readonly AutoScope[] = ['user', 'project', 'local'];

/** `approve`: Herd may approve. `decide`: Herd may answer, as `how` says. */
export type AutoAction = 'approve' | 'decide';

/** How long Herd waits before it answers, in seconds, for a rule that sets no `waitSeconds`. */
export const AUTO_WAIT_DEFAULT_S = 90;
export const AUTO_WAIT_MIN_S = 5;
export const AUTO_WAIT_MAX_S = 600;

/** Which texts the check for risky words reads after the agent decided. `strict` reads the most, `relaxed` none. */
export type AutoSensitivity = 'strict' | 'balanced' | 'relaxed';
export const AUTO_SENSITIVITIES: readonly AutoSensitivity[] = ['strict', 'balanced', 'relaxed'];

/** What the owner reads for each level. */
export const SENSITIVITY_WORDS: Readonly<Record<AutoSensitivity, { readonly name: string; readonly hint: string }>> = {
  strict: { name: 'Strict', hint: 'Also stops on a risky word anywhere in the text around the question.' },
  balanced: { name: 'Balanced', hint: 'Also stops on a risky word in the question, its options, a plan or the whole chat message.' },
  relaxed: { name: 'Relaxed', hint: 'Only the agent decides. No second check if it misjudges a risky step.' },
};

/** Longest `when`, `how` or `note` text. */
export const RULE_TEXT_MAX = 300;

/** Most auto-continues per session since the user's last prompt. */
export const AUTO_LOOP_CAP = 5;

/** Most auto-continues a session keeps, and most questions that a rule left for the owner. */
export const AUTO_CONTINUES_MAX = 20;

export interface AutoRule {
  readonly id: string;
  readonly when: string;
  readonly action: AutoAction;
  /** How to answer. A `decide` rule always has one, an `approve` rule never. */
  readonly how?: string;
  /** How long Herd waits before it answers. None: `AUTO_WAIT_DEFAULT_S`, and the file holds none. */
  readonly waitSeconds?: number;
  /** None: `strict`, and the file holds none. */
  readonly sensitivity?: AutoSensitivity;
  readonly enabled: boolean;
  readonly note?: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface AutoRuleFile {
  readonly version: 1;
  readonly rules: readonly AutoRule[];
}

export interface ScopedRule extends AutoRule {
  readonly scope: AutoScope;
}

/** A project or local rule file that waits for the owner's trust: its exact path, the hash of its bytes, its enabled rules. */
export interface UntrustedRuleFile {
  readonly path: string;
  readonly scope: AutoScope;
  readonly hash: string;
  /** The file's enabled rules only. */
  readonly rules: readonly { readonly id: string; readonly when: string; readonly how?: string; readonly waitSeconds?: number; readonly sensitivity?: AutoSensitivity }[];
}

/** `on`: the judge may use it. `overridden` and `turned-off`: a rule in another scope takes its place. */
export type AutoRuleStatus = 'on' | 'off' | 'untrusted' | 'overridden' | 'turned-off';

export interface ScopedRuleFile {
  readonly scope: AutoScope;
  readonly trusted: boolean;
  readonly rules: readonly AutoRule[];
}

export interface RuleWithStatus {
  readonly scope: AutoScope;
  readonly rule: AutoRule;
  readonly status: AutoRuleStatus;
  /** The scope that wins, for `overridden` and `turned-off`. */
  readonly by?: AutoScope;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/**
 * Controls, format chars (bidi overrides, zero-width, tags), private use, unassigned code points and the line and
 * paragraph separators. Each can make the text the owner reads on the trust box differ from the text the judge gets.
 */
export const HIDDEN_CHAR = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;

export function validText(text: string): boolean {
  return text.length <= RULE_TEXT_MAX && !HIDDEN_CHAR.test(text);
}

export function isWaitSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= AUTO_WAIT_MIN_S && value <= AUTO_WAIT_MAX_S;
}

export function ruleWaitSeconds({ waitSeconds }: { readonly waitSeconds?: number }): number {
  return waitSeconds ?? AUTO_WAIT_DEFAULT_S;
}

export function isSensitivity(value: unknown): value is AutoSensitivity {
  return AUTO_SENSITIVITIES.some((level) => level === value);
}

export function ruleSensitivity({ sensitivity }: { readonly sensitivity?: AutoSensitivity }): AutoSensitivity {
  return sensitivity ?? 'strict';
}

export function validRuleId(id: string): boolean {
  return ID_PATTERN.test(id);
}

/**
 * A record with a valid id whose `enabled` is not exactly `true` is a disable entry, even when
 * its other fields are broken. It is kept as `enabled: false` (empty `when`) so a merge can
 * hide that id from broader scopes. A broken disable never fails open.
 */
function parseRule(value: unknown): AutoRule | undefined {
  if (!isRecord(value)) return undefined;
  const rawId = str(value, 'id');
  if (rawId === undefined || !validRuleId(rawId)) return undefined;
  // Ids match without case, so `Plan-Gate` and `plan-gate` are one id in a merge.
  const id = rawId.toLowerCase();
  const full = parseFullRule(value, id);
  if (full !== undefined) return full;
  if (value['enabled'] === true) return undefined;
  return { id, when: '', action: 'approve', enabled: false };
}

/** The action with the `how` it needs, or null when the two do not fit. */
function parseAction(value: Readonly<Record<string, unknown>>): Pick<AutoRule, 'action' | 'how'> | null {
  const { action, how } = value;
  if (action === 'approve') return how === undefined ? { action } : null;
  return action === 'decide' && typeof how === 'string' && how.trim() !== '' && validText(how) ? { action, how } : null;
}

function parseFullRule(value: Readonly<Record<string, unknown>>, id: string): AutoRule | undefined {
  const when = str(value, 'when');
  const enabled = bool(value, 'enabled');
  const createdAt = str(value, 'createdAt');
  const updatedAt = str(value, 'updatedAt');
  const note = str(value, 'note');
  if (value['createdAt'] !== undefined && createdAt === undefined) return undefined;
  if (value['updatedAt'] !== undefined && updatedAt === undefined) return undefined;
  if (when === undefined || enabled === undefined) return undefined;
  const acts = parseAction(value);
  if (acts === null) return undefined;
  const { waitSeconds } = value;
  // A broken wait must not turn into the default, which can be shorter than the owner meant.
  if (waitSeconds !== undefined && !isWaitSeconds(waitSeconds)) return undefined;
  // An unknown level counts as strict. Without the rule, a looser one with its id could take its place.
  const sensitivity = value['sensitivity'] === undefined || isSensitivity(value['sensitivity']) ? value['sensitivity'] : 'strict';
  if (!validText(when)) return undefined;
  if (value['note'] !== undefined && (note === undefined || !validText(note))) return undefined;
  return {
    id,
    when,
    ...acts,
    ...(waitSeconds === undefined ? {} : { waitSeconds }),
    ...(sensitivity === undefined ? {} : { sensitivity }),
    enabled,
    ...(note === undefined ? {} : { note }),
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
  };
}

/** The choice between records with one id: the first wins, except a disable entry beats an enabled one. */
function takesOver(next: AutoRule, used: AutoRule | undefined): boolean {
  return used === undefined || (used.enabled && !next.enabled);
}

interface UsedRecord {
  readonly index: number;
  readonly rule: AutoRule;
}

/** The raw record that phase 1 uses for each id, in one pass. Ids keep the order they first appear in. */
export function usedRecords(records: readonly unknown[]): ReadonlyMap<string, UsedRecord> {
  const used = new Map<string, UsedRecord>();
  records.forEach((record, index) => {
    const rule = parseRule(record);
    if (rule !== undefined && takesOver(rule, used.get(rule.id)?.rule)) used.set(rule.id, { index, rule });
  });
  return used;
}

/** Index of the raw record that phase 1 uses for this id. -1 for none. Reads all records: for many ids, take `usedRecords`. */
export function usedRecordIndex(records: readonly unknown[], id: string): number {
  return usedRecords(records).get(id.toLowerCase())?.index ?? -1;
}

/** An Error when the file as a whole is wrong. A bad single rule is skipped, not fatal. */
export function parseAutoRuleFile(json: unknown): AutoRuleFile | Error {
  if (!isRecord(json)) return new Error('rule file is not an object');
  if (json['version'] !== 1) return new Error('rule file version must be 1');
  const raw = json['rules'];
  if (!Array.isArray(raw)) return new Error('rule file has no rules array');
  const items: readonly unknown[] = raw;
  return { version: 1, rules: [...usedRecords(items).values()].map(({ rule }) => rule) };
}

/** Every rule of every file, in scope order then file order. `on` is exactly what the judge may use. */
export function ruleStatuses(files: readonly ScopedRuleFile[]): readonly RuleWithStatus[] {
  const entries = AUTO_SCOPES.flatMap((scope) =>
    files
      .filter((file) => file.scope === scope)
      .flatMap(({ trusted, rules }) => rules.map((rule) => ({ scope, trusted, rule }))),
  );
  // The last entry that counts wins its id. An untrusted file counts only for its disable entries.
  const winners = new Map(entries.filter((entry) => entry.trusted || !entry.rule.enabled).map((entry) => [entry.rule.id, entry]));
  return entries.map((entry) => {
    const { scope, rule } = entry;
    if (!rule.enabled) return { scope, rule, status: 'off' };
    if (!entry.trusted) return { scope, rule, status: 'untrusted' };
    const winner = winners.get(rule.id);
    if (winner === undefined || winner === entry) return { scope, rule, status: 'on' };
    return { scope, rule, status: winner.rule.enabled ? 'overridden' : 'turned-off', by: winner.scope };
  });
}

/** Narrower scope wins by id: local over project over user. Disabled rules drop out. Ids keep the order they first appear in. */
export function mergeAutoRules(
  files: readonly { readonly scope: AutoScope; readonly rules: readonly AutoRule[] }[],
): readonly ScopedRule[] {
  const statuses = ruleStatuses(files.map((file) => ({ ...file, trusted: true })));
  const on = new Map(statuses.filter((item) => item.status === 'on').map((item) => [item.rule.id, item]));
  const ids = new Set(statuses.map((item) => item.rule.id));
  return [...ids].flatMap((id) => {
    const item = on.get(id);
    return item === undefined ? [] : [{ ...item.rule, scope: item.scope }];
  });
}
