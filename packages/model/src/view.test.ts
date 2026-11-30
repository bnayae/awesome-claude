import { describe, expect, test } from 'vitest';
import type { Agent } from './agent.js';
import { EMPTY_FLEET, type FleetState } from './fleet.js';
import { avatarFor, buildView, formatElapsed, nowText, ORDERS, type ViewOptions } from './view.js';

const NOW = 1_000_000;
function agent(id: string, over: Partial<Agent> = {}): Agent {
  return {
    id, kind: 'session', sessionId: id, name: id, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
    startedAt: NOW - 60_000, lastStepAt: NOW - 1_000, toolCalls: 0, errors: 0, recentSteps: [], activity: [], ...over,
  };
}
function fleet(agents: Agent[], extra: Partial<FleetState> = {}): FleetState {
  return { ...EMPTY_FLEET, agents: Object.fromEntries(agents.map((a) => [a.id, a])), sources: Object.fromEntries(agents.map((a) => [a.id, 'hook' as const])), ...extra };
}
const opts = (over: Partial<ViewOptions> = {}): ViewOptions => ({ mode: 'sessions', grouping: 'flat', order: 'needs', filter: '', pinned: new Set(), ...over });
const ids = (state: FleetState, o: Partial<ViewOptions> = {}): string[] => buildView(state, opts(o), NOW).groups.flatMap((g) => g.ribbons.map((r) => r.agent.id));

// One agent per state, plus a second running one.
const six = fleet([
  agent('run1', { startedAt: NOW - 50_000, lastStepAt: NOW - 500 }),
  agent('near', { startedAt: NOW - 40_000, tasks: { done: 3, total: 4 } }),
  agent('wait', { startedAt: NOW - 30_000, question: 'Allow Bash: rm?', waitingSince: NOW - 35_000 }),
  agent('quiet', { startedAt: NOW - 20_000, lastStepAt: NOW - 31_000, currentStep: 'Grep: x' }),
  agent('run2', { startedAt: NOW - 10_000, lastStepAt: NOW - 100 }),
  agent('near2', { startedAt: NOW - 5_000, tasks: { done: 9, total: 10 } }),
]);

describe('order', () => {
  test('labels', () => {
    expect(ORDERS.map((o) => o.label)).toEqual(['Needs you first', 'Near done first', 'Started first', 'Latest activity']);
  });
  test('needs you first: needs you, quiet, near, running; ties by start', () => {
    expect(ids(six)).toEqual(['wait', 'quiet', 'near', 'near2', 'run1', 'run2']);
  });
  test('near done first, by task ratio', () => {
    expect(ids(six, { order: 'near' }).slice(0, 2)).toEqual(['near2', 'near']);
  });
  test('started first', () => {
    expect(ids(six, { order: 'started' })).toEqual(['run1', 'near', 'wait', 'quiet', 'run2', 'near2']);
  });
  test('latest activity', () => {
    expect(ids(six, { order: 'active' })[0]).toBe('run2');
  });
  test('pinned stays on top in every order', () => {
    for (const o of ORDERS) expect(ids(six, { order: o.id, pinned: new Set(['run2']) })[0]).toBe('run2');
  });
  test('same input gives the same order', () => {
    expect(ids(six)).toEqual(ids(six));
  });
  test('failed ranks after needs you', () => {
    const s = fleet([agent('w', { question: 'q?' }), agent('r')], { history: [agent('f', { endedAt: NOW - 1_000, failReason: 'boom' })] });
    expect(ids(s)).toEqual(['w', 'f', 'r']);
  });
});

describe('modes and grouping', () => {
  const s = fleet([agent('s1', { name: 'Fix login' }), agent('s1/a1', { kind: 'subagent', sessionId: 's1', name: 'Explore', agentType: 'Explore' }), agent('s2', { repo: { name: 'web', root: '/r/web' } })]);
  test('sessions mode nests subagents', () => {
    const v = buildView(s, opts(), NOW);
    const s1 = v.groups[0]?.ribbons.find((r) => r.agent.id === 's1');
    expect(s1?.subagents.map((r) => r.agent.id)).toEqual(['s1/a1']);
    expect(ids(s)).not.toContain('s1/a1');
  });
  test('agents mode lists subagents with their session', () => {
    const v = buildView(s, opts({ mode: 'agents' }), NOW);
    const sub = v.groups[0]?.ribbons.find((r) => r.agent.id === 's1/a1');
    expect(sub?.session).toBe('Fix login');
  });
  test('by repo groups with counts', () => {
    const v = buildView(s, opts({ grouping: 'repo' }), NOW);
    expect(v.groups.map((g) => [g.repo, g.ribbons.length, g.running])).toEqual([['api', 1, 2], ['web', 1, 1]]);
  });
  test('flat is one group', () => {
    expect(buildView(s, opts(), NOW).groups.map((g) => g.repo)).toEqual(['']);
  });
});

describe('filter', () => {
  const s = fleet([
    agent('a', { name: 'Fix login' }),
    agent('b', { repo: { name: 'web', root: '/r/web' } }),
    agent('c', { currentStep: 'Edit: store.ts' }),
    agent('c/x', { kind: 'subagent', sessionId: 'c', name: 'Plan' }),
  ]);
  test.each([['login', ['a']], ['WEB', ['b']], ['store', ['c']]])('%s', (q, expected) => {
    expect(ids(s, { filter: q })).toEqual(expected);
  });
  test('matches session name in agents mode', () => {
    expect(ids(s, { filter: 'c', mode: 'agents' })).toContain('c/x');
  });
});

describe('nowText', () => {
  test('needs you', () => {
    expect(nowText(agent('x', { question: 'Allow Bash: rm?', waitingSince: NOW - 35_000 }), 'needs-you', NOW)).toBe('Waiting 35s · Allow Bash: rm?');
  });
  test('quiet with and without a step', () => {
    expect(nowText(agent('x', { currentStep: 'Grep: x', lastStepAt: NOW - 31_000 }), 'quiet', NOW)).toBe('Grep: x · no step for 31s');
    expect(nowText(agent('x', { lastStepAt: NOW - 31_000 }), 'quiet', NOW)).toBe('no step for 31s');
  });
  test('shipped and failed', () => {
    expect(nowText(agent('x'), 'shipped', NOW)).toBe('✓ shipped');
    expect(nowText(agent('x', { failReason: 'tsc: 4 errors' }), 'failed', NOW)).toBe('✕ tsc: 4 errors');
  });
  test('running with a step, and a poll-only session with none', () => {
    expect(nowText(agent('x', { currentStep: 'Bash: ls' }), 'running', NOW)).toBe('Bash: ls');
    expect(nowText(agent('x'), 'running', NOW)).toBe('busy');
  });
});

test('a just-shipped agent shows for 4 s, then leaves', () => {
  const s = fleet([], { history: [agent('done', { endedAt: NOW - 3_000 })] });
  expect(ids(s)).toEqual(['done']);
  expect(buildView(s, opts(), NOW + 2_000).groups.flatMap((g) => g.ribbons)).toEqual([]);
});

test('formatElapsed', () => {
  expect([59_000, 60_000, 312_000, 3_599_000, 3_600_000, 3_780_000].map(formatElapsed)).toEqual(['59s', '1m 00s', '5m 12s', '59m 59s', '1h 00m', '1h 03m']);
});

describe('avatarFor', () => {
  test.each([['Explore', '🔭'], ['test-writer', '🧪'], ['security-review', '🛡️'], ['code-reviewer', '👓'], ['Plan', '🗺️'], ['docs-writer', '📝'], ['custom', '🤖']])('%s', (type, emoji) => {
    expect(avatarFor(agent('x', { kind: 'subagent', agentType: type }))).toEqual({ kind: 'emoji', emoji });
  });
  test('sessions get the repo letter and a stable colour', () => {
    const a = avatarFor(agent('x'));
    expect(a).toMatchObject({ kind: 'letter', letter: 'A' });
    expect(avatarFor(agent('y'))).toEqual(a);
  });
});

test('counts and success percent', () => {
  const s = fleet([agent('w', { question: 'q?' }), agent('r')], { today: { day: 'd', shipped: 3, failed: 1, agentMs: 0 } });
  expect(buildView(s, opts(), NOW).counts).toEqual({ running: 2, needsYou: 1, shipped: 3, failed: 1, successPercent: 75 });
  expect(buildView(fleet([]), opts(), NOW).counts.successPercent).toBeNull();
});

test('needs-you list for the strip', () => {
  expect(buildView(six, opts(), NOW).needsYou.map((r) => r.agent.id)).toEqual(['wait']);
});
