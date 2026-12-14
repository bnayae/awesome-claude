import type { Agent } from './agent.js';
import type { Ask } from './ask.js';
import { isRecord, num, str } from './guards.js';

export interface PagePermission {
  readonly requestId: string;
  readonly question: string;
  /** The full tool input as JSON. */
  readonly detail: string;
}

/** What the service pushes to a monitor page. */
export type PageServerMessage = {
  readonly type: 'page';
  readonly session: Agent | null;
  readonly subagents: readonly Agent[];
  readonly ask: Ask | null;
  readonly permissions: readonly PagePermission[];
  /** The service clock, so the page shows ages without trusting its own. */
  readonly nowMs: number;
};

export type PageClientMessage =
  | { readonly type: 'answer'; readonly requestId: string; readonly behavior: 'allow' | 'deny' }
  // The service checks `answer` with `parseAskAnswer` against its own spec.
  | { readonly type: 'ask-answer'; readonly askId: string; readonly answer: unknown };

/** Top-level shape only: agents come from our own service, like `isHerdState`. */
function isAgent(value: unknown): value is Agent {
  return isRecord(value) && str(value, 'id') !== undefined && str(value, 'sessionId') !== undefined && (value['kind'] === 'session' || value['kind'] === 'subagent');
}

function isAsk(value: unknown): value is Ask {
  return isRecord(value) && str(value, 'id') !== undefined && isRecord(value['spec']);
}

function parsePermissions(value: unknown): readonly PagePermission[] | null {
  if (!Array.isArray(value)) return null;
  const out: PagePermission[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const requestId = str(item, 'requestId');
    const question = str(item, 'question');
    const detail = str(item, 'detail');
    if (requestId === undefined || question === undefined || detail === undefined) return null;
    out.push({ requestId, question, detail });
  }
  return out;
}

export function parsePageServerMessage(json: unknown): PageServerMessage | null {
  if (!isRecord(json) || json['type'] !== 'page') return null;
  const { session, subagents, ask } = json;
  const nowMs = num(json, 'nowMs');
  const permissions = parsePermissions(json['permissions']);
  if (nowMs === undefined || permissions === null) return null;
  if (session !== null && !isAgent(session)) return null;
  if (!Array.isArray(subagents) || !subagents.every(isAgent)) return null;
  if (ask !== null && !isAsk(ask)) return null;
  return { type: 'page', session, subagents, ask, permissions, nowMs };
}

export function parsePageClientMessage(json: unknown): PageClientMessage | null {
  if (!isRecord(json)) return null;
  const type = str(json, 'type');
  if (type === 'answer') {
    const requestId = str(json, 'requestId');
    const behavior = str(json, 'behavior');
    if (requestId === undefined || (behavior !== 'allow' && behavior !== 'deny')) return null;
    return { type, requestId, behavior };
  }
  if (type === 'ask-answer') {
    const askId = str(json, 'askId');
    if (askId === undefined || !('answer' in json)) return null;
    return { type, askId, answer: json['answer'] };
  }
  return null;
}
