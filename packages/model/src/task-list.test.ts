import { describe, expect, it } from 'vitest';
import { applyTaskChange, keepPastGroups, parseTaskItems, taskCounts, TASK_STATES, taskWaits, WAITING_TASK_STATES, type SessionTask, type TaskChange, type TaskItem } from './task-list.js';

const native = (id: string, status: 'pending' | 'in_progress' | 'completed' | 'deleted', subject?: string): TaskChange =>
  subject === undefined ? { kind: 'native', id, status } : { kind: 'native', id, status, subject };
const report = (id: string, state: Extract<TaskChange, { kind: 'report' }>['state'], note?: string): TaskChange =>
  note === undefined ? { kind: 'report', id, state } : { kind: 'report', id, state, note };

const run = (changes: readonly [TaskChange, number][]): SessionTask[] =>
  changes.reduce<SessionTask[]>((list, [change, at]) => applyTaskChange(list, change, at), []);

describe('applyTaskChange', () => {
  it('native create then update', () => {
    const list = run([[native('1', 'pending', 'Build'), 10], [native('1', 'in_progress'), 20]]);
    expect(list).toEqual([{ id: '1', subject: 'Build', state: 'running', since: 20, reviewRounds: 0, startedAt: 20, states: [[0, 'running']] }]);
  });

  it('native completed sets done and doneAt', () => {
    const [row] = run([[native('1', 'pending'), 10], [native('1', 'completed'), 30]]);
    expect(row).toMatchObject({ state: 'done', since: 30, doneAt: 30 });
  });

  it('deleted removes the row', () => {
    expect(run([[native('1', 'pending'), 10], [native('2', 'pending'), 11], [native('1', 'deleted'), 12]]).map((r) => r.id)).toEqual(['2']);
  });

  it('todos replace only todo rows', () => {
    const list = run([
      [native('1', 'pending', 'N'), 1],
      [report('7', 'review'), 2],
      [{ kind: 'todos', todos: [{ content: 'a', status: 'pending' }, { content: 'b', status: 'in_progress' }] }, 3],
      [{ kind: 'todos', todos: [{ content: 'c', status: 'completed' }] }, 4],
    ]);
    expect(list.map((r) => [r.id, r.subject, r.state])).toEqual([
      ['1', 'N', 'pending'],
      ['7', 'Task 7', 'review'],
      ['todo-0', 'c', 'done'],
    ]);
  });

  it('report for unknown id creates the row', () => {
    expect(run([[report('7', 'running', 'Wire it'), 5]])).toEqual([
      { id: '7', subject: 'Wire it', state: 'running', since: 5, reviewRounds: 0, note: 'Wire it', startedAt: 5, states: [[0, 'running']] },
    ]);
    expect(run([[report('7', 'running'), 5]])[0]?.subject).toBe('Task 7');
  });

  it('newest wins', () => {
    const [row] = run([[report('1', 'review'), 1], [native('1', 'in_progress'), 2]]);
    expect(row?.state).toBe('running');
  });

  it('counts review rounds', () => {
    const toFixing = run([[report('1', 'review'), 1], [report('1', 'fixing'), 2]]);
    expect(toFixing[0]?.reviewRounds).toBe(1);
    const reopened = run([[native('1', 'completed'), 1], [report('1', 'review'), 2]]);
    expect(reopened[0]).toMatchObject({ reviewRounds: 1, state: 'review' });
    expect(reopened[0]?.doneAt).toBeUndefined();
    const reopenedFixing = run([[report('1', 'done'), 1], [report('1', 'fixing'), 2]]);
    expect(reopenedFixing[0]?.reviewRounds).toBe(1);
    expect(run([[report('1', 'running'), 1], [report('1', 'review'), 2]])[0]?.reviewRounds).toBe(0);
  });

  it('blocked keeps the note as blockedReason and clears it when leaving', () => {
    const blocked = run([[report('1', 'blocked', 'needs key'), 1]]);
    expect(blocked[0]).toMatchObject({ state: 'blocked', blockedReason: 'needs key' });
    const next = applyTaskChange(blocked, report('1', 'running'), 2);
    expect(next[0]?.state).toBe('running');
    expect(next[0]?.blockedReason).toBeUndefined();
  });

  it('shares one id space between native and report', () => {
    const list = run([[native('1', 'pending', 'N'), 1], [report('7', 'running'), 2], [report('1', 'review'), 3]]);
    expect(list.map((r) => [r.id, r.state])).toEqual([['1', 'review'], ['7', 'running']]);
    expect(list[0]?.subject).toBe('N');
  });

  it('same state again keeps since', () => {
    const [row] = run([[native('1', 'in_progress'), 1], [native('1', 'in_progress'), 9]]);
    expect(row?.since).toBe(1);
  });

  it('does not mutate the input list', () => {
    const list = run([[native('1', 'pending'), 1]]);
    applyTaskChange(list, native('1', 'completed'), 2);
    expect(list[0]?.state).toBe('pending');
  });
});

describe('task active time', () => {
  it('startedAt set once on first becoming active', () => {
    const made = run([[native('1', 'pending', 'A'), 10]]);
    expect(made[0]).not.toHaveProperty('startedAt');
    const list = run([[native('1', 'pending', 'A'), 10], [native('1', 'in_progress'), 20], [report('1', 'review'), 30], [report('1', 'running'), 40]]);
    expect(list[0]?.startedAt).toBe(20);
    expect(run([[report('2', 'running'), 5]])[0]?.startedAt).toBe(5);
  });

  it('endedAt set on done, failed and skipped and cleared on reopen', () => {
    for (const state of ['done', 'failed', 'skipped'] as const) {
      const [row] = run([[report('1', 'running'), 10], [report('1', state), 20], [report('1', state), 25]]);
      expect(row).toMatchObject({ state, endedAt: 20 });
    }
    const [reopened] = run([[report('1', 'running'), 10], [report('1', 'done'), 20], [report('1', 'review'), 30]]);
    expect(reopened).not.toHaveProperty('endedAt');
    expect(reopened?.startedAt).toBe(10);
  });

  it('a task that never ran has no startedAt', () => {
    expect(run([[native('1', 'pending'), 1], [native('1', 'completed'), 2]])[0]).not.toHaveProperty('startedAt');
    expect(run([[native('1', 'pending'), 1], [report('1', 'skipped'), 2]])[0]).not.toHaveProperty('startedAt');
    expect(run([[report('1', 'failed'), 2]])[0]).not.toHaveProperty('startedAt');
    expect(run([[native('1', 'pending'), 1], [report('1', 'blocked'), 2], [report('1', 'skipped'), 3]])[0]).toMatchObject({ startedAt: 2, endedAt: 3 });
  });

  it('skipped is stored as skipped, is final and counts as done', () => {
    const [row] = run([[report('1', 'skipped'), 10]]);
    expect(row).toMatchObject({ state: 'skipped', endedAt: 10 });
    expect(row).not.toHaveProperty('startedAt');
    expect(row).not.toHaveProperty('doneAt');
    expect(taskCounts([row ?? { id: 'x', state: 'pending', since: 0, reviewRounds: 0 }]).done).toBe(1);
  });
});

describe('state history', () => {
  it('appends on each change, not on a repeat', () => {
    const at = (min: number): number => min * 60_000;
    const list = run([
      [report('1', 'running'), at(10)], [report('1', 'running'), at(11)], [report('1', 'review'), at(12)],
      [report('1', 'fixing'), at(13)], [report('1', 'review'), at(14)], [report('1', 'done'), at(15)],
    ]);
    expect(list[0]?.states).toEqual([[10, 'running'], [12, 'review'], [13, 'fixing'], [14, 'review'], [15, 'done']]);
  });

  it('a task created pending starts without an entry; a later change adds one', () => {
    const list = run([[native('1', 'pending'), 0], [native('1', 'in_progress'), 120_000]]);
    expect(list[0]?.states).toEqual([[2, 'running']]);
    expect(run([[native('1', 'pending'), 0]])[0]).not.toHaveProperty('states');
  });

  it('is capped at 2000 entries', () => {
    const changes = Array.from({ length: 2100 }, (_, i): [TaskChange, number] => [report('1', i % 2 === 0 ? 'running' : 'review'), i * 60_000]);
    expect(run(changes)[0]?.states).toHaveLength(2000);
  });
});

describe('taskCounts', () => {
  it('counts done of total', () => {
    const states = ['done', 'done', 'running', 'pending', 'review'] as const;
    const list = states.map((state, i): SessionTask => ({ id: String(i), state, since: 0, reviewRounds: 0 }));
    expect(taskCounts(list)).toEqual({ done: 2, total: 5 });
  });
});

const items = (...list: TaskItem[]): TaskChange => ({ kind: 'items', items: list });

describe('applyTaskChange items', () => {
  it('creates a pending row with a group subject', () => {
    const list = applyTaskChange([], items({ id: '1', title: 'Install deps', group: 'Setup' }), 10);
    expect(list).toMatchObject([{ id: '1', subject: 'Setup · Install deps', state: 'pending' }]);
  });
  it('a status alone keeps the subject and starts the task', () => {
    const first = applyTaskChange([], items({ id: '1', title: 'Install deps', group: 'Setup' }), 10);
    const list = applyTaskChange(first, items({ id: '1', status: 'running' }), 20);
    expect(list).toMatchObject([{ subject: 'Setup · Install deps', state: 'running', startedAt: 20 }]);
  });
  it('a title or a group alone keeps the other part', () => {
    const first = applyTaskChange([], items({ id: '1', title: 'Install deps', group: 'Setup' }), 10);
    const retitled = applyTaskChange(first, items({ id: '1', title: 'Install' }), 20);
    expect(retitled[0]?.subject).toBe('Setup · Install');
    expect(applyTaskChange(retitled, items({ id: '1', group: 'Build' }), 30)[0]?.subject).toBe('Build · Install');
  });
  it('a row without a group has the plain title', () => {
    expect(applyTaskChange([], items({ id: '2', title: 'Plain' }), 10)[0]?.subject).toBe('Plain');
  });
  it('blocked sets the note and the blocked reason', () => {
    const first = applyTaskChange([], items({ id: '1', title: 'A' }), 10);
    const list = applyTaskChange(first, items({ id: '1', status: 'blocked', note: 'needs key' }), 20);
    expect(list[0]).toMatchObject({ state: 'blocked', note: 'needs key', blockedReason: 'needs key' });
  });
  it('deleted removes the row; an unknown id changes nothing', () => {
    const first = applyTaskChange([], items({ id: '1', title: 'A' }), 10);
    expect(applyTaskChange(first, items({ id: '1', status: 'deleted' }), 20)).toEqual([]);
    expect(applyTaskChange(first, items({ id: '9', status: 'deleted' }), 20)).toEqual(first);
  });
  it('applies several items in order', () => {
    const list = applyTaskChange([], items({ id: '1', title: 'A' }, { id: '2', title: 'B' }, { id: '1', status: 'done' }), 10);
    expect(list.map((r) => [r.id, r.state])).toEqual([['1', 'done'], ['2', 'pending']]);
  });
});

describe('parseTaskItems', () => {
  it('accepts the item shapes', () => {
    expect(parseTaskItems([{ id: '1', title: 'A', group: 'G', status: 'blocked', note: 'n' }, { id: '2' }])).toEqual([
      { id: '1', title: 'A', group: 'G', status: 'blocked', note: 'n' },
      { id: '2' },
    ]);
    expect(parseTaskItems([{ id: '1', status: 'deleted' }])).toEqual([{ id: '1', status: 'deleted' }]);
  });
  it('maps the native words', () => {
    expect(parseTaskItems([{ id: '1', status: 'in_progress' }])).toEqual([{ id: '1', status: 'running' }]);
    expect(parseTaskItems([{ id: '1', status: 'completed' }])).toEqual([{ id: '1', status: 'done' }]);
  });
  it('rejects bad input', () => {
    expect(parseTaskItems([])).toBeNull();
    expect(parseTaskItems(Array.from({ length: 101 }, (_, i) => ({ id: String(i) })))).toBeNull();
    expect(parseTaskItems([{ id: 'x'.repeat(65) }])).toBeNull();
    expect(parseTaskItems([{ id: '' }])).toBeNull();
    expect(parseTaskItems([{ id: '1', status: 'nope' }])).toBeNull();
    expect(parseTaskItems([{ id: '1', title: 5 }])).toBeNull();
    for (const status of ['constructor', '__proto__', 'toString']) expect(parseTaskItems([{ id: '1', status }])).toBeNull();
    expect(parseTaskItems({ id: '1' })).toBeNull();
  });
  it('cuts long text at 200', () => {
    expect(parseTaskItems([{ id: '1', title: 'x'.repeat(300) }])?.[0]?.title).toHaveLength(200);
  });
});

describe('taskWaits', () => {
  it('only a blocked task waits while the session has an open question or ask: running, review and fixing do not', () => {
    expect(TASK_STATES.filter((s) => taskWaits(s, true))).toEqual(['blocked']);
    expect(WAITING_TASK_STATES).toEqual(['blocked']);
  });

  it('nothing waits while the session has nothing open: a blocked task too (Ruling 27)', () => {
    expect(TASK_STATES.filter((s) => taskWaits(s, false))).toEqual([]);
  });
});

describe('keepPastGroups', () => {
  const m5 = applyTaskChange([], items({ id: 'a', title: 'A', group: 'M5', status: 'done' }, { id: 'b', title: 'B', group: 'M5', status: 'done' }, { id: 'c', title: 'C', group: 'M6' }), 10);

  it('deleting the last task of a group keeps it as a past group', () => {
    const once = applyTaskChange(m5, items({ id: 'a', status: 'deleted' }), 20);
    expect(keepPastGroups(m5, once, undefined)).toBeUndefined();
    const after = applyTaskChange(once, items({ id: 'b', status: 'deleted' }), 30);
    expect(keepPastGroups(once, after, undefined)).toEqual([{ name: 'M5', done: 1, total: 1 }]);
    const both = applyTaskChange(m5, items({ id: 'a', status: 'deleted' }, { id: 'b', status: 'deleted' }), 20);
    expect(keepPastGroups(m5, both, undefined)).toEqual([{ name: 'M5', done: 2, total: 2 }]);
  });

  it('a group whose rows move to another group is kept', () => {
    const moved = applyTaskChange(m5, items({ id: 'a', group: 'M6' }, { id: 'b', group: 'M6' }), 20);
    expect(keepPastGroups(m5, moved, [{ name: 'M4', done: 1, total: 1 }])).toEqual([{ name: 'M4', done: 1, total: 1 }, { name: 'M5', done: 2, total: 2 }]);
  });

  it('a TodoWrite rewrite that drops a group keeps it', () => {
    const before = applyTaskChange([], { kind: 'todos', todos: [{ content: 'M1 · a', status: 'completed' }] }, 10);
    const after = applyTaskChange(before, { kind: 'todos', todos: [{ content: 'M2 · b', status: 'pending' }] }, 20);
    expect(keepPastGroups(before, after, undefined)).toEqual([{ name: 'M1', done: 1, total: 1 }]);
  });

  it('keeps the past unchanged when no group leaves, and ignores rows with no group', () => {
    const past = [{ name: 'M4', done: 1, total: 1 }];
    const plain = applyTaskChange([], items({ id: 'p', title: 'Plain' }), 10);
    expect(keepPastGroups(plain, [], past)).toBe(past);
    expect(keepPastGroups(m5, applyTaskChange(m5, items({ id: 'c', status: 'running' }), 20), past)).toBe(past);
  });

  it('a group that leaves again replaces its older record, and the record is capped at 20', () => {
    const past = Array.from({ length: 20 }, (_, i) => ({ name: `G${String(i)}`, done: 0, total: 1 }));
    const gone = applyTaskChange(m5, items({ id: 'a', status: 'deleted' }, { id: 'b', status: 'deleted' }), 20);
    const kept = keepPastGroups(m5, gone, [{ name: 'M5', done: 0, total: 9 }, ...past]);
    expect(kept).toHaveLength(20);
    expect(kept?.at(-1)).toEqual({ name: 'M5', done: 2, total: 2 });
    expect(kept?.filter((g) => g.name === 'M5')).toHaveLength(1);
    expect(kept?.[0]?.name).toBe('G1');
  });
});
