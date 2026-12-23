import { applyHookEvent, applyTurnQuestion, EMPTY_HERD, type Agent, type HerdState, type HookEvent } from '@herd/model';
import { expect, test } from 'vitest';
import { pageMessage } from './page-clients.js';

function agent(id: string, kind: Agent['kind'], sessionId: string, over: Partial<Agent> = {}): Agent {
  return {
    id, kind, sessionId, name: id, repo: { name: 'r', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
    startedAt: 1, lastStepAt: 2, toolCalls: 0, errors: 0, recentSteps: [], activity: [], ...over,
  };
}

test('finished holds the ended subagents of this session only, from history; subagents holds the running ones', () => {
  const state: HerdState = {
    ...EMPTY_HERD,
    agents: { s1: agent('s1', 'session', 's1'), 's1/a': agent('s1/a', 'subagent', 's1'), 's2/c': agent('s2/c', 'subagent', 's2') },
    history: [agent('s1/b', 'subagent', 's1', { endedAt: 3 }), agent('s2/d', 'subagent', 's2', { endedAt: 3 }), agent('s0', 'session', 's0', { endedAt: 3 })],
  };
  const message = pageMessage(state, 's1', 10);
  expect(message.subagents.map((a) => a.id)).toEqual(['s1/a']);
  expect(message.finished.map((a) => a.id)).toEqual(['s1/b']);
});

test('an ended session in history is not one of its own finished subagents', () => {
  const state: HerdState = { ...EMPTY_HERD, history: [agent('s1', 'session', 's1', { endedAt: 3 }), agent('s1/b', 'subagent', 's1', { endedAt: 3 })] };
  const message = pageMessage(state, 's1', 10);
  expect(message.session?.id).toBe('s1');
  expect(message.finished.map((a) => a.id)).toEqual(['s1/b']);
});

test('a session back from a chat question gives the page its question and no ask', () => {
  const resolve = (cwd: string): { repo: Agent['repo']; place: Agent['place'] } => ({ repo: { name: 'api', root: cwd }, place: { kind: 'branch', name: 'main', path: cwd } });
  const events: readonly HookEvent[] = [{ event: 'SessionStart', sessionId: 's1', cwd: '/r/api' }, { event: 'Stop', sessionId: 's1', cwd: '/r/api', lastAssistantMessage: 'Approve the spec?' }];
  const ended = events.reduce<HerdState>((state, event) => applyHookEvent(state, event, 1000, resolve), EMPTY_HERD);
  const state = applyTurnQuestion(ended, 's1', 'Approve the spec?', 1000);
  const message = pageMessage(state, 's1', 2000);
  expect(message.ask).toBeNull();
  expect(message.session?.question).toBe('Approve the spec?');
});
