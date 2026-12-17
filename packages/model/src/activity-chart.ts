// Activity charts for the task page: bar heights follow the tool calls in each bar.
import { TOOL_KINDS } from './activity.js';
import type { Agent } from './agent.js';
import { CHART, TERMINAL_CHART, type BarMinutes, type Tone } from './design-tokens.js';
import { sessionEnd } from './state.js';
import { taskSpan } from './summary.js';
import type { SessionTask } from './task-list.js';
import { barMinutesFor, MS_PER_MINUTE, minuteOf, type MinuteDetail, type MinuteRun } from './timeline.js';

/** A task or group chart has at most this many bars, the newest. */
const TASK_MAX_BARS = CHART.taskBars;
/** A session chart has at most this many bars. The bar size grows so the whole session fits; past 30 hours the newest bars are kept. */
const SESSION_MAX_BARS = CHART.sessionBars;

/** One level per bar, 0 to 1 with 2 decimals, oldest first. A level is the bar's tool calls divided by the most calls in any bar. */
export interface ActivityLevels {
  readonly bars: readonly number[];
  readonly barMinutes: BarMinutes;
  /** Epoch ms of the first bar's start. */
  readonly fromMs: number;
  /** Epoch ms the span ended. None while it is still open. */
  readonly toMs?: number;
}

/** A worked minute counts its tool calls, and at least 1. */
function callsIn(d: MinuteDetail): number {
  return Math.max(1, TOOL_KINDS.reduce((sum, kind) => sum + (d.kinds[kind] ?? 0), 0));
}

/**
 * Levels of the calls in minutes `[first, last]`, in bars that fit the span in `maxBars`, keeping the newest `maxBars`.
 * Undefined when no kept bar has work.
 */
function levels(detail: readonly MinuteDetail[], [first, last]: MinuteRun, maxBars: number, toMs: number | undefined): ActivityLevels | undefined {
  const size = barMinutesFor((last - first + 1) * MS_PER_MINUTE, maxBars);
  const count = Math.ceil((last - first + 1) / size);
  const firstBar = Math.max(0, count - maxBars);
  const start = first + firstBar * size;
  const calls = new Array<number>(count - firstBar).fill(0);
  for (const d of detail) {
    if (d.minute < start || d.minute > last) continue;
    const i = Math.floor((d.minute - start) / size);
    calls[i] = (calls[i] ?? 0) + callsIn(d);
  }
  const most = Math.max(0, ...calls);
  if (most === 0) return undefined;
  return {
    // A bar with any work never reads 0: only a bar with no work is idle.
    bars: calls.map((n) => (n === 0 ? 0 : Math.max(0.01, Math.round((n / most) * 100) / 100))),
    barMinutes: size,
    fromMs: start * MS_PER_MINUTE,
    ...(toMs === undefined ? {} : { toMs }),
  };
}

/** The last minute of a session's axis: its end, or now. */
const endMinuteOf = (session: Agent, nowMs: number): number => minuteOf(session.endedAt ?? nowMs);

/**
 * When a started task's span ends: its own end, or the session's end while the task is still open in a session that
 * really ended (`sessionEnd`, not an idle turn end). Undefined while both are open (the span ends now) and for a task
 * that never started.
 */
export function taskEnd(task: SessionTask, sessionEndedAt: number | undefined): number | undefined {
  if (task.startedAt === undefined) return undefined;
  return task.endedAt ?? sessionEndedAt;
}

/**
 * The task's calls from its start to its end, or to now while it is open. Undefined for a task that never started or a
 * span without work. `processAlive` as in `deriveState`: an open task of an idle session has no end. `maxBars`: the most
 * bars, `CHART.taskBars` unless given; the page's task rows pass `CHART.rowBars`. A span longer than `maxBars` bars of
 * 30 minutes keeps its newest bars, and `fromMs` is then the first bar kept, not the task start.
 */
export function taskActivity(task: SessionTask, session: Agent, nowMs: number, processAlive: boolean, maxBars: number = TASK_MAX_BARS): ActivityLevels | undefined {
  const span = taskSpan(task, endMinuteOf(session, nowMs));
  if (span === undefined) return undefined;
  return levels(session.timeline?.detail ?? [], span, maxBars, taskEnd(task, sessionEnd(session, processAlive)));
}

/** The group's calls from its earliest task start to its latest task end, or to now while a task is open. */
export function groupActivity(tasks: readonly SessionTask[], session: Agent, nowMs: number, processAlive: boolean): ActivityLevels | undefined {
  const endMin = endMinuteOf(session, nowMs);
  const started = tasks.flatMap((task) => {
    const span = taskSpan(task, endMin);
    return span === undefined ? [] : [{ task, span }];
  });
  if (started.length === 0) return undefined;
  const span: MinuteRun = [Math.min(...started.map(({ span: [a] }) => a)), Math.max(...started.map(({ span: [, b] }) => b))];
  const ends = started.flatMap(({ task }) => {
    const end = taskEnd(task, sessionEnd(session, processAlive));
    return end === undefined ? [] : [end];
  });
  const toMs = ends.length === started.length ? Math.max(...ends) : undefined;
  return levels(session.timeline?.detail ?? [], span, TASK_MAX_BARS, toMs);
}

/** The session's calls over the whole session, ending now or at the session's end. */
export function sessionActivity(session: Agent, nowMs: number): ActivityLevels | undefined {
  const detail = session.timeline?.detail;
  if (detail === undefined) return undefined;
  const startMin = minuteOf(session.startedAt);
  const endMin = Math.max(startMin, endMinuteOf(session, nowMs));
  return levels(detail, [startMin, endMin], SESSION_MAX_BARS, session.endedAt);
}

/** What else happened in one bar of a session chart: whether the session waited for you, and the most subagents running at once. */
export interface BarMarks {
  readonly waiting: boolean;
  readonly agents: number;
}

/**
 * One mark per bar of `chart` (a `sessionActivity` chart of `session`), on the same bars. A wait still open
 * (`waitingSince`, session not ended) runs to now.
 */
export function sessionMarks(session: Agent, chart: ActivityLevels, nowMs: number): readonly BarMarks[] {
  const openWait: readonly MinuteRun[] =
    session.waitingSince !== undefined && session.endedAt === undefined ? [[minuteOf(session.waitingSince), endMinuteOf(session, nowMs)]] : [];
  const waits = [...(session.timeline?.waiting ?? []), ...openWait];
  const detail = session.timeline?.detail ?? [];
  const startMin = minuteOf(chart.fromMs);
  return chart.bars.map((_, i): BarMarks => {
    const first = startMin + i * chart.barMinutes;
    const last = first + chart.barMinutes - 1;
    return {
      waiting: waits.some(([a, b]) => a <= last && b >= first),
      agents: detail.reduce((most, d) => (d.minute >= first && d.minute <= last ? Math.max(most, d.agents) : most), 0),
    };
  });
}

/** One terminal column of a chart: its block glyph and its tone. */
export interface TerminalBar {
  readonly glyph: string;
  readonly tone: Tone;
}

/**
 * The newest bars of `chart` that fit in `cells` columns, at most `CHART.taskBars` (as the sidebar's head-line chart).
 * A bar with no work is the lowest block; a bar with any work is at least the next one up, so it always stands above idle.
 */
export function terminalBars(chart: ActivityLevels | undefined, cells: number): readonly TerminalBar[] {
  const keep = Math.min(CHART.taskBars, Math.max(0, Math.floor(cells)));
  if (chart === undefined || keep === 0) return [];
  const top = TERMINAL_CHART.blocks.length - 1;
  return chart.bars.slice(-keep).map((level): TerminalBar =>
    level > 0
      ? { glyph: TERMINAL_CHART.blocks.charAt(Math.min(top, Math.max(1, Math.round(level * top)))), tone: TERMINAL_CHART.work }
      : { glyph: TERMINAL_CHART.blocks.charAt(0), tone: TERMINAL_CHART.idle },
  );
}
