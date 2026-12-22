import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { applyTaskChange, type SessionTask } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { rebuildFromTranscript } from './rebuild.js';

const fixture = (name: string): string => path.join(import.meta.dirname, 'fixtures', name);
const at = (sec: number): number => Date.parse(`2026-12-22T10:00:${String(sec).padStart(2, '0')}.000Z`);
const ts = (sec: number): string => new Date(at(sec)).toISOString();
const use = (sec: number, id: string, name: string, input: object, extra: object = {}): string =>
  JSON.stringify({ type: 'assistant', timestamp: ts(sec), ...extra, message: { content: [{ type: 'tool_use', id, name, input }] } });
const result = (sec: number, id: string, value: object, extra: object = {}): string =>
  JSON.stringify({ type: 'user', timestamp: ts(sec), toolUseResult: value, message: { content: [{ type: 'tool_result', tool_use_id: id, ...extra }] } });
const notify = (sec: number, body: { readonly id: string; readonly toolUseId: string; readonly summary: string }): string =>
  JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: ts(sec), content: `<task-notification>\n<task-id>${body.id}</task-id>\n<tool-use-id>${body.toolUseId}</tool-use-id>\n<status>completed</status>\n<summary>${body.summary}</summary>\n</task-notification>` });
const replay = (changes: Awaited<ReturnType<typeof rebuildFromTranscript>>): SessionTask[] => {
  if (changes instanceof Error) throw changes;
  return changes.changes.reduce<SessionTask[]>((list, { at: when, change }) => applyTaskChange(list, change, when), []);
};

test('rebuilds tasks, a guessed shell job and a tagged subagent', async () => {
  const r = await rebuildFromTranscript(fixture('transcript-small.jsonl'));
  if (r instanceof Error) throw r;
  const anyString: unknown = expect.any(String);
  expect(r.jobs).toEqual([expect.objectContaining({ jobId: anyString, state: 'done', exitCode: 0, link: { taskId: '1', by: 'guess' } })]);
  expect(r.subagents).toEqual([expect.objectContaining({ label: 'Review', link: { taskId: '1', by: 'tag' } })]);
});

test('a missing transcript gives an Error', async () => {
  expect(await rebuildFromTranscript('/no/file.jsonl')).toBeInstanceOf(Error);
});

test('the fixture gives times, ids and the task row from the transcript', async () => {
  const r = await rebuildFromTranscript(fixture('transcript-small.jsonl'));
  if (r instanceof Error) throw r;
  expect(r.jobs).toEqual([{ toolUseId: 'toolu_b', jobId: 'bjob1', label: 'Run tests', link: { taskId: '1', by: 'guess' }, startedAt: at(5), endedAt: at(10), state: 'done', exitCode: 0 }]);
  expect(r.subagents).toEqual([{ toolUseId: 'toolu_a', agentId: 'aag1', subagentType: 'general-purpose', label: 'Review', link: { taskId: '1', by: 'tag' }, startedAt: at(7), endedAt: at(20) }]);
  expect(r.changes.map((c) => c.at)).toEqual([at(2), at(4)]);
  expect(replay(r)).toEqual([expect.objectContaining({ id: '1', subject: 'M6 · Docs', state: 'running', startedAt: at(4) })]);
});

describe('transcript edge cases', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(import.meta.dirname, '../.test-tmp-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const rebuild = async (lines: readonly string[]): Promise<Exclude<Awaited<ReturnType<typeof rebuildFromTranscript>>, Error>> => {
    const file = path.join(dir, 't.jsonl');
    writeFileSync(file, `${lines.join('\n')}\n`);
    const r = await rebuildFromTranscript(file);
    if (r instanceof Error) throw r;
    return r;
  };

  test('a tasks.mjs call applies its items; bad JSON is skipped', async () => {
    const tasks = (json: string): string => `node "/p/herd/1.8.1/scripts/tasks.mjs" "s1" '${json}'`;
    const r = await rebuild([
      use(1, 't1', 'Bash', { command: tasks('[{"id":"7","title":"Spike","group":"M2","status":"running"}]') }),
      use(2, 't2', 'Bash', { command: tasks('[{"id":"7",') }),
      use(3, 't3', 'Bash', { command: tasks('[{"id":"7","status":"review","note":"in review"}]') }),
    ]);
    expect(r.changes).toHaveLength(2);
    expect(replay(r)).toEqual([expect.objectContaining({ id: '7', subject: 'M2 · Spike', state: 'review', note: 'in review' })]);
    expect(r.jobs).toEqual([]);
  });

  test("Herd's own background jobs stay hidden", async () => {
    const r = await rebuild([use(1, 't1', 'Bash', { command: `node "/p/herd/1.8.1/scripts/ask.mjs" "s1" '{}'`, run_in_background: true })]);
    expect(r.jobs).toEqual([]);
  });

  test('links at the call time: a job started before any task runs has no link', async () => {
    const r = await rebuild([
      use(1, 'c', 'TaskCreate', { subject: 'Docs' }),
      result(2, 'c', { task: { id: '1', subject: 'Docs' } }),
      use(3, 'b1', 'Bash', { command: 'make a', run_in_background: true }),
      use(4, 'u', 'TaskUpdate', { taskId: '1', status: 'in_progress' }),
      result(5, 'u', { success: true }),
      result(4, 'b1', { backgroundTaskId: 'j1' }),
      use(6, 'b2', 'Bash', { command: 'make b', run_in_background: true }),
      result(7, 'b2', { backgroundTaskId: 'j2' }),
    ]);
    expect(r.jobs.map((job) => [job.label, job.link])).toEqual([['make a', undefined], ['make b', { taskId: '1', by: 'guess' }]]);
    expect(r.jobs.map((job) => job.state)).toEqual(['running', 'running']);
  });

  test('a foreground Agent call ends at its result; a running async one has no end', async () => {
    const r = await rebuild([
      use(1, 'a1', 'Agent', { description: 'Fetch page', subagent_type: 'web-fetch' }),
      result(4, 'a1', { status: 'completed', agentId: 'x1', agentType: 'web-fetch' }),
      use(5, 'a2', 'Agent', { description: '', subagent_type: 'Explore', run_in_background: true }),
      result(6, 'a2', { isAsync: true, status: 'async_launched', agentId: 'x2' }),
    ]);
    expect(r.subagents).toEqual([
      { toolUseId: 'a1', agentId: 'x1', subagentType: 'web-fetch', label: 'Fetch page', startedAt: at(1), endedAt: at(4) },
      { toolUseId: 'a2', agentId: 'x2', subagentType: 'Explore', label: 'Explore', startedAt: at(5) },
    ]);
  });

  test('a call that failed leaves no job or agent; TaskStop stops a job', async () => {
    const r = await rebuild([
      use(1, 'b1', 'Bash', { command: 'make a', run_in_background: true }),
      result(2, 'b1', {}, { is_error: true }),
      use(3, 'a1', 'Agent', { description: 'Review', subagent_type: 'general-purpose' }),
      result(4, 'a1', {}, { is_error: true }),
      use(5, 'b2', 'Bash', { command: 'make b', run_in_background: true }),
      result(6, 'b2', { backgroundTaskId: 'j2' }),
      use(7, 's', 'TaskStop', { task_id: 'j2' }),
    ]);
    expect(r.subagents).toEqual([]);
    expect(r.jobs).toEqual([expect.objectContaining({ toolUseId: 'b2', jobId: 'j2', state: 'stopped', endedAt: at(7) })]);
  });

  test('a failed TaskUpdate changes nothing; a subagent line, broken JSON and other lines are skipped', async () => {
    const r = await rebuild([
      '{"type":"assis',
      use(1, 'c', 'TaskCreate', { subject: 'Docs' }),
      result(2, 'c', { task: { id: '1', subject: 'Docs' } }),
      use(3, 'u', 'TaskUpdate', { taskId: '1', status: 'completed' }),
      result(4, 'u', { success: false }),
      use(5, 'side', 'TaskCreate', { subject: 'Side' }, { isSidechain: true }),
      result(6, 'side', { task: { id: '2', subject: 'Side' } }, {}),
      use(7, 'sb', 'Bash', { command: 'make side', run_in_background: true }, { isSidechain: true }),
      JSON.stringify({ type: 'system', timestamp: ts(8) }),
    ]);
    expect(replay(r)).toEqual([expect.objectContaining({ id: '1', subject: 'Docs', state: 'pending' })]);
    expect(r.jobs).toEqual([]);
  });

  test('a TodoWrite call gives a todos change', async () => {
    const r = await rebuild([
      use(1, 'w', 'TodoWrite', { todos: [{ content: 'Read', status: 'completed' }, { content: 'Write', status: 'in_progress' }] }),
      result(2, 'w', { oldTodos: [], newTodos: [] }),
    ]);
    expect(replay(r).map((row) => [row.subject, row.state])).toEqual([['Read', 'done'], ['Write', 'running']]);
  });

  test('an unreadable file or a folder gives an Error', async () => {
    const file = path.join(dir, 'locked.jsonl');
    writeFileSync(file, 'x\n');
    chmodSync(file, 0o000);
    expect(await rebuildFromTranscript(file)).toBeInstanceOf(Error);
    expect(await rebuildFromTranscript(dir)).toBeInstanceOf(Error);
  });

  test('an agent the previous process left ends by its agent id; a failed command keeps its exit code', async () => {
    const r = await rebuild([
      use(1, 'a1', 'Agent', { description: 'Review', subagent_type: 'general-purpose', run_in_background: true }),
      result(2, 'a1', { isAsync: true, status: 'async_launched', agentId: 'x1' }),
      JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: ts(5), content: '<task-notification>\n<task-id>x1</task-id>\n<status>stopped</status>\n<summary>Background agent "Review" didn\'t finish before the previous session ended</summary>\n</task-notification>' }),
      use(6, 'b1', 'Bash', { command: 'make serve', run_in_background: true }),
      result(7, 'b1', { backgroundTaskId: 'j1' }),
      JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: ts(8), content: '<task-notification>\n<task-id>j1</task-id>\n<tool-use-id>b1</tool-use-id>\n<status>failed</status>\n<summary>Background command "make serve" failed with exit code 143</summary>\n</task-notification>' }),
    ]);
    expect(r.subagents).toEqual([expect.objectContaining({ agentId: 'x1', endedAt: at(5) })]);
    expect(r.jobs).toEqual([expect.objectContaining({ jobId: 'j1', state: 'failed', exitCode: 143, endedAt: at(8) })]);
  });

  test('a job ends with its notification', async () => {
    const r = await rebuild([
      use(1, 'b1', 'Bash', { command: 'make verify', description: '[x] Verify', run_in_background: true }),
      result(2, 'b1', { backgroundTaskId: 'j1' }),
      notify(9, { id: 'j1', toolUseId: 'b1', summary: 'Background command "Verify" completed (exit code 2)' }),
    ]);
    expect(r.jobs).toEqual([{ toolUseId: 'b1', jobId: 'j1', label: '[x] Verify', startedAt: at(1), endedAt: at(9), state: 'failed', exitCode: 2 }]);
  });

  const hook = (sec: number, hookName: string): string =>
    JSON.stringify({ type: 'attachment', timestamp: ts(sec), attachment: { type: 'hook_success', hookName, hookEvent: 'SessionStart', stdout: '' } });

  test('a running job with no job id (its call has no result) is stopped at its start', async () => {
    const r = await rebuild([use(1, 'b1', 'Bash', { command: 'make a', run_in_background: true })]);
    expect(r.jobs).toEqual([{ toolUseId: 'b1', label: 'make a', startedAt: at(1), endedAt: at(1), state: 'stopped' }]);
  });

  test('a running job an earlier Claude process started is stopped at the newest startup or resume', async () => {
    const r = await rebuild([
      hook(0, 'SessionStart:startup'),
      use(1, 'b1', 'Bash', { command: 'make a', run_in_background: true }),
      result(2, 'b1', { backgroundTaskId: 'j1' }),
      hook(5, 'SessionStart:resume'),
      use(6, 'b2', 'Bash', { command: 'make b', run_in_background: true }),
      result(7, 'b2', { backgroundTaskId: 'j2' }),
    ]);
    expect(r.jobs.map((job) => [job.toolUseId, job.state, job.endedAt])).toEqual([['b1', 'stopped', at(5)], ['b2', 'running', undefined]]);
  });

  test('a compact is the same process: its jobs keep running', async () => {
    const r = await rebuild([
      hook(0, 'SessionStart:startup'),
      use(1, 'b1', 'Bash', { command: 'make a', run_in_background: true }),
      result(2, 'b1', { backgroundTaskId: 'j1' }),
      hook(5, 'SessionStart:compact'),
    ]);
    expect(r.jobs.map((job) => job.state)).toEqual(['running']);
  });

  test('a long command label is cut to 200 characters, ending with …', async () => {
    const command = `cat <<'EOF'\n${'word '.repeat(400)}\nEOF`;
    const r = await rebuild([use(1, 'b1', 'Bash', { command, run_in_background: true }), result(2, 'b1', { backgroundTaskId: 'j1' })]);
    const label = r.jobs[0]?.label ?? '';
    expect(label.length).toBeLessThanOrEqual(200);
    expect(label.endsWith('…')).toBe(true);
  });
});
