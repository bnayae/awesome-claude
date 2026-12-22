import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { parseTranscriptLine, readNewLines } from './transcript.js';

const notification = (fields: { readonly taskId: string; readonly toolUseId: string; readonly status: string; readonly summary: string }): string =>
  `<task-notification>\n<task-id>${fields.taskId}</task-id>\n<tool-use-id>${fields.toolUseId}</tool-use-id>\n<status>${fields.status}</status>\n<summary>${fields.summary}</summary>\n</task-notification>`;
const enqueue = (content: string): string => JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content });

describe('parseTranscriptLine', () => {
  test('reads a job id from a Bash result line', () => {
    const line = JSON.stringify({ type: 'user', toolUseResult: { backgroundTaskId: 'bixe891zl' }, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1' }] } });
    expect(parseTranscriptLine(line)).toEqual([{ kind: 'job-id', toolUseId: 'toolu_1', jobId: 'bixe891zl' }]);
  });

  test('reads an end with its exit code', () => {
    const content = '<task-notification>\n<task-id>j1</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<status>completed</status>\n<summary>Background command "Verify" completed (exit code 2)</summary>\n</task-notification>';
    expect(parseTranscriptLine(JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content }))).toEqual([{ kind: 'job-end', jobId: 'j1', state: 'failed', exitCode: 2 }]);
  });

  test('completed with exit code 0 or none is done; killed is failed; stopped is stopped', () => {
    expect(parseTranscriptLine(enqueue(notification({ taskId: 'j1', toolUseId: 't1', status: 'completed', summary: 'Background command "X" completed (exit code 0)' })))).toEqual([{ kind: 'job-end', jobId: 'j1', state: 'done', exitCode: 0 }]);
    expect(parseTranscriptLine(enqueue(notification({ taskId: 'j1', toolUseId: 't1', status: 'completed', summary: 'Background command "X" completed' })))).toEqual([{ kind: 'job-end', jobId: 'j1', state: 'done' }]);
    expect(parseTranscriptLine(enqueue(notification({ taskId: 'j1', toolUseId: 't1', status: 'killed', summary: "Background shell command didn't finish before the previous session ended" })))).toEqual([{ kind: 'job-end', jobId: 'j1', state: 'failed' }]);
    expect(parseTranscriptLine(enqueue(notification({ taskId: 'j1', toolUseId: 't1', status: 'stopped', summary: 'Background command "X" was stopped' })))).toEqual([{ kind: 'job-end', jobId: 'j1', state: 'stopped' }]);
  });

  test('an agent summary gives agent-end with the tool use id, never job-end', () => {
    expect(parseTranscriptLine(enqueue(notification({ taskId: 'a1', toolUseId: 'toolu_9', status: 'completed', summary: 'Agent "Review" finished' })))).toEqual([{ kind: 'agent-end', toolUseId: 'toolu_9', agentId: 'a1' }]);
    expect(parseTranscriptLine(enqueue(notification({ taskId: 'a1', toolUseId: 'toolu_9', status: 'killed', summary: 'Background agent "Review" didn\'t finish before the previous session ended' })))).toEqual([{ kind: 'agent-end', toolUseId: 'toolu_9', agentId: 'a1' }]);
  });

  test('a failed status is failed, with the exit code of "failed with exit code N"', () => {
    expect(parseTranscriptLine(enqueue(notification({ taskId: 'j1', toolUseId: 't1', status: 'failed', summary: 'Background command "X" failed with exit code 143' })))).toEqual([{ kind: 'job-end', jobId: 'j1', state: 'failed', exitCode: 143 }]);
    expect(parseTranscriptLine(enqueue(notification({ taskId: 'a1', toolUseId: 'toolu_9', status: 'failed', summary: 'Agent "Review" failed: API error' })))).toEqual([{ kind: 'agent-end', toolUseId: 'toolu_9', agentId: 'a1' }]);
  });

  test('an agent end with no tool use id (a resumed session) keeps the agent id', () => {
    const body = '<task-notification>\n<task-id>a1</task-id>\n<status>stopped</status>\n<summary>Background agent "Review" didn\'t finish before the previous session ended</summary>\n</task-notification>';
    expect(parseTranscriptLine(enqueue(body))).toEqual([{ kind: 'agent-end', agentId: 'a1' }]);
  });

  test('exit code is read only from "(exit code N)" or "failed with exit code N", not from the command name', () => {
    expect(parseTranscriptLine(enqueue(notification({ taskId: 'j1', toolUseId: 't1', status: 'completed', summary: 'Background command "check exit code 3" completed (exit code 0)' })))).toEqual([{ kind: 'job-end', jobId: 'j1', state: 'done', exitCode: 0 }]);
  });

  test('an unknown status is ignored', () => {
    expect(parseTranscriptLine(enqueue(notification({ taskId: 'j1', toolUseId: 't1', status: 'paused', summary: 'Background command "X" paused' })))).toEqual([]);
  });

  test('ignores broken JSON and other lines', () => {
    expect(parseTranscriptLine('{"type":"us')).toEqual([]);
    expect(parseTranscriptLine(JSON.stringify({ type: 'assistant' }))).toEqual([]);
    expect(parseTranscriptLine(JSON.stringify({ type: 'user', message: { content: 'hi' } }))).toEqual([]);
    expect(parseTranscriptLine(JSON.stringify({ type: 'queue-operation', operation: 'dequeue', content: notification({ taskId: 'j1', toolUseId: 't1', status: 'completed', summary: 'x' }) }))).toEqual([]);
  });
});

describe('readNewLines', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(import.meta.dirname, '../.test-tmp-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('keeps a cut last line for the next read', async () => {
    const file = path.join(dir, 't.jsonl');
    writeFileSync(file, 'a\n{"x":');
    const first = await readNewLines(file, { offset: 0, rest: '' });
    if (first instanceof Error) throw first;
    expect(first.lines).toEqual(['a']);
    expect(first.rest).toBe('{"x":');
    appendFileSync(file, '1}\n');
    const second = await readNewLines(file, first);
    if (second instanceof Error) throw second;
    expect(second.lines).toEqual(['{"x":1}']);
    expect(second.rest).toBe('');
  });

  test('a character cut in the middle is read whole next time', async () => {
    const file = path.join(dir, 't.jsonl');
    const bytes = Buffer.from('é\n');
    writeFileSync(file, bytes.subarray(0, 1));
    const first = await readNewLines(file, { offset: 0, rest: '' });
    if (first instanceof Error) throw first;
    expect(first.lines).toEqual([]);
    appendFileSync(file, bytes.subarray(1));
    const second = await readNewLines(file, first);
    if (second instanceof Error) throw second;
    expect(second.lines).toEqual(['é']);
  });

  test('a shorter file is read again from the start', async () => {
    const file = path.join(dir, 't.jsonl');
    writeFileSync(file, 'one\ntwo\n');
    const first = await readNewLines(file, { offset: 0, rest: '' });
    if (first instanceof Error) throw first;
    writeFileSync(file, 'x\n');
    const second = await readNewLines(file, first);
    if (second instanceof Error) throw second;
    expect(second.lines).toEqual(['x']);
  });

  test('a directory gives an Error', async () => {
    const sub = path.join(dir, 'sub');
    mkdirSync(sub);
    expect(await readNewLines(sub, { offset: 0, rest: '' })).toBeInstanceOf(Error);
  });

  test('a file bigger than the cap is read over two calls, no line lost or cut', async () => {
    const file = path.join(dir, 't.jsonl');
    writeFileSync(file, 'alpha\nbravo\ncharlie\n');
    const first = await readNewLines(file, { offset: 0, rest: '' }, 10);
    if (first instanceof Error) throw first;
    expect(first.lines).toEqual(['alpha']);
    expect(first.offset).toBe(10);
    const second = await readNewLines(file, first, 10);
    if (second instanceof Error) throw second;
    expect(second.lines).toEqual(['bravo', 'charlie']);
    expect(second.offset).toBe(20);
    expect(second.rest).toBe('');
  });

  test('a missing file gives an Error, not a throw', async () => {
    expect(await readNewLines('/no/such/file.jsonl', { offset: 0, rest: '' })).toBeInstanceOf(Error);
  });
});
