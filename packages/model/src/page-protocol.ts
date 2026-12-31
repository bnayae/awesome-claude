import type { Agent } from './agent.js';
import type { Ask } from './ask.js';
import { isUndoText } from './auto-card.js';
import { isSensitivity, isWaitSeconds, type AutoSensitivity, type UntrustedRuleFile } from './auto-rules.js';
import { isRecord, num, str, type JsonRecord } from './guards.js';
import { ASKS_MAX, type TurnReply } from './turn-card.js';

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
  /** Closes the card of an automatic answer, or of a question left for the owner, in every view. The answer stays. */
  | { readonly type: 'auto-close'; readonly answerId: string }
  /** Changes the level of the rule behind an answer or a stop. The service finds the rule: the page cannot name one. */
  | ({ readonly type: 'auto-sensitivity' } & SensitivityRequest)
  /** The owner's reply to the turn end `turn`, the session's `stoppedAt`. The service takes the options from its own card. */
  | ({ readonly type: 'turn-reply' } & TurnReplyRequest)
  /** The owner does not answer the question, or wants no next step, after the turn end `turn`. */
  | { readonly type: 'turn-dismiss'; readonly turn: number };

export interface TurnReplyRequest extends TurnReply {
  readonly turn: number;
}

/** The new level for the rule of one item. */
export interface SensitivityRequest {
  /** The id of an automatic answer, or of a question left for the owner. */
  readonly itemId: string;
  readonly sensitivity: AutoSensitivity;
}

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

/** Null also for an unknown level and for any key but `known`: this message can make a safety check looser. */
function parseSensitivity(json: unknown, known: readonly string[]): SensitivityRequest | null {
  if (!isRecord(json) || !Object.keys(json).every((key) => known.includes(key))) return null;
  const itemId = str(json, 'itemId') ?? '';
  const { sensitivity } = json;
  return itemId === '' || !isSensitivity(sensitivity) ? null : { itemId, sensitivity };
}

/** The `auto-sensitivity` message of a view that shows many sessions. */
export function parseSessionSensitivity(json: unknown): ({ readonly sessionId: string } & SensitivityRequest) | null {
  const sessionId = isRecord(json) ? (str(json, 'sessionId') ?? '') : '';
  const request = parseSensitivity(json, ['type', 'sessionId', 'itemId', 'sensitivity']);
  return sessionId === '' || request === null ? null : { sessionId, ...request };
}

function parseTurn(json: JsonRecord): number | null {
  const turn = num(json, 'turn');
  return turn !== undefined && Number.isSafeInteger(turn) ? turn : null;
}

const isPick = (value: unknown): value is number | null => value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);

/** The service checks the picks and the text against its card (`replyPrompt`). */
function parseTurnReply(json: JsonRecord): TurnReplyRequest | null {
  const turn = parseTurn(json);
  const text = str(json, 'text');
  const picks: unknown = json['picks'];
  if (turn === null || text === undefined || !Array.isArray(picks) || picks.length > ASKS_MAX || !picks.every(isPick)) return null;
  return { turn, picks, text };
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
  if (type === 'auto-sensitivity') {
    const request = parseSensitivity(json, ['type', 'itemId', 'sensitivity']);
    return request === null ? null : { type, ...request };
  }
  if (type === 'turn-reply') {
    const reply = parseTurnReply(json);
    return reply === null ? null : { type, ...reply };
  }
  if (type === 'turn-dismiss') {
    const turn = parseTurn(json);
    return turn === null ? null : { type, turn };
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
