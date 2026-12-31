import { ANSWER_MAX, CHART, undoText, type Agent, type AskSpec, type AutoContinue, type MinuteDetail, type SessionTask, type ShellJob, type TaskLink, type TurnQuestion, type UntrustedRuleFile } from '@herd/model';
import { describe, expect, test } from 'vitest';
import { agentDocs, answerFor, askDoc, autoContinuesDoc, autoUntrustedDoc, metaDoc, taskDocs, autoWaitDoc } from './documents.js';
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
    expect(taskDocs(session, NOW, false, false)).toEqual([
      { id: '1', title: 'Install deps', group: 'Setup', status: 'running', note: 'npm ci', order: 0, updatedAt: '2026-12-16T09:30:00.000Z' },
      { id: '2', title: 'Task 2', group: 'Tasks', status: 'failed', note: '', order: 1, updatedAt: '2026-12-16T09:30:00.000Z' },
    ]);
  });

  test('a subject with no group goes under Tasks', () => {
    expect(taskDocs(agent({ taskList: [task('3', { subject: 'Write docs' })] }), NOW, false, false)[0]).toMatchObject({ title: 'Write docs', group: 'Tasks' });
  });

  test('keeps markup in a title as plain text', () => {
    const title = '<img src=x onerror=alert(1)>';
    expect(taskDocs(agent({ taskList: [task('1', { subject: title })] }), NOW, false, false)[0]?.title).toBe(title);
  });

  test('no session or no task list gives no tasks', () => {
    expect(taskDocs(null, NOW, false, false)).toEqual([]);
    expect(taskDocs(agent(), NOW, false, false)).toEqual([]);
  });

  test('while the session waits, only a blocked task waits for you: running, review and fixing do not', () => {
    const states = ['done', 'skipped', 'running', 'review', 'fixing', 'blocked', 'failed', 'pending'] as const;
    const session = agent({ taskList: states.map((state, i) => task(String(i + 1), { state })) });
    expect(taskDocs(session, NOW, false, true).map((d) => d.waiting)).toEqual([undefined, undefined, undefined, undefined, undefined, true, undefined, undefined]);
  });

  test('a session with nothing open has no waiting task: a blocked task waits for no one (Ruling 27)', () => {
    const docs = taskDocs(agent({ taskList: (['blocked', 'running', 'review', 'fixing'] as const).map((state, i) => task(String(i + 1), { state })) }), NOW, false, false);
    for (const doc of docs) expect(doc).not.toHaveProperty('waiting');
  });
});

describe('activity charts', () => {
  const MIN = 60_000;
  /** Epoch minute 0 of the charts, and an hour of session before it. */
  const M0 = 29_000_000;
  const at = (minute: number): number => (M0 + minute) * MIN;
  const detail: MinuteDetail[] = Array.from({ length: 10 }, (_, i) => ({ minute: M0 + i, kinds: { editing: i + 1 }, agents: 0 }));
  const charted = agent({
    startedAt: at(-60),
    timeline: { working: [[M0, M0 + 9]], waiting: [], detail },
    taskList: [
      task('1', { subject: 'Setup · Install deps', state: 'running', startedAt: at(0) }),
      task('2', { subject: 'Write docs', state: 'review', startedAt: at(5) }),
      task('3', { subject: 'Setup · Lint', state: 'pending' }),
    ],
  });
  const message = page({ session: charted, nowMs: at(9) + 10_000 });

  test('a started task with detail gets a chart with an ISO from and no to; a pending task has none', () => {
    const [first, second, third] = taskDocs(charted, message.nowMs, false, false);
    expect(first?.activity).toEqual({ bars: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], barMinutes: 1, from: new Date(at(0)).toISOString() });
    expect(second?.activity?.from).toBe(new Date(at(5)).toISOString());
    expect(second?.activity).not.toHaveProperty('to');
    expect(third).not.toHaveProperty('activity');
  });

  test('an ended task chart has a to', () => {
    const ended = agent({ ...charted, taskList: [task('1', { state: 'done', startedAt: at(0), endedAt: at(4) })] });
    expect(taskDocs(ended, message.nowMs, false, false)[0]?.activity?.to).toBe(new Date(at(4)).toISOString());
  });

  test('meta carries the session chart and one group chart per charted group, named like the task documents', () => {
    const meta = metaDoc(message);
    expect(meta.activity?.barMinutes).toBe(2);
    expect(meta.activity?.bars.at(-1)).toBe(1);
    expect(meta.groups?.map((g) => g.name)).toEqual(['Setup', 'Tasks']);
    const names = new Set(taskDocs(charted, message.nowMs, false, false).map((t) => t.group));
    for (const g of meta.groups ?? []) expect(names.has(g.name)).toBe(true);
    expect(meta.groups?.[1]?.activity?.from).toBe(new Date(at(5)).toISOString());
  });

  test('a session without a timeline has no charts: no activity key, groups carry only times', () => {
    const meta = metaDoc(page({ session: agent({ taskList: [task('1', { state: 'running', startedAt: NOW })] }) }));
    expect(meta).not.toHaveProperty('activity');
    expect(meta.groups).toEqual([{ name: 'Tasks', startedAt: new Date(NOW).toISOString() }]);
    expect(metaDoc(page({ session: agent({ taskList: [task('1')] }) }))).not.toHaveProperty('groups');
  });

  test('a task row chart over 6 hours keeps its newest CHART.rowBars bars; its from (the tooltip start) is the first bar kept', () => {
    const ends: MinuteDetail[] = [{ minute: M0, kinds: { editing: 9 }, agents: 0 }, { minute: M0 + 479, kinds: { editing: 2 }, agents: 0 }];
    const s = agent({ startedAt: at(-60), timeline: { working: [[M0, M0 + 479]], waiting: [], detail: ends }, taskList: [task('1', { state: 'running', startedAt: at(0) })] });
    const doc = taskDocs(s, at(479) + 10_000, false, false)[0];
    expect(doc?.activity?.bars).toHaveLength(CHART.rowBars);
    expect(doc?.activity?.barMinutes).toBe(30);
    expect(doc?.activity?.from).toBe(new Date(at(480 - CHART.rowBars * 30)).toISOString());
    expect(doc?.startedAt).toBe(new Date(at(0)).toISOString());
  });

  test('a task row chart up to 6 hours fits the whole task span in CHART.rowBars bars; its group chart keeps CHART.taskBars', () => {
    const long: MinuteDetail[] = Array.from({ length: 30 }, (_, i) => ({ minute: M0 + i, kinds: { editing: 2 }, agents: 0 }));
    const s = agent({ startedAt: at(-60), timeline: { working: [[M0, M0 + 29]], waiting: [], detail: long }, taskList: [task('1', { state: 'running', startedAt: at(0) })] });
    const nowMs = at(29) + 10_000;
    const doc = taskDocs(s, nowMs, false, false)[0]?.activity;
    expect(doc?.bars.length).toBeLessThanOrEqual(CHART.rowBars);
    expect(doc?.barMinutes).toBe(5);
    expect(doc?.from).toBe(new Date(at(0)).toISOString());
    expect(metaDoc(page({ session: s, nowMs })).groups?.[0]?.activity?.barMinutes).toBe(2);
  });

  test('two messages in the same minute with no new work give equal documents', () => {
    const later = page({ session: charted, nowMs: at(9) + 50_000 });
    expect(metaDoc(later)).toEqual(metaDoc(message));
    expect(taskDocs(charted, later.nowMs, false, false)).toEqual(taskDocs(charted, message.nowMs, false, false));
  });
});

describe('times', () => {
  const at = (h: number, m: number): number => Date.UTC(2026, 11, 16, h, m);
  const iso = (ms: number): string => new Date(ms).toISOString();
  const minuteOf = (ms: number): number => Math.floor(ms / 60_000);
  const work: MinuteDetail[] = [{ minute: minuteOf(at(11, 28)), kinds: { editing: 2 }, agents: 0 }];
  const timed = (taskList: SessionTask[], detail: MinuteDetail[] = work) =>
    agent({ startedAt: at(11, 0), timeline: { working: [], waiting: [], detail }, taskList });

  test('a running task has startedAt and no endedAt; a done task has both; a pending task has neither', () => {
    const docs = taskDocs(timed([
      task('1', { state: 'running', startedAt: at(11, 27) }),
      task('2', { state: 'done', startedAt: at(11, 27), endedAt: at(11, 40) }),
      task('3'),
    ]), at(11, 45), false, false);
    expect(docs[0]?.startedAt).toBe(iso(at(11, 27)));
    expect(docs[0]).not.toHaveProperty('endedAt');
    expect(docs[1]).toMatchObject({ startedAt: iso(at(11, 27)), endedAt: iso(at(11, 40)) });
    expect(docs[2]).not.toHaveProperty('startedAt');
    expect(docs[2]).not.toHaveProperty('endedAt');
  });

  test('a group runs from its earliest task start to its latest task end', () => {
    const meta = metaDoc(page({ session: timed([
      task('1', { subject: 'G · a', state: 'done', startedAt: at(11, 27), endedAt: at(11, 40) }),
      task('2', { subject: 'G · b', state: 'done', startedAt: at(11, 30), endedAt: at(11, 35) }),
    ]), nowMs: at(11, 45) }));
    expect(meta.groups).toEqual([expect.objectContaining({ name: 'G', startedAt: iso(at(11, 27)), endedAt: iso(at(11, 40)) })]);
  });

  test('a group with an open task has no endedAt', () => {
    const meta = metaDoc(page({ session: timed([
      task('1', { subject: 'G · a', state: 'done', startedAt: at(11, 27), endedAt: at(11, 40) }),
      task('2', { subject: 'G · b', state: 'running', startedAt: at(11, 30) }),
    ]), nowMs: at(11, 45) }));
    expect(meta.groups?.[0]?.startedAt).toBe(iso(at(11, 27)));
    expect(meta.groups?.[0]).not.toHaveProperty('endedAt');
  });

  test('an open task in an ended session (process gone) ends at the session end: the task, its chart and its group', () => {
    const session = { ...timed([task('1', { subject: 'G · a', state: 'running', startedAt: at(11, 27) })]), endedAt: at(11, 40) };
    const [doc] = taskDocs(session, at(12, 30), false, false);
    expect(doc?.endedAt).toBe(iso(at(11, 40)));
    expect(doc?.activity?.to).toBe(iso(at(11, 40)));
    const meta = metaDoc(page({ session, nowMs: at(12, 30), live: false }));
    expect(meta.groups?.[0]).toMatchObject({ startedAt: iso(at(11, 27)), endedAt: iso(at(11, 40)) });
  });

  test('an open task in an idle session (turn ended, process alive) has no end: the task, its chart and its group read now', () => {
    const session = { ...timed([task('1', { subject: 'G · a', state: 'running', startedAt: at(11, 27) })]), endedAt: at(11, 40) };
    const [doc] = taskDocs(session, at(12, 30), true, false);
    expect(doc?.endedAt).toBeUndefined();
    expect(doc?.activity?.to).toBeUndefined();
    const meta = metaDoc(page({ session, nowMs: at(12, 30), live: true }));
    expect(meta.groups?.[0]).toEqual(expect.objectContaining({ startedAt: iso(at(11, 27)) }));
    expect(meta.groups?.[0]?.endedAt).toBeUndefined();
  });

  test('a closed session (SessionEnd) ends its open tasks even while its process lives', () => {
    const session = { ...timed([task('1', { subject: 'G · a', state: 'running', startedAt: at(11, 27) })]), endedAt: at(11, 40), closedAt: at(11, 41) };
    expect(taskDocs(session, at(12, 30), true, false)[0]?.endedAt).toBe(iso(at(11, 40)));
  });

  test('a group of pending tasks has no entry; a started group without work has times and no chart', () => {
    const meta = metaDoc(page({ session: timed([
      task('1', { subject: 'Waiting · a' }),
      task('2', { subject: 'Quiet · b', state: 'running', startedAt: at(11, 27) }),
    ], []), nowMs: at(11, 45) }));
    expect(meta.groups).toEqual([{ name: 'Quiet', startedAt: iso(at(11, 27)) }]);
  });

  test('two messages in the same minute give equal documents', () => {
    const session = timed([task('1', { subject: 'G · a', state: 'running', startedAt: at(11, 27) })]);
    expect(metaDoc(page({ session, nowMs: at(11, 45) + 50_000 }))).toEqual(metaDoc(page({ session, nowMs: at(11, 45) + 1_000 })));
    expect(taskDocs(session, at(11, 45) + 50_000, false, false)).toEqual(taskDocs(session, at(11, 45) + 1_000, false, false));
  });
});

describe('askDoc of a turn end', () => {
  const asks = [{ question: 'Subagent-driven or in-session build?', options: ['Subagent-driven', 'In-session'] }, { question: 'Start now?', options: [] }];
  const waiting = (turnQuestion: Partial<TurnQuestion> = {}, over: Partial<Agent> = {}): Agent =>
    agent({ question: 'Which build?', stoppedAt: NOW, turnQuestion: { text: 'Which build?', endedAt: NOW, counted: true, ...turnQuestion }, ...over });

  test('its questions and options go to the card, which is not read-only', () => {
    expect(askDoc(page({ session: waiting({ card: { kind: 'questions', asks } }, { replyReady: true }) }))).toEqual({
      open: true, question: 'Subagent-driven or in-session build?', turn: { id: NOW, asks, canSend: true },
    });
  });

  test('with no card it still takes an answer', () => {
    expect(askDoc(page({ session: waiting() }))).toEqual({ open: true, question: 'Which build?', turn: { id: NOW, asks: [], canSend: false } });
  });

  test.each(['sending', 'failed', 'unknown'] as const)('it tells that the reply is %s', (reply) => {
    expect(askDoc(page({ session: waiting({ reply }) }))).toMatchObject({ turn: { reply } });
  });

  test('a next step gives what is done and the suggestion, empty when there is none', () => {
    const next = (suggestion?: string) => askDoc(page({ session: waiting({ card: { kind: 'next', done: 'The spec is written.', ...(suggestion === undefined ? {} : { suggestion }) } }) }));
    expect(next('Write the plan.')).toEqual({ open: true, question: 'The spec is written.', turn: { id: NOW, asks: [], next: { done: 'The spec is written.', suggestion: 'Write the plan.' }, canSend: false } });
    expect(next()).toMatchObject({ turn: { next: { suggestion: '' } } });
  });

  test.each<[string, Partial<Agent>]>([
    ['a permission prompt', { question: 'Allow Bash?' }],
    ['a dialog', { question: 'Which color?', dialogQuestion: true }],
    ['a dialog with the same words', { dialogQuestion: true }],
  ])('%s over the question is answered in the chat', (_name, over) => {
    const session = waiting({ card: { kind: 'questions', asks } }, over);
    expect(askDoc(page({ session }))).toEqual({ open: true, question: session.question, answerOn: 'chat' });
  });

  test('an open ask has the card', () => {
    expect(askDoc(page({ session: waiting({ card: { kind: 'questions', asks } }), ask: ask(text) }))).toEqual({ open: true, question: 'Name?' });
  });
});

describe('askDoc', () => {
  test('no ask and no question: closed', () => {
    expect(askDoc(page())).toEqual({ open: false });
    expect(askDoc(page({ session: null }))).toEqual({ open: false });
  });

  test('a choice ask: options, and a box for the user\'s own answer', () => {
    expect(askDoc(page({ ask: ask(choice) }))).toEqual({
      open: true, question: 'Which DB?', detail: 'Pick one', options: [{ label: 'A' }, { label: 'B' }], replyLabel: 'Or write your own answer',
    });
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

/** The row of the main session that `metaDoc` gives the fixture session, which has no task list. */
const MAIN_ROW = { state: 'running', startedAt: new Date(NOW - 60_000).toISOString() };

describe('metaDoc', () => {
  test('title is the session name; project is repo and place; subtitle is the state', () => {
    expect(metaDoc(page({ session: agent({ taskGuide: true }) }))).toEqual({ title: 'Fix login', project: 'api · main', subtitle: 'Running', session: MAIN_ROW });
  });

  test('the state label follows deriveState', () => {
    expect(metaDoc(page({ session: agent({ question: 'Allow?' }) })).subtitle).toBe('Needs you');
    expect(metaDoc(page({ session: agent({ endedAt: NOW }), live: true })).subtitle).toBe('Idle · waiting for your prompt');
    expect(metaDoc(page({ session: agent({ endedAt: NOW }), live: false })).subtitle).toBe('Shipped');
  });

  test('summary is the session task; none when empty', () => {
    expect(metaDoc(page({ session: agent({ task: 'Fix the login flow.', taskGuide: true }) }))).toEqual({ title: 'Fix login', project: 'api · main', subtitle: 'Running', summary: 'Fix the login flow.', session: MAIN_ROW });
    expect(metaDoc(page({ session: agent({ task: '' }) }))).not.toHaveProperty('summary');
  });

  test('a folder outside git: the project is the folder name alone', () => {
    const outside = agent({ repo: { name: 'notes', root: '/d/notes' }, place: { kind: 'branch', name: '', path: '/d/notes' } });
    expect(metaDoc(page({ session: outside }))).toMatchObject({ project: 'notes', subtitle: 'Running' });
  });

  test('a folder with no name: no project', () => {
    const root = agent({ repo: { name: '', root: '/' }, place: { kind: 'branch', name: '', path: '/' } });
    expect(metaDoc(page({ session: root }))).not.toHaveProperty('project');
  });

  test('no session: no title, a subtitle that says so', () => {
    expect(metaDoc(page({ session: null }))).toEqual({ title: '', subtitle: 'This session is no longer tracked.' });
  });

  test('the same session at a later nowMs gives the same document', () => {
    expect(metaDoc(page({ nowMs: NOW + 5_000 }))).toEqual(metaDoc(page()));
  });
});

describe('answerFor', () => {
  test('choice: one of the options, else the user\'s own answer', () => {
    expect(answerFor(choice, 'B')).toEqual({ kind: 'choice', choice: 'B' });
    expect(answerFor(choice, 'C')).toEqual({ kind: 'choice', other: 'C' });
    expect(answerFor(choice, 'b')).toEqual({ kind: 'choice', other: 'b' });
    expect(answerFor(choice, 'x'.repeat(ANSWER_MAX))).toEqual({ kind: 'choice', other: 'x'.repeat(ANSWER_MAX) });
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

describe('the /herd:monitor notice', () => {
  const noticeOf = (over: Parameters<typeof agent>[0]) => metaDoc(page({ session: agent(over) })).notice;
  test('a session with no task list that never got the guide is told to run /herd:monitor', () => {
    expect(noticeOf({})).toEqual({ text: expect.stringContaining('no steps') as string, command: '/herd:monitor' });
    expect(noticeOf({ taskList: [] })?.command).toBe('/herd:monitor');
  });
  test('no notice once the session is guided, has tasks, or is closed; none for an untracked session', () => {
    expect(noticeOf({ taskGuide: true })).toBeUndefined();
    expect(noticeOf({ taskList: [task('1')] })).toBeUndefined();
    expect(noticeOf({ closedAt: NOW })).toBeUndefined();
    // Shipped: the turn ended and the process is gone. Idle (process alive) still gets it.
    expect(metaDoc(page({ session: agent({ endedAt: NOW }), live: false })).notice).toBeUndefined();
    expect(metaDoc(page({ session: agent({ endedAt: NOW }), live: true })).notice?.command).toBe('/herd:monitor');
    expect(metaDoc(page({ session: null }))).not.toHaveProperty('notice');
  });
});

function job(id: string, state: ShellJob['state'], link?: TaskLink, over: Partial<ShellJob> = {}): ShellJob {
  return { toolUseId: `tu-${id}`, jobId: id, label: `Job ${id}`, startedAt: NOW - 30_000, state, ...(link === undefined ? {} : { link }), ...over };
}

function subagent(id: string, description: string, link?: TaskLink, over: Partial<Agent> = {}): Agent {
  return agent({ id: `s1/${id}`, kind: 'subagent', name: 'Explore', description, startedAt: NOW - 20_000, ...(link === undefined ? {} : { link }), ...over });
}

const tasks6and7 = [task('T6', { subject: 'M6 · Docs', state: 'running', startedAt: SINCE }), task('T7', { subject: 'M6 · Final review' })];

describe('agentDocs', () => {
  test('maps running and finished agents with their links', () => {
    const session = agent({ taskList: tasks6and7, shellJobs: [job('j1', 'running', { taskId: 'T6', by: 'guess' })] });
    const docs = agentDocs(page({ session, finished: [subagent('x', 'Final review', { taskId: 'T7', by: 'tag' }, { endedAt: NOW - 1_000 })] }));
    expect(docs).toEqual([
      { id: 'j1', kind: 'shell', label: 'Job j1', state: 'running', taskId: 'T6', guessed: true, startedAt: new Date(NOW - 30_000).toISOString(), order: 0 },
      { id: 's1/x', kind: 'agent', label: 'Final review', state: 'done', taskId: 'T7', startedAt: new Date(NOW - 20_000).toISOString(), endedAt: new Date(NOW - 1_000).toISOString(), order: 1 },
    ]);
    expect(docs[1]).not.toHaveProperty('guessed');
  });

  test('a finished shell job carries its exit code; agents come running first, then finished, under each task', () => {
    const session = agent({ taskList: tasks6and7, shellJobs: [job('j1', 'failed', { taskId: 'T6', by: 'tag' }, { endedAt: NOW - 5_000, exitCode: 2 })] });
    const docs = agentDocs(page({ session, subagents: [subagent('r', 'Running one', { taskId: 'T6', by: 'tag' })] }));
    expect(docs.map((d) => [d.id, d.state, d.exitCode])).toEqual([['s1/r', 'running', undefined], ['j1', 'failed', 2]]);
  });

  test('an agent with no link, or a link to an unknown task, has no taskId and comes after the linked ones', () => {
    const session = agent({ taskList: tasks6and7, shellJobs: [job('j1', 'running'), job('j2', 'running', { taskId: 'T99', by: 'tag' }), job('j3', 'running', { taskId: 'T7', by: 'tag' })] });
    const docs = agentDocs(page({ session }));
    expect(docs.map((d) => d.id)).toEqual(['j3', 'j1', 'j2']);
    expect(docs[1]).not.toHaveProperty('taskId');
    expect(docs[2]).not.toHaveProperty('taskId');
  });

  test('no session gives no agents; another session\'s subagents are not passed in by the service', () => {
    expect(agentDocs(page({ session: null }))).toEqual([]);
  });
});

describe('metaDoc: the row of the main session', () => {
  const startedAt = new Date(NOW - 60_000).toISOString();
  const endedAt = new Date(NOW).toISOString();
  const row = (over: Partial<Agent>, live = true) => metaDoc(page({ session: agent({ currentStep: 'Edit a.ts', ...over }), live })).session;

  test('a session with no task list carries its state, its current step and its start', () => {
    expect(row({})).toEqual({ state: 'running', text: 'Edit a.ts', startedAt });
    expect(row({ lastStepAt: NOW - 60_000 })).toEqual({ state: 'quiet', text: 'Edit a.ts', startedAt });
  });

  test('an idle session says what it waits for and has no end: its run time counts to now', () => {
    expect(row({ endedAt: NOW })).toEqual({ state: 'idle', text: 'waiting for your prompt', startedAt });
  });

  test('a failed session says why and has its end', () => {
    expect(row({ endedAt: NOW, failReason: 'API error' })).toEqual({ state: 'failed', text: 'API error', startedAt, endedAt });
  });

  test('a session that needs you or shipped has no text: the ask card holds the question', () => {
    expect(row({ question: 'Allow?' })).toEqual({ state: 'needs-you', startedAt });
    expect(row({ endedAt: NOW }, false)).toEqual({ state: 'shipped', startedAt, endedAt });
  });

  test('a session with a task list has no row: its task carries the main mark', () => {
    expect(metaDoc(page({ session: agent({ taskList: [task('1', { state: 'running' })] }) }))).not.toHaveProperty('session');
  });
});

describe('metaDoc: the task picture', () => {
  test('main holds the tasks the live session works on; earlier holds finished milestones', () => {
    const session = agent({ taskList: [task('1', { subject: 'M5 · a', state: 'done' }), ...tasks6and7], pastGroups: [{ name: 'M4', done: 3, total: 3 }] });
    const meta = metaDoc(page({ session }));
    expect(meta.main).toEqual(['T6']);
    expect(meta.earlier).toEqual([{ name: 'M5', done: 1, total: 1 }, { name: 'M4', done: 3, total: 3 }]);
  });

  test('nothing working and nothing earlier: no main and no earlier key', () => {
    const meta = metaDoc(page({ session: agent({ taskList: [task('1', { subject: 'M6 · a' })] }) }));
    expect(meta).not.toHaveProperty('main');
    expect(meta).not.toHaveProperty('earlier');
  });
});

describe('automation docs', () => {
  const file: UntrustedRuleFile = { path: '/r/.claude/herd-auto.local.json', scope: 'local', hash: 'd'.repeat(64), rules: [{ id: 'plan-gate', when: 'the plan is approved' }] };

  const given: AutoContinue = { at: NOW - 1_000, ruleId: 'take-recommended', scope: 'local', question: 'Which storage?', id: 'c1', kind: 'dialog', answer: 'One JSON file', why: 'It is recommended.' };
  const doc = { at: new Date(NOW - 1_000).toISOString(), id: 'c1', question: 'Which storage?', answer: 'One JSON file', reason: 'It is recommended. Your rule: take-recommended.' };

  test('auto/continues: an answer has a card with its reason, what Claude does, and the message of an undo', () => {
    const session = agent({ autoContinues: [given], autoSincePrompt: 1, undoReady: true });
    expect(autoContinuesDoc(page({ session }))).toEqual({
      cards: [{ ...doc, state: 'given', status: 'Claude goes on with it', undo: 'send', undoText: undoText('Which storage?', 'One JSON file') }],
      recent: [],
    });
  });

  test('auto/continues: without the mod the message is for copying; a closed session offers none', () => {
    expect(autoContinuesDoc(page({ session: agent({ autoContinues: [given] }) })).cards[0]?.undo).toBe('copy');
    expect(autoContinuesDoc(page({ session: agent({ autoContinues: [given], closedAt: NOW }) })).cards[0]).not.toHaveProperty('undo');
  });

  test('auto/continues: an undo that runs keeps its card, one that is done is in the list, both without another undo', () => {
    const autoContinues: AutoContinue[] = [{ ...given, undone: true }, { ...given, id: 'c2', undoing: true }];
    const session = agent({ autoContinues, undoReady: true });
    expect(autoContinuesDoc(page({ session }))).toEqual({
      cards: [{ ...doc, id: 'c2', state: 'undoing', status: 'Claude is undoing the work that used "One JSON file"' }],
      recent: [{ ...doc, state: 'undone', status: 'Undone' }],
    });
  });

  test('auto/continues: an answer of an older service is only in the list, with what it holds', () => {
    const session = agent({ autoContinues: [{ at: NOW, ruleId: 'old', scope: 'user', question: 'Go on?' }], undoReady: true });
    expect(autoContinuesDoc(page({ session }))).toEqual({ cards: [], recent: [{ at: new Date(NOW).toISOString(), question: 'Go on?', answer: '', reason: 'Your rule: old.', state: 'given', status: '' }] });
  });

  test('auto/continues is empty with none, or with no session', () => {
    expect(autoContinuesDoc(page())).toEqual({ cards: [], recent: [] });
    expect(autoContinuesDoc(page({ session: null }))).toEqual({ cards: [], recent: [] });
  });

  test('auto/untrusted holds the message\'s files as sent; none (older service) is no files', () => {
    expect(autoUntrustedDoc(page({ untrusted: [file] }))).toEqual({ files: [file] });
    expect(autoUntrustedDoc(page())).toEqual({ files: [] });
  });
});

describe('autoWaitDoc', () => {
  const autoWait = { id: 'w1', openedAt: NOW, endsAt: NOW + 90_000 };
  test('the wait of the shown question, with the service clock', () => {
    const session = agent({ question: 'Which color?', dialogQuestion: true, autoWait });
    expect(autoWaitDoc(page({ session, nowMs: NOW + 5 }))).toEqual({ ...autoWait, nowMs: NOW + 5 });
  });
  test('null without a wait, without a session, and before the agent has read a chat question', () => {
    expect(autoWaitDoc(page({ session: agent({ question: 'Which color?', dialogQuestion: true }) }))).toBeNull();
    expect(autoWaitDoc(page({ session: null }))).toBeNull();
    expect(autoWaitDoc(page({ session: agent({ stoppedAt: NOW, autoWait }) }))).toBeNull();
  });
});
