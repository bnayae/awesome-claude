import { describe, expect, it } from 'vitest';
import type { Agent } from './agent.js';
import { activityText, barHeight, barTone, formatTokens, isWaiting, kpiLine, sessionSummary, splitSubject, stateBarText, taskBars } from './summary.js';
import type { Bar, SessionSummary } from './summary.js';
import type { SessionTask } from './task-list.js';

const MIN = 60_000;
const T0 = 1_000 * MIN;

function agent(over: Partial<Agent> = {}): Agent {
  return {
    id: 's', kind: 'session', sessionId: 's', name: 'S',
    repo: { name: 'r', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
    startedAt: T0, lastStepAt: T0, toolCalls: 0, errors: 0, recentSteps: [], activity: [],
    ...over,
  };
}
const mkBar = (minute: number, working: number, waiting: number): Bar => ({ minute, working, waiting, kinds: {}, agents: 0, detail: false });
const task = (id: string, state: SessionTask['state'], doneAt?: number): SessionTask => ({
  id, state, since: 0, reviewRounds: 0, ...(doneAt === undefined ? {} : { doneAt }),
});

describe('sessionSummary', () => {
  it('is null with no taskList and no timeline', () => {
    expect(sessionSummary(agent(), [], T0)).toBeNull();
  });

  it('idle advance: 11 bars, last 10 idle', () => {
    const s = sessionSummary(agent({ timeline: { working: [[1000, 1000]], waiting: [] } }), [], T0 + 10 * MIN);
    expect(s?.bars).toHaveLength(11);
    expect(s?.barMinutes).toBe(1);
    expect(barTone(s?.bars[0] ?? mkBar(0, 0, 0))).toBe('working');
    expect(s?.bars.slice(1).map(barTone)).toEqual(Array<string>(10).fill('idle'));
  });

  it('never more than 48 bars, ends at endedAt', () => {
    const long = sessionSummary(agent({ timeline: { working: [], waiting: [] } }), [], T0 + 48 * 60 * MIN);
    expect(long?.bars.length).toBeLessThanOrEqual(48);
    const ended = sessionSummary(agent({ endedAt: T0 + 5 * MIN, timeline: { working: [], waiting: [] } }), [], T0 + 999 * MIN);
    expect(ended?.bars).toHaveLength(6);
    expect(ended?.durationMs).toBe(5 * MIN);
  });

  it('open wait counts up to now and into waitedMs', () => {
    const s = sessionSummary(agent({ waitingSince: T0 + 2 * MIN, timeline: { working: [], waiting: [] } }), [], T0 + 5 * MIN);
    expect(s?.bars.map(barTone)).toEqual(Array<string>(6).fill('idle'));
    expect(s?.bars.map(isWaiting)).toEqual([false, false, true, true, true, true]);
    expect(s?.kpis.waitedMs).toBe(4 * MIN);
  });

  it('does not double count a minute of closed and open wait', () => {
    const s = sessionSummary(
      agent({ waitingSince: T0 + 3 * MIN, timeline: { working: [], waiting: [[1000 + 1, 1000 + 3]] } }),
      [], T0 + 5 * MIN,
    );
    expect(s?.kpis.waitedMs).toBe(5 * MIN);
  });

  it('shares are fractions of a multi-minute bar', () => {
    const s = sessionSummary(agent({ timeline: { working: [[1000, 1001]], waiting: [] } }), [], T0 + 100 * MIN);
    expect(s?.barMinutes).toBe(5);
    expect(s?.bars[0]).toEqual(mkBar(1000, 0.4, 0));
  });

  it('tasks: open first, then done; pct and counts', () => {
    const list = [task('a', 'done', 5), task('b', 'running'), task('c', 'done', 9), task('d', 'pending')];
    const s = sessionSummary(agent({ taskList: list }), [], T0);
    expect(s?.tasks.map((t) => t.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(s?.total).toBe(4);
    expect(s?.done).toBe(2);
    expect(s?.pct).toBe(50);
    expect(s?.counts.running).toBe(1);
    expect(s?.kpis.lastDoneAt).toBe(9);
  });

  it('pct is 0 for an empty list and rounds', () => {
    expect(sessionSummary(agent({ taskList: [] }), [], T0)?.pct).toBe(0);
    const s = sessionSummary(agent({ taskList: [task('a', 'done', 1), task('b', 'pending'), task('c', 'pending')] }), [], T0);
    expect(s?.pct).toBe(33);
  });

  it('kpis: subagents, commits, tokens, cost; optional fields omitted', () => {
    const sub = agent({ id: 'x', kind: 'subagent' });
    const s = sessionSummary(agent({ taskList: [], commits: 3, tokens: 1000, model: 'claude-opus-5-5' }), [sub, sub], T0);
    expect(s?.kpis.subagents).toBe(2);
    expect(s?.kpis.commits).toBe(3);
    expect(s?.kpis.tokens).toBe(1000);
    expect(s?.kpis.cost).toBeGreaterThan(0);
    const bare = sessionSummary(agent({ taskList: [] }), [], T0);
    expect(bare?.kpis).toEqual({ waitedMs: 0, subagents: 0 });
  });
});

describe('bar fit', () => {
  it('shows every minute of a mid-minute session in 48 bars (size 2)', () => {
    const start = 720 * MIN + 30_000;
    const s = sessionSummary(agent({ startedAt: start, timeline: { working: [], waiting: [] } }), [], 768 * MIN + 10_000);
    expect(s?.barMinutes).toBe(2);
    expect(s?.bars).toHaveLength(25);
    expect(s?.bars[0]?.minute).toBe(720);
  });
  it('48 h session: 48 bars of 30, last contains now', () => {
    const now = T0 + 48 * 60 * MIN;
    const s = sessionSummary(agent({ timeline: { working: [], waiting: [] } }), [], now);
    expect(s?.barMinutes).toBe(30);
    expect(s?.bars).toHaveLength(48);
    const last = s?.bars[47];
    const nowMin = Math.floor(now / MIN);
    expect(last !== undefined && last.minute <= nowMin && nowMin <= last.minute + 29).toBe(true);
  });
});

describe('barTone and barHeight', () => {
  it('tones', () => {
    expect(barTone(mkBar(0, 0.2, 0.6))).toBe('working');
    expect(barTone(mkBar(0, 0.8, 0))).toBe('working');
    expect(barTone(mkBar(0, 0, 0))).toBe('idle');
    expect(barTone(mkBar(0, 0, 1))).toBe('idle');
  });
  it('heights', () => {
    expect(barHeight(mkBar(0, 0, 0))).toBe(0.12);
    expect(barHeight(mkBar(0, 0, 1))).toBe(0.12);
    expect(barHeight(mkBar(0, 0.1, 0))).toBe(0.25);
    expect(barHeight(mkBar(0, 0.8, 0.5))).toBe(0.8);
  });
});

describe('formatTokens', () => {
  it('formats', () => {
    expect(formatTokens(4_100_000)).toBe('4.1 M');
    expect(formatTokens(830_000)).toBe('830 k');
    expect(formatTokens(950)).toBe('950');
  });
});

describe('text form', () => {
  const base = (over: Partial<SessionSummary['kpis']> = {}, extra: Partial<SessionSummary> = {}): SessionSummary => ({
    counts: { done: 5, running: 0, review: 0, fixing: 0, blocked: 0, failed: 0, pending: 5 },
    total: 10, done: 5, pct: 50, tasks: [], groups: [], bars: [], barMinutes: 1, endMinute: 0, durationMs: 0,
    kpis: { waitedMs: 20 * MIN, subagents: 1, ...over }, ...extra,
  });

  it('stateBarText fills done/total', () => {
    expect(stateBarText(base(), 10)).toBe('▰▰▰▰▰▱▱▱▱▱');
    expect(stateBarText(base({}, { total: 0, done: 0 }), 4)).toBe('▱▱▱▱');
  });

  it('activityText: one cell per bar, newest last, capped at the cells', () => {
    const bar = (working: number, waiting: number): Bar => mkBar(0, working, waiting);
    const s = base({}, { bars: [bar(0, 0), bar(1, 0), bar(0.5, 0), bar(0, 1)] });
    expect(activityText(s, 10)).toBe('▁█▅▁');
    expect(activityText(s, 2)).toBe('▅▁');
  });

  it('kpiLine joins the known parts and pluralises', () => {
    const now = 100 * MIN;
    const all = base({ tokens: 4_100_000, commits: 12, lastDoneAt: now - 26 * MIN });
    expect(kpiLine(all, now)).toBe('waited 20m · 1 subagent · 4.1M tok · 12 commits · last done 26m ago');
    expect(kpiLine(base({ subagents: 2, commits: 1 }), now)).toBe('waited 20m · 2 subagents · 1 commit');
  });
});

describe('bars show work only', () => {
  it('waiting-only minutes draw no bar height', () => {
    const s = sessionSummary(agent({ timeline: { working: [], waiting: [[1000, 1009]] } }), [], T0 + 9 * MIN);
    expect(s?.bars).toHaveLength(10);
    expect(s?.bars.map(barTone)).toEqual(Array<string>(10).fill('idle'));
    expect(s?.bars.map(barHeight)).toEqual(Array<number>(10).fill(0.12));
    expect(s?.bars.every(isWaiting)).toBe(true);
  });

  it('bar detail sums kinds and keeps max agents', () => {
    const detail = [
      { minute: 1000, kinds: { editing: 2 }, agents: 1 },
      { minute: 1001, kinds: { commands: 1 }, agents: 3 },
    ];
    const s = sessionSummary(agent({ timeline: { working: [[1000, 1001]], waiting: [], detail } }), [], T0 + 100 * MIN);
    expect(s?.barMinutes).toBe(5);
    expect(s?.bars[0]).toMatchObject({ kinds: { editing: 2, commands: 1 }, agents: 3, detail: true });
    expect(s?.bars[1]).toMatchObject({ kinds: {}, agents: 0, detail: false });
  });

  it('bar without detail', () => {
    const s = sessionSummary(agent({ timeline: { working: [[1000, 1000]], waiting: [] } }), [], T0 + 2 * MIN);
    expect(s?.bars[0]).toMatchObject({ detail: false, kinds: {}, agents: 0 });
  });
});

describe('splitSubject', () => {
  it('splits at the first separator', () => {
    expect(splitSubject('Design · Implementation plan')).toEqual({ group: 'Design', title: 'Implementation plan' });
    expect(splitSubject('Build · Parse a · b')).toEqual({ group: 'Build', title: 'Parse a · b' });
    expect(splitSubject('No group here')).toEqual({ title: 'No group here' });
    expect(splitSubject(' · Lead')).toEqual({ title: ' · Lead' });
    expect(splitSubject('Group · ')).toEqual({ title: 'Group · ' });
  });
});

describe('groups and task bars', () => {
  const named = (id: string, subject: string, state: SessionTask['state'], work?: SessionTask['work']): SessionTask => ({
    ...task(id, state, state === 'done' ? 5 : undefined), subject, ...(work === undefined ? {} : { work }),
  });
  const list = [
    named('a', 'Setup · a', 'done', [[1000, 1000]]),
    named('b', 'Build · b', 'running'),
    named('c', 'Setup · c', 'pending', [[1001, 1002]]),
    named('d', 'd', 'pending'),
  ];

  it('groups keep first-appearance order with counts and union bars', () => {
    const s = sessionSummary(agent({ taskList: list, timeline: { working: [[1000, 1002]], waiting: [] } }), [], T0 + 5 * MIN);
    expect(s?.groups.map((g) => [g.name, g.done, g.total])).toEqual([['Setup', 1, 2], ['Build', 0, 1], [undefined, 0, 1]]);
    expect(s?.groups[0]?.tasks.map((t) => t.id)).toEqual(['a', 'c']);
    expect(s?.barMinutes).toBe(1);
    expect(s?.groups[0]?.bars.map((b) => b.working)).toEqual([1, 1, 1, 0, 0, 0]);
    expect(s?.groups[1]?.bars.every((b) => b.working === 0)).toBe(true);
  });

  it('task bars share the session axis', () => {
    const s = sessionSummary(agent({ taskList: list, timeline: { working: [[1000, 1002]], waiting: [] } }), [], T0 + 5 * MIN);
    const first = list[0];
    if (s === null || first === undefined) throw new Error('setup');
    const bars = taskBars(first, s);
    expect(bars.map((b) => b.minute)).toEqual(s.bars.map((b) => b.minute));
    expect(bars.map((b) => b.working)).toEqual([1, 0, 0, 0, 0, 0]);
    expect(bars.every((b) => b.waiting === 0 && b.agents === 0 && !b.detail)).toBe(true);
  });
});

describe('clipped last bar', () => {
  it('task and group bars divide the last bar by its real span', () => {
    const tasks = [{ ...task('a', 'running'), subject: 'G · a', work: [[1048, 1048]] as [number, number][] }];
    const s = sessionSummary(agent({ taskList: tasks, timeline: { working: [[1048, 1048]], waiting: [] } }), [], T0 + 48 * MIN);
    const first = tasks[0];
    if (s === null || first === undefined) throw new Error('setup');
    expect(s.barMinutes).toBe(2);
    expect(s.bars).toHaveLength(25);
    expect(s.endMinute).toBe(1048);
    expect(s.bars[24]?.working).toBe(1);
    expect(taskBars(first, s)[24]?.working).toBe(1);
    expect(s.groups[0]?.bars[24]?.working).toBe(1);
  });
});
