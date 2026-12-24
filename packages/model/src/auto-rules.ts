import { bool, isRecord, str } from './guards.js';

/** Where a rule file lives. Narrowest last: a later scope wins over an earlier one. */
export type AutoScope = 'user' | 'project' | 'local';
export const AUTO_SCOPES: readonly AutoScope[] = ['user', 'project', 'local'];

export type AutoAction = 'approve';

/** Longest `when` or `note` text. */
export const RULE_TEXT_MAX = 300;

/** Most auto-continues per session since the user's last prompt. */
export const AUTO_LOOP_CAP = 5;

/** Most auto-continues a session keeps. */
export const AUTO_CONTINUES_MAX = 20;

export interface AutoRule {
  readonly id: string;
  readonly when: string;
  readonly action: AutoAction;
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
  readonly rules: readonly { readonly id: string; readonly when: string }[];
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/**
 * Controls, format chars (bidi overrides, zero-width, tags), private use, unassigned code points and the line and
 * paragraph separators. Each can make the text the owner reads on the trust box differ from the text the judge gets.
 */
const HIDDEN_CHAR = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;

function validText(text: string): boolean {
  return text.length <= RULE_TEXT_MAX && !HIDDEN_CHAR.test(text);
}

/**
 * A record with a valid id whose `enabled` is not exactly `true` is a disable entry, even when
 * its other fields are broken. It is kept as `enabled: false` (empty `when`) so a merge can
 * hide that id from broader scopes. A broken disable never fails open.
 */
function parseRule(value: unknown): AutoRule | undefined {
  if (!isRecord(value)) return undefined;
  const rawId = str(value, 'id');
  if (rawId === undefined || !ID_PATTERN.test(rawId)) return undefined;
  // Ids match without case, so `Plan-Gate` and `plan-gate` are one id in a merge.
  const id = rawId.toLowerCase();
  const full = parseFullRule(value, id);
  if (full !== undefined) return full;
  if (value['enabled'] === true) return undefined;
  return { id, when: '', action: 'approve', enabled: false };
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
  if (value['action'] !== 'approve') return undefined;
  if (!validText(when)) return undefined;
  if (value['note'] !== undefined && (note === undefined || !validText(note))) return undefined;
  return {
    id,
    when,
    action: 'approve',
    enabled,
    ...(note === undefined ? {} : { note }),
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
  };
}

/** An Error when the file as a whole is wrong. A bad single rule is skipped, not fatal. */
export function parseAutoRuleFile(json: unknown): AutoRuleFile | Error {
  if (!isRecord(json)) return new Error('rule file is not an object');
  if (json['version'] !== 1) return new Error('rule file version must be 1');
  const raw = json['rules'];
  if (!Array.isArray(raw)) return new Error('rule file has no rules array');
  const byId = new Map<string, AutoRule>();
  const items: readonly unknown[] = raw;
  for (const item of items) {
    const rule = parseRule(item);
    if (rule === undefined) continue;
    const first = byId.get(rule.id);
    // The first duplicate wins, except a disable entry beats an enabled one.
    if (first === undefined || (first.enabled && !rule.enabled)) byId.set(rule.id, rule);
  }
  return { version: 1, rules: [...byId.values()] };
}

/** Narrower scope wins by id: local over project over user. Disabled rules drop out. */
export function mergeAutoRules(
  files: readonly { readonly scope: AutoScope; readonly rules: readonly AutoRule[] }[],
): readonly ScopedRule[] {
  const byId = new Map<string, ScopedRule>();
  for (const scope of AUTO_SCOPES) {
    for (const file of files) {
      if (file.scope !== scope) continue;
      for (const rule of file.rules) byId.set(rule.id, { ...rule, scope });
    }
  }
  return [...byId.values()].filter((rule) => rule.enabled);
}
