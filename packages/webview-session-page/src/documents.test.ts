import { ANSWER_MAX, type AskSpec, type SessionTask } from '@herd/model';
import { describe, expect, test } from 'vitest';
import { answerFor, askDoc, metaDoc, taskDocs } from './documents.js';
import { agent, NOW, page } from './fixtures.js';

const SINCE = Date.UTC(2026, 11, 16, 9, 30);

function task(id: string, over: Partial<SessionTask> = {}): SessionTask {
  return { id, state: 'pending', since: SINCE, reviewRounds: 0, ...over };
}

const choice: AskSpec = { kind: 'choice', question: 'Which DB?', detail: 'Pick one', options: ['A', 'B'] };
const approval: AskSpec = { kind: 'approval', question: 'Ship it?', link: 'https://example.com/pr/1' };
const text: AskSpec = { kind: 'text', question: 'Name?' };
const ask = (spec: AskSpec) => ({ id: 'k1', spec, openedAt: NOW });

describe('taskDocs', () => {
  test('maps each task in list order', () => {
    const session = agent({
      taskList: [
        task('1', { subject: 'Setup · Install deps', state: 'running', note: 'npm ci' }),
        task('2', { state: 'failed' }),
      ],
    });
    expect(taskDocs(session)).toEqual([
      { id: '1', title: 'Install deps', group: 'Setup', status: 'running', note: 'npm ci', order: 0, updatedAt: '2026-12-16T09:30:00.000Z' },
      { id: '2', title: 'Task 2', group: 'Tasks', status: 'failed', note: '', order: 1, updatedAt: '2026-12-16T09:30:00.000Z' },
    ]);
  });

  test('a subject with no group goes under Tasks', () => {
    expect(taskDocs(agent({ taskList: [task('3', { subject: 'Write docs' })] }))[0]).toMatchObject({ title: 'Write docs', group: 'Tasks' });
  });

  test('keeps markup in a title as plain text', () => {
    const title = '<img src=x onerror=alert(1)>';
    expect(taskDocs(agent({ taskList: [task('1', { subject: title })] }))[0]?.title).toBe(title);
  });

  test('no session or no task list gives no tasks', () => {
    expect(taskDocs(null)).toEqual([]);
    expect(taskDocs(agent())).toEqual([]);
  });
});

describe('askDoc', () => {
  test('no ask and no question: closed', () => {
    expect(askDoc(page())).toEqual({ open: false });
    expect(askDoc(page({ session: null }))).toEqual({ open: false });
  });

  test('a choice ask: options, no reply box', () => {
    expect(askDoc(page({ ask: ask(choice) }))).toEqual({ open: true, question: 'Which DB?', detail: 'Pick one', options: [{ label: 'A' }, { label: 'B' }], reply: false });
  });

  test('an approval ask: Approve and Reject, a reason box, the link', () => {
    expect(askDoc(page({ ask: ask(approval) }))).toEqual({
      open: true, question: 'Ship it?', options: [{ label: 'Approve' }, { label: 'Reject' }], replyLabel: 'Or reject with a reason', link: 'https://example.com/pr/1',
    });
  });

  test('an approval ask with no link has none', () => {
    expect(askDoc(page({ ask: ask({ kind: 'approval', question: 'Ship it?' }) }))).not.toHaveProperty('link');
  });

  test('a text ask: no options', () => {
    expect(askDoc(page({ ask: ask(text) }))).toEqual({ open: true, question: 'Name?' });
  });

  test('a waiting question with no ask: read-only, answered in the chat', () => {
    expect(askDoc(page({ session: agent({ question: 'Allow Bash?' }) }))).toEqual({ open: true, question: 'Allow Bash?', answerOn: 'chat' });
  });

  test('an open ask wins over the waiting question', () => {
    expect(askDoc(page({ session: agent({ question: 'Allow Bash?' }), ask: ask(text) }))).toEqual({ open: true, question: 'Name?' });
  });
});

describe('metaDoc', () => {
  test('title is the session name; subtitle is repo, place and state', () => {
    expect(metaDoc(page())).toEqual({ title: 'Fix login', subtitle: 'api · main · Running' });
  });

  test('the state label follows deriveState', () => {
    expect(metaDoc(page({ session: agent({ question: 'Allow?' }) })).subtitle).toBe('api · main · Needs you');
    expect(metaDoc(page({ session: agent({ endedAt: NOW }), live: true })).subtitle).toBe('api · main · Idle · waiting for your prompt');
    expect(metaDoc(page({ session: agent({ endedAt: NOW }), live: false })).subtitle).toBe('api · main · Shipped');
  });

  test('summary is the session task; none when empty', () => {
    expect(metaDoc(page({ session: agent({ task: 'Fix the login flow.' }) }))).toEqual({ title: 'Fix login', subtitle: 'api · main · Running', summary: 'Fix the login flow.' });
    expect(metaDoc(page({ session: agent({ task: '' }) }))).not.toHaveProperty('summary');
  });

  test('no session: no title, a subtitle that says so', () => {
    expect(metaDoc(page({ session: null }))).toEqual({ title: '', subtitle: 'This session is no longer tracked.' });
  });

  test('the same session at a later nowMs gives the same document', () => {
    expect(metaDoc(page({ nowMs: NOW + 5_000 }))).toEqual(metaDoc(page()));
  });
});

describe('answerFor', () => {
  test('choice: one of the options', () => {
    expect(answerFor(choice, 'B')).toEqual({ kind: 'choice', choice: 'B' });
    expect(answerFor(choice, 'C')).toBeNull();
  });

  test('choice: a trimmed label still finds its option', () => {
    expect(answerFor({ kind: 'choice', question: 'Q', options: [' A ', 'B'] }, 'A')).toEqual({ kind: 'choice', choice: ' A ' });
  });

  test('approval: Approve, Reject, or a reason', () => {
    expect(answerFor(approval, 'Approve')).toEqual({ kind: 'approval', decision: 'approve' });
    expect(answerFor(approval, 'Reject')).toEqual({ kind: 'approval', decision: 'reject', reason: '' });
    expect(answerFor(approval, 'too risky')).toEqual({ kind: 'approval', decision: 'reject', reason: 'too risky' });
  });

  test('text: the text', () => {
    expect(answerFor(text, 'Ada')).toEqual({ kind: 'text', text: 'Ada' });
  });

  test('empty or too long text gives null', () => {
    for (const spec of [choice, approval, text]) {
      expect(answerFor(spec, '')).toBeNull();
      expect(answerFor(spec, '   ')).toBeNull();
      expect(answerFor(spec, 'x'.repeat(ANSWER_MAX + 1))).toBeNull();
    }
    expect(answerFor(text, 'x'.repeat(ANSWER_MAX))).toEqual({ kind: 'text', text: 'x'.repeat(ANSWER_MAX) });
  });
});
