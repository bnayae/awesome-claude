import type { Agent } from './agent.js';
import type { Ask } from './ask.js';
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
};

/** The service checks `answer` with `parseAskAnswer` against its own spec. */
export type PageClientMessage =
  | { readonly type: 'ask-answer'; readonly askId: string; readonly answer: unknown }
  /** Trusts a rule file's current bytes. The service acts only on a file its own scan lists as untrusted for the page's session. */
  | { readonly type: 'trust-rules'; readonly path: string; readonly hash: string };

/** A SHA-256 hex digest. */
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** Top-level shape only: agents come from our own service, like `isHerdState`. */
function isAgent(value: unknown): value is Agent {
  return isRecord(value) && str(value, 'id') !== undefined && str(value, 'sessionId') !== undefined && (value['kind'] === 'session' || value['kind'] === 'subagent');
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
  return { type: 'page', session, subagents, finished, ask, nowMs, live: json['live'] === true };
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
