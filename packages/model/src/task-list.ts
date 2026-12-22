import { FINISHED_STATES } from './design-tokens.js';
import { isRecord, str, type JsonRecord } from './guards.js';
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

/** One task as a script reports it. A missing part keeps what the row already has. */
export interface TaskItem {
  readonly id: string;
  readonly title?: string;
  readonly group?: string;
  readonly status?: TaskState | 'deleted';
  readonly note?: string;
}

export const GROUP_SEPARATOR = ' · ';

/** Splits `Group · Title` at the first separator. A subject that starts or ends with the separator has no group. */
export function splitSubject(subject: string): { group?: string; title: string } {
  const at = subject.indexOf(GROUP_SEPARATOR);
  if (at <= 0 || at + GROUP_SEPARATOR.length >= subject.length) return { title: subject };
  return { group: subject.slice(0, at), title: subject.slice(at + GROUP_SEPARATOR.length) };
}

const MAX_ITEMS = 100;
const MAX_ID = 64;
const MAX_TEXT = 200;
const ITEM_STATUS: ReadonlyMap<string, TaskState | 'deleted'> = new Map<string, TaskState | 'deleted'>([
  ...TASK_STATES.map((state): [string, TaskState] => [state, state]),
  ['deleted', 'deleted'],
  ['in_progress', 'running'],
  ['completed', 'done'],
]);

function parseTaskItem(value: unknown): TaskItem | null {
  if (!isRecord(value)) return null;
  const id = str(value, 'id');
  if (id === undefined || id.length < 1 || id.length > MAX_ID) return null;
  const text = (record: JsonRecord, key: string): string | undefined | null => {
    if (record[key] === undefined) return undefined;
    const found = str(record, key);
    return found === undefined ? null : found.slice(0, MAX_TEXT);
  };
  const title = text(value, 'title');
  const group = text(value, 'group');
  const note = text(value, 'note');
  if (title === null || group === null || note === null) return null;
  const word = value['status'];
  const status = typeof word === 'string' ? ITEM_STATUS.get(word) : undefined;
  if (word !== undefined && status === undefined) return null;
  return {
    id,
    ...(title === undefined ? {} : { title }),
    ...(group === undefined ? {} : { group }),
    ...(status === undefined ? {} : { status }),
    ...(note === undefined ? {} : { note }),
  };
}

/** Task items from a script's JSON: 1 to 100 valid items, or null. */
export function parseTaskItems(json: unknown): readonly TaskItem[] | null {
  if (!Array.isArray(json) || json.length < 1 || json.length > MAX_ITEMS) return null;
  const items: TaskItem[] = [];
  for (const value of json) {
    const item = parseTaskItem(value);
    if (item === null) return null;
    items.push(item);
  }
  return items;
}

export type TaskChange =
  | { readonly kind: 'native'; readonly id: string; readonly status: NativeStatus | 'deleted'; readonly subject?: string }
  | { readonly kind: 'todos'; readonly todos: readonly { readonly content: string; readonly status: NativeStatus }[] }
  | { readonly kind: 'report'; readonly id: string; readonly state: TaskState; readonly note?: string }
  | { readonly kind: 'items'; readonly items: readonly TaskItem[] };

const NATIVE_STATE: Readonly<Record<NativeStatus, TaskState>> = { pending: 'pending', in_progress: 'running', completed: 'done' };
/** `done` and `skipped` end a task for good: they count as finished (`FINISHED_STATES`, the rule of every surface). */
export const isFinished = (state: TaskState): boolean => FINISHED_STATES.some((s) => s === state);

/** The task states that wait for you while the session has an open question or ask: blocked only. */
export const WAITING_TASK_STATES = ['blocked'] as const satisfies readonly TaskState[];

/**
 * A task waits for you when its session has an open question or ask (`sessionWaiting`) and the task is blocked.
 * A running, review or fixing task does not, and a blocked task of a session with nothing open does not (Ruling 27).
 * One rule for every surface: the band, the pane, the page and the sidebar mark such a task with `GLYPH.waitMark`.
 */
export const taskWaits = (state: TaskState, sessionWaiting: boolean): boolean => sessionWaiting && WAITING_TASK_STATES.some((s) => s === state);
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

/** `<group> · <title>`. A part the item leaves out comes from the row's current subject. */
function itemSubject(item: TaskItem, row: SessionTask | undefined): string | undefined {
  const before = row?.subject === undefined ? undefined : splitSubject(row.subject);
  const title = item.title ?? before?.title;
  const group = item.group ?? before?.group;
  if (title === undefined) return undefined;
  return group === undefined ? title : `${group}${GROUP_SEPARATOR}${title}`;
}

function applyItem(list: readonly SessionTask[], item: TaskItem, now: number): SessionTask[] {
  if (item.status === 'deleted') return list.filter((row) => row.id !== item.id);
  const { status, note } = item;
  return upsert(list, item.id, (row) => {
    const subject = itemSubject(item, row);
    if (row === undefined) return newRow(item.id, subject, status ?? 'pending', now, note);
    return moveTo(subject === undefined ? row : { ...row, subject }, status ?? row.state, now, note);
  });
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
    case 'items':
      return change.items.reduce<SessionTask[]>((rows, item) => applyItem(rows, item, now), [...list]);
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

/** A task group whose last row left the list: its name and counts just before it left. */
export interface PastGroup {
  readonly name: string;
  readonly done: number;
  readonly total: number;
}

/** How many finished things a session keeps in memory: past task groups, and finished shell jobs. */
export const MAX_PAST = 20;

function groupCounts(list: readonly SessionTask[]): Map<string, { done: number; total: number }> {
  const groups = new Map<string, { done: number; total: number }>();
  for (const row of list) {
    const name = splitSubject(row.subject ?? '').group;
    if (name === undefined) continue;
    const counts = groups.get(name) ?? { done: 0, total: 0 };
    groups.set(name, { done: counts.done + (isFinished(row.state) ? 1 : 0), total: counts.total + 1 });
  }
  return groups;
}

/**
 * `past` with every group of `before` that has no row in `after` appended, with its counts from `before`.
 * A row deleted or moved to another group leaves its group. A group that leaves again replaces its older record.
 * Rows with no group are not a group. Oldest first, at most 20. Returns `past` itself when no group left.
 */
export function keepPastGroups(before: readonly SessionTask[], after: readonly SessionTask[], past: readonly PastGroup[] | undefined): readonly PastGroup[] | undefined {
  const still = groupCounts(after);
  const left = [...groupCounts(before)].filter(([name]) => !still.has(name)).map(([name, counts]): PastGroup => ({ name, ...counts }));
  if (left.length === 0) return past;
  const names = new Set(left.map((group) => group.name));
  return [...(past ?? []).filter((group) => !names.has(group.name)), ...left].slice(-MAX_PAST);
}

export function taskCounts(list: readonly SessionTask[]): { done: number; total: number } {
  return { done: list.filter((row) => isFinished(row.state)).length, total: list.length };
}

/** Marks `minute` as worked on every row that is running or fixing. */
export function markTaskWork(list: readonly SessionTask[], minute: number): SessionTask[] {
  return list.map((row) => (row.state === 'running' || row.state === 'fixing' ? { ...row, work: addMinute(row.work ?? [], minute) } : row));
}
