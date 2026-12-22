import { describe, expect, it, test } from 'vitest';
import type { TaskLink } from './agent-link.js';
import type { Agent, ShellJob } from './agent.js';
import type { SessionTask, TaskState } from './task-list.js';
import { bandTasks, taskPicture } from './task-picture.js';

let clock = 0;
function task(id: string, subject: string | undefined, state: TaskState, over: Partial<SessionTask> = {}): SessionTask {
  clock += 1;
  const working = state === 'running' || state === 'review' || state === 'fixing' || state === 'blocked';
  return { id, ...(subject === undefined ? {} : { subject }), state, since: clock, reviewRounds: 0, ...(working ? { startedAt: clock } : {}), ...over };
}
function job(id: string, state: ShellJob['state'], link?: TaskLink, over: Partial<ShellJob> = {}): ShellJob {
  clock += 1;
  return { toolUseId: `tu-${id}`, jobId: id, label: `job ${id}`, startedAt: clock, state, ...(link === undefined ? {} : { link }), ...(state === 'running' ? {} : { endedAt: clock + 1 }), ...over };
}
function sessionWith(taskList: readonly SessionTask[], shellJobs: readonly ShellJob[], over: Partial<Agent> = {}): Agent {
  return {
    id: 's', kind: 'session', sessionId: 's', name: 'S',
    repo: { name: 'r', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
    startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [], activity: [],
    taskList, shellJobs, ...over,
  };
}
function sub(id: string, over: Partial<Agent> = {}): Agent {
  clock += 1;
  return { ...sessionWith([], []), id: `s/${id}`, kind: 'subagent', name: 'Explore', startedAt: clock, ...over };
}

test('groups tasks into milestones and nests linked agents under their task', () => {
  const p = taskPicture(sessionWith([task('T5', 'M6 · Live verify', 'done'), task('T6', 'M6 · Docs', 'running')], [job('j1', 'running', { taskId: 'T6', by: 'tag' })]), []);
  expect(p.current).toBe('M6');
  expect(p.milestones[0]).toMatchObject({ name: 'M6', done: 1, total: 2 });
  expect(p.milestones[0]?.tasks[1]).toMatchObject({ title: 'Docs', main: true, running: [expect.objectContaining({ kind: 'shell', guessed: false })] });
  expect(p.workingCount).toBe(1);
});

test('a finished group that is not current is an earlier milestone', () => {
  const p = taskPicture(sessionWith([task('a', 'M5 · A', 'done'), task('b', 'M6 · B', 'running')], []), []);
  expect(p.milestones.map((m) => m.name)).toEqual(['M6']);
  expect(p.earlier).toEqual([{ name: 'M5', done: 1, total: 1 }]);
});

test('a guessed link is marked and an unknown task goes to unlinked', () => {
  const p = taskPicture(sessionWith([task('T4', 'M6 · Keys', 'running')], [job('j1', 'running', { taskId: 'T4', by: 'guess' }), job('j2', 'running', { taskId: 'gone', by: 'tag' })]), []);
  expect(p.milestones[0]?.tasks[0]?.running[0]?.guessed).toBe(true);
  expect(p.unlinked.running.map((a) => a.id)).toEqual(['j2']);
});

describe('taskPicture', () => {
  it('puts tasks with no group in a milestone named Tasks', () => {
    const p = taskPicture(sessionWith([task('1', 'Plain', 'running'), task('2', undefined, 'pending')], []), []);
    expect(p.milestones.map((m) => m.name)).toEqual(['Tasks']);
    expect(p.current).toBe('Tasks');
    expect(p.milestones[0]?.tasks.map((t) => t.title)).toEqual(['Plain', '2']);
  });

  it('counts every state of a milestone', () => {
    const p = taskPicture(sessionWith([task('1', 'M · a', 'done'), task('2', 'M · b', 'skipped'), task('3', 'M · c', 'blocked'), task('4', 'M · d', 'pending')], []), []);
    const m = p.milestones[0];
    expect(m).toMatchObject({ done: 2, total: 4 });
    expect(m?.counts).toEqual({ done: 1, skipped: 1, running: 0, review: 0, fixing: 0, blocked: 1, failed: 0, pending: 1 });
  });

  it('current is the group of the newest started working task', () => {
    const p = taskPicture(sessionWith([task('1', 'B · x', 'running', { startedAt: 50 }), task('2', 'A · y', 'review', { startedAt: 10 })], []), []);
    expect(p.current).toBe('B');
    expect(p.milestones.map((m) => m.name)).toEqual(['B', 'A']);
  });

  it('with nothing working, current is the group of the newest since', () => {
    const p = taskPicture(sessionWith([task('1', 'A · x', 'done', { since: 90 }), task('2', 'B · y', 'pending', { since: 10 })], []), []);
    expect(p.current).toBe('A');
    expect(p.milestones.map((m) => m.name)).toEqual(['A', 'B']);
    expect(p.earlier).toEqual([]);
  });

  it('has no current and no milestones with no tasks', () => {
    const p = taskPicture(sessionWith([], []), []);
    expect(p.current).toBeUndefined();
    expect(p.milestones).toEqual([]);
  });

  it('lists kept past groups after the rendered earlier groups', () => {
    const p = taskPicture(sessionWith([task('a', 'M5 · A', 'skipped'), task('b', 'M6 · B', 'running')], [], { pastGroups: [{ name: 'M4', done: 3, total: 4 }] }), []);
    expect(p.earlier).toEqual([{ name: 'M5', done: 1, total: 1 }, { name: 'M4', done: 3, total: 4 }]);
  });

  it('a past group whose name is back in the list is not shown twice', () => {
    const p = taskPicture(sessionWith([task('b', 'M6 · B', 'running')], [], { pastGroups: [{ name: 'M6', done: 1, total: 1 }] }), []);
    expect(p.earlier).toEqual([]);
    expect(p.milestones.map((m) => m.name)).toEqual(['M6']);
  });

  it('main is set only for a working task of a live session', () => {
    const tasks = [task('1', 'M · a', 'running'), task('2', 'M · b', 'fixing'), task('3', 'M · c', 'blocked'), task('4', 'M · d', 'pending')];
    expect(taskPicture(sessionWith(tasks, []), []).milestones[0]?.tasks.map((t) => t.main)).toEqual([true, true, false, false]);
    expect(taskPicture(sessionWith(tasks, [], { endedAt: 999 }), []).milestones[0]?.tasks.map((t) => t.main)).toEqual([false, false, false, false]);
  });

  it('nests subagents by link, splits running from finished, oldest first', () => {
    const tasks = [task('T1', 'M · a', 'running')];
    const late = sub('late', { description: 'Review', link: { taskId: 'T1', by: 'tag' } });
    const early = sub('early', { link: { taskId: 'T1', by: 'tag' }, endedAt: 500 });
    const failed = sub('bad', { description: 'Fix', link: { taskId: 'T1', by: 'guess' }, endedAt: 600, failReason: 'boom' });
    const p = taskPicture(sessionWith(tasks, []), [late, failed, early]);
    const t = p.milestones[0]?.tasks[0];
    expect(t?.running).toEqual([{ id: 's/late', kind: 'agent', label: 'Review', state: 'running', guessed: false, startedAt: late.startedAt }]);
    expect(t?.finished.map((a) => [a.id, a.label, a.state, a.guessed])).toEqual([
      ['s/early', 'Explore', 'done', false],
      ['s/bad', 'Fix', 'failed', true],
    ]);
    expect(t?.finished[0]?.endedAt).toBe(500);
    expect(p.workingCount).toBe(1);
  });

  it('a shell job id is its job id, else its tool use id; a finished job keeps its exit code', () => {
    const tasks = [task('T1', 'M · a', 'running')];
    const link: TaskLink = { taskId: 'T1', by: 'tag' };
    const failed = job('j1', 'failed', link, { exitCode: 2 });
    const { jobId: _jobId, ...noId } = job('x', 'stopped', link);
    const p = taskPicture(sessionWith(tasks, [noId, failed]), []);
    const finished = p.milestones[0]?.tasks[0]?.finished;
    expect(finished?.map((a) => [a.id, a.state, a.exitCode])).toEqual([['j1', 'failed', 2], ['tu-x', 'stopped', undefined]]);
    expect(p.workingCount).toBe(0);
  });

  it('an agent with no link is unlinked; workingCount counts every running agent', () => {
    const p = taskPicture(sessionWith([task('T1', 'M · a', 'running')], [job('j1', 'running'), job('j2', 'done', undefined, { exitCode: 0 })]), [sub('a'), sub('b', { endedAt: 9_999 })]);
    expect(p.unlinked.running.map((a) => a.id)).toEqual(['j1', 's/a']);
    expect(p.unlinked.finished.map((a) => a.id)).toEqual(['j2', 's/b']);
    expect(p.workingCount).toBe(2);
  });

  it('a running agent on a task of a finished group keeps that group a milestone', () => {
    const p = taskPicture(sessionWith([task('a', 'M5 · A', 'done'), task('b', 'M6 · B', 'running')], [job('j1', 'running', { taskId: 'a', by: 'tag' })]), []);
    expect(p.milestones.map((m) => m.name)).toEqual(['M5', 'M6']);
    expect(p.earlier).toEqual([]);
    expect(p.milestones[0]?.tasks[0]?.running.map((a) => a.id)).toEqual(['j1']);
  });
});

describe('bandTasks', () => {
  it('counts the current milestone and lists working and blocked tasks', () => {
    const band = bandTasks([task('T1', 'M5 · a', 'done'), task('T2', 'M6 · b', 'done'), task('T3', 'M6 · c', 'blocked'), task('T4', 'M6 · d', 'fixing')]);
    expect(band).toEqual({ milestone: { name: 'M6', done: 1, total: 3 }, working: [{ id: 'T4', state: 'fixing' }], blocked: ['T3'] });
  });
  it('has no milestone when tasks have no group', () => {
    expect(bandTasks([task('T1', 'plain', 'running')]).milestone).toBeUndefined();
    expect(bandTasks([]).milestone).toBeUndefined();
  });
});
