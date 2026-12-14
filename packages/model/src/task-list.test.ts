import { describe, expect, it } from 'vitest';
import { applyTaskChange, taskCounts, type SessionTask, type TaskChange } from './task-list.js';

const native = (id: string, status: 'pending' | 'in_progress' | 'completed' | 'deleted', subject?: string): TaskChange =>
  subject === undefined ? { kind: 'native', id, status } : { kind: 'native', id, status, subject };
const report = (id: string, state: Extract<TaskChange, { kind: 'report' }>['state'], note?: string): TaskChange =>
  note === undefined ? { kind: 'report', id, state } : { kind: 'report', id, state, note };

const run = (changes: readonly [TaskChange, number][]): SessionTask[] =>
  changes.reduce<SessionTask[]>((list, [change, at]) => applyTaskChange(list, change, at), []);

describe('applyTaskChange', () => {
  it('native create then update', () => {
    const list = run([[native('1', 'pending', 'Build'), 10], [native('1', 'in_progress'), 20]]);
    expect(list).toEqual([{ id: '1', subject: 'Build', state: 'running', since: 20, reviewRounds: 0 }]);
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
      { id: '7', subject: 'Wire it', state: 'running', since: 5, reviewRounds: 0, note: 'Wire it' },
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

  it('skipped counts as done', () => {
    expect(run([[report('1', 'skipped'), 1]])[0]).toMatchObject({ state: 'done', doneAt: 1 });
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

describe('taskCounts', () => {
  it('counts done of total', () => {
    const states = ['done', 'done', 'running', 'pending', 'review'] as const;
    const list = states.map((state, i): SessionTask => ({ id: String(i), state, since: 0, reviewRounds: 0 }));
    expect(taskCounts(list)).toEqual({ done: 2, total: 5 });
  });
});
