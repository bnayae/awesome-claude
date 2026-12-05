import { EMPTY_HERD, type Agent, type HerdState } from '@herd/model';
import { expect, test } from 'vitest';
import { monitorUrlToOpen } from './monitor-open.js';

const agent = (monitorUrl?: string): Agent => ({
  id: 's1', kind: 'session', sessionId: 's1', name: 'x', repo: { name: 'api', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
  startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [], activity: [], ...(monitorUrl === undefined ? {} : { monitorUrl }),
});
const stateWith = (a: Agent): HerdState => ({ ...EMPTY_HERD, agents: { s1: a } });

test('opens a good link from the host state', () => {
  expect(monitorUrlToOpen(stateWith(agent('https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17')), 's1')).toBe('https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17');
});

test('returns the parsed form that was checked, not the raw string', () => {
  expect(monitorUrlToOpen(stateWith(agent('HTTPS://Claude.AI/artifact/abc')), 's1')).toBe('https://claude.ai/artifact/abc');
});

test.each(['https://claude.ai.evil.com/artifact/abc', 'https://user@claude.ai/artifact/abc', 'http://claude.ai/artifact/abc', 'javascript:alert(1)', `https://claude.ai/artifact/${'a'.repeat(600)}`])(
  'refuses %s even when it is in the state',
  (u) => {
    expect(monitorUrlToOpen(stateWith(agent(u)), 's1')).toBeNull();
  },
);

test('no link, unknown agent, or no state: nothing to open', () => {
  expect(monitorUrlToOpen(stateWith(agent()), 's1')).toBeNull();
  expect(monitorUrlToOpen(stateWith(agent('https://claude.ai/artifact/abc')), 'other')).toBeNull();
  expect(monitorUrlToOpen(undefined, 's1')).toBeNull();
});
