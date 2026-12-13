import { activityAt, type Agent, type ArchivedEntry } from '@herd/model';

/** At most this many archived sessions are remembered; the oldest go first. */
export const MAX_ARCHIVED = 500;

export type Archived = Readonly<Record<string, ArchivedEntry>>;

/**
 * Archives a session: remembers when, and its latest activity (its own and its subagents'), so a new
 * step or question after that brings it back by itself. An unknown session changes nothing.
 */
export function archive(entries: Archived, sessionId: string, agents: readonly Agent[], nowMs: number): Archived {
  const own = agents.filter((a) => a.sessionId === sessionId);
  if (own.length === 0) return entries;
  const next = { ...entries, [sessionId]: { at: nowMs, activityAt: Math.max(...own.map(activityAt)) } };
  const ids = Object.keys(next);
  if (ids.length <= MAX_ARCHIVED) return next;
  const keep = new Set(ids.sort((a, b) => (next[b]?.at ?? 0) - (next[a]?.at ?? 0)).slice(0, MAX_ARCHIVED));
  return Object.fromEntries(Object.entries(next).filter(([id]) => keep.has(id)));
}

export function restore(entries: Archived, sessionId: string): Archived {
  const { [sessionId]: _gone, ...rest } = entries;
  return rest;
}
