import { describe, expect, test } from 'vitest';
import { deriveState, sessionEnd, sessionWaits, type Agent } from './index.js';

function agent(overrides: Partial<Agent>): Agent {
  return {
    id: 's1',
    kind: 'session',
    sessionId: 's1',
    name: 'Fix auth token refresh',
    repo: { name: 'api', root: '/repos/api' },
    place: { kind: 'worktree', name: 'wt/auth-fix', path: '/repos/api/.claude/worktrees/auth-fix' },
    startedAt: 0,
    lastStepAt: 1_000,
    toolCalls: 0,
    errors: 0,
    recentSteps: [],
    activity: [],
    ...overrides,
  };
}

const now = 10_000;

describe('deriveState', () => {
  test('a closed session is never idle, even if its pid is listed again', () => {
    expect(deriveState(agent({ endedAt: 5_000, closedAt: 6_000 }), now, undefined, true)).toBe('shipped');
  });

  test('idle: an ended turn whose process still lives; a failed one is failed', () => {
    expect(deriveState(agent({ endedAt: 5_000 }), now, undefined, true)).toBe('idle');
    expect(deriveState(agent({ endedAt: 5_000 }), now, undefined, false)).toBe('shipped');
    expect(deriveState(agent({ endedAt: 5_000 }), now)).toBe('shipped');
    expect(deriveState(agent({ endedAt: 5_000, failReason: 'x' }), now, undefined, true)).toBe('failed');
  });
  test('running by default', () => {
    expect(deriveState(agent({}), now)).toBe('running');
  });
  test('needs-you when a question is set', () => {
    expect(deriveState(agent({ question: 'Allow Bash(npm audit)?', waitingSince: 5_000 }), now)).toBe('needs-you');
  });
  test('needs-you wins over quiet', () => {
    expect(deriveState(agent({ question: 'q', lastStepAt: 0 }), 60_000)).toBe('needs-you');
  });
  test('quiet at exactly 25s without a step', () => {
    expect(deriveState(agent({ lastStepAt: now - 25_000 }), now)).toBe('quiet');
  });
  test('not quiet at 24.999s', () => {
    expect(deriveState(agent({ lastStepAt: now - 24_999 }), now)).toBe('running');
  });
  test('near at 75% of tasks', () => {
    expect(deriveState(agent({ tasks: { done: 3, total: 4 } }), now)).toBe('near');
  });
  test('running at 74%', () => {
    expect(deriveState(agent({ tasks: { done: 74, total: 100 } }), now)).toBe('running');
  });
  test('quiet wins over near', () => {
    expect(deriveState(agent({ tasks: { done: 4, total: 4 }, lastStepAt: 0 }), 30_000)).toBe('quiet');
  });
  test('task list with total 0 is not near', () => {
    expect(deriveState(agent({ tasks: { done: 0, total: 0 } }), now)).toBe('running');
    // 1/0 is Infinity: without the total > 0 guard this would be near.
    expect(deriveState(agent({ tasks: { done: 1, total: 0 } }), now)).toBe('running');
  });
  test('lastStepAt in the future is not quiet', () => {
    expect(deriveState(agent({ lastStepAt: now + 60_000 }), now)).toBe('running');
  });
  test('shipped when ended without failReason', () => {
    expect(deriveState(agent({ endedAt: 9_000 }), now)).toBe('shipped');
  });
  test('failed when ended with failReason', () => {
    expect(deriveState(agent({ endedAt: 9_000, failReason: 'tsc: 4 type errors' }), now)).toBe('failed');
  });
  test('ended wins over question', () => {
    expect(deriveState(agent({ endedAt: 9_000, question: 'q' }), now)).toBe('shipped');
  });
  test('custom quiet setting', () => {
    expect(
      deriveState(agent({ lastStepAt: now - 5_000 }), now, { quietAfterMs: 5_000, nearDoneRatio: 0.75 }),
    ).toBe('quiet');
  });
});

describe('sessionEnd', () => {
  test('a running session has no end', () => {
    expect(sessionEnd(agent({}), true)).toBeUndefined();
  });

  test('an idle session (turn ended, process alive, not closed) has no end: it waits for the next prompt', () => {
    expect(sessionEnd(agent({ endedAt: 500 }), true)).toBeUndefined();
  });

  test('a session ends at its end once its process is gone, it is closed (SessionEnd), or it failed', () => {
    expect(sessionEnd(agent({ endedAt: 500 }), false)).toBe(500);
    expect(sessionEnd(agent({ endedAt: 500, closedAt: 600 }), true)).toBe(500);
    expect(sessionEnd(agent({ endedAt: 500, failReason: 'tsc' }), true)).toBe(500);
  });
});

describe('sessionWaits', () => {
  test('an open question or a Herd ask makes the session wait for you; neither does not', () => {
    expect(sessionWaits(agent({ question: 'Which font?' }))).toBe(true);
    expect(sessionWaits(agent({ ask: { id: 'k1', spec: { kind: 'text', question: 'Name?' }, openedAt: 0 } }))).toBe(true);
    expect(sessionWaits(agent({}))).toBe(false);
  });
});
