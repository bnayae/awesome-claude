import type { Agent } from './agent.js';
import { TOOL_KINDS, type ToolKind } from './activity.js';
import { estimateCost } from './price.js';
import { formatSpan } from './design-tokens.js';
import { isFinished, splitSubject, taskCounts, type SessionTask, type TaskState } from './task-list.js';
import { barMinutesFor, MS_PER_MINUTE, minuteOf, type MinuteDetail, type MinuteRun } from './timeline.js';

const MAX_BARS = 48;
/** A task or group chart is small: at most this many bars. */
const TASK_MAX_BARS = 24;

/** Shares (0..1) of one bar's minutes spent working and waiting, plus what the work was. */
export interface Bar {
  readonly minute: number;
  readonly working: number;
  readonly waiting: number;
  /** Tool calls per kind, summed over the bar's minutes. */
  readonly kinds: Partial<Record<ToolKind, number>>;
  /** The most subagents running at once in any minute of the bar. */
  readonly agents: number;
  /** False when no minute detail fell in the bar (data stored before detail existed). */
  readonly detail: boolean;
  /** Task and group bars: the status the bar is colored by (see `taskBars`). Session bars leave it unset. */
  readonly state?: TaskState;
}

/** Tasks that share a group name (the part of the subject before ` · `). */
export interface TaskGroup {
  readonly name?: string;
  readonly tasks: readonly SessionTask[];
  readonly done: number;
  readonly total: number;
  readonly bars: readonly Bar[];
}

export interface SessionSummary {
  readonly counts: Record<TaskState, number>;
  readonly total: number;
  readonly done: number;
  readonly pct: number;
  readonly tasks: readonly SessionTask[];
  readonly groups: readonly TaskGroup[];
  readonly bars: readonly Bar[];
  readonly barMinutes: number;
  /** The last minute of the session's axis (inclusive). The last bar may end here, before a full bar. */
  readonly endMinute: number;
  readonly durationMs: number;
  /** The time the chart covers: the whole session, or the newest part of a long one. */
  readonly chartMs: number;
  readonly kpis: {
    readonly waitedMs: number;
    readonly subagents: number;
    readonly tokens?: number;
    readonly cost?: number;
    readonly commits?: number;
    readonly lastDoneAt?: number;
  };
}

export function barTone(b: Bar): 'working' | 'idle' {
  return b.working > 0 ? 'working' : 'idle';
}

/** True when the session waited on the user in any minute of the bar. Waiting adds no height. */
export function isWaiting(b: Bar): boolean {
  return b.waiting > 0;
}

export function barHeight(b: Bar): number {
  return barTone(b) === 'idle' ? 0.12 : Math.max(0.25, Math.min(1, b.working));
}

export { splitSubject };

export function formatTokens(n: number): string {
  const trim = (value: number): string => value.toFixed(1).replace(/\.0$/, '');
  if (n >= 1_000_000) return `${trim(n / 1_000_000)} M`;
  if (n >= 100_000) return `${String(Math.round(n / 1000))} k`;
  if (n >= 1000) return `${trim(n / 1000)} k`;
  return String(n);
}

/** Sorts runs and joins those that overlap or touch. */
function mergeRuns(runs: readonly MinuteRun[]): MinuteRun[] {
  const sorted = runs.filter(([first, last]) => first <= last).sort((a, b) => a[0] - b[0]);
  return sorted.reduce<MinuteRun[]>((out, run) => {
    const prev = out[out.length - 1];
    if (prev !== undefined && run[0] <= prev[1] + 1) return [...out.slice(0, -1), [prev[0], Math.max(prev[1], run[1])]];
    return [...out, run];
  }, []);
}

/** Minutes of `runs` that fall in `[first, last]`. */
function overlap(runs: readonly MinuteRun[], first: number, last: number): number {
  return runs.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, last) - Math.max(a, first) + 1), 0);
}

function buildBars(
  working: readonly MinuteRun[],
  waiting: readonly MinuteRun[],
  detail: readonly MinuteDetail[],
  startMin: number,
  endMin: number,
  size: number,
  maxBars: number = MAX_BARS,
): Bar[] {
  const count = Math.ceil((endMin - startMin + 1) / size);
  const firstBar = Math.max(0, count - maxBars);
  return Array.from({ length: count - firstBar }, (_, i): Bar => {
    const first = startMin + (firstBar + i) * size;
    const last = Math.min(first + size - 1, endMin);
    const span = last - first + 1;
    const inBar = detail.filter((d) => d.minute >= first && d.minute <= last);
    const kinds = inBar.reduce<Partial<Record<ToolKind, number>>>((sum, d) => {
      const next = { ...sum };
      for (const kind of TOOL_KINDS) {
        const n = d.kinds[kind];
        if (n !== undefined) next[kind] = (next[kind] ?? 0) + n;
      }
      return next;
    }, {});
    return {
      minute: first,
      working: overlap(working, first, last) / span,
      waiting: overlap(waiting, first, last) / span,
      kinds,
      agents: inBar.reduce((max, d) => Math.max(max, d.agents), 0),
      detail: inBar.length > 0,
    };
  });
}

/** The minutes a task was active: `[first, last]`. Old data without `startedAt` uses its work runs. Undefined for a task that never started. */
export function taskSpan(task: SessionTask, endMin: number): MinuteRun | undefined {
  if (task.startedAt !== undefined) {
    const first = minuteOf(task.startedAt);
    return [first, Math.max(first, task.endedAt === undefined ? endMin : minuteOf(task.endedAt))];
  }
  const work = mergeRuns(task.work ?? []);
  const head = work[0];
  const tail = work[work.length - 1];
  return head === undefined || tail === undefined ? undefined : [head[0], tail[1]];
}

/** One stretch of a task's life: it was in `state` for minutes `[first, last]`. */
type StateSegment = readonly [first: number, last: number, state: TaskState];

/** The states a task was in, as stretches of minutes. Old data without a history is its current state throughout. */
function stateSegments(task: SessionTask): readonly StateSegment[] {
  const history = task.states ?? [];
  const head = history[0];
  if (head === undefined) return [[-Infinity, Infinity, task.state]];
  return [
    [-Infinity, head[0] - 1, 'pending'],
    ...history.map(([minute, state], i): StateSegment => {
      const next = history[i + 1];
      return [minute, next === undefined ? Infinity : next[0] - 1, state];
    }),
  ];
}

/** Active states, the most urgent first: a group bar shows the first one any of its tasks was in. */
const URGENCY: readonly TaskState[] = ['blocked', 'fixing', 'review', 'running'];

/** The state a task was in for most minutes of `[first, last]`; on a tie, the later state. */
function majorityState(segments: readonly StateSegment[], first: number, last: number): TaskState | undefined {
  const minutes = new Map<TaskState, number>();
  for (const [a, b, state] of segments) minutes.set(state, (minutes.get(state) ?? 0) + overlap([[a, b]], first, last));
  let best: { state: TaskState; n: number } | undefined;
  for (const [a, b, state] of segments) {
    const n = minutes.get(state) ?? 0;
    if (overlap([[a, b]], first, last) > 0 && (best === undefined || n >= best.n)) best = { state, n };
  }
  return best?.state;
}

/** The most urgent active state any of `tasks` was in during `[first, last]`. */
function urgentState(tasks: readonly (readonly StateSegment[])[], first: number, last: number): TaskState | undefined {
  return URGENCY.find((state) => tasks.some((segments) => segments.some(([a, b, s]) => s === state && overlap([[a, b]], first, last) > 0)));
}

/**
 * Bars of `work` over `span`, at most 24, at a size that fits the span; none without work, so a task that never ran has no chart.
 * The last, clipped bar counts its real span. `stateOf` names each bar's state from its minutes `[first, last]`.
 */
function spanBars(span: MinuteRun | undefined, work: readonly MinuteRun[], stateOf: (first: number, last: number) => TaskState | undefined): readonly Bar[] {
  if (span === undefined || work.length === 0) return [];
  const [first, last] = span;
  const size = barMinutesFor((last - first + 1) * MS_PER_MINUTE, TASK_MAX_BARS);
  return buildBars(work, [], [], first, last, size, TASK_MAX_BARS).map((bar) => {
    const state = stateOf(bar.minute, Math.min(bar.minute + size - 1, last));
    return state === undefined ? bar : { ...bar, state };
  });
}

/** Bars of one task's work from its start to its end, or to now while it is open. Each bar has the state the task was in for most of it. Empty before the task starts. */
export function taskBars(task: SessionTask, s: SessionSummary): readonly Bar[] {
  const segments = stateSegments(task);
  return spanBars(taskSpan(task, s.endMinute), mergeRuns(task.work ?? []), (a, b) => majorityState(segments, a, b));
}

/** Bars of a group's work from its earliest start to its latest end, or to now while a task is open. Each bar has the most urgent active state among the tasks. */
function groupBars(tasks: readonly SessionTask[], endMin: number): readonly Bar[] {
  const spans = tasks.map((t) => taskSpan(t, endMin)).filter((span): span is MinuteRun => span !== undefined);
  const span: MinuteRun | undefined = spans.length === 0 ? undefined : [Math.min(...spans.map(([a]) => a)), Math.max(...spans.map(([, b]) => b))];
  const segments = tasks.map(stateSegments);
  return spanBars(span, mergeRuns(tasks.flatMap((t) => t.work ?? [])), (a, b) => urgentState(segments, a, b));
}

/** Groups tasks by subject prefix, in order of first appearance. Ungrouped tasks form one group without a name. */
function groupTasks(list: readonly SessionTask[]): { name?: string; tasks: SessionTask[] }[] {
  const groups: { name?: string; tasks: SessionTask[] }[] = [];
  for (const t of list) {
    const name = splitSubject(t.subject ?? '').group;
    const found = groups.find((g) => g.name === name);
    if (found === undefined) groups.push({ ...(name === undefined ? {} : { name }), tasks: [t] });
    else found.tasks.push(t);
  }
  return groups;
}

/** The session chart shows the newest `maxBars` 5-minute bars (default 48: 4 hours). The KPIs keep the whole session. */
export function sessionSummary(agent: Agent, subagents: readonly Agent[], nowMs: number, maxBars: number = MAX_BARS): SessionSummary | null {
  const { taskList, timeline } = agent;
  if (taskList === undefined && timeline === undefined) return null;

  const list = taskList ?? [];
  const counts: Record<TaskState, number> = { done: 0, skipped: 0, running: 0, review: 0, fixing: 0, blocked: 0, failed: 0, pending: 0 };
  for (const t of list) counts[t.state] += 1;
  const { done, total } = taskCounts(list);
  const tasks = [...list.filter((t) => !isFinished(t.state)), ...list.filter((t) => isFinished(t.state))];
  const doneTimes = list.flatMap((t) => (t.doneAt === undefined ? [] : [t.doneAt]));

  const endMs = agent.endedAt ?? nowMs;
  const durationMs = Math.max(0, endMs - agent.startedAt);
  const startMin = minuteOf(agent.startedAt);
  const endMin = Math.max(startMin, minuteOf(endMs));
  const chartStart = Math.max(startMin, endMin - maxBars * 5 + 1);
  const size = barMinutesFor((endMin - chartStart + 1) * MS_PER_MINUTE, maxBars);

  const openWait: readonly MinuteRun[] =
    agent.waitingSince !== undefined && agent.endedAt === undefined ? [[minuteOf(agent.waitingSince), endMin]] : [];
  const working = timeline?.working ?? [];
  const waiting = mergeRuns([...(timeline?.waiting ?? []), ...openWait]);
  const waitedMinutes = waiting.reduce((sum, [a, b]) => sum + (b - a + 1), 0);

  const cost = estimateCost(agent.model, agent.tokens);
  const bars = buildBars(working, waiting, timeline?.detail ?? [], chartStart, endMin, size, maxBars);
  const groups = groupTasks(list).map((g): TaskGroup => ({
    ...(g.name === undefined ? {} : { name: g.name }),
    tasks: g.tasks,
    ...taskCounts(g.tasks),
    bars: groupBars(g.tasks, endMin),
  }));
  return {
    counts,
    total,
    done,
    pct: total === 0 ? 0 : Math.round((done / total) * 100),
    tasks,
    groups,
    bars,
    barMinutes: size,
    endMinute: endMin,
    durationMs,
    chartMs: chartStart === startMin ? durationMs : (endMin - chartStart + 1) * MS_PER_MINUTE,
    kpis: {
      waitedMs: waitedMinutes * MS_PER_MINUTE,
      subagents: subagents.length,
      ...(agent.tokens === undefined ? {} : { tokens: agent.tokens }),
      ...(cost === undefined ? {} : { cost }),
      ...(agent.commits === undefined ? {} : { commits: agent.commits }),
      ...(doneTimes.length === 0 ? {} : { lastDoneAt: Math.max(...doneTimes) }),
    },
  };
}

const LEVELS = '▁▂▃▄▅▆▇█';

/** Done tasks of the total, split over `cells` cells: `filled` done, `empty` the rest. The caller draws both as one glyph in two colours. */
export function stateBarCells(s: SessionSummary, cells: number): { filled: number; empty: number } {
  const n = Math.max(0, Math.floor(cells));
  const filled = s.total === 0 ? 0 : Math.round((s.done / s.total) * n);
  return { filled, empty: n - filled };
}

/** The newest `cells` bars as `▁▂▃▄▅▆▇█`: idle is the lowest level, the rest follow the bar's height. */
export function activityText(s: SessionSummary, cells: number): string {
  const level = (b: Bar): number => (barTone(b) === 'idle' ? 0 : Math.min(7, Math.max(1, Math.round(barHeight(b) * 7))));
  return s.bars
    .slice(-Math.max(0, Math.floor(cells)))
    .map((b) => LEVELS.charAt(level(b)))
    .join('');
}

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

/** `waited 20m · 1 subagent · 4.1M tok · 12 commits · last done 2h 05m ago` (durations in the shared form); parts with an unknown value are left out. */
export function kpiLine(s: SessionSummary, nowMs: number): string {
  const { kpis } = s;
  return [
    `waited ${formatSpan(kpis.waitedMs)}`,
    plural(kpis.subagents, 'subagent'),
    ...(kpis.tokens === undefined ? [] : [`${formatTokens(kpis.tokens).replace(' ', '')} tok`]),
    ...(kpis.commits === undefined ? [] : [plural(kpis.commits, 'commit')]),
    ...(kpis.lastDoneAt === undefined ? [] : [`last done ${formatSpan(nowMs - kpis.lastDoneAt)} ago`]),
  ].join(' · ');
}
