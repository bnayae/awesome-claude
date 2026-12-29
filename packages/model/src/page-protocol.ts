import type { Agent } from './agent.js';
import type { Ask } from './ask.js';
import { isUndoText } from './auto-card.js';
import { isSensitivity, isWaitSeconds, type UntrustedRuleFile } from './auto-rules.js';
import { isRecord, num, str, type JsonRecord } from './guards.js';

/** What the service pushes to a monitor page. */
export type PageServerMessage = {
  readonly type: 'page';
  readonly session: Agent | null;
  /** The session's running subagents. */
  readonly subagents: readonly Agent[];
  /** The session's ended subagents, from the service's history. Protocol 4. */
  readonly finished: readonly Agent[];
  readonly ask: Ask | null;
  /** The service clock, so the page shows ages without trusting its own. */
  readonly nowMs: number;
  /** The session's process is alive (the `claude agents` poll sees it). */
  readonly live: boolean;
  /** The rule files of the session's root that wait for trust. An older service sends none. */
  readonly untrusted?: readonly UntrustedRuleFile[];
};

/** The service checks `answer` with `parseAskAnswer` against its own spec. */
export type PageClientMessage =
  | { readonly type: 'ask-answer'; readonly askId: string; readonly answer: unknown }
  /** Trusts a rule file's current bytes. The service acts only on a file its own scan lists as untrusted for the page's session. */
  | { readonly type: 'trust-rules'; readonly path: string; readonly hash: string }
  /** "I'll answer": no rule answers the question of this wait. The page's own session only, so it names none. */
  | { readonly type: 'auto-hold'; readonly waitId: string }
  | ({ readonly type: 'auto-undo' } & UndoRequest)
  /** Closes the card of an automatic answer, in every view. The answer stays. */
  | { readonly type: 'auto-close'; readonly answerId: string };

/** Undoes an automatic answer: `text` goes to Claude as a prompt. */
export interface UndoRequest {
  readonly answerId: string;
  readonly text: string;
}

export function parseAnswerId(json: unknown): string | null {
  const id = isRecord(json) ? str(json, 'answerId') : undefined;
  return id === undefined || id === '' ? null : id;
}

/** Null also for a text that cannot go to Claude (`isUndoText`). */
export function parseUndoRequest(json: unknown): UndoRequest | null {
  const answerId = parseAnswerId(json);
  const text = isRecord(json) ? str(json, 'text') : undefined;
  return answerId === null || text === undefined || !isUndoText(text) ? null : { answerId, text };
}

/** A SHA-256 hex digest. */
export const SHA256_HEX = /^[0-9a-f]{64}$/;

/** Top-level shape only: agents come from our own service, like `isHerdState`. */
function isAgent(value: unknown): value is Agent {
  return isRecord(value) && str(value, 'id') !== undefined && str(value, 'sessionId') !== undefined && (value['kind'] === 'session' || value['kind'] === 'subagent');
}

/** A how, a wait or a sensitivity that cannot be drawn drops the file: the owner would trust it unread. */
function isUntrustedRule(rule: unknown): boolean {
  if (!isRecord(rule) || str(rule, 'id') === undefined || str(rule, 'when') === undefined) return false;
  const { how, waitSeconds, sensitivity } = rule;
  return (how === undefined || typeof how === 'string') && (waitSeconds === undefined || isWaitSeconds(waitSeconds))
    && (sensitivity === undefined || isSensitivity(sensitivity));
}

function isUntrustedRuleFile(value: unknown): value is UntrustedRuleFile {
  if (!isRecord(value)) return false;
  const { scope, rules } = value;
  const path = str(value, 'path');
  const hash = str(value, 'hash');
  return path !== undefined && path !== '' && hash !== undefined && SHA256_HEX.test(hash) && (scope === 'project' || scope === 'local')
    && Array.isArray(rules) && rules.every(isUntrustedRule);
}

function isAsk(value: unknown): value is Ask {
  return isRecord(value) && str(value, 'id') !== undefined && isRecord(value['spec']);
}

export function parsePageServerMessage(json: unknown): PageServerMessage | null {
  if (!isRecord(json) || json['type'] !== 'page') return null;
  const { session, subagents, ask } = json;
  // An older service sends no `finished`: read it as none.
  const finished = json['finished'] ?? [];
  const nowMs = num(json, 'nowMs');
  if (nowMs === undefined) return null;
  if (session !== null && !isAgent(session)) return null;
  if (!Array.isArray(subagents) || !subagents.every(isAgent)) return null;
  if (!Array.isArray(finished) || !finished.every(isAgent)) return null;
  if (ask !== null && !isAsk(ask)) return null;
  const base: PageServerMessage = { type: 'page', session, subagents, finished, ask, nowMs, live: json['live'] === true };
  if (!('untrusted' in json)) return base;
  // A bad entry drops out alone: the page shows only files it can trust exactly as sent.
  const untrusted = json['untrusted'];
  return { ...base, untrusted: Array.isArray(untrusted) ? untrusted.filter(isUntrustedRuleFile) : [] };
}

export function parsePageClientMessage(json: unknown): PageClientMessage | null {
  if (!isRecord(json)) return null;
  const type = str(json, 'type');
  if (type === 'ask-answer') {
    const askId = str(json, 'askId');
    if (askId === undefined || !('answer' in json)) return null;
    return { type, askId, answer: json['answer'] };
  }
  if (type === 'trust-rules') {
    const path = str(json, 'path');
    const hash = str(json, 'hash');
    if (path === undefined || path === '' || hash === undefined || !SHA256_HEX.test(hash)) return null;
    return { type, path, hash };
  }
  if (type === 'auto-hold') {
    const waitId = str(json, 'waitId');
    return waitId === undefined || waitId === '' ? null : { type, waitId };
  }
  if (type === 'auto-undo') {
    const undo = parseUndoRequest(json);
    return undo === null ? null : { type, ...undo };
  }
  if (type === 'auto-close') {
    const answerId = parseAnswerId(json);
    return answerId === null ? null : { type, answerId };
  }
  return null;
}

/** The optional `profile` and `remember` of an open message; null when either has the wrong type. */
export function parseOpenChoice(json: JsonRecord): { readonly type: 'open-page'; readonly profile?: string; readonly remember?: boolean } | null {
  const { profile, remember } = json;
  if ((profile !== undefined && typeof profile !== 'string') || (remember !== undefined && typeof remember !== 'boolean')) return null;
  return { type: 'open-page', ...(profile === undefined ? {} : { profile }), ...(remember === undefined ? {} : { remember }) };
}

/** A `profile` that is a string or `null`; undefined when the field is missing or of another type. */
export function parseProfileSetting(json: JsonRecord): string | null | undefined {
  const profile = json['profile'];
  return profile === null || typeof profile === 'string' ? profile : undefined;
}
