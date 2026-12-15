import type { Agent } from './agent.js';
import { TOOL_KINDS, type ToolKind } from './activity.js';
import { estimateCost } from './price.js';
import { formatAge } from './view.js';
import { taskCounts, type SessionTask, type TaskState } from './task-list.js';
import { barMinutesFor, MS_PER_MINUTE, minuteOf, type MinuteDetail, type MinuteRun } from './timeline.js';

const MAX_BARS = 48;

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

const GROUP_SEPARATOR = ' · ';

/** Splits `Group · Title` at the first separator. A subject that starts or ends with the separator has no group. */
export function splitSubject(subject: string): { group?: string; title: string } {
  const at = subject.indexOf(GROUP_SEPARATOR);
  if (at <= 0 || at + GROUP_SEPARATOR.length >= subject.length) return { title: subject };
  return { group: subject.slice(0, at), title: subject.slice(at + GROUP_SEPARATOR.length) };
}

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
): Bar[] {
  const count = Math.ceil((endMin - startMin + 1) / size);
  const firstBar = Math.max(0, count - MAX_BARS);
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

/** Bars of one task's work on the session's axis (same minutes and bar size as `s.bars`). The last, clipped bar counts its real span. */
export function taskBars(task: SessionTask, s: SessionSummary): readonly Bar[] {
  return workBars(task.work ?? [], s.bars, s.endMinute);
}

/** Work share per axis bar. A bar spans up to the next bar's minute; the last one ends at `endMin`, as in `buildBars`. */
function workBars(work: readonly MinuteRun[], axis: readonly Bar[], endMin: number): readonly Bar[] {
  return axis.map((b, i): Bar => {
    const span = (axis[i + 1]?.minute ?? endMin + 1) - b.minute;
    return {
      minute: b.minute,
      working: overlap(work, b.minute, b.minute + span - 1) / span,
      waiting: 0,
      kinds: {},
      agents: 0,
      detail: false,
    };
  });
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

export function sessionSummary(agent: Agent, subagents: readonly Agent[], nowMs: number): SessionSummary | null {
  const { taskList, timeline } = agent;
  if (taskList === undefined && timeline === undefined) return null;

  const list = taskList ?? [];
  const counts: Record<TaskState, number> = { done: 0, running: 0, review: 0, fixing: 0, blocked: 0, failed: 0, pending: 0 };
  for (const t of list) counts[t.state] += 1;
  const { done, total } = taskCounts(list);
  const tasks = [...list.filter((t) => t.state !== 'done'), ...list.filter((t) => t.state === 'done')];
  const doneTimes = list.flatMap((t) => (t.doneAt === undefined ? [] : [t.doneAt]));

  const endMs = agent.endedAt ?? nowMs;
  const durationMs = Math.max(0, endMs - agent.startedAt);
  const startMin = minuteOf(agent.startedAt);
  const endMin = Math.max(startMin, minuteOf(endMs));
  const size = barMinutesFor((endMin - startMin + 1) * MS_PER_MINUTE);

  const openWait: readonly MinuteRun[] =
    agent.waitingSince !== undefined && agent.endedAt === undefined ? [[minuteOf(agent.waitingSince), endMin]] : [];
  const working = timeline?.working ?? [];
  const waiting = mergeRuns([...(timeline?.waiting ?? []), ...openWait]);
  const waitedMinutes = waiting.reduce((sum, [a, b]) => sum + (b - a + 1), 0);

  const cost = estimateCost(agent.model, agent.tokens);
  const bars = buildBars(working, waiting, timeline?.detail ?? [], startMin, endMin, size);
  const groups = groupTasks(list).map((g): TaskGroup => ({
    ...(g.name === undefined ? {} : { name: g.name }),
    tasks: g.tasks,
    ...taskCounts(g.tasks),
    bars: workBars(mergeRuns(g.tasks.flatMap((t) => t.work ?? [])), bars, endMin),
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

/** `▰▰▰▰▰▱▱▱▱▱`: done tasks of the total, in `cells` cells. */
export function stateBarText(s: SessionSummary, cells: number): string {
  const n = Math.max(0, Math.floor(cells));
  const filled = s.total === 0 ? 0 : Math.round((s.done / s.total) * n);
  return '▰'.repeat(filled) + '▱'.repeat(n - filled);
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

/** `waited 20m · 1 subagent · 4.1M tok · 12 commits · last done 26m ago`; parts with an unknown value are left out. */
export function kpiLine(s: SessionSummary, nowMs: number): string {
  const { kpis } = s;
  return [
    `waited ${formatAge(kpis.waitedMs)}`,
    plural(kpis.subagents, 'subagent'),
    ...(kpis.tokens === undefined ? [] : [`${formatTokens(kpis.tokens).replace(' ', '')} tok`]),
    ...(kpis.commits === undefined ? [] : [plural(kpis.commits, 'commit')]),
    ...(kpis.lastDoneAt === undefined ? [] : [`last done ${formatAge(nowMs - kpis.lastDoneAt)} ago`]),
  ].join(' · ');
}
