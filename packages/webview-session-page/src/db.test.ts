import type { Ask, PageClientMessage, SessionTask, UntrustedRuleFile } from '@herd/model';
import { beforeEach, describe, expect, test } from 'vitest';
import { createDb, OFFLINE_SUBTITLE, type DbError } from './db.js';
import type { AgentDoc, AskDoc, AutoContinuesDoc, AutoUntrustedDoc, MetaDoc, TaskDoc } from './documents.js';
import { agent, NOW, page } from './fixtures.js';

const choiceAsk: Ask = { id: 'k1', spec: { kind: 'choice', question: 'Which DB?', options: ['A', 'B'] }, openedAt: NOW };

function task(id: string, over: Partial<SessionTask> = {}): SessionTask {
  return { id, state: 'pending', since: NOW, reviewRounds: 0, ...over };
}
const twoTasks = [task('1', { subject: 'Setup · Install deps', state: 'running' }), task('2', { subject: 'Setup · Build' })];

let sent: PageClientMessage[];
let sendOk: boolean;
let herd: ReturnType<typeof createDb>;

beforeEach(() => {
  sent = [];
  sendOk = true;
  herd = createDb({ send: (m) => { if (sendOk) sent.push(m); return sendOk; } });
});

/** Collects what the tasks, ask and meta listeners get. */
function listen() {
  const tasks: TaskDoc[][] = [];
  const taskErrors: DbError[] = [];
  const asks: AskDoc[] = [];
  const metas: MetaDoc[] = [];
  herd.db.collection('tasks').orderBy('order').onSnapshot((s) => { tasks.push(s.docs.map((d) => d.data())); }, (e) => { taskErrors.push(e); });
  herd.db.doc('asks/current').onSnapshot((s) => { asks.push(s.data()); });
  herd.db.doc('meta/page').onSnapshot((s) => { metas.push(s.data()); });
  return { tasks, taskErrors, asks, metas };
}

describe('snapshots', () => {
  test('the agents collection holds the session\'s agents; an untracked session empties it; a change reaches the listener once', () => {
    const agents: AgentDoc[][] = [];
    herd.db.collection('agents').orderBy('order').onSnapshot((s) => { agents.push(s.docs.map((d) => d.data())); });
    const session = agent({ taskList: twoTasks, shellJobs: [{ toolUseId: 'tu1', jobId: 'j1', label: 'Run tests', startedAt: NOW - 1_000, state: 'running' }] });
    herd.receive(page({ session }));
    herd.receive(page({ session, nowMs: NOW + 1 }));
    herd.receive(page({ session: null }));
    expect(agents.map((docs) => docs.map((d) => d.id))).toEqual([['j1'], []]);
  });

  test('receive calls the tasks listener with docs in list order', () => {
    const got = listen();
    herd.receive(page({ session: agent({ taskList: twoTasks }) }));
    expect(got.tasks).toHaveLength(1);
    expect(got.tasks[0]?.map((t) => t.id)).toEqual(['1', '2']);
    expect(got.tasks[0]?.[0]).toMatchObject({ title: 'Install deps', group: 'Setup', status: 'running', order: 0 });
  });

  test('a task waits for you while the ask card is open: a Herd ask or the session question', () => {
    const got = listen();
    const tasks = [task('1', { state: 'blocked' }), task('2', { state: 'pending' })];
    herd.receive(page({ session: agent({ taskList: tasks }) }));
    herd.receive(page({ session: agent({ taskList: tasks }), ask: choiceAsk }));
    herd.receive(page({ session: agent({ taskList: tasks }) }));
    herd.receive(page({ session: agent({ taskList: tasks, question: 'Allow Bash?' }) }));
    expect(got.tasks.map((docs) => docs.map((d) => d.waiting))).toEqual([[undefined, undefined], [true, undefined], [undefined, undefined], [true, undefined]]);
  });

  test('a listener added later gets the current data at once', () => {
    herd.receive(page({ session: agent({ taskList: twoTasks }), ask: choiceAsk }));
    const got = listen();
    expect(got.tasks).toHaveLength(1);
    expect(got.asks).toEqual([{ open: true, question: 'Which DB?', options: [{ label: 'A' }, { label: 'B' }], replyLabel: 'Or write your own answer' }]);
    // Task 1 runs: the main session works on it.
    expect(got.metas).toEqual([{ title: 'Fix login', project: 'api · main', subtitle: 'Running', main: ['1'] }]);
  });

  test('no listener is called before the first message', () => {
    const got = listen();
    expect(got).toEqual({ tasks: [], taskErrors: [], asks: [], metas: [] });
  });

  test('a doc snapshot exists', () => {
    herd.receive(page());
    let exists = false;
    herd.db.doc('meta/page').onSnapshot((s) => { exists = s.exists; });
    expect(exists).toBe(true);
  });

  test('an unknown path never exists', () => {
    herd.receive(page());
    const seen: boolean[] = [];
    herd.db.doc('other/doc').onSnapshot((s) => { seen.push(s.exists); });
    expect(seen).toEqual([false]);
  });

  test('the returned function stops the listener', () => {
    const seen: number[] = [];
    const stop = herd.db.collection('tasks').orderBy('order').onSnapshot((s) => { seen.push(s.docs.length); });
    stop();
    herd.receive(page({ session: agent({ taskList: twoTasks }) }));
    expect(seen).toEqual([]);
  });
});

describe('only changed documents reach their listeners', () => {
  test('same session data, new nowMs: no listener is called', () => {
    herd.receive(page({ session: agent({ taskList: twoTasks }), ask: choiceAsk }));
    const got = listen();
    herd.receive(page({ session: agent({ taskList: twoTasks }), ask: choiceAsk, nowMs: NOW + 3_000 }));
    expect(got.tasks).toHaveLength(1);
    expect(got.asks).toHaveLength(1);
    expect(got.metas).toHaveLength(1);
  });

  test('one task changes: only the tasks listener is called', () => {
    herd.receive(page({ session: agent({ taskList: twoTasks }), ask: choiceAsk }));
    const got = listen();
    herd.receive(page({ session: agent({ taskList: [twoTasks[0] ?? task('1'), task('2', { subject: 'Setup · Build', state: 'done' })] }), ask: choiceAsk }));
    expect(got.tasks).toHaveLength(2);
    expect(got.tasks[1]?.[1]?.status).toBe('done');
    expect(got.asks).toHaveLength(1);
    expect(got.metas).toHaveLength(1);
  });
});

describe('update', () => {
  test('sends the answer for the open ask and resolves', async () => {
    herd.receive(page({ ask: choiceAsk }));
    await expect(herd.db.doc('asks/current').update({ answer: 'B' })).resolves.toBeUndefined();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k1', answer: { kind: 'choice', choice: 'B' } }]);
  });

  test('rejects with herd-offline when the message cannot be sent', async () => {
    herd.receive(page({ ask: choiceAsk }));
    sendOk = false;
    await expect(herd.db.doc('asks/current').update({ answer: 'B' })).rejects.toMatchObject({ code: 'herd-offline' });
  });

  test('rejects with no-ask when no ask is open', async () => {
    herd.receive(page());
    await expect(herd.db.doc('asks/current').update({ answer: 'B' })).rejects.toMatchObject({ code: 'no-ask' });
    expect(sent).toEqual([]);
  });

  test('rejects with no-ask for a waiting question with no ask', async () => {
    herd.receive(page({ session: agent({ question: 'Allow?' }) }));
    await expect(herd.db.doc('asks/current').update({ answer: 'yes' })).rejects.toMatchObject({ code: 'no-ask' });
  });

  test('a typed answer to a choice ask goes out as other', async () => {
    herd.receive(page({ ask: choiceAsk }));
    await expect(herd.db.doc('asks/current').update({ answer: 'C' })).resolves.toBeUndefined();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k1', answer: { kind: 'choice', other: 'C' } }]);
  });

  test('rejects with bad-answer when the text does not answer the ask', async () => {
    herd.receive(page({ ask: choiceAsk }));
    await expect(herd.db.doc('asks/current').update({ answer: '   ' })).rejects.toMatchObject({ code: 'bad-answer' });
    await expect(herd.db.doc('asks/current').update({})).rejects.toMatchObject({ code: 'bad-answer' });
    expect(sent).toEqual([]);
  });

  test('the rejection is an Error', async () => {
    herd.receive(page());
    await expect(herd.db.doc('asks/current').update({ answer: 'B' })).rejects.toBeInstanceOf(Error);
  });
});

describe('automation docs', () => {
  const file: UntrustedRuleFile = { path: '/r/.claude/herd-auto.json', scope: 'project', hash: 'e'.repeat(64), rules: [{ id: 'plan-gate', when: 'the plan is approved' }] };

  test('auto/continues and auto/untrusted follow the page messages', () => {
    const continues: AutoContinuesDoc[] = [];
    const untrusted: AutoUntrustedDoc[] = [];
    herd.db.doc('auto/continues').onSnapshot((s) => { continues.push(s.data()); });
    herd.db.doc('auto/untrusted').onSnapshot((s) => { untrusted.push(s.data()); });
    herd.receive(page());
    herd.receive(page({ untrusted: [file], session: agent({ autoContinues: [{ at: NOW, ruleId: 'plan-gate', scope: 'project', question: 'Go on?', id: 'c1', kind: 'chat', answer: 'Approved', why: 'It fits.' }] }) }));
    expect(continues).toHaveLength(2);
    expect(continues[0]).toEqual({ cards: [], recent: [] });
    expect(continues[1]?.cards).toMatchObject([{ id: 'c1', question: 'Go on?', answer: 'Approved' }]);
    expect(untrusted).toEqual([{ files: [] }, { files: [file] }]);
  });

  test('trust sends exactly the trust-rules message with the path and hash given', async () => {
    herd.receive(page({ untrusted: [file] }));
    await expect(herd.db.doc('auto/untrusted').trust(file.path, file.hash)).resolves.toBeUndefined();
    expect(sent).toEqual([{ type: 'trust-rules', path: file.path, hash: file.hash }]);
  });

  test('undo and close send the answer they are for', async () => {
    const ref = herd.db.doc('auto/continues');
    await expect(ref.undo('c1', 'Stop.')).resolves.toBeUndefined();
    await expect(ref.close('c1')).resolves.toBeUndefined();
    expect(sent).toEqual([{ type: 'auto-undo', answerId: 'c1', text: 'Stop.' }, { type: 'auto-close', answerId: 'c1' }]);
  });

  test('a text that cannot go to Claude is refused on the page', async () => {
    await expect(herd.db.doc('auto/continues').undo('c1', '  ')).rejects.toMatchObject({ code: 'bad-answer' });
    await expect(herd.db.doc('auto/continues').undo('c1', '/clear')).rejects.toMatchObject({ code: 'bad-answer' });
    expect(sent).toEqual([]);
  });

  test('undo and close reject with herd-offline when the message cannot be sent', async () => {
    sendOk = false;
    await expect(herd.db.doc('auto/continues').undo('c1', 'Stop.')).rejects.toMatchObject({ code: 'herd-offline' });
    await expect(herd.db.doc('auto/continues').close('c1')).rejects.toMatchObject({ code: 'herd-offline' });
    await expect(herd.db.doc('auto/continues').setSensitivity('c1', 'relaxed')).rejects.toMatchObject({ code: 'herd-offline' });
  });

  test('trust rejects with herd-offline when the message cannot be sent', async () => {
    sendOk = false;
    await expect(herd.db.doc('auto/untrusted').trust(file.path, file.hash)).rejects.toMatchObject({ code: 'herd-offline' });
  });
});

describe('offline and untracked', () => {
  test('offline calls the tasks error callback; a later receive calls next again', () => {
    herd.receive(page({ session: agent({ taskList: twoTasks }) }));
    const got = listen();
    herd.offline();
    expect(got.taskErrors).toMatchObject([{ code: 'herd-offline' }]);
    herd.receive(page({ session: agent({ taskList: twoTasks }) }));
    expect(got.tasks).toHaveLength(2);
  });

  test('a second offline in a row calls the error callback once', () => {
    const got = listen();
    herd.offline();
    herd.offline();
    expect(got.taskErrors).toHaveLength(1);
  });

  test('while offline the subtitle says so and the project stays; the next receive restores the subtitle', () => {
    herd.receive(page());
    const got = listen();
    herd.offline();
    expect(got.metas.at(-1)?.subtitle).toBe(OFFLINE_SUBTITLE);
    expect(got.metas.at(-1)?.project).toBe('api · main');
    expect(OFFLINE_SUBTITLE).toBe('Herd restarted or stopped. Open the monitor again from Herd.');
    herd.receive(page({ nowMs: NOW + 2_000 }));
    expect(got.metas.at(-1)?.subtitle).toBe('Running');
  });

  test('offline does not call the ask listener', () => {
    herd.receive(page({ ask: choiceAsk }));
    const got = listen();
    herd.offline();
    herd.receive(page({ ask: choiceAsk }));
    expect(got.asks).toHaveLength(1);
  });

  test('a listener added while offline gets the error at once', () => {
    herd.offline();
    const got = listen();
    expect(got.taskErrors).toMatchObject([{ code: 'herd-offline' }]);
  });

  test('a message with no session calls the tasks error callback with herd-untracked', () => {
    herd.receive(page({ ask: choiceAsk }));
    const got = listen();
    herd.receive(page({ session: null }));
    herd.receive(page({ session: null, nowMs: NOW + 1_000 }));
    expect(got.taskErrors).toMatchObject([{ code: 'herd-untracked' }]);
    expect(got.asks.at(-1)).toEqual({ open: false });
    herd.receive(page());
    expect(got.tasks).toHaveLength(2);
  });
});

describe('auto/wait', () => {
  const autoWait = { id: 'w1', openedAt: NOW, endsAt: NOW + 90_000 };
  const waiting = page({ session: agent({ question: 'Which color?', dialogQuestion: true, autoWait }) });

  test('follows the page messages, and goes when the service is lost', () => {
    const seen: unknown[] = [];
    herd.db.doc('auto/wait').onSnapshot((snap) => seen.push(snap.data()));
    herd.receive(page({ session: agent() }));
    herd.receive(waiting);
    herd.offline();
    expect(seen).toEqual([null, { ...autoWait, nowMs: NOW }, null]);
  });

  test('hold sends only the wait; it rejects when the message cannot go out', async () => {
    await herd.db.doc('auto/wait').hold('w1');
    expect(sent).toEqual([{ type: 'auto-hold', waitId: 'w1' }]);
    sendOk = false;
    await expect(herd.db.doc('auto/wait').hold('w1')).rejects.toMatchObject({ code: 'herd-offline' });
  });
});
