import { describe, expect, test } from 'vitest';
import type { Agent } from '@herd/model';
import { archive, MAX_ARCHIVED, restore } from './archive-store.js';

const agent = (id: string, over: Partial<Agent> = {}): Agent => ({
  id, kind: 'session', sessionId: id, name: id, repo: { name: 'api', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
  startedAt: 0, lastStepAt: 100, toolCalls: 0, errors: 0, recentSteps: [], activity: [], ...over,
});

describe('archive store', () => {
  test('archiving records when, and the latest activity of the session and its subagents', () => {
    const agents = [agent('s', { lastStepAt: 100 }), agent('s/a', { kind: 'subagent', sessionId: 's', lastStepAt: 300 }), agent('t', { lastStepAt: 900 })];
    expect(archive({}, 's', agents, 1_000)).toEqual({ s: { at: 1_000, activityAt: 300 } });
  });
  test('a question counts as activity', () => {
    expect(archive({}, 's', [agent('s', { lastStepAt: 100, waitingSince: 500 })], 1_000)['s']?.activityAt).toBe(500);
  });
  test('an unknown session is not archived', () => {
    expect(archive({}, 'x', [agent('s')], 1_000)).toEqual({});
  });
  test('restore removes the entry', () => {
    expect(restore({ s: { at: 1, activityAt: 1 }, t: { at: 2, activityAt: 2 } }, 's')).toEqual({ t: { at: 2, activityAt: 2 } });
  });
  test('the newest entries are kept past the limit', () => {
    const many = Object.fromEntries(Array.from({ length: MAX_ARCHIVED }, (_, i) => [`o${String(i)}`, { at: i, activityAt: 0 }]));
    const next = archive(many, 's', [agent('s')], 10_000_000);
    expect(Object.keys(next)).toHaveLength(MAX_ARCHIVED);
    expect(next['s']).toBeDefined();
    expect(next['o0']).toBeUndefined();
  });
});
