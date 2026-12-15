import { addMinute, MAX_RUNS, minuteOf, type MinuteRun } from './timeline.js';

/** The states a session task can show, in the order the progress bar draws them. */
export type TaskState = 'done' | 'skipped' | 'running' | 'review' | 'fixing' | 'blocked' | 'failed' | 'pending';
export const TASK_STATES: readonly TaskState[] = ['done', 'skipped', 'running', 'review', 'fixing', 'blocked', 'failed', 'pending'];

export interface SessionTask {
  readonly id: string;
  readonly subject?: string;
  readonly state: TaskState;
  /** Epoch ms of the last state change. */
  readonly since: number;
  readonly doneAt?: number;
  /** Epoch ms the task first became active (running, review, fixing or blocked). Never moved later. A task that goes straight to done, skipped or failed has none. */
  readonly startedAt?: number;
  /** Epoch ms the task reached `done`, `skipped` or `failed`. Cleared when it reopens. */
  readonly endedAt?: number;
  /** How often the task went back to review or fixing. */
  readonly reviewRounds: number;
  readonly note?: string;
  /** The note of a `blocked` report. Cleared when the task leaves `blocked`. */
  readonly blockedReason?: string;
  /** Minutes the session worked while this task was running or fixing. */
  readonly work?: readonly MinuteRun[];
  /** The state history: `[minute, state]`, one entry per state change, oldest first, at most `MAX_RUNS`. Before the first entry the task was `pending`. Old data has none. */
  readonly states?: readonly StateChange[];
}

/** The task moved to `state` in epoch `minute`. */
export type StateChange = readonly [minute: number, state: TaskState];

type NativeStatus = 'pending' | 'in_progress' | 'completed';

export type TaskChange =
  | { readonly kind: 'native'; readonly id: string; readonly status: NativeStatus | 'deleted'; readonly subject?: string }
  | { readonly kind: 'todos'; readonly todos: readonly { readonly content: string; readonly status: NativeStatus }[] }
  | { readonly kind: 'report'; readonly id: string; readonly state: TaskState; readonly note?: string };

const NATIVE_STATE: Readonly<Record<NativeStatus, TaskState>> = { pending: 'pending', in_progress: 'running', completed: 'done' };
/** `done` and `skipped` end a task for good: they count as finished. */
export const isFinished = (state: TaskState): boolean => state === 'done' || state === 'skipped';
const ENDED: readonly TaskState[] = ['done', 'skipped', 'failed'];
const ACTIVE: readonly TaskState[] = ['running', 'review', 'fixing', 'blocked'];
const TODO_ID = /^todo-\d+$/;

/** Moves a row to `state`. The same state again keeps `since`; the newest event wins. */
function moveTo(row: SessionTask, state: TaskState, now: number, note?: string): SessionTask {
  const { doneAt: _doneAt, endedAt: _endedAt, blockedReason: _blockedReason, ...rest } = row;
  const changed = row.state !== state;
  const reopened = (isFinished(row.state) && (state === 'review' || state === 'fixing')) || (row.state === 'review' && state === 'fixing');
  const doneAt = state === 'done' ? (changed ? now : row.doneAt ?? now) : undefined;
  const endedAt = ENDED.includes(state) ? (changed ? now : row.endedAt ?? now) : undefined;
  const startedAt = row.startedAt ?? (ACTIVE.includes(state) ? now : undefined);
  const blockedReason = state === 'blocked' ? (note ?? row.blockedReason) : undefined;
  const entry: StateChange = [minuteOf(now), state];
  const states = changed ? [...(row.states ?? []), entry].slice(-MAX_RUNS) : row.states;
  return {
    ...rest,
    state,
    since: changed ? now : row.since,
    reviewRounds: row.reviewRounds + (reopened ? 1 : 0),
    ...(note === undefined ? {} : { note }),
    ...(doneAt === undefined ? {} : { doneAt }),
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(endedAt === undefined ? {} : { endedAt }),
    ...(blockedReason === undefined ? {} : { blockedReason }),
    ...(states === undefined ? {} : { states }),
  };
}

function newRow(id: string, subject: string | undefined, state: TaskState, now: number, note?: string): SessionTask {
  return moveTo({ id, ...(subject === undefined ? {} : { subject }), state: 'pending', since: now, reviewRounds: 0 }, state, now, note);
}

/** Replaces the row with the same id, or appends a new one. List order is first appearance. */
function upsert(list: readonly SessionTask[], id: string, update: (row: SessionTask | undefined) => SessionTask): SessionTask[] {
  const found = list.some((row) => row.id === id);
  return found ? list.map((row) => (row.id === id ? update(row) : row)) : [...list, update(undefined)];
}

export function applyTaskChange(list: readonly SessionTask[], change: TaskChange, now: number): SessionTask[] {
  switch (change.kind) {
    case 'native': {
      if (change.status === 'deleted') return list.filter((row) => row.id !== change.id);
      const state = NATIVE_STATE[change.status];
      const { subject } = change;
      return upsert(list, change.id, (row) =>
        row === undefined
          ? newRow(change.id, subject, state, now)
          : moveTo(subject === undefined ? row : { ...row, subject }, state, now),
      );
    }
    case 'report': {
      const { state, note } = change;
      return upsert(list, change.id, (row) =>
        row === undefined ? newRow(change.id, note ?? `Task ${change.id}`, state, now, note) : moveTo(row, state, now, note),
      );
    }
    case 'todos': {
      const kept = list.filter((row) => !TODO_ID.test(row.id));
      const todos = change.todos.map((todo, i): SessionTask => {
        const id = `todo-${String(i)}`;
        const state = NATIVE_STATE[todo.status];
        const before = list.find((row) => row.id === id);
        return before === undefined ? newRow(id, todo.content, state, now) : moveTo({ ...before, subject: todo.content }, state, now);
      });
      return [...kept, ...todos];
    }
  }
}

export function taskCounts(list: readonly SessionTask[]): { done: number; total: number } {
  return { done: list.filter((row) => isFinished(row.state)).length, total: list.length };
}

/** Marks `minute` as worked on every row that is running or fixing. */
export function markTaskWork(list: readonly SessionTask[], minute: number): SessionTask[] {
  return list.map((row) => (row.state === 'running' || row.state === 'fixing' ? { ...row, work: addMinute(row.work ?? [], minute) } : row));
}
