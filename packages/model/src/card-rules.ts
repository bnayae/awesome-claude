/**
 * The rules behind an agent card, shared by the sidebar and the Herd pane: which KPI cells, which tasks show,
 * which fold, what each line says. Pure functions: data in, data and words out. Markup stays with the caller.
 */
import type { Agent } from './agent.js';
import { CHIP_GLYPH, DONE_WORD, formatAgo, formatSpan, NO_TASK_LINE_WORD, plural, TASK_STATE_GLYPH, TASK_STATE_LABEL, TASK_STATE_ORDER } from './design-tokens.js';
import { formatTokens, type SessionSummary } from './summary.js';
import { isFinished, taskWaits, type SessionTask, type TaskState } from './task-list.js';
import type { PictureAgent } from './task-picture.js';
import type { Grouping } from './view.js';

/** Open task rows a card shows before `+ N more`. */
export const OPEN_ROWS = 20;
/** What a missing value reads as. */
export const DASH = '—';

/** How a state reads in counts and task rows: the token label, lower case. */
export function stateWord(s: TaskState): string {
  return TASK_STATE_LABEL[s].toLowerCase();
}

function costText(cost: number): string {
  return cost >= 10 ? String(Math.round(cost)) : cost.toFixed(2);
}

/** Waited on you, tokens · cost, commits, last done. A missing value is a dash. */
export function kpiCells(kpis: SessionSummary['kpis'], nowMs: number): readonly (readonly [label: string, value: string])[] {
  const tokens = kpis.tokens === undefined ? DASH : `${formatTokens(kpis.tokens)}${kpis.cost === undefined ? '' : ` · ≈ $${costText(kpis.cost)}`}`;
  return [
    ['Waited on you', formatSpan(kpis.waitedMs)],
    ['Tokens · cost', tokens],
    ['Commits', kpis.commits === undefined ? DASH : String(kpis.commits)],
    ['Last done', kpis.lastDoneAt === undefined ? DASH : formatAgo(nowMs - kpis.lastDoneAt)],
  ];
}

/** One state of the state bar: its count and its whole percent of the total. */
export interface StateBarPart {
  readonly state: TaskState;
  readonly count: number;
  readonly percent: number;
}

/**
 * The states with tasks, in `TASK_STATE_ORDER`. Percents round down, are at least 1, and the difference to 100 goes to
 * the largest part, so they sum to 100. No parts without tasks.
 */
export function stateBarParts(counts: Readonly<Record<TaskState, number>>, total: number): readonly StateBarPart[] {
  if (total === 0) return [];
  const parts = TASK_STATE_ORDER.filter((s) => counts[s] > 0).map((state): StateBarPart => ({ state, count: counts[state], percent: Math.max(1, Math.floor((counts[state] / total) * 100)) }));
  if (parts.length === 0) return [];
  const diff = 100 - parts.reduce((sum, p) => sum + p.percent, 0);
  const largest = parts.reduce((best, p) => (p.count > best.count ? p : best));
  return parts.map((p) => (p === largest ? { ...p, percent: p.percent + diff } : p));
}

/** One task row: the task, its title and time words, whether it waits for you, and the agents running on it. */
export interface TaskRowModel {
  readonly task: SessionTask;
  readonly title: string;
  readonly time: string;
  readonly waiting: boolean;
  readonly agents: readonly PictureAgent[];
}

/** The task list of a card. */
export interface TaskListModel {
  readonly milestone: { readonly name: string; readonly done: number; readonly total: number } | undefined;
  /** At most `OPEN_ROWS`. */
  readonly open: readonly TaskRowModel[];
  /** Open tasks past `OPEN_ROWS`. */
  readonly more: number;
  /** Agents working with no task. */
  readonly lone: number;
  readonly done: readonly TaskRowModel[];
}

/**
 * Open tasks first (at most `OPEN_ROWS`), then the folded done tasks. A finished task with an agent still running on it
 * is not folded: it stays open with its agent. The milestone shows only when the session has named milestones.
 * `sessionWaiting`: the session has an open question or ask (`sessionWaits`), so its tasks may wait for you.
 */
export function taskListModel(s: SessionSummary, nowMs: number, sessionWaiting: boolean): TaskListModel {
  const { picture } = s;
  const agentsOf = new Map(picture.milestones.flatMap((m) => m.tasks.map((row) => [row.task.id, row.running] as const)));
  const rowOf = (t: SessionTask): TaskRowModel => ({
    task: t,
    title: t.subject ?? `Task ${t.id}`,
    time: t.state === 'pending' ? stateWord('pending') : `${stateWord(t.state)} · ${formatSpan(nowMs - t.since)}`,
    waiting: taskWaits(t.state, sessionWaiting),
    agents: agentsOf.get(t.id) ?? [],
  });
  const shown = (t: SessionTask): boolean => !isFinished(t.state) || (agentsOf.get(t.id)?.length ?? 0) > 0;
  const open = [...s.tasks.filter((t) => !isFinished(t.state)), ...s.tasks.filter((t) => isFinished(t.state) && shown(t))];
  const done = s.tasks.filter((t) => !shown(t));
  const current = s.groups.some((g) => g.name !== undefined) ? picture.milestones.find((m) => m.name === picture.current) : undefined;
  return {
    milestone: current === undefined ? undefined : { name: current.name, done: current.done, total: current.total },
    open: open.slice(0, OPEN_ROWS).map(rowOf),
    more: Math.max(0, open.length - OPEN_ROWS),
    lone: picture.unlinked.running.length,
    done: done.map(rowOf),
  };
}

/** How long an agent has run: to its end, or to now. */
export function agentSpan(a: PictureAgent, nowMs: number): string {
  return formatSpan((a.endedAt ?? nowMs) - a.startedAt);
}

/** `+ 5 more`. */
export function moreTasksLine(more: number): string {
  return `+ ${String(more)} more`;
}

/** `✓ 4 done tasks` (`✓ 1 done task`), or `Hide done tasks` while the fold is open. */
export function doneFoldLine(done: number, open: boolean): string {
  return open ? 'Hide done tasks' : `${TASK_STATE_GLYPH.done} ${plural(done, 'done task')}`;
}

/** `2 working with no task`. */
export function noTaskLine(lone: number): string {
  return `${String(lone)} ${NO_TASK_LINE_WORD}`;
}

/** `2/3 done`: the count in the milestone header. */
export function milestoneCount(done: number, total: number): string {
  return `${String(done)}/${String(total)} ${DONE_WORD}`;
}

/** Seconds of activity a spark chip shows. */
const SPARK_SECONDS = 30;

/**
 * One chip of an open agent card. `text` is what the chip reads, `title` what it says on hover. A `place` chip in Flat
 * names its repo first (`repo`), drawn bold. A `tasks` chip is a progress bar and `text`; a `spark` chip draws its
 * tool calls per second.
 */
export type CardChip =
  | { readonly kind: 'place'; readonly repo?: string; readonly text: string; readonly title: string }
  | { readonly kind: 'tasks'; readonly done: number; readonly total: number; readonly percent: number; readonly text: string; readonly title: string }
  | { readonly kind: 'errors'; readonly text: string; readonly title: string }
  | { readonly kind: 'tokens'; readonly text: string; readonly title: string }
  | { readonly kind: 'spark'; readonly activity: readonly number[] };

/** What the chips read of an agent. */
export type ChipAgent = Pick<Agent, 'repo' | 'place' | 'tasks' | 'errors' | 'tokens' | 'model' | 'activity'>;

/**
 * The chips of an open card, in order: the place (none when it has no name, except in Flat), the tasks (only when no
 * card body shows the state bar), the errors, the tokens, and the last 30 s of activity (only without a card body).
 * Only what the agent reported: no zero chips. `summary`: the session's card body, or null.
 */
export function cardChips(a: ChipAgent, grouping: Grouping, summary: SessionSummary | null): readonly CardChip[] {
  const chips: CardChip[] = [];
  const flat = grouping === 'flat';
  if (a.place.name !== '' || flat) {
    const worktree = a.place.kind === 'worktree';
    const text = `${worktree ? CHIP_GLYPH.worktree : CHIP_GLYPH.branch} ${a.place.name}`;
    const title = `${worktree ? 'Worktree' : 'Branch'} ${a.place.name}`;
    chips.push(flat ? { kind: 'place', repo: a.repo.name, text, title } : { kind: 'place', text, title });
  }
  const t = a.tasks;
  if (t !== undefined && t.total > 0 && !(summary !== null && summary.total > 0)) {
    chips.push({ kind: 'tasks', done: t.done, total: t.total, percent: Math.round((t.done / t.total) * 100), text: `${String(t.done)}/${String(t.total)}`, title: `Tasks: ${String(t.done)} of ${String(t.total)} done` });
  }
  if (a.errors !== 0) chips.push({ kind: 'errors', text: `${CHIP_GLYPH.errors} ${String(a.errors)}`, title: 'Errors' });
  if (a.tokens !== undefined) chips.push({ kind: 'tokens', text: `${CHIP_GLYPH.tokens} ${a.tokens.toLocaleString()}`, title: `Tokens${a.model === undefined ? '' : ` · ${a.model}`}` });
  const activity = a.activity.slice(-SPARK_SECONDS);
  if (summary === null && activity.some((v) => v > 0)) chips.push({ kind: 'spark', activity });
  return chips;
}

/** An open card with nothing to show: no chips, no subagents and no card body. It says `ROW_WORDS.nothing`. */
export function cardIsEmpty(chips: readonly CardChip[], subagents: number, summary: SessionSummary | null): boolean {
  return chips.length === 0 && subagents === 0 && summary === null;
}
