import type { Agent } from '@fleet/model';
import { expect, test } from 'vitest';
import { chatTarget } from './chat-target.js';

function agent(over: Partial<Agent>): Agent {
  return {
    id: 's1', kind: 'session', sessionId: 's1', name: 'S', repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
    startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [], activity: [], ...over,
  };
}

test('session folder inside an open folder: the official chat', () => {
  expect(chatTarget(agent({ cwd: '/r/api/src' }), ['/r/api'])).toEqual({ kind: 'chat' });
});

test('a worktree of an open repository is not this window: terminal in its own folder', () => {
  const wt = agent({ repo: { name: 'api', root: '/r/api' }, place: { kind: 'worktree', name: 'feat', path: '/r/api-feat' }, cwd: '/r/api-feat' });
  expect(chatTarget(wt, ['/r/api'])).toEqual({ kind: 'terminal', cwd: '/r/api-feat' });
});

test('the terminal starts where the session started, not at the repository root', () => {
  expect(chatTarget(agent({ cwd: '/r/api/packages/x' }), ['/elsewhere'])).toEqual({ kind: 'terminal', cwd: '/r/api/packages/x' });
});

test('without a known start folder, the place path is used', () => {
  expect(chatTarget(agent({}), [])).toEqual({ kind: 'terminal', cwd: '/r/api' });
});
