import { describe, expect, test } from 'vitest';
import { parseAgent, parseSnapshotAgent } from './parse-agent.js';

const base = {
  id: 's1', sessionId: 's1', name: 'api', kind: 'session', startedAt: 1, lastStepAt: 2,
  repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' }, recentSteps: [],
};
const row = { id: '1', state: 'done', since: 5, reviewRounds: 0 };

describe('parseAgent session facts', () => {
  test('an object without taskList, timeline or commits parses as before', () => {
    const a = parseAgent(base);
    expect(a).not.toBeNull();
    expect(a).not.toHaveProperty('taskList');
    expect(a).not.toHaveProperty('timeline');
    expect(a).not.toHaveProperty('commits');
  });
  test('keeps a valid taskList, timeline and commits', () => {
    const a = parseAgent({ ...base, taskList: [{ ...row, subject: 'Write', note: 'n', doneAt: 6, blockedReason: 'r' }], timeline: { working: [[1, 3]], waiting: [[2, 2]] }, commits: 4 });
    expect(a?.taskList).toEqual([{ ...row, subject: 'Write', note: 'n', doneAt: 6, blockedReason: 'r' }]);
    expect(a?.timeline).toEqual({ working: [[1, 3]], waiting: [[2, 2]] });
    expect(a?.commits).toBe(4);
  });
  test('drops a malformed task row and keeps the rest', () => {
    const a = parseAgent({ ...base, taskList: [row, { id: '2', state: 'weird', since: 1, reviewRounds: 0 }, { id: 3 }, 'x', { ...row, id: '4' }] });
    expect(a?.taskList?.map((t) => t.id)).toEqual(['1', '4']);
  });
  test('drops a malformed run and keeps the rest', () => {
    const a = parseAgent({ ...base, timeline: { working: [[1, 3], [4], ['a', 'b'], [5, 2], [6, 6, 6]], waiting: 'x' } });
    expect(a?.timeline).toEqual({ working: [[1, 3]], waiting: [] });
  });
  test('ignores a timeline that is not an object and a bad commits value', () => {
    const a = parseAgent({ ...base, timeline: 5, commits: -1 });
    expect(a).not.toHaveProperty('timeline');
    expect(a).not.toHaveProperty('commits');
  });
  test('reads detail and task work; old data without them still parses', () => {
    const detail = [{ minute: 5, kinds: { editing: 2, bogus: 1, reading: 0 }, agents: 1 }, { minute: 3, kinds: {}, agents: 0 }, { minute: 'x' }, 'y'];
    const a = parseAgent({ ...base, timeline: { working: [], waiting: [], detail }, taskList: [{ ...row, work: [[1, 2], [3]] }] });
    expect(a?.timeline?.detail).toEqual([{ minute: 3, kinds: {}, agents: 0 }, { minute: 5, kinds: { editing: 2 }, agents: 1 }]);
    expect(a?.taskList?.[0]?.work).toEqual([[1, 2]]);
    const timed = parseAgent({ ...base, taskList: [{ ...row, state: 'skipped', startedAt: 3, endedAt: 9 }] });
    expect(timed?.taskList?.[0]).toMatchObject({ state: 'skipped', startedAt: 3, endedAt: 9 });
    const hist = parseAgent({ ...base, taskList: [{ ...row, states: [[3, 'running'], [5, 'bogus'], [7], [9, 'review']] }] });
    expect(hist?.taskList?.[0]?.states).toEqual([[3, 'running'], [9, 'review']]);
    const old = parseAgent({ ...base, timeline: { working: [[1, 1]], waiting: [] }, taskList: [row] });
    expect(old?.taskList?.[0]).not.toHaveProperty('startedAt');
    expect(old?.timeline).not.toHaveProperty('detail');
    expect(old?.taskList?.[0]).not.toHaveProperty('work');
    expect(old?.taskList?.[0]).not.toHaveProperty('states');
  });
});

describe('parseAgent optional fields', () => {
  test('reads old saved data that still has pageRequestedAt and drops the field', () => {
    const a = parseAgent({ ...base, pageRequestedAt: 7 });
    expect(a).not.toBeNull();
    expect(a).not.toHaveProperty('pageRequestedAt');
  });
  test('keeps a finite closedAt and drops a bad one', () => {
    expect(parseAgent({ ...base, closedAt: 9 })?.closedAt).toBe(9);
    expect(parseAgent({ ...base, closedAt: 'x' })).not.toHaveProperty('closedAt');
  });
});

describe('parseSnapshotAgent', () => {
  const sub = { ...base, id: 'a1', kind: 'subagent', name: 'Explore' };
  const job = { toolUseId: 'u1', jobId: 'j1', label: 'make lint', link: { taskId: '1', by: 'tag' }, startedAt: 3, endedAt: 4, state: 'failed', exitCode: 2 };
  test('a subagent with a link and a description keeps them', () => {
    const a = parseSnapshotAgent({ ...sub, description: 'Look around', link: { taskId: '1', by: 'guess' } });
    expect(a?.description).toBe('Look around');
    expect(a?.link).toEqual({ taskId: '1', by: 'guess' });
  });
  test('a session keeps its shell jobs', () => {
    expect(parseSnapshotAgent({ ...base, shellJobs: [job, { toolUseId: 'u2', label: 'tsc', startedAt: 5, state: 'running' }] })?.shellJobs).toEqual([
      job,
      { toolUseId: 'u2', label: 'tsc', startedAt: 5, state: 'running' },
    ]);
  });
  test('a wrong-shaped link, description or shell job is dropped and the agent still parses', () => {
    const a = parseSnapshotAgent({ ...sub, description: 7, link: { taskId: '1', by: 'hunch' } });
    expect(a).not.toBeNull();
    expect(a).not.toHaveProperty('description');
    expect(a).not.toHaveProperty('link');
    expect(parseSnapshotAgent({ ...sub, link: 'x' })).not.toHaveProperty('link');
    const s = parseSnapshotAgent({ ...base, shellJobs: [job, { ...job, state: 'lost' }, { ...job, label: 1 }, 'x', { ...job, toolUseId: 'u3', link: { taskId: 2, by: 'tag' } }] });
    // A job with a wrong field is dropped; a job whose link alone is wrong keeps the rest, without the link.
    expect(s?.shellJobs).toEqual([job, { toolUseId: 'u3', jobId: 'j1', label: 'make lint', startedAt: 3, endedAt: 4, state: 'failed', exitCode: 2 }]);
    expect(parseSnapshotAgent({ ...base, shellJobs: 'x' })).not.toHaveProperty('shellJobs');
  });
  test('a value parseAgent refuses is still null', () => {
    expect(parseSnapshotAgent({ ...base, id: undefined })).toBeNull();
    expect(parseSnapshotAgent('x')).toBeNull();
  });
  test('parseAgent still leaves the three fields out', () => {
    const a = parseAgent({ ...sub, description: 'Look', link: { taskId: '1', by: 'guess' }, shellJobs: [job] });
    expect(a).not.toHaveProperty('description');
    expect(a).not.toHaveProperty('link');
    expect(a).not.toHaveProperty('shellJobs');
  });
});
