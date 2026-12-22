import { describe, expect, it } from 'vitest';
import type { Agent } from './agent.js';
import { formatTokens, kpiLine, sessionSummary, splitSubject, stateBarCells } from './summary.js';
import type { SessionSummary } from './summary.js';
import type { SessionTask } from './task-list.js';
import { taskPicture } from './task-picture.js';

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
const task = (id: string, state: SessionTask['state'], doneAt?: number): SessionTask => ({
  id, state, since: 0, reviewRounds: 0, ...(doneAt === undefined ? {} : { doneAt }),
});

describe('sessionSummary', () => {
  describe('a long session keeps its whole time in the KPIs', () => {
    const HOUR = 60 * MIN;
    const long = (over: Partial<Agent> = {}): Agent =>
      agent({ timeline: { working: [[1_000 + 14 * 60 - 10, 1_000 + 14 * 60]], waiting: [[1_000 + 5, 1_000 + 64]] }, ...over });
    const now = T0 + 14 * HOUR;

    it('the waited KPI keeps the whole session', () => {
      expect(sessionSummary(long(), [], now)?.kpis.waitedMs).toBe(60 * MIN);
      expect(sessionSummary(long(), [], now)?.durationMs).toBe(14 * HOUR);
    });

    it('has no chart of its own: the session chart is `sessionActivity`', () => {
      const s = sessionSummary(long(), [], now);
      for (const field of ['bars', 'barMinutes', 'endMinute', 'chartMs']) expect(s).not.toHaveProperty(field);
    });
  });

  it('is null with no taskList and no timeline', () => {
    expect(sessionSummary(agent(), [], T0)).toBeNull();
  });

  it('open wait counts up to now and into waitedMs', () => {
    const s = sessionSummary(agent({ waitingSince: T0 + 2 * MIN, timeline: { working: [], waiting: [] } }), [], T0 + 5 * MIN);
    expect(s?.kpis.waitedMs).toBe(4 * MIN);
  });

  it('does not double count a minute of closed and open wait', () => {
    const s = sessionSummary(
      agent({ waitingSince: T0 + 3 * MIN, timeline: { working: [], waiting: [[1000 + 1, 1000 + 3]] } }),
      [], T0 + 5 * MIN,
    );
    expect(s?.kpis.waitedMs).toBe(5 * MIN);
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

  it('kpis.subagents counts running subagents only; the picture holds all of them', () => {
    const run = agent({ id: 's/a', kind: 'subagent', link: { taskId: 't', by: 'tag' } });
    const done = agent({ id: 's/b', kind: 'subagent', endedAt: T0 + MIN, link: { taskId: 't', by: 'tag' } });
    const s = sessionSummary(agent({ taskList: [{ ...task('t', 'running'), subject: 'M1 · A' }] }), [run, done], T0 + 2 * MIN);
    expect(s?.kpis.subagents).toBe(1);
    expect(s?.picture.milestones[0]?.tasks[0]?.running).toHaveLength(1);
    expect(s?.picture.milestones[0]?.tasks[0]?.finished).toHaveLength(1);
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
    total: 10, done: 5, pct: 50, tasks: [], groups: [], durationMs: 0, picture: taskPicture(agent(), []),
    kpis: { waitedMs: 20 * MIN, subagents: 1, ...over }, ...extra,
  });

  it('stateBarCells splits the cells into done and rest', () => {
    expect(stateBarCells(base(), 10)).toEqual({ filled: 5, empty: 5 });
    expect(stateBarCells(base({}, { total: 0, done: 0 }), 4)).toEqual({ filled: 0, empty: 4 });
  });

  it('kpiLine joins the known parts and pluralises', () => {
    const now = 100 * MIN;
    const all = base({ tokens: 4_100_000, commits: 12, lastDoneAt: now - 26 * MIN });
    expect(kpiLine(all, now)).toBe('waited 20m · 1 subagent · 4.1M tok · 12 commits · last done 26m ago');
    expect(kpiLine(base({ subagents: 2, commits: 1 }), now)).toBe('waited 20m · 2 subagents · 1 commit');
    // The shared duration form, as the sidebar: whole minutes, `2h 05m`.
    expect(kpiLine(base({ waitedMs: 20 * MIN + 5_000, lastDoneAt: now - 125 * MIN }), now)).toBe('waited 20m · 1 subagent · last done 2h 05m ago');
    // Under a minute it reads `<1m ago`, never `0m ago`.
    expect(kpiLine(base({ lastDoneAt: now - 30_000 }), now)).toBe('waited 20m · 1 subagent · last done <1m ago');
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

describe('groups', () => {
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
  it('groups keep first-appearance order with counts', () => {
    const s = summaryOf(list, 5);
    expect(s.groups.map((g) => [g.name, g.done, g.total])).toEqual([['Setup', 2, 2], ['Build', 0, 1], [undefined, 0, 1]]);
    expect(s.groups[0]?.tasks.map((t) => t.id)).toEqual(['a', 'c']);
    // Group charts come from `groupActivity` now; a group carries no bars of its own.
    expect(s.groups[0]).not.toHaveProperty('bars');
  });
});
