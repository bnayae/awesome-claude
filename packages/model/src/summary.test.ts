import { describe, expect, it } from 'vitest';
import type { Agent } from './agent.js';
import { activityText, barHeight, barTone, formatTokens, kpiLine, sessionSummary, stateBarText } from './summary.js';
import type { SessionSummary } from './summary.js';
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
    expect(barTone(s?.bars[0] ?? { minute: 0, working: 0, waiting: 0 })).toBe('working');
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
    expect(s?.bars.map(barTone)).toEqual(['idle', 'idle', 'waiting', 'waiting', 'waiting', 'waiting']);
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
    expect(s?.bars[0]).toEqual({ minute: 1000, working: 0.4, waiting: 0 });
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
    expect(barTone({ minute: 0, working: 0.2, waiting: 0.6 })).toBe('waiting');
    expect(barTone({ minute: 0, working: 0.8, waiting: 0 })).toBe('working');
    expect(barTone({ minute: 0, working: 0, waiting: 0 })).toBe('idle');
  });
  it('heights', () => {
    expect(barHeight({ minute: 0, working: 0, waiting: 0 })).toBe(0.12);
    expect(barHeight({ minute: 0, working: 0.1, waiting: 0 })).toBe(0.25);
    expect(barHeight({ minute: 0, working: 0.8, waiting: 0.5 })).toBe(1);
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
    total: 10, done: 5, pct: 50, tasks: [], bars: [], barMinutes: 1, durationMs: 0,
    kpis: { waitedMs: 20 * MIN, subagents: 1, ...over }, ...extra,
  });

  it('stateBarText fills done/total', () => {
    expect(stateBarText(base(), 10)).toBe('▰▰▰▰▰▱▱▱▱▱');
    expect(stateBarText(base({}, { total: 0, done: 0 }), 4)).toBe('▱▱▱▱');
  });

  it('activityText: one cell per bar, newest last, capped at the cells', () => {
    const bar = (working: number, waiting: number) => ({ minute: 0, working, waiting });
    const s = base({}, { bars: [bar(0, 0), bar(1, 0), bar(0.5, 0), bar(0, 1)] });
    expect(activityText(s, 10)).toBe('▁█▅█');
    expect(activityText(s, 2)).toBe('▅█');
  });

  it('kpiLine joins the known parts and pluralises', () => {
    const now = 100 * MIN;
    const all = base({ tokens: 4_100_000, commits: 12, lastDoneAt: now - 26 * MIN });
    expect(kpiLine(all, now)).toBe('waited 20m · 1 subagent · 4.1M tok · 12 commits · last done 26m ago');
    expect(kpiLine(base({ subagents: 2, commits: 1 }), now)).toBe('waited 20m · 2 subagents · 1 commit');
  });
});
