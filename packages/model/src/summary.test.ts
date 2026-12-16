import { describe, expect, it } from 'vitest';
import type { Agent } from './agent.js';
import { activityText, barHeight, barTone, formatTokens, isWaiting, kpiLine, sessionSummary, splitSubject, stateBarCells, taskBars } from './summary.js';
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
  it('a smaller maxBars charts a shorter, recent window of 5 minute bars (default 48 is unchanged)', () => {
    const a = agent({ startedAt: T0, timeline: { working: [[1_000, 1_200]], waiting: [] } });
    const now = T0 + 200 * MIN;
    expect(sessionSummary(a, [], now)?.barMinutes).toBe(5);
    const capped = sessionSummary(a, [], now, 34);
    expect(capped?.barMinutes).toBe(5);
    expect(capped?.bars.length).toBeLessThanOrEqual(34);
    expect(capped?.endMinute).toBe(1_200);
  });

  describe('a long session charts its recent work', () => {
    const HOUR = 60 * MIN;
    const long = (over: Partial<Agent> = {}): Agent =>
      agent({ timeline: { working: [[1_000 + 14 * 60 - 10, 1_000 + 14 * 60]], waiting: [[1_000 + 5, 1_000 + 64]] }, ...over });
    const now = T0 + 14 * HOUR;

    it('shows the newest 4 hours in 5 minute bars', () => {
      const s = sessionSummary(long(), [], now);
      const bars = s?.bars ?? [];
      expect(bars.length).toBeLessThanOrEqual(48);
      expect(s?.barMinutes).toBe(5);
      expect((bars[1]?.minute ?? 0) - (bars[0]?.minute ?? 0)).toBe(5);
      expect(s?.endMinute).toBe(1_000 + 14 * 60);
      expect(s?.endMinute ?? 0).toBeLessThan((bars[bars.length - 1]?.minute ?? 0) + 5);
      expect(bars.slice(-2).some((b) => b.working > 0)).toBe(true);
    });

    it('the waited KPI keeps the whole session', () => {
      expect(sessionSummary(long(), [], now)?.kpis.waitedMs).toBe(60 * MIN);
      expect(sessionSummary(long(), [], now)?.chartMs).toBe(240 * MIN);
      expect(sessionSummary(long(), [], now)?.durationMs).toBe(14 * HOUR);
    });

    it('an ended session charts the 4 hours before endedAt, not before now', () => {
      const s = sessionSummary(long({ endedAt: T0 + 14 * HOUR }), [], T0 + 40 * HOUR);
      expect(s?.endMinute).toBe(1_000 + 14 * 60);
      expect(s?.bars[0]?.minute ?? 0).toBeGreaterThanOrEqual(1_000 + 14 * 60 - 240);
      expect(s?.bars.slice(-2).some((b) => b.working > 0)).toBe(true);
    });
  });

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
  it('48 h session: the newest 48 bars of 5, last contains now', () => {
    const now = T0 + 48 * 60 * MIN;
    const s = sessionSummary(agent({ timeline: { working: [], waiting: [] } }), [], now);
    expect(s?.barMinutes).toBe(5);
    expect(s?.bars).toHaveLength(48);
    const last = s?.bars[47];
    const nowMin = Math.floor(now / MIN);
    expect(last !== undefined && last.minute <= nowMin && nowMin <= last.minute + 4).toBe(true);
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
    counts: { done: 5, skipped: 0, running: 0, review: 0, fixing: 0, blocked: 0, failed: 0, pending: 5 },
    total: 10, done: 5, pct: 50, tasks: [], groups: [], bars: [], barMinutes: 1, endMinute: 0, durationMs: 0, chartMs: 0,
    kpis: { waitedMs: 20 * MIN, subagents: 1, ...over }, ...extra,
  });

  it('stateBarCells splits the cells into done and rest', () => {
    expect(stateBarCells(base(), 10)).toEqual({ filled: 5, empty: 5 });
    expect(stateBarCells(base({}, { total: 0, done: 0 }), 4)).toEqual({ filled: 0, empty: 4 });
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
    // The shared duration form, as the sidebar: whole minutes, `2h 05m`.
    expect(kpiLine(base({ waitedMs: 20 * MIN + 5_000, lastDoneAt: now - 125 * MIN }), now)).toBe('waited 20m · 1 subagent · last done 2h 05m ago');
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
  const named = (id: string, subject: string, state: SessionTask['state'], extra: Partial<SessionTask> = {}): SessionTask => ({
    ...task(id, state, state === 'done' ? 5 : undefined), subject, ...extra,
  });
  const at = (minute: number): number => minute * MIN;
  const list = [
    named('a', 'Setup · a', 'done', { startedAt: at(1000), endedAt: at(1001), work: [[1000, 1000]] }),
    named('b', 'Build · b', 'running', { startedAt: at(1003), work: [[1003, 1004]] }),
    named('c', 'Setup · c', 'done', { startedAt: at(1002), endedAt: at(1004), work: [[1002, 1003]] }),
    named('d', 'd', 'pending'),
  ];
  const summaryOf = (tasks: readonly SessionTask[], nowMin: number): SessionSummary => {
    const s = sessionSummary(agent({ taskList: tasks, timeline: { working: [[1000, 1010]], waiting: [] } }), [], T0 + nowMin * MIN);
    if (s === null) throw new Error('setup');
    return s;
  };
  const first = (tasks: readonly SessionTask[]): SessionTask => {
    const t = tasks[0];
    if (t === undefined) throw new Error('setup');
    return t;
  };

  it('groups keep first-appearance order with counts', () => {
    const s = summaryOf(list, 5);
    expect(s.groups.map((g) => [g.name, g.done, g.total])).toEqual([['Setup', 2, 2], ['Build', 0, 1], [undefined, 0, 1]]);
    expect(s.groups[0]?.tasks.map((t) => t.id)).toEqual(['a', 'c']);
  });

  it('task bars span start to end', () => {
    const s = summaryOf(list, 10);
    const bars = taskBars(first(list), s);
    expect(bars.map((b) => [b.minute, b.working])).toEqual([[1000, 1], [1001, 0]]);
    expect(bars.every((b) => b.waiting === 0 && b.agents === 0 && !b.detail)).toBe(true);
  });

  it('open task spans to now', () => {
    const s = summaryOf(list, 6);
    const open = list[1];
    if (open === undefined) throw new Error('setup');
    expect(taskBars(open, s).map((b) => [b.minute, b.working])).toEqual([[1003, 1], [1004, 1], [1005, 0], [1006, 0]]);
  });

  it('pending task has no bars', () => {
    const s = summaryOf(list, 6);
    const pending = list[3];
    if (pending === undefined) throw new Error('setup');
    expect(taskBars(pending, s)).toEqual([]);
  });

  it('group bars span first start to last end', () => {
    const s = summaryOf(list, 6);
    expect(s.groups[0]?.bars.map((b) => [b.minute, b.working])).toEqual([[1000, 1], [1001, 0], [1002, 1], [1003, 1], [1004, 0]]);
    expect(s.groups[1]?.bars.map((b) => b.minute)).toEqual([1003, 1004, 1005, 1006]);
    expect(s.groups[2]?.bars).toEqual([]);
  });

  it('a group with an open task spans to now', () => {
    const tasks = [named('a', 'G · a', 'done', { startedAt: at(1000), endedAt: at(1001), work: [[1000, 1000]] }), named('b', 'G · b', 'running', { startedAt: at(1002), work: [[1002, 1002]] })];
    const s = summaryOf(tasks, 5);
    expect(s.groups[0]?.bars.map((b) => b.minute)).toEqual([1000, 1001, 1002, 1003, 1004, 1005]);
  });

  it('at most 24 bars, from the task start', () => {
    const t = named('a', 'G · a', 'done', { startedAt: at(1000), endedAt: at(1000 + 100), work: [[1000, 1100]] });
    const s = summaryOf([t], 120);
    expect(taskBars(t, s).length).toBeLessThanOrEqual(24);
    expect(taskBars(t, s)[0]?.minute).toBe(1000);
    expect(s.groups[0]?.bars.length).toBeLessThanOrEqual(24);
  });

  it('task bar takes its majority state', () => {
    const t = named('a', 'G · a', 'done', {
      startedAt: at(1000), endedAt: at(1003), work: [[1000, 1003]],
      states: [[1000, 'running'], [1001, 'review'], [1002, 'fixing'], [1003, 'done']],
    });
    const s = summaryOf([t], 10);
    expect(taskBars(t, s).map((b) => b.state)).toEqual(['running', 'review', 'fixing', 'done']);
    const long = named('b', 'G · b', 'done', {
      startedAt: at(1000), endedAt: at(1099), work: [[1000, 1099]],
      states: [[1000, 'running'], [1002, 'review']],
    });
    const bars = taskBars(long, summaryOf([long], 120));
    expect(bars[0]?.state).toBe('review');
  });

  it('a tie goes to the later state', () => {
    const t = named('a', 'G · a', 'review', {
      startedAt: at(1000), work: [[1000, 1047]], states: [[1000, 'running'], [1001, 'review']],
    });
    const s = summaryOf([t], 47);
    expect(taskBars(t, s)[0]?.state).toBe('review');
  });

  it('group bar takes the most urgent active state', () => {
    const a = named('a', 'G · a', 'review', { startedAt: at(1000), work: [[1000, 1002]], states: [[1000, 'running'], [1001, 'review']] });
    const b = named('b', 'G · b', 'blocked', { startedAt: at(1001), work: [[1001, 1002]], states: [[1001, 'fixing'], [1002, 'blocked']] });
    const done = named('c', 'G · c', 'done', { startedAt: at(1000), endedAt: at(1002), work: [[1000, 1002]], states: [[1000, 'running'], [1001, 'done']] });
    const s = summaryOf([a, b, done], 5);
    expect(s.groups[0]?.bars.map((x) => x.state)).toEqual(['running', 'fixing', 'blocked', 'blocked', 'blocked', 'blocked']);
  });

  it('a group of finished tasks has no state where nothing was active', () => {
    const d = named('c', 'G · c', 'done', { startedAt: at(1000), endedAt: at(1002), work: [[1000, 1002]], states: [[1000, 'running'], [1001, 'done']] });
    expect(summaryOf([d], 5).groups[0]?.bars.map((x) => x.state)).toEqual(['running', undefined, undefined]);
  });

  it('old task without states uses its current state', () => {
    const t = named('a', 'G · a', 'done', { startedAt: at(1000), endedAt: at(1002), work: [[1000, 1002]] });
    expect(taskBars(t, summaryOf([t], 5)).map((b) => b.state)).toEqual(['done', 'done', 'done']);
  });

  it('session bars have no state', () => {
    expect(summaryOf(list, 6).bars.every((b) => b.state === undefined)).toBe(true);
  });

  it('a task or group that never ran has no bars', () => {
    const skipped = named('s', 'G · s', 'skipped', { endedAt: at(1002) });
    const blocked = named('k', 'G · k', 'skipped', { startedAt: at(1000), endedAt: at(1002) });
    const s = summaryOf([skipped, blocked], 5);
    expect(taskBars(skipped, s)).toEqual([]);
    expect(taskBars(blocked, s)).toEqual([]);
    expect(s.groups[0]?.bars).toEqual([]);
  });

  it('old task without startedAt uses its work runs', () => {
    const old = named('o', 'O · o', 'done', { work: [[1002, 1003], [1006, 1006]] });
    const s = summaryOf([old], 10);
    expect(taskBars(old, s).map((b) => [b.minute, b.working])).toEqual([[1002, 1], [1003, 1], [1004, 0], [1005, 0], [1006, 1]]);
    expect(s.groups[0]?.bars).toHaveLength(5);
    const bare = named('p', 'p', 'done');
    expect(taskBars(bare, summaryOf([bare], 10))).toEqual([]);
  });

  it('the last, clipped bar divides by its real span', () => {
    const t = named('a', 'G · a', 'running', { startedAt: at(1000), work: [[1048, 1048]] });
    const s = summaryOf([t], 48);
    expect(s.endMinute).toBe(1048);
    const bars = taskBars(t, s);
    expect(bars).toHaveLength(10);
    expect(bars[0]?.minute).toBe(1000);
    expect(bars[9]).toMatchObject({ minute: 1045, working: 0.25 });
  });
});
