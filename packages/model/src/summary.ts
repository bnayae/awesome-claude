import type { Agent } from './agent.js';
import { estimateCost } from './price.js';
import { formatAgo, formatSpan } from './design-tokens.js';
import { isFinished, splitSubject, taskCounts, type SessionTask, type TaskState } from './task-list.js';
import { taskPicture, type TaskPicture } from './task-picture.js';
import { MS_PER_MINUTE, minuteOf, type MinuteRun } from './timeline.js';

/** Tasks that share a group name (the part of the subject before ` · `). */
export interface TaskGroup {
  readonly name?: string;
  readonly tasks: readonly SessionTask[];
  readonly done: number;
  readonly total: number;
}

export interface SessionSummary {
  readonly counts: Record<TaskState, number>;
  readonly total: number;
  readonly done: number;
  readonly pct: number;
  readonly tasks: readonly SessionTask[];
  readonly groups: readonly TaskGroup[];
  readonly durationMs: number;
  /** The tasks by milestone with their agents. */
  readonly picture: TaskPicture;
  readonly kpis: {
    readonly waitedMs: number;
    /** Running subagents only. */
    readonly subagents: number;
    readonly tokens?: number;
    readonly cost?: number;
    readonly commits?: number;
    readonly lastDoneAt?: number;
  };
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

/** Task counts, groups and KPIs of the whole session. `subagents` holds the session's running and finished subagents; the KPI counts the running ones. Its activity chart is `sessionActivity` (tool calls). */
export function sessionSummary(agent: Agent, subagents: readonly Agent[], nowMs: number): SessionSummary | null {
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

  const openWait: readonly MinuteRun[] =
    agent.waitingSince !== undefined && agent.endedAt === undefined ? [[minuteOf(agent.waitingSince), endMin]] : [];
  const waiting = mergeRuns([...(timeline?.waiting ?? []), ...openWait]);
  const waitedMinutes = waiting.reduce((sum, [a, b]) => sum + (b - a + 1), 0);

  const cost = estimateCost(agent.model, agent.tokens);
  const groups = groupTasks(list).map((g): TaskGroup => ({
    ...(g.name === undefined ? {} : { name: g.name }),
    tasks: g.tasks,
    ...taskCounts(g.tasks),
  }));
  return {
    counts,
    total,
    done,
    pct: total === 0 ? 0 : Math.round((done / total) * 100),
    tasks,
    groups,
    durationMs,
    picture: taskPicture(agent, subagents),
    kpis: {
      waitedMs: waitedMinutes * MS_PER_MINUTE,
      subagents: subagents.filter((a) => a.endedAt === undefined).length,
      ...(agent.tokens === undefined ? {} : { tokens: agent.tokens }),
      ...(cost === undefined ? {} : { cost }),
      ...(agent.commits === undefined ? {} : { commits: agent.commits }),
      ...(doneTimes.length === 0 ? {} : { lastDoneAt: Math.max(...doneTimes) }),
    },
  };
}

/** Done tasks of the total, split over `cells` cells: `filled` done, `empty` the rest. The caller draws both as one glyph in two colours. */
export function stateBarCells(s: { readonly done: number; readonly total: number }, cells: number): { filled: number; empty: number } {
  const n = Math.max(0, Math.floor(cells));
  const filled = s.total === 0 ? 0 : Math.round((s.done / s.total) * n);
  return { filled, empty: n - filled };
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
    ...(kpis.lastDoneAt === undefined ? [] : [`last done ${formatAgo(nowMs - kpis.lastDoneAt)}`]),
  ].join(' · ');
}
