import type { Agent } from './agent.js';
import type { Ask } from './ask.js';
import { parseChromeInfo, type ChromeInfo } from './chrome-profile.js';
import { isRecord, num, str, type JsonRecord } from './guards.js';

/** What the service pushes to a monitor page. */
export type PageServerMessage = {
  readonly type: 'page';
  readonly session: Agent | null;
  readonly subagents: readonly Agent[];
  readonly ask: Ask | null;
  /** The service clock, so the page shows ages without trusting its own. */
  readonly nowMs: number;
  /** The session's process is alive (the `claude agents` poll sees it). */
  readonly live: boolean;
  /** Chrome profiles for the "open the claude.ai page" picker. An older service leaves it out. */
  readonly chrome?: ChromeInfo;
};

export type PageClientMessage =
  // The service checks `answer` with `parseAskAnswer` against its own spec.
  | { readonly type: 'ask-answer'; readonly askId: string; readonly answer: unknown }
  // No session id: the service uses the session the page socket belongs to.
  | { readonly type: 'page-request' }
  // Open the session's claude.ai page in Chrome. No session id and no URL: the service uses its own.
  | { readonly type: 'open-page'; readonly profile?: string; readonly remember?: boolean }
  // `null` clears the stored default profile.
  | { readonly type: 'set-chrome-profile'; readonly profile: string | null };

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
  const nowMs = num(json, 'nowMs');
  if (nowMs === undefined) return null;
  if (session !== null && !isAgent(session)) return null;
  if (!Array.isArray(subagents) || !subagents.every(isAgent)) return null;
  if (ask !== null && !isAsk(ask)) return null;
  const chrome = parseChromeInfo(json['chrome']);
  return { type: 'page', session, subagents, ask, nowMs, live: json['live'] === true, ...(chrome === undefined ? {} : { chrome }) };
}

export function parsePageClientMessage(json: unknown): PageClientMessage | null {
  if (!isRecord(json)) return null;
  const type = str(json, 'type');
  if (type === 'ask-answer') {
    const askId = str(json, 'askId');
    if (askId === undefined || !('answer' in json)) return null;
    return { type, askId, answer: json['answer'] };
  }
  if (type === 'page-request') return { type };
  if (type === 'open-page') return parseOpenChoice(json);
  if (type === 'set-chrome-profile') {
    const profile = parseProfileSetting(json);
    return profile === undefined ? null : { type, profile };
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
