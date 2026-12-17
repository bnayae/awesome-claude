import { describe, expect, test } from 'vitest';
import type { Agent } from './agent.js';
import { EMPTY_HERD, type HerdState } from './herd.js';
import { activityAt, ageTone, avatarFor, buildView, formatElapsed, headLineNow, nowText, ORDERS, WINDOWS, type RibbonModel, type ViewOptions } from './view.js';

const NOW = 1_000_000;
function agent(id: string, over: Partial<Agent> = {}): Agent {
  return {
    id, kind: 'session', sessionId: id, name: id, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
    startedAt: NOW - 60_000, lastStepAt: NOW - 1_000, toolCalls: 0, errors: 0, recentSteps: [], activity: [], ...over,
  };
}
function herd(agents: Agent[], extra: Partial<HerdState> = {}): HerdState {
  return { ...EMPTY_HERD, agents: Object.fromEntries(agents.map((a) => [a.id, a])), sources: Object.fromEntries(agents.map((a) => [a.id, 'hook' as const])), ...extra };
}
const opts = (over: Partial<ViewOptions> = {}): ViewOptions => ({ grouping: 'flat', order: 'needs', filter: '', pinned: new Set(), ...over });
const ids = (state: HerdState, o: Partial<ViewOptions> = {}): string[] => buildView(state, opts(o), NOW).groups.flatMap((g) => g.ribbons.map((r) => r.agent.id));

// One agent per state, plus a second running one.
const six = herd([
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
    const s = herd([agent('w', { question: 'q?' }), agent('r')], { history: [agent('f', { endedAt: NOW - 1_000, failReason: 'boom' })] });
    expect(ids(s)).toEqual(['w', 'f', 'r']);
  });
});

describe('nesting and grouping', () => {
  const s = herd([agent('s1', { name: 'Fix login' }), agent('s1/a1', { kind: 'subagent', sessionId: 's1', name: 'Explore', agentType: 'Explore' }), agent('s2', { repo: { name: 'web', root: '/r/web' } })]);
  test('subagents nest under their session', () => {
    const v = buildView(s, opts(), NOW);
    const s1 = v.groups[0]?.ribbons.find((r) => r.agent.id === 's1');
    expect(s1?.subagents.map((r) => r.agent.id)).toEqual(['s1/a1']);
    expect(ids(s)).not.toContain('s1/a1');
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
  const s = herd([
    agent('a', { name: 'Fix login' }),
    agent('b', { repo: { name: 'web', root: '/r/web' } }),
    agent('c', { currentStep: 'Edit: store.ts' }),
    agent('c/x', { kind: 'subagent', sessionId: 'c', name: 'Plan' }),
  ]);
  test.each([['login', ['a']], ['WEB', ['b']], ['store', ['c']]])('%s', (q, expected) => {
    expect(ids(s, { filter: q })).toEqual(expected);
  });
  test('a subagent matching the filter keeps its session in the list', () => {
    expect(ids(s, { filter: 'plan' })).toEqual(['c']);
  });
});

describe('nowText', () => {
  test('needs you: the wait in whole minutes, never seconds (owner, 2026-12-16)', () => {
    expect(nowText(agent('x', { question: 'Allow Bash: rm?', waitingSince: NOW - 65_000 }), 'needs-you', NOW)).toBe('Waiting 1m · Allow Bash: rm?');
    expect(nowText(agent('x', { question: 'Allow Bash: rm?', waitingSince: NOW - 35_000 }), 'needs-you', NOW)).toBe('Waiting <1m · Allow Bash: rm?');
    expect(nowText(agent('x', { waitingSince: NOW - 125 * 60_000 - 5_000 }), 'needs-you', NOW)).toBe('Waiting 2h 05m · Claude is waiting for you');
  });
  test('quiet with and without a step: the age in whole minutes', () => {
    expect(nowText(agent('x', { currentStep: 'Grep: x', lastStepAt: NOW - 31_000 }), 'quiet', NOW)).toBe('Grep: x · <1m');
    expect(nowText(agent('x', { lastStepAt: NOW - 4 * 60_000 - 5_000 }), 'quiet', NOW)).toBe('4m');
    expect(nowText(agent('x', { lastStepAt: NOW - (86_400 + 3 * 3600 + 12 * 60 + 5) * 1000 }), 'quiet', NOW)).toBe('27h 12m');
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

describe('headLineNow', () => {
  const ribbon = (id: string): RibbonModel | undefined => buildView(six, opts(), NOW).groups.flatMap((g) => g.ribbons).find((r) => r.agent.id === id);
  test('a quiet head line keeps its step and drops the age: the chart sits there (owner, 2026-12-16)', () => {
    const quiet = ribbon('quiet');
    expect(quiet?.now).toBe('Grep: x · <1m');
    expect(quiet === undefined ? '' : headLineNow(quiet)).toBe('Grep: x');
    const bare = buildView(herd([agent('q', { lastStepAt: NOW - 4 * 60_000 })]), opts(), NOW).groups.flatMap((g) => g.ribbons)[0];
    expect(bare === undefined ? 'x' : headLineNow(bare)).toBe('');
  });
  test('every other state shows its now text', () => {
    for (const id of ['run1', 'near', 'wait']) {
      const r = ribbon(id);
      expect(r === undefined ? '' : headLineNow(r)).toBe(r?.now);
    }
  });
});

test('a just-shipped agent shows for 4 s, then leaves', () => {
  const s = herd([], { history: [agent('done', { endedAt: NOW - 3_000 })] });
  expect(ids(s)).toEqual(['done']);
  expect(buildView(s, opts(), NOW + 2_000).groups.flatMap((g) => g.ribbons)).toEqual([]);
});

describe('idle sessions', () => {
  const idle = (id: string, over: Partial<Agent> = {}): Agent => agent(id, { endedAt: NOW - 600_000, ...over });
  const stateOf = (s: HerdState): string[] => buildView(s, opts(), NOW).groups.flatMap((g) => g.ribbons.map((r) => `${r.agent.id}:${r.state}`));
  test('ended turn with a live process stays listed as idle', () => {
    const s = herd([], { history: [idle('i')], pids: { i: 42 } });
    expect(stateOf(s)).toEqual(['i:idle']);
    expect(buildView(s, opts(), NOW).groups[0]?.ribbons[0]?.now).toBe('Idle · waiting for your prompt');
  });
  test('ended turn without a pid lingers 4 s as today', () => {
    const s = herd([], { history: [idle('i', { endedAt: NOW - 3_000 }), idle('old')] });
    expect(stateOf(s)).toEqual(['i:shipped']);
    expect(buildView(s, opts(), NOW + 2_000).groups.flatMap((g) => g.ribbons)).toEqual([]);
  });
  test('pid gone removes it', () => {
    expect(stateOf(herd([], { history: [idle('i')], pids: { i: 42 } }))).toHaveLength(1);
    expect(stateOf(herd([], { history: [idle('i')], pids: {} }))).toEqual([]);
  });
  test('a failed session with a pid is not idle', () => {
    expect(stateOf(herd([], { history: [idle('f', { failReason: 'boom' })], pids: { f: 1 } }))).toEqual([]);
  });
  test('an archived idle session is archived, not listed', () => {
    const s = herd([], { history: [idle('i')], pids: { i: 42 } });
    const v = buildView(s, opts({ archived: { i: { at: NOW, activityAt: NOW } } }), NOW);
    expect(v.groups.flatMap((g) => g.ribbons)).toEqual([]);
    expect(v.archived.map((r) => r.agent.id)).toEqual(['i']);
  });
  test('only the newest history entry per session counts', () => {
    const s = herd([], { history: [idle('i', { endedAt: NOW - 500_000, name: 'new' }), idle('i', { endedAt: NOW - 900_000, name: 'old' })], pids: { i: 42 } });
    expect(buildView(s, opts(), NOW).groups.flatMap((g) => g.ribbons.map((r) => r.agent.name))).toEqual(['new']);
  });
  test('idle sorts after running, before a shipped one', () => {
    const s = herd([agent('r')], { history: [idle('i'), agent('sh', { endedAt: NOW - 1_000 })], pids: { i: 42 } });
    expect(stateOf(s)).toEqual(['r:running', 'i:idle', 'sh:shipped']);
  });
  test('a closed history entry is not idle, even when a poll brings its pid back', () => {
    expect(stateOf(herd([], { history: [idle('i', { closedAt: NOW - 1 })], pids: { i: 42 } }))).toEqual([]);
  });
  test('idle ignores the active-within window', () => {
    const s = herd([], { history: [idle('i')], pids: { i: 42 } });
    expect(buildView(s, opts({ activeWithinMs: 60_000 }), NOW).groups.flatMap((g) => g.ribbons.map((r) => r.agent.id))).toEqual(['i']);
  });
  test('idle is not counted as running', () => {
    const s = herd([agent('r')], { history: [idle('i')], pids: { i: 42 } });
    const v = buildView(s, opts(), NOW);
    expect(v.counts.running).toBe(1);
    expect(v.groups[0]?.running).toBe(1);
  });
});

test('formatElapsed', () => {
  // Whole minutes, as every head line: `<1m` under a minute, never seconds (owner, 2026-12-16).
  expect([0, 59_000, 60_000, 312_000, 3_599_000, 3_600_000, 3_780_000, 9_900_000].map(formatElapsed)).toEqual(['<1m', '<1m', '1m', '5m', '59m', '1h 00m', '1h 03m', '2h 45m']);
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
  const s = herd([agent('w', { question: 'q?' }), agent('r')], { today: { day: 'd', shipped: 3, failed: 1, agentMs: 0 } });
  expect(buildView(s, opts(), NOW).counts).toEqual({ running: 2, needsYou: 1, shipped: 3, failed: 1, successPercent: 75 });
  expect(buildView(herd([]), opts(), NOW).counts.successPercent).toBeNull();
});

test('needs-you list for the strip', () => {
  expect(buildView(six, opts(), NOW).needsYou.map((r) => r.agent.id)).toEqual(['wait']);
});

describe('ageTone', () => {
  test('three steps from 1 minute to 4 hours', () => {
    expect([30_000, 60_000, 5 * 60_000, 30 * 60_000, 3 * 3600_000, 4 * 3600_000, 86_400_000].map((ms) => ageTone(ms))).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });
});

describe('active within', () => {
  const old = agent('old', { lastStepAt: NOW - 2 * 3600_000 });
  const fresh = agent('fresh', { lastStepAt: NOW - 60_000 });
  const asking = agent('asking', { lastStepAt: NOW - 5 * 3600_000, question: 'Pick?', waitingSince: NOW - 5 * 3600_000 });
  test('hides agents with no activity inside the window, and counts them', () => {
    const v = buildView(herd([old, fresh]), opts({ activeWithinMs: 3600_000 }), NOW);
    expect(v.groups.flatMap((g) => g.ribbons.map((r) => r.agent.id))).toEqual(['fresh']);
    expect(v.hidden).toBe(1);
  });
  test('no window hides nothing', () => {
    expect(buildView(herd([old, fresh]), opts(), NOW).hidden).toBe(0);
  });
  test('an agent that needs you always shows', () => {
    expect(ids(herd([asking]), { activeWithinMs: 60_000 })).toEqual(['asking']);
  });
  test('a session counts the activity of its subagents', () => {
    const s = agent('s', { lastStepAt: NOW - 3 * 3600_000 });
    const sub = agent('s/a', { kind: 'subagent', sessionId: 's', lastStepAt: NOW - 1_000 });
    expect(ids(herd([s, sub]), { activeWithinMs: 3600_000 })).toEqual(['s']);
  });
  test('the windows offered', () => {
    expect(WINDOWS.map((w) => w.id)).toEqual(['5m', '15m', '1h', '4h', '24h', '7d', 'all']);
  });
});

describe('filter words', () => {
  const a = agent('a', { name: 'Kafka sink tests', repo: { name: 'EvDb', root: '/r/e' }, place: { kind: 'worktree', name: 'fix/kafka', path: '/r/e2' } });
  const b = agent('b', { name: 'Docs', question: 'Allow Bash: npm publish?', waitingSince: NOW - 1_000 });
  test('every word must match, across name, repo and branch', () => {
    expect(ids(herd([a, b]), { filter: 'kafka evdb' })).toEqual(['a']);
    expect(ids(herd([a, b]), { filter: 'kafka docs' })).toEqual([]);
    expect(ids(herd([a, b]), { filter: 'fix/kafka' })).toEqual(['a']);
  });
  test('the question matches too', () => {
    expect(ids(herd([a, b]), { filter: 'publish' })).toEqual(['b']);
  });
});

describe('archived sessions', () => {
  const s = agent('s', { lastStepAt: NOW - 10_000 });
  const t = agent('t');
  test('a archived session leaves the live list and is listed as archived', () => {
    const v = buildView(herd([s, t]), opts({ archived: { s: { at: NOW - 5_000, activityAt: NOW - 10_000 } } }), NOW);
    expect(v.groups.flatMap((g) => g.ribbons.map((r) => r.agent.id))).toEqual(['t']);
    expect(v.archived.map((r) => r.agent.id)).toEqual(['s']);
    expect(v.counts.running).toBe(1);
  });
  test('it comes back by itself after a new step', () => {
    const later = agent('s', { lastStepAt: NOW - 1_000 });
    const v = buildView(herd([later]), opts({ archived: { s: { at: NOW - 5_000, activityAt: NOW - 10_000 } } }), NOW);
    expect(v.archived).toEqual([]);
    expect(v.groups.flatMap((g) => g.ribbons.map((r) => r.agent.id))).toEqual(['s']);
  });
  test('it comes back when it asks a question', () => {
    const asks = agent('s', { lastStepAt: NOW - 10_000, question: 'Pick?', waitingSince: NOW - 1_000 });
    expect(activityAt(asks)).toBe(NOW - 1_000);
    expect(buildView(herd([asks]), opts({ archived: { s: { at: NOW - 5_000, activityAt: NOW - 10_000 } } }), NOW).archived).toEqual([]);
  });
  test('the text filter applies to archived sessions too', () => {
    const v = buildView(herd([s, t]), opts({ filter: 'zzz', archived: { s: { at: NOW - 5_000, activityAt: NOW - 10_000 } } }), NOW);
    expect(v.archived).toEqual([]);
  });
});
