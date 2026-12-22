// Shared test data: a session and its page message. Only tests import this file.
import type { Agent, PageServerMessage } from '@herd/model';

export const NOW = 10_000_000;

export function agent(over: Partial<Agent> = {}): Agent {
  return {
    id: 's1', kind: 'session', sessionId: 's1', name: 'Fix login', repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
    startedAt: NOW - 60_000, lastStepAt: NOW - 1_000, toolCalls: 3, errors: 0, recentSteps: [], activity: [], ...over,
  };
}

export function page(over: Partial<PageServerMessage> = {}): PageServerMessage {
  return { type: 'page', session: agent(), subagents: [], finished: [], ask: null, nowMs: NOW, live: true, ...over };
}
