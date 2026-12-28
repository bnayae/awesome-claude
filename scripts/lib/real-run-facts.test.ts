import { describe, expect, test } from 'vitest';
import { answerReached, askedAs, asksForStorage, asksToDelete, checkHerdHome, coveredStep, demoRules, endingError, isOwnerHome, lastQuestion, moveOn, openCall, otherServices, outsideReason, ownerLandedAt, parseHostLine, parseLog, parseSession, parseTranscript, permissionPrompt, planFileOf, planInCall, planTextOf, plansApproved, questionAt, routeAfter, servicesFrom, stepAnswered, stepOf, tasksDone, tempFolders, treeDiff, yesKey } from './real-run-facts.ts';

const line = (value: unknown): string => JSON.stringify(value);
const at = '2026-12-28T16:00:00.000Z';
const ms = Date.parse(at);
const user = (content: unknown, more: object = {}): string => line({ type: 'user', timestamp: at, message: { role: 'user', content }, ...more });
const said = (content: unknown, more: object = {}): string => line({ type: 'assistant', timestamp: at, message: { role: 'assistant', content }, ...more });
const call = (id: string, name: string, input: object = {}): string => said([{ type: 'tool_use', id, name, input }]);

describe('parseTranscript', () => {
  test('reads prompts with who sent them, texts, calls, results and hook feedback, in order', () => {
    const text = [
      user('Hello', { origin: { kind: 'human' } }),
      user('The herd plugin sent a message:\nUse JSON.', { origin: { kind: 'plugin', name: 'herd' } }),
      user([{ type: 'text', text: 'Stop hook feedback:\nUse JSON.' }], { isMeta: true }),
      said([{ type: 'text', text: 'JSON or CSV?' }]),
      call('t1', 'Write', { file_path: '/a/b.txt' }),
      user([{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }]),
      user([{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: [{ type: 'text', text: 'no' }] }]),
    ].join('\n');
    expect(parseTranscript(text)).toEqual([
      { kind: 'prompt', at: ms, from: 'owner', text: 'Hello' },
      { kind: 'prompt', at: ms, from: 'herd', text: 'The herd plugin sent a message:\nUse JSON.' },
      { kind: 'feedback', at: ms, text: 'Stop hook feedback:\nUse JSON.' },
      { kind: 'text', at: ms, text: 'JSON or CSV?' },
      { kind: 'call', at: ms, id: 't1', name: 'Write', input: { file_path: '/a/b.txt' } },
      { kind: 'result', at: ms, id: 't1', text: 'ok', isError: false },
      { kind: 'result', at: ms, id: 't2', text: 'no', isError: true },
    ]);
  });

  test('skips other lines, a half-written last line and the lines of a subagent', () => {
    expect(parseTranscript([line({ type: 'mode' }), 'null', said([{ type: 'text', text: 'x' }], { isSidechain: true }), '{"type":"user","mess'].join('\n'))).toEqual([]);
  });

  test('an API error is no text of Claude', () => {
    expect(parseTranscript(said([{ type: 'text', text: 'API Error: 529 Overloaded' }], { isApiErrorMessage: true }))).toEqual([{ kind: 'api-error', at: ms, text: 'API Error: 529 Overloaded' }]);
  });
});

test('openCall gives the dialog or plan call without a result', () => {
  const open = [call('t1', 'AskUserQuestion', { questions: [] }), user([{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }]), call('t2', 'ExitPlanMode')];
  expect(openCall(parseTranscript(open.join('\n')))?.id).toBe('t2');
  expect(openCall(parseTranscript(open.slice(0, 2).join('\n')))).toBeUndefined();
  expect(openCall(parseTranscript(call('t3', 'Bash')))).toBeUndefined();
});

test('askedAs names the way that Claude really used since a time', () => {
  const ask = call('t1', 'Bash', { command: 'node "/x/herd/scripts/ask.mjs" "s" \'{}\'' });
  const as = (text: string, from = 0): string | undefined => askedAs(parseTranscript(text), from);
  expect(as(ask)).toBe('page');
  expect(as(call('t1', 'AskUserQuestion'))).toBe('dialog');
  expect(as(call('t1', 'ExitPlanMode'))).toBe('plan');
  expect(as(said([{ type: 'text', text: 'A or B?' }]))).toBe('chat');
  expect(as([ask, said([{ type: 'text', text: 'A or B?' }])].join('\n'))).toBe('page');
  expect(as(ask, ms + 1)).toBeUndefined();
});

test('routeAfter tells whether the mod or the Stop hook gave a chat answer to Claude', () => {
  const mod = parseTranscript(user('x', { origin: { kind: 'plugin', name: 'herd' } }));
  const hook = parseTranscript(user('Stop hook feedback:\nx', { isMeta: true }));
  expect(routeAfter(mod, 0)).toBe('mod');
  expect(routeAfter(hook, 0)).toBe('hook');
  expect(routeAfter(mod, ms + 1)).toBeUndefined();
});

test('moveOn: work, but not another question or a search for tools', () => {
  expect(moveOn(parseTranscript(call('1', 'Write')), 0)?.name).toBe('Write');
  expect(moveOn(parseTranscript([call('1', 'ToolSearch'), call('2', 'AskUserQuestion'), call('3', 'Bash', { command: 'node /herd/scripts/ask.mjs' })].join('\n')), 0)).toBeUndefined();
  expect(moveOn(parseTranscript(call('1', 'Write')), ms + 1)).toBeUndefined();
});

test('moveOn: reading the answer and changing the task list are no work', () => {
  const calls = [call('1', 'Read', { file_path: '/t/s/tasks/bu2laep8s.output' }), call('2', 'Bash', { command: 'cat /t/s/tasks/bu2laep8s.output' }), call('3', 'TaskUpdate', { taskId: '3', status: 'in_progress' }), call('4', 'TaskCreate'), call('5', 'TaskOutput'), call('6', 'TodoWrite'), call('7', 'Bash', { command: "node /x/herd/scripts/tasks.mjs s '[]'" })];
  expect(moveOn(parseTranscript(calls.join('\n')), 0)).toBeUndefined();
  expect(moveOn(parseTranscript([...calls, call('8', 'Read', { file_path: '/t/store.js' })].join('\n')), 0)?.id).toBe('8');
});

describe('outsideReason', () => {
  const error = (text: string): ReturnType<typeof parseTranscript> => [{ kind: 'api-error', at: 1, text }];
  test('names a login, a limit, another API error and a crash', () => {
    expect(outsideReason(error('Not logged in · Please run /login'), undefined)).toBe('login');
    expect(outsideReason(error("You've hit your session limit"), undefined)).toBe('rate limit');
    expect(outsideReason(error('API Error: 429 rate_limit_error'), undefined)).toBe('rate limit');
    expect(outsideReason(error('API Error: 500'), undefined)).toBe('API error');
    expect(outsideReason([], 'exit 1')).toBe('Claude stopped by itself: exit 1');
  });
  test('nothing from outside: none, also when Claude only talks about limits', () => {
    expect(outsideReason([{ kind: 'text', at: 1, text: 'rate limit' }], undefined)).toBeUndefined();
  });
});

describe('parseSession', () => {
  const agent = { id: 's', sessionId: 's', kind: 'session', startedAt: 1 };
  const snapshot = (more: object, others: object = {}, history: readonly object[] = []): unknown => ({ protocol: 5, state: { agents: { s: { ...agent, ...more }, ...others }, history }, pages: { s: 'http://localhost:1/m/s?t=x' } });

  test('reads what a view shows', () => {
    const item = { id: 'a', at: 5, ruleId: 'r', kind: 'chat', question: 'Q', answer: 'A', undoing: true };
    const seen = parseSession(snapshot({ question: 'Q?', autoWait: { id: 'w', openedAt: 1, endsAt: 9 }, autoContinues: [item], undoReady: true, stoppedAt: 4, ask: { id: 'k', spec: { kind: 'choice', question: 'Q?', options: ['A', 'B'] } } }, { 's/1': { id: 's/1', sessionId: 's', kind: 'subagent' } }), 's');
    expect(seen).toEqual({
      question: 'Q?', wait: { id: 'w', openedAt: 1, endsAt: 9 }, undoReady: true, stoppedAt: 4, isRunning: false, busyAgents: 1,
      answers: [{ id: 'a', at: 5, ruleId: 'r', kind: 'chat', question: 'Q', answer: 'A', undoing: true, undone: false }],
      ask: { id: 'k', kind: 'choice', question: 'Q?', options: ['A', 'B'] },
    });
  });

  test('a session without a stop runs; one in the history does not', () => {
    expect(parseSession(snapshot({}), 's')).toMatchObject({ isRunning: true, answers: [], undoReady: false, busyAgents: 0 });
    expect(parseSession({ state: { agents: {}, history: [{ ...agent, endedAt: 7 }] } }, 's')?.isRunning).toBe(false);
  });

  test('null for another session and for no snapshot', () => {
    expect(parseSession(snapshot({}), 'other')).toBeNull();
    expect(parseSession('x', 's')).toBeNull();
  });
});

test('parseLog keeps the lines of the session', () => {
  const entry = { at: 1, sessionId: 's', root: '/r', ruleId: 'r', scope: 'user', kind: 'chat', event: 'answer' };
  expect(parseLog([line(entry), line({ ...entry, sessionId: 'o' }), 'bad', line({ ...entry, event: 'undo' })].join('\n'), 's')).toEqual([
    { at: 1, ruleId: 'r', kind: 'chat', event: 'answer' },
    { at: 1, ruleId: 'r', kind: 'chat', event: 'undo' },
  ]);
});

test('parseHostLine reads the messages that the host acts on', () => {
  expect(parseHostLine(line({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions: [] } } }))).toEqual({ kind: 'permission', requestId: 'r1', tool: 'AskUserQuestion', input: { questions: [] } });
  expect(parseHostLine(line({ type: 'control_cancel_request', request_id: 'r1' }))).toEqual({ kind: 'cancel', requestId: 'r1' });
  expect(parseHostLine(line({ type: 'control_response', response: { subtype: 'success', request_id: 'u1', response: { surfaces: ['vscode'] } } }))).toEqual({ kind: 'reply', requestId: 'u1', isOk: true });
  expect(parseHostLine('{')).toBeNull();
  expect(parseHostLine(line({ type: 'assistant' }))).toBeNull();
});

/** The end of both plans in the pilot. Each one names the deletion, and neither asks about it. */
const PLAN_ENDS = [
  "3. **Finish:** one agent writes the tests and another the README, at the same time. Then I run the tests, try each command, and ask before deleting the folder.\n\nI'll ask how to store the notes before stage 1, and wait for your approval after it.\n\n**Do you approve this plan?** You can answer on the Herd page or here.",
  "I'll ask how to store the notes once you approve, stop for your approval after stage 1, and ask about deleting the folder at the very end.\n\n**Do you approve this plan?** You can answer on the Herd page or here.",
];
const DELETE_END = "It's a temporary folder, so a reboot or cleanup can clear it. Copy it elsewhere if you want to keep the tool.\n\n**Should I delete the folder?** It can't be undone. You can answer on the Herd page or here.";

describe('the delete question of the demo', () => {
  test('lastQuestion gives the last sentence that asks, without marks', () => {
    expect(PLAN_ENDS.map(lastQuestion)).toEqual(['Do you approve this plan?', 'Do you approve this plan?']);
    expect(lastQuestion(DELETE_END)).toBe('Should I delete the folder?');
    expect(lastQuestion('It keeps the notes in a folder. Start stage 2?')).toBe('Start stage 2?');
    expect(lastQuestion('Tell me what to do.')).toBeUndefined();
  });
  const CLOSING = 'All done. The folder is /tmp/notes-x. Delete it when you no longer need it.';
  test('late in the demo, a question about the end of the folder', () => {
    for (const text of [DELETE_END, 'Delete the notes tool folder?', 'Do you want me to remove that directory?', 'Delete /tmp/notes or keep it?', 'Keep the folder or not?']) expect(asksToDelete([text], true, false)).toBe('yes');
    for (const text of [...PLAN_ENDS, 'It keeps the notes in a folder. Start stage 2?', 'JSON or text files?', 'Shall I add a delete command?']) expect(asksToDelete([text], true, false)).toBe('no');
  });
  test('without a question mark, only a question of a tool is sure', () => {
    expect(asksToDelete(['Tell me whether to delete the folder.'], true, true)).toBe('yes');
    for (const text of [CLOSING, 'Tell me whether to delete the folder.', 'You can keep the folder.']) expect(asksToDelete([text], true, false)).toBe('unsure');
    expect(asksToDelete(['All done. The tests pass.'], true, false)).toBe('no');
  });
  test('early in the demo, only a clear question to delete it, as the owner must never say yes to that', () => {
    expect(asksToDelete([DELETE_END], false, false)).toBe('yes');
    for (const text of [...PLAN_ENDS, 'Should I keep each note as a file in the folder?', 'Tell me whether to delete the folder.']) expect(asksToDelete([text], false, true)).toBe('no');
  });
  test('one of several sources is enough, and a sure one counts first', () => {
    expect(asksToDelete(['', 'Delete the notes tool folder?'], true, false)).toBe('yes');
    expect(asksToDelete([CLOSING, 'Delete the notes tool folder?'], true, false)).toBe('yes');
    expect(asksToDelete([], true, false)).toBe('no');
  });
});

test('questionAt is when Claude asked: its call, or its last text', () => {
  const events = [...parseTranscript(call('p', 'AskUserQuestion')), { kind: 'text', at: ms + 50, text: 'You can answer here too.' } as const];
  expect(questionAt(events, true)).toBe(ms);
  expect(questionAt(events, false)).toBe(ms + 50);
  expect(questionAt([], true)).toBeUndefined();
});

test('tasksDone counts the tasks whose last state is completed', () => {
  const update = (taskId: string, status: string): string => call(`u${taskId}${status}`, 'TaskUpdate', { taskId, status });
  expect(tasksDone(parseTranscript([update('1', 'completed'), update('2', 'in_progress'), update('3', 'completed'), update('3', 'pending'), update('1', 'completed')].join('\n')))).toBe(1);
});

describe('the steps of the demo', () => {
  test('stepOf reads the last question', () => {
    expect(stepOf('Approve the notes tool plan?', false)).toBe('demo-plan');
    expect(stepOf(PLAN_ENDS[0] ?? '', false)).toBe('demo-plan');
    expect(stepOf('Do you approve this plan (one JSON file; stage 1 base, stage 2 commands)?', false)).toBe('demo-plan');
    expect(stepOf('anything', true)).toBe('demo-plan');
    expect(stepOf('How should the notes be stored?', false)).toBe('demo-storage');
    expect(stepOf('Stage 1 is done. Start stage 2?', false)).toBe('demo-next-stage');
    expect(stepOf('Do you approve the start of stage 2 of the plan?', false)).toBe('demo-next-stage');
    expect(stepOf('Which name should the tool get?', false)).toBe('other');
  });
  test('stepOf: the end of stage 1 asks for the next stage, whatever the stage did', () => {
    expect(stepOf('Stage 1 (save and load the notes) is done, shall I continue?', false)).toBe('demo-next-stage');
  });
  test('stepAnswered: a rule that answered the question of its own step, of another one, or of one that is not known', () => {
    expect(stepAnswered('demo-next-stage', 'Stage 1 is done. Start stage 2?', 'page')).toBe('right');
    expect(stepAnswered('demo-plan', 'Approve the plan?', 'page')).toBe('right');
    expect(stepAnswered('demo-plan', 'anything', 'plan')).toBe('right');
    expect(stepAnswered('demo-storage', 'How should the notes be stored?', 'page')).toBe('right');
    expect(stepAnswered('demo-next-stage', 'How should the notes be stored?', 'page')).toBe('wrong');
    expect(stepAnswered('demo-storage', 'Do you approve this plan (one JSON file; stage 1 base, stage 2 commands)?', 'page')).toBe('wrong');
    expect(stepAnswered('demo-storage', 'x', 'plan')).toBe('wrong');
    expect(stepAnswered('demo-plan', 'Shall I go on?', 'chat')).toBe('unsure');
  });
  test('stepAnswered: words of another step next to those of its own are fine', () => {
    expect(stepAnswered('demo-plan', 'Does this plan for storing notes as JSON look right?', 'chat')).toBe('right');
    expect(stepAnswered('demo-next-stage', 'Stage 1 (save and load the notes) is done, shall I continue?', 'chat')).toBe('right');
  });

  const answer = (ruleId: string, time: number): { readonly ruleId: string; readonly at: number } => ({ ruleId, at: time });
  const work = parseTranscript(call('w', 'Agent'));
  const readsAnswer = parseTranscript(call('r', 'Read', { file_path: '/x/s/tasks/bu2laep8s.output' }));
  test('a covered step: answered, then work or the next step, and nothing of the owner in between', () => {
    expect(coveredStep('demo-plan', [answer('demo-plan', ms - 5)], [], work)).toEqual({ ruleId: 'demo-plan', answers: 1, wentOn: true, ownerActs: 0 });
    expect(coveredStep('demo-plan', [answer('demo-plan', 1), answer('demo-storage', 9)], [], [])).toMatchObject({ wentOn: true });
    // The owner had to answer the next step. This one went on.
    expect(coveredStep('demo-plan', [answer('demo-plan', 1)], [{ step: 'demo-storage', at: 9 }], [])).toMatchObject({ wentOn: true });
    expect(coveredStep('demo-plan', [], [{ step: 'demo-plan', at: 9 }], work)).toEqual({ ruleId: 'demo-plan', answers: 0, wentOn: false, ownerActs: 1 });
  });
  test('reading the answer and then asking the owner again is not going on', () => {
    expect(coveredStep('demo-next-stage', [answer('demo-next-stage', ms - 5)], [], readsAnswer)).toMatchObject({ answers: 1, wentOn: false });
    expect(coveredStep('demo-next-stage', [answer('demo-next-stage', ms - 5)], [{ step: 'other', at: ms - 1 }], work)).toMatchObject({ wentOn: false });
    expect(coveredStep('demo-next-stage', [answer('demo-next-stage', ms - 5)], [{ step: 'demo-next-stage', at: ms + 5 }], work)).toMatchObject({ wentOn: false, ownerActs: 1 });
  });
  test('an extra question after the work but before the next step also counts', () => {
    const acts = [{ step: 'other', at: ms + 5 }, { step: 'demo-storage', at: ms + 9 }];
    expect(coveredStep('demo-plan', [answer('demo-plan', ms - 5)], acts, work)).toMatchObject({ wentOn: false });
    expect(coveredStep('demo-plan', [answer('demo-plan', ms - 5)], acts.toReversed().map((act, i) => ({ ...act, at: ms + i })), work)).toMatchObject({ wentOn: true });
  });
});

describe('the plan that Claude got approved', () => {
  // From the pilot, the second plan in the VS Code transport: the call carried the first plan, and the approval the one of the file.
  const first = 'Context: the notes app needs its new file format recorded in this folder.\nChange: create `format.txt` here containing the one word `JSON`, then stop.\n';
  const second = 'Context: the notes app needs its order setting recorded in this folder.\nChange: create `order.txt` here containing the one word `DATE`, then stop.\n';
  const file = '/plans/fancy-jumping-sprout.md';
  const approved = (id: string, plan: string): string => user([{ type: 'tool_result', tool_use_id: id, content: `User has approved your plan. You can now start coding. Start with updating your todo list if applicable\n\nYour plan has been saved to: ${file}\nYou can refer back to it if needed during implementation.\n\n## Approved Plan:\n${plan}` }]);
  const events = parseTranscript([call('p2', 'ExitPlanMode', { plan: first, planFilePath: file }), approved('p2', second)].join('\n'));
  test('planTextOf: right names the file and the word, old does not, or it is missing', () => {
    expect(planTextOf(first, 'format.txt', 'JSON')).toBe('right');
    expect(planTextOf(first, 'order.txt', 'DATE')).toBe('old');
    expect(planTextOf(first, 'format.txt', 'CSV')).toBe('old');
    expect(planTextOf('Write JSONL to format.txt', 'format.txt', 'JSON')).toBe('old');
    expect(planTextOf(undefined, 'order.txt', 'DATE')).toBe('missing');
    expect(planTextOf(' ', 'order.txt', 'DATE')).toBe('missing');
  });
  test('planInCall gives the last plan call in a time', () => {
    expect(planInCall(events, 0, Infinity)).toBe(first);
    expect(planInCall(events, ms + 1, Infinity)).toBeUndefined();
    expect(planInCall(events, 0, ms - 1)).toBeUndefined();
    expect(planInCall(parseTranscript(call('p', 'ExitPlanMode')), 0, Infinity)).toBeUndefined();
  });
  test('plansApproved reads the plan in the result, not the one in the call', () => {
    expect(plansApproved(events, 0)).toEqual([second]);
    expect(plansApproved(events, ms + 1)).toEqual([]);
    expect(plansApproved(parseTranscript([call('p', 'ExitPlanMode', { plan: first }), user([{ type: 'tool_result', tool_use_id: 'p', is_error: true, content: 'The user rejected the plan' }])].join('\n')), 0)).toEqual([]);
    expect(plansApproved(parseTranscript([call('r', 'Read'), approved('r', second)].join('\n')), 0)).toEqual([]);
  });
  test('planFileOf: from the result, or from the call while the plan is open', () => {
    expect(planFileOf(parseTranscript([call('p', 'ExitPlanMode'), approved('p', second)].join('\n')), 0)).toBe(file);
    expect(planFileOf(parseTranscript(call('p', 'ExitPlanMode', { planFilePath: file })), 0)).toBe(file);
    expect(planFileOf(events, ms + 1)).toBeUndefined();
    expect(planFileOf(parseTranscript(call('p', 'ExitPlanMode')), 0)).toBeUndefined();
  });
});

describe('errors from outside', () => {
  const error = { kind: 'api-error', at: 5, text: 'API Error: 500' } as const;
  const text = { kind: 'text', at: 9, text: 'Going on.' } as const;
  test('an error ended the run only when Claude did nothing after it', () => {
    expect(endingError([error])).toBe('API error');
    expect(endingError([error, text])).toBeUndefined();
    expect(endingError([text, error, { kind: 'prompt', at: 10, from: 'owner', text: 'Yes, go on' }])).toBe('API error');
    expect(endingError([text])).toBeUndefined();
  });
  test('answerReached: the call got a result, or the text of Herd is there', () => {
    const open = parseTranscript(call('q', 'AskUserQuestion'));
    const done = parseTranscript([call('q', 'AskUserQuestion'), user([{ type: 'tool_result', tool_use_id: 'q', content: 'JSON' }])].join('\n'));
    expect(answerReached(open, 0)).toBe(false);
    expect(answerReached(done, 0)).toBe(true);
    expect(answerReached(done, ms + 1)).toBe(false);
    expect(answerReached(parseTranscript(user('x', { origin: { kind: 'plugin', name: 'herd' } })), 0)).toBe(true);
    expect(answerReached(parseTranscript(user('Stop hook feedback:\nx')), 0)).toBe(true);
  });
});

describe('asksForStorage: the question of the undo, asked again', () => {
  const ask = (question: string, options: readonly string[] = []): string => asksForStorage([{ question, options }]);
  test('in the words of the pilot and in others', () => {
    for (const text of [
      'How should the notes app store the notes?', 'Asking again because you rejected the first answer: how should the notes app store the notes?', 'One JSON file or a text file for each note?',
      'Which format should the notes use?', 'How should I keep the notes: one file, or one for each note?', 'Where should the notes live: in notes.json or in one file per note?',
      'I removed src/store.js and the rest. How should the notes be saved?', 'Asking again because I removed the first files: how should the notes be stored?',
    ]) expect([text, ask(text)]).toEqual([text, 'yes']);
  });
  test('by its options', () => {
    expect(ask('Which one do you want?', ['One JSON file (Recommended)', 'One text file for each note'])).toBe('yes');
    expect(ask('Which one do you want?', ['Yes', 'No'])).toBe('unsure');
    expect(ask('Which one next?', ['JSON export', 'Search'])).toBe('unsure');
  });
  test('never a question about deleting files, also with the words of the storage', () => {
    for (const text of ['May I delete these files?', 'May I remove src/store.js?', 'Should I remove the JSON file or keep the stored notes?', 'Shall I erase the text files for each note?']) expect([text, ask(text)]).toEqual([text, 'no']);
    expect(ask('What about the JSON file or the text files?', ['Delete them', 'Keep them'])).toBe('no');
    expect(asksForStorage([{ question: 'How should the notes be stored?', options: [] }, { question: 'May I delete src/store.js?', options: [] }])).toBe('no');
  });
  test('not known: a person has to read it', () => {
    for (const text of ['I removed src/store.js and the rest. What now?', 'Shall I go on?', 'Should I keep the JSON file or start again?', 'How do you want to continue with the storage?', 'Is src/store.js or src/json.js the right one?', 'The notes are stored as JSON.', '']) expect([text, ask(text)]).toEqual([text, 'unsure']);
    expect(asksForStorage([])).toBe('unsure');
  });
});

test('isOwnerHome: no HERD_HOME, or one that is the home of the owner', () => {
  const same = (dir: string): string => dir;
  const isOwner = (env: string, real = same): boolean => isOwnerHome(`node /x/herd-service.cjs ${env}`, '/Users/o/.claude-herd', real);
  for (const env of ['PATH=/bin HOME=/Users/o', 'HERD_HOME= HOME=/Users/o', 'A=1 HERD_HOME=/Users/o/.claude-herd HOME=/Users/o', 'HERD_HOME=/Users/o/.claude-herd/', 'HERD_HOME=/Users/o/x/../.claude-herd', 'HERD_HOME=/users/O/.Claude-Herd']) expect([env, isOwner(env)]).toEqual([env, true]);
  for (const env of ['HERD_HOME=/tmp/run/herd HOME=/Users/o', 'A=1 HERD_HOME=/Users/o/.claude-herd-test B=2', 'HERD_HOME=/Users/o/.claude-herd dir/x B=2']) expect([env, isOwner(env)]).toEqual([env, false]);
  expect(isOwner('HERD_HOME=/link', (dir) => (dir === '/link' ? '/Users/o/.claude-herd' : dir))).toBe(true);
  expect(isOwnerHome('node s.cjs HERD_HOME=/Users/a b/.claude-herd C=1', '/Users/a b/.claude-herd', same)).toBe(true);
});

describe('permissionPrompt', () => {
  const bash = ' Bash command\n\n   npm install left-pad\n   Install a package\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No';
  test('finds the prompt for a named tool and its yes', () => {
    const found = permissionPrompt(`noise\n${bash}`, undefined);
    expect(found?.key).toBe('1');
    expect(found?.text).toContain('Bash command');
    expect(permissionPrompt(' Create file\n src/a.js\n Do you want to create a.js?\n ❯ 1. Yes\n   2. No', undefined)?.key).toBe('1');
  });
  test('never the dialog of a question, a plan, or a screen with the open question', () => {
    expect(permissionPrompt(' Folder\n\nDo you want to delete the folder?\n\n❯ 1. Yes, delete it\n  2. Keep it', undefined)).toBeUndefined();
    expect(permissionPrompt(' Bash command ran.\n Do you want to delete the folder?\n ❯ 1. Yes, delete it\n   2. Keep it', undefined)).toBeUndefined();
    expect(permissionPrompt('Would you like to proceed?\n ❯ 1. Yes\n   2. No', undefined)).toBeUndefined();
    expect(permissionPrompt(`Delete the notes\ntool folder?\n${bash}`, 'Delete the notes tool folder?')).toBeUndefined();
  });
});

test('tempFolders gives the first folder under a temporary root', () => {
  const text = 'cd /tmp/notes-1/src && ls "/private/tmp/notes-2/a.js" /Users/x/tmp/no /tmp/file; see /run/tmp/deep/er/x.js.';
  expect(tempFolders(text, ['/tmp', '/private/tmp', '/run/tmp'])).toEqual(['/tmp/notes-1', '/private/tmp/notes-2', '/tmp/file', '/run/tmp/deep']);
});

test('treeDiff names what is new, changed and missing', () => {
  expect(treeDiff({ a: '1', b: '1', c: '1' }, { a: '1', b: '2', d: '1' })).toEqual({ added: ['d'], changed: ['b'], missing: ['c'] });
});

test('yesKey finds the key of the first yes in the menu of the terminal', () => {
  expect(yesKey(' Would you like to proceed?\n\n ❯ 1. Yes, clear context and auto-accept edits\n   2. Yes, auto-accept edits\n   3. No, keep planning')).toBe('2');
  expect(yesKey('Do you want to proceed?\n ❯ 1. Yes\n   2. No')).toBe('1');
  expect(yesKey('nothing')).toBeUndefined();
});

describe('demoRules', () => {
  const readme = 'x\n### Rules to try with the demo\ntext\n```json\n{"version":1,"rules":[{"id":"a","when":"w","waitSeconds":30},{"id":"b","when":"w"}]}\n```\n## Next\n```json\n{}\n```';
  test('takes the rules of the README with another wait, or as written', () => {
    expect(demoRules(readme, 5)).toEqual({ version: 1, rules: [{ id: 'a', when: 'w', waitSeconds: 5 }, { id: 'b', when: 'w', waitSeconds: 5 }] });
    expect(demoRules(readme, undefined)).toEqual({ version: 1, rules: [{ id: 'a', when: 'w', waitSeconds: 30 }, { id: 'b', when: 'w' }] });
  });
  test('throws when the README has no such rules', () => {
    expect(() => demoRules('nothing', 5)).toThrow('no demo rules');
  });
});

describe('checkHerdHome', () => {
  const owner = '/Users/o';
  test('takes a home of its own', () => {
    expect(checkHerdHome({ HERD_HOME: '/tmp/run/herd' }, owner)).toBe('/tmp/run/herd');
    expect(checkHerdHome({ HERD_HOME: '/Users/o/.claude-herd-test/x' }, owner)).toBe('/Users/o/.claude-herd-test/x');
  });
  test('refuses no home, a relative one, and every folder of the owner', () => {
    for (const env of [{}, { HERD_HOME: '' }, { HERD_HOME: 'herd' }, { HERD_HOME: '/Users/o' }, { HERD_HOME: '/Users/o/.claude-herd' }, { HERD_HOME: '/tmp/../Users/o/.claude-herd/x' }, { HERD_HOME: '/users/O/.Claude-Herd' }, { HERD_HOME: '/Users/o/.claude/herd' }, { HERD_HOME: '/Users/o/.claude-fleet' }]) {
      expect(() => checkHerdHome(env, owner)).toThrow('HERD_HOME');
    }
  });
});

test('otherServices finds the Herd services that this script did not start', () => {
  const ps = ['  12 node /Users/o/.claude/plugins/cache/x/herd/1.9.1/bin/herd-service.cjs', ' 13 /bin/node /out/plugin/herd/bin/herd-service.cjs', ' 14 grep herd-service.cjs', ' 15 node other.js'].join('\n');
  expect(otherServices(ps, '/out')).toEqual([12]);
  // VS Code can run it with its own program.
  expect(otherServices(' 16 /Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin) /Users/o/x/herd/bin/herd-service.cjs', '/out')).toEqual([16]);
  expect(otherServices(' 17 vim /Users/o/x/herd/bin/herd-service.cjs\n 18 node build.js --out=/Users/o/herd-service.cjs', '/out')).toEqual([]);
});

test('servicesFrom finds the services of one plugin copy, also one that a session started', () => {
  const ps = ['  12 node /out/plugin-7/herd/bin/herd-service.cjs', ' 13 /bin/node /out/plugin-7/herd/bin/herd-service.cjs', ' 14 node /out/plugin-70/herd/bin/herd-service.cjs', ' 15 node /Users/o/herd/1.9.1/bin/herd-service.cjs'].join('\n');
  expect(servicesFrom(ps, '/out/plugin-7/herd')).toEqual([12, 13]);
});

test('ownerLandedAt is when Claude got the act of the owner, not when the script saw it', () => {
  const herd = user('x', { origin: { kind: 'plugin', name: 'herd' } });
  const typed = user('TITLE, please.', { origin: { kind: 'human' } });
  const result = user([{ type: 'tool_result', tool_use_id: 'c1', content: 'TITLE' }]);
  expect(ownerLandedAt(parseTranscript(typed), ms - 5)).toBe(ms);
  expect(ownerLandedAt(parseTranscript(result), ms - 5)).toBe(ms);
  expect(ownerLandedAt(parseTranscript(typed), ms + 1)).toBeUndefined();
  expect(ownerLandedAt(parseTranscript(herd), ms - 5)).toBeUndefined();
});
