import type { Agent } from './agent.js';
import type { Ask } from './ask.js';
import { isRecord, num, str } from './guards.js';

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
};

export type PageClientMessage =
  // The service checks `answer` with `parseAskAnswer` against its own spec.
  | { readonly type: 'ask-answer'; readonly askId: string; readonly answer: unknown }
  // No session id: the service uses the session the page socket belongs to.
  | { readonly type: 'page-request' };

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
  return { type: 'page', session, subagents, ask, nowMs, live: json['live'] === true };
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
  return null;
}
