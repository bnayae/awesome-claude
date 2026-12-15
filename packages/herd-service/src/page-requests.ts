import type { HerdState, HookEvent } from '@herd/model';

/**
 * Hook events whose reply can carry a page request to Claude (spike S16): their hook output adds
 * context to a running turn. Only for the main session: a subagent's tool call would give it to the subagent.
 */
const PAGE_REQUEST_EVENTS: ReadonlySet<HookEvent['event']> = new Set(['UserPromptSubmit', 'PreToolUse']);

/**
 * Which page request each session's hook already carried to Claude, keyed by its `pageRequestedAt`.
 * The request itself stays on the session (the rows say "requested") until `monitor-link.mjs` sets the
 * page. A newer request (Ask again) has a new time, so it is carried again.
 */
export function createPageRequests() {
  const sent = new Map<string, number>();
  return {
    /** True once per request: the hook for this event should tell Claude to make the page. Call after the event is applied. */
    take(state: HerdState, event: HookEvent): boolean {
      if (!PAGE_REQUEST_EVENTS.has(event.event) || event.agentId !== undefined) return false;
      const requestedAt = state.agents[event.sessionId]?.pageRequestedAt;
      if (requestedAt === undefined || sent.get(event.sessionId) === requestedAt) return false;
      sent.set(event.sessionId, requestedAt);
      return true;
    },
    /** Forgets sessions that left the state: neither running nor in history. An idle session keeps its entry. */
    prune(state: HerdState): void {
      for (const sessionId of [...sent.keys()]) {
        if (state.agents[sessionId] === undefined && !state.history.some((h) => h.id === sessionId)) sent.delete(sessionId);
      }
    },
    get size(): number {
      return sent.size;
    },
  };
}
