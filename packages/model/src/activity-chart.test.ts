import { describe, expect, it } from 'vitest';
import { groupActivity, sessionActivity, sessionMarks, taskActivity, terminalBars } from './activity-chart.js';
import type { Agent } from './agent.js';
import { CHART, TERMINAL_CHART } from './design-tokens.js';
import type { SessionTask } from './task-list.js';
import type { MinuteDetail } from './timeline.js';

const MIN = 60_000;
/** Epoch minute 0 of each test: the charts work in epoch minutes. */
const M0 = 29_000_000;
const at = (minute: number): number => (M0 + minute) * MIN;

/** One detail entry per minute from `first` to `last` (relative minutes), each with `calls` tool calls. */
function calls(first: number, last: number, n: number): MinuteDetail[] {
  return Array.from({ length: last - first + 1 }, (_, i) => ({ minute: M0 + first + i, kinds: { commands: n }, agents: 0 }));
}

function session(detail: readonly MinuteDetail[], over: Partial<Agent> = {}): Agent {
  return {
    id: 's', kind: 'session', sessionId: 's', name: 'S',
    repo: { name: 'r', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
    startedAt: at(0), lastStepAt: at(0), toolCalls: 0, errors: 0, recentSteps: [], activity: [],
    timeline: { working: [], waiting: [], detail },
    ...over,
  };
}

function task(over: Partial<SessionTask> = {}): SessionTask {
  return { id: '1', state: 'running', since: at(0), reviewRounds: 0, startedAt: at(0), ...over };
}

/** A task that never started: no `startedAt`, no work. */
const pending: SessionTask = { id: '9', state: 'pending', since: at(0), reviewRounds: 0 };

describe('taskActivity', () => {
  it('bar heights follow the tool calls in each bar', () => {
    const s = session([...calls(0, 9, 1), ...calls(10, 19, 6), ...calls(20, 29, 3)]);
    const a = taskActivity(task(), s, at(29) + 30_000, false);
    expect(a?.barMinutes).toBe(2);
    expect(a?.bars).toHaveLength(15);
    expect(a?.bars[0]).toBe(0.17);
    expect(a?.bars[5]).toBe(1);
    expect(a?.bars[14]).toBe(0.5);
    expect(new Set(a?.bars).size).toBeGreaterThanOrEqual(3);
    expect(a?.fromMs).toBe(at(0));
    expect(a).not.toHaveProperty('toMs');
  });

  it('a minute with empty kinds counts as 1 call; a bar without detail is 0; levels have 2 decimals at most', () => {
    const detail: MinuteDetail[] = [{ minute: M0, kinds: {}, agents: 0 }, ...calls(2, 2, 3), ...calls(5, 5, 7)];
    const a = taskActivity(task(), session(detail), at(6), false);
    expect(a?.barMinutes).toBe(1);
    expect(a?.bars).toEqual([0.14, 0, 0.43, 0, 0, 1, 0]);
    for (const level of a?.bars ?? []) expect(Math.round(level * 100) / 100).toBe(level);
  });

  it('a bar with any work is never 0', () => {
    expect(taskActivity(task(), session([...calls(0, 0, 1), ...calls(1, 1, 300)]), at(1), false)?.bars).toEqual([0.01, 1]);
  });

  it('one worked minute in a 1-minute span is one full bar', () => {
    expect(taskActivity(task(), session(calls(0, 0, 4)), at(0), false)?.bars).toEqual([1]);
  });

  it('no chart for a task that never started or a span without work', () => {
    const s = session(calls(0, 9, 2));
    expect(taskActivity(pending, s, at(9), false)).toBeUndefined();
    expect(taskActivity(task({ startedAt: at(20) }), s, at(25), false)).toBeUndefined();
  });

  it('an ended task ends at endedAt', () => {
    const endedAt = at(9) + 12_345;
    const a = taskActivity(task({ state: 'done', endedAt }), session(calls(0, 20, 2)), at(20), false);
    expect(a?.toMs).toBe(endedAt);
    expect(a?.bars).toHaveLength(10);
  });

  it('an open task in an ended session ends at the session end, not now', () => {
    const s = session(calls(0, 9, 1), { endedAt: at(10) });
    expect(taskActivity(task(), s, at(50), false)?.toMs).toBe(at(10));
  });

  it('an open task in an idle session (turn ended, process alive) has no end: it reads now', () => {
    const s = session(calls(0, 9, 1), { endedAt: at(10) });
    expect(taskActivity(task(), s, at(50), true)?.toMs).toBeUndefined();
    expect(groupActivity([task()], s, at(50), true)?.toMs).toBeUndefined();
    expect(groupActivity([task()], s, at(50), false)?.toMs).toBe(at(10));
  });

  it('a task in review still shows the work in its span', () => {
    const a = taskActivity(task({ state: 'review', work: [] }), session(calls(0, 4, 2)), at(4), false);
    expect(a?.bars.every((level) => level > 0)).toBe(true);
  });

  it('a 20-hour task keeps the newest 24 bars of 30 minutes', () => {
    const s = session([...calls(0, 0, 9), ...calls(1199, 1199, 2)]);
    const a = taskActivity(task(), s, at(1199), false);
    expect(a?.barMinutes).toBe(30);
    expect(a?.bars.length).toBeLessThanOrEqual(24);
    expect(a?.bars[a.bars.length - 1]).toBe(1);
    expect(a?.fromMs).toBe(at(1200 - 24 * 30));
  });

  it('a row chart of a task over 6 hours keeps its newest CHART.rowBars bars of 30 minutes, from the first bar kept', () => {
    // 8 hours: 16 bars of 30 minutes. The row keeps the newest 12, so its span (the tooltip's start) begins 2 hours in.
    const s = session([...calls(0, 0, 9), ...calls(479, 479, 2)]);
    const row = taskActivity(task(), s, at(479), false, CHART.rowBars);
    expect(row?.barMinutes).toBe(30);
    expect(row?.bars).toHaveLength(CHART.rowBars);
    expect(row?.fromMs).toBe(at(480 - CHART.rowBars * 30));
    expect(row?.fromMs).not.toBe(task().startedAt);
  });

  it('a row chart of a task up to 6 hours fits its whole span in CHART.rowBars bars, from the task start', () => {
    const s = session(calls(0, 29, 2));
    const row = taskActivity(task(), s, at(29), false, CHART.rowBars);
    expect(row?.barMinutes).toBe(5);
    expect(row?.bars).toHaveLength(6);
    expect(row?.fromMs).toBe(at(0));
    const long = taskActivity(task(), session(calls(0, 99, 1)), at(99), false, CHART.rowBars);
    expect(long?.bars.length).toBeLessThanOrEqual(CHART.rowBars);
    expect(long?.fromMs).toBe(at(0));
  });

  it('without a bar count a task chart keeps CHART.taskBars, as the sidebar draws it', () => {
    const s = session(calls(0, 29, 2));
    expect(taskActivity(task(), s, at(29), false)).toEqual(taskActivity(task(), s, at(29), false, CHART.taskBars));
    expect(taskActivity(task(), s, at(29), false)?.barMinutes).toBe(2);
  });
});

describe('groupActivity', () => {
  it('spans from the earlier start to the later end; open while one task is open', () => {
    const s = session([...calls(0, 3, 1), ...calls(10, 13, 4)]);
    const first = task({ id: '1', state: 'done', startedAt: at(0), endedAt: at(5) });
    const second = task({ id: '2', startedAt: at(8) });
    const open = groupActivity([first, second], s, at(13), false);
    expect(open?.fromMs).toBe(at(0));
    expect(open?.bars).toHaveLength(14);
    expect(open?.bars[13]).toBe(1);
    expect(open).not.toHaveProperty('toMs');
    const closed = groupActivity([first, { ...second, state: 'done', endedAt: at(11) }], s, at(13), false);
    expect(closed?.toMs).toBe(at(11));
    expect(closed?.bars).toHaveLength(12);
  });

  it('an open group in an ended session ends at the session end', () => {
    const s = session(calls(0, 9, 1), { endedAt: at(10) });
    expect(groupActivity([task(), task({ id: '2', endedAt: at(5) })], s, at(50), false)?.toMs).toBe(at(10));
  });

  it('no chart when no task started', () => {
    expect(groupActivity([pending], session(calls(0, 3, 1)), at(3), false)).toBeUndefined();
  });
});

describe('sessionActivity', () => {
  it('a 3-hour session fits whole in 5-minute bars', () => {
    const a = sessionActivity(session(calls(0, 179, 1)), at(179));
    expect(a?.barMinutes).toBe(5);
    expect(a?.bars).toHaveLength(36);
    expect(a?.fromMs).toBe(at(0));
  });

  it('a 14-hour session fits whole in 15-minute bars', () => {
    const s = session([...calls(0, 10, 3), ...calls(830, 839, 2)]);
    const a = sessionActivity(s, at(839));
    expect(a?.barMinutes).toBe(15);
    expect(a?.bars).toHaveLength(56);
    expect(a?.fromMs).toBe(at(0));
    expect(a?.bars[0]).toBe(1);
    expect(a).not.toHaveProperty('toMs');
  });

  it('a 40-hour session keeps the newest 60 bars of 30 minutes', () => {
    const s = session([...calls(0, 0, 9), ...calls(2399, 2399, 2)]);
    const a = sessionActivity(s, at(2399));
    expect(a?.barMinutes).toBe(30);
    expect(a?.bars).toHaveLength(60);
    expect(a?.bars[59]).toBe(1);
    expect(a?.fromMs).toBe(at(2400 - 60 * 30));
  });

  it('never more than 60 bars', () => {
    for (const minutes of [1, 59, 61, 120, 600, 1800, 1801, 5000]) {
      const a = sessionActivity(session(calls(minutes - 1, minutes - 1, 1)), at(minutes - 1));
      expect(a?.bars.length).toBeLessThanOrEqual(60);
    }
  });

  it('an ended session ends at endedAt', () => {
    const endedAt = at(20);
    const a = sessionActivity(session(calls(0, 20, 1), { endedAt }), at(500));
    expect(a?.toMs).toBe(endedAt);
    expect(a?.bars).toHaveLength(21);
  });

  it('a 30-minute session has 1-minute bars', () => {
    const a = sessionActivity(session(calls(0, 29, 1)), at(29));
    expect(a?.barMinutes).toBe(1);
    expect(a?.bars).toHaveLength(30);
  });

  it('no chart without a timeline', () => {
    const { timeline: _timeline, ...bare } = session([]);
    expect(sessionActivity(bare, at(10))).toBeUndefined();
  });
});

describe('sessionMarks', () => {
  it('one mark per bar, on the chart grid: waited minutes and the most subagents at once', () => {
    const detail: MinuteDetail[] = [...calls(0, 9, 1), { minute: M0 + 3, kinds: { commands: 1 }, agents: 2 }, { minute: M0 + 70, kinds: {}, agents: 4 }];
    const s = session(detail.sort((a, b) => a.minute - b.minute), { timeline: { working: [], waiting: [[M0 + 12, M0 + 13]], detail } });
    const a = sessionActivity(s, at(89));
    expect(a?.barMinutes).toBe(2);
    const marks = a === undefined ? [] : sessionMarks(s, a, at(89));
    expect(marks).toHaveLength(a?.bars.length ?? -1);
    expect(marks.map((m) => m.waiting)).toEqual(marks.map((_, i) => i === 6));
    expect(marks.map((m) => m.agents)).toEqual(marks.map((_, i) => (i === 1 ? 2 : i === 35 ? 4 : 0)));
  });

  it('an open wait marks every bar up to now', () => {
    const s = session(calls(0, 3, 1), { waitingSince: at(6) });
    const a = sessionActivity(s, at(9));
    const marks = a === undefined ? [] : sessionMarks(s, a, at(9));
    expect(marks.map((m) => m.waiting)).toEqual([false, false, false, false, false, false, true, true, true, true]);
  });

  it('an ended session ignores a wait left open', () => {
    const s = session(calls(0, 3, 1), { waitingSince: at(2), endedAt: at(3) });
    const a = sessionActivity(s, at(9));
    const marks = a === undefined ? [] : sessionMarks(s, a, at(9));
    expect(marks.map((m) => m.waiting)).toEqual([false, false, false, false]);
  });
});

describe('terminalBars', () => {
  const chart = (bars: readonly number[]) => ({ bars, barMinutes: 1 as const, fromMs: at(0) });

  it('one block glyph per bar: idle is the lowest block in the idle tone, work stands above it in the work tone', () => {
    const out = terminalBars(chart([0, 0.01, 0.5, 1]), 10);
    expect(out.map((b) => b.glyph).join('')).toBe('▁▂▅█');
    expect(out.map((b) => b.tone)).toEqual([TERMINAL_CHART.idle, TERMINAL_CHART.work, TERMINAL_CHART.work, TERMINAL_CHART.work]);
  });

  it('6 calls in one minute and 1 in the next: the first bar is taller', () => {
    const a = sessionActivity(session([...calls(0, 0, 6), ...calls(1, 1, 1)]), at(1));
    const [first, second] = terminalBars(a, 10).map((b) => TERMINAL_CHART.blocks.indexOf(b.glyph));
    expect(first).toBeGreaterThan(second ?? Infinity);
    expect(second).toBeGreaterThan(0);
  });

  it('keeps the newest bars that fit, at most the head-line count', () => {
    const bars = Array.from({ length: 40 }, (_, i) => (i === 39 ? 1 : 0));
    expect(terminalBars(chart(bars), 3).map((b) => b.glyph).join('')).toBe('▁▁█');
    expect(terminalBars(chart(bars), 100)).toHaveLength(CHART.taskBars);
    expect(terminalBars(chart(bars), 0)).toEqual([]);
    expect(terminalBars(undefined, 10)).toEqual([]);
  });
});
