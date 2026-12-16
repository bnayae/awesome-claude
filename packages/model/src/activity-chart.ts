// Activity charts for the task page: bar heights follow the tool calls in each bar.
import { TOOL_KINDS } from './activity.js';
import type { Agent } from './agent.js';
import { taskSpan } from './summary.js';
import type { SessionTask } from './task-list.js';
import { barMinutesFor, MS_PER_MINUTE, minuteOf, type MinuteDetail, type MinuteRun } from './timeline.js';

/** A task or group chart has at most this many bars, the newest. */
const TASK_MAX_BARS = 24;
/** A session chart has at most this many bars of at most 5 minutes: the newest 4 hours. */
const SESSION_MAX_BARS = 48;
const SESSION_BAR_MINUTES = 5;

/** One level per bar, 0 to 1 with 2 decimals, oldest first. A level is the bar's tool calls divided by the most calls in any bar. */
export interface ActivityLevels {
  readonly bars: readonly number[];
  readonly barMinutes: 1 | 2 | 5 | 10 | 15 | 30;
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

/** The task's calls from its start to its end, or to now while it is open. Undefined for a task that never started or a span without work. */
export function taskActivity(task: SessionTask, session: Agent, nowMs: number): ActivityLevels | undefined {
  const span = taskSpan(task, endMinuteOf(session, nowMs));
  if (span === undefined) return undefined;
  return levels(session.timeline?.detail ?? [], span, TASK_MAX_BARS, task.endedAt);
}

/** The group's calls from its earliest task start to its latest task end, or to now while a task is open. */
export function groupActivity(tasks: readonly SessionTask[], session: Agent, nowMs: number): ActivityLevels | undefined {
  const endMin = endMinuteOf(session, nowMs);
  const started = tasks.flatMap((task) => {
    const span = taskSpan(task, endMin);
    return span === undefined ? [] : [{ task, span }];
  });
  if (started.length === 0) return undefined;
  const span: MinuteRun = [Math.min(...started.map(({ span: [a] }) => a)), Math.max(...started.map(({ span: [, b] }) => b))];
  const ends = started.flatMap(({ task }) => (task.endedAt === undefined ? [] : [task.endedAt]));
  const toMs = ends.length === started.length ? Math.max(...ends) : undefined;
  return levels(session.timeline?.detail ?? [], span, TASK_MAX_BARS, toMs);
}

/** The session's calls over its newest 4 hours at most, ending now or at the session's end. */
export function sessionActivity(session: Agent, nowMs: number): ActivityLevels | undefined {
  const detail = session.timeline?.detail;
  if (detail === undefined) return undefined;
  const startMin = minuteOf(session.startedAt);
  const endMin = Math.max(startMin, endMinuteOf(session, nowMs));
  const first = Math.max(startMin, endMin - SESSION_MAX_BARS * SESSION_BAR_MINUTES + 1);
  return levels(detail, [first, endMin], SESSION_MAX_BARS, session.endedAt);
}
