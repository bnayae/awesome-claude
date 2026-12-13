import { describe, expect, test } from 'vitest';
import type { Agent } from './agent.js';
import { EMPTY_HERD } from './herd.js';
import { modView } from './mod-view.js';

const NOW = 1_000_000;
const agent = (id: string, over: Partial<Agent> = {}): Agent => ({
  id, kind: 'session', sessionId: id, name: id, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
  startedAt: NOW - 60_000, lastStepAt: NOW - 1_000, toolCalls: 0, errors: 0, recentSteps: [], activity: [], ...over,
});
const snapshot = (agents: Agent[], today = { day: '1970-01-01', shipped: 0, failed: 0, agentMs: 0 }) => ({
  protocol: 3,
  state: { ...EMPTY_HERD, today, agents: Object.fromEntries(agents.map((a) => [a.id, a])), sources: {} },
  setup: null,
  days: {},
});

describe('modView', () => {
  test.each([null, 'x', {}, { protocol: 2, state: { agents: 3 } }, { protocol: 1, state: EMPTY_HERD, days: {} }])('a bad or old snapshot is an error: %j', (input) => {
    expect('error' in modView(input, { order: 'needs', expanded: [] }, NOW)).toBe(true);
  });

  test('needs-you list, ribbons in order, counts', () => {
    const v = modView(snapshot([agent('r'), agent('w', { question: 'Allow Bash: rm?', waitingSince: NOW - 5_000 })]), { order: 'needs', expanded: [] }, NOW);
    if ('error' in v) throw new Error(v.error);
    expect(v.needsYou.map((r) => r.agent.id)).toEqual(['w']);
    expect(v.ribbons.map((r) => r.agent.id)).toEqual(['w', 'r']);
    expect(v.counts).toMatchObject({ running: 2, needsYou: 1 });
  });

  test('badge line hides the failed part at zero', () => {
    const ok = modView(snapshot([agent('r')], { day: '1970-01-01', shipped: 3, failed: 0, agentMs: 0 }), { order: 'needs', expanded: [] }, NOW);
    const bad = modView(snapshot([agent('r')], { day: '1970-01-01', shipped: 3, failed: 2, agentMs: 0 }), { order: 'needs', expanded: [] }, NOW);
    expect('error' in ok ? '' : ok.badgeLine).toBe('agents | 1 running | 3 shipped');
    expect('error' in bad ? '' : bad.badgeLine).toBe('agents | 1 running | 3 shipped | 2 ✕');
  });

  test('order follows the choice', () => {
    const v = modView(snapshot([agent('old', { startedAt: NOW - 90_000 }), agent('new', { startedAt: NOW - 10_000, lastStepAt: NOW })]), { order: 'active', expanded: [] }, NOW);
    expect('error' in v ? [] : v.ribbons.map((r) => r.agent.id)).toEqual(['new', 'old']);
  });
  test('groups by repo by default, and flat on request', () => {
    const agents = [agent('a1'), agent('w1', { repo: { name: 'web', root: '/r/web' } }), agent('a2')];
    const byRepo = modView(snapshot(agents), { order: 'started', expanded: [] }, NOW);
    const flat = modView(snapshot(agents), { order: 'started', expanded: [], grouping: 'flat' }, NOW);
    if ('error' in byRepo || 'error' in flat) throw new Error('bad view');
    expect(byRepo.groups.map((g) => [g.repo, g.ribbons.length])).toEqual(expect.arrayContaining([['api', 2], ['web', 1]]));
    expect(flat.groups).toHaveLength(1);
    expect(flat.groups[0]?.repo).toBe('');
  });

  test('agents mode lists a subagent as its own ribbon, sessions mode nests it', () => {
    const agents = [agent('s'), agent('sub', { kind: 'subagent', sessionId: 's' })];
    const sessions = modView(snapshot(agents), { order: 'started', expanded: [] }, NOW);
    const all = modView(snapshot(agents), { order: 'started', expanded: [], mode: 'agents' }, NOW);
    if ('error' in sessions || 'error' in all) throw new Error('bad view');
    expect(sessions.ribbons.map((r) => r.agent.id)).toEqual(['s']);
    expect(sessions.ribbons[0]?.subagents.map((r) => r.agent.id)).toEqual(['sub']);
    expect(all.ribbons.map((r) => r.agent.id).sort()).toEqual(['s', 'sub']);
  });
});
