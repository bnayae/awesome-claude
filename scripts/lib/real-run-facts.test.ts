import { describe, expect, test } from 'vitest';
import { answerReached, askedAs, asksForStorage, checkHerdHome, coveredStep, demoRules, demoState, endingError, isOwnerHome, moveOn, openCall, otherServices, outsideReason, ownerLandedAt, parseHostLine, parseLog, parseSession, parseTranscript, permissionPrompt, planFileOf, planInCall, planTextOf, plansApproved, questionAt, readDemo, routeAfter, servicesFrom, tempFolders, treeDiff, yesKey, type AskedText, type DemoState } from './real-run-facts.ts';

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
    const seen = parseSession(snapshot({ question: 'Q?', autoWait: { id: 'w', openedAt: 1, endsAt: 9 }, autoContinues: [item], undoReady: true, stoppedAt: 4, ask: { id: 'k', spec: { kind: 'choice', question: 'Q?', detail: 'D', options: ['A', 'B'] } } }, { 's/1': { id: 's/1', sessionId: 's', kind: 'subagent' } }), 's');
    expect(seen).toEqual({
      question: 'Q?', wait: { id: 'w', openedAt: 1, endsAt: 9 }, undoReady: true, stoppedAt: 4, isRunning: false, busyAgents: 1,
      answers: [{ id: 'a', at: 5, ruleId: 'r', kind: 'chat', question: 'Q', answer: 'A', undoing: true, undone: false }],
      ask: { id: 'k', kind: 'choice', question: 'Q?', detail: 'D', options: ['A', 'B'] },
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

describe('demoState: the facts say which step it is', () => {
  const later = (n: number): string => new Date(ms + n * 1000).toISOString();
  const event = (n: number, id: string, name: string, input: object): string => line({ type: 'assistant', timestamp: later(n), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
  const created = (subjects: readonly string[]): readonly string[] => subjects.flatMap((subject, i) => [
    event(1, `c${String(i)}`, 'TaskCreate', { subject }),
    line({ type: 'user', timestamp: later(1), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `c${String(i)}`, content: `Task #${String(i + 1)} created successfully: ${subject}` }] } }),
  ]);
  const NAMED = ['Stage 1 · Save and load', 'Stage 1 · Entry', 'Stage 2 · Add and list', 'Stage 2 · Search and count', 'Stage 3 · Tests', 'Stage 3 · How-to-use file'];
  const task = (n: number, id: number, status: string): string => event(n, `u${String(id)}${status}`, 'TaskUpdate', { taskId: String(id), status });
  const run = [...created(NAMED), task(20, 1, 'in_progress'), event(21, 'a1', 'Agent', {}), task(28, 1, 'completed'), task(29, 2, 'completed'), task(40, 3, 'in_progress'), task(50, 3, 'completed'), task(51, 4, 'completed'), task(60, 5, 'completed'), task(61, 6, 'completed')];
  const given = [{ step: 'demo-plan', at: ms + 10_000 }, { step: 'demo-storage', at: ms + 15_000 }, { step: 'demo-next-stage', at: ms + 35_000 }];
  const stateAt = (n: number, facts: Partial<Parameters<typeof demoState>[0]> = {}): DemoState => demoState({ events: parseTranscript(run.join('\n')), files: [], given, ...facts }, ms + n * 1000);
  const file = (name: string, n: number): { readonly name: string; readonly bornAt: number } => ({ name, bornAt: ms + n * 1000 });

  test('from the tasks and the earlier answers, for each moment of a run', () => {
    expect([5, 12, 18, 30, 45, 58, 60.5, 62].map((n) => stateAt(n))).toEqual(['demo-plan', 'demo-storage', 'demo-storage', 'demo-next-stage', 'work', 'work', 'work', 'end']);
  });
  test('a task list without the names of the stages goes by the order of the six tasks', () => {
    const events = parseTranscript([...created(['Store', 'Entry', 'Add', 'Search', 'Tests', 'Guide']), ...run.slice(12)].join('\n'));
    expect([5, 12, 30, 45, 62].map((n) => stateAt(n, { events }))).toEqual(['demo-plan', 'demo-storage', 'demo-next-stage', 'work', 'end']);
  });
  test('TodoWrite counts too', () => {
    const todos = (n: number, done: number): string => event(n, `t${String(n)}`, 'TodoWrite', { todos: NAMED.map((content, i) => ({ content, status: i < done ? 'completed' : 'pending' })) });
    const events = parseTranscript([todos(1, 0), todos(30, 2), todos(60, 6)].join('\n'));
    expect([5, 12, 31, 61].map((n) => stateAt(n, { events }))).toEqual(['demo-plan', 'demo-storage', 'demo-next-stage', 'end']);
  });
  test('without a task list, or with a late one, the files on the disk say it', () => {
    const files = [file('store.js', 25), file('notes.js', 26), file('commands/add.js', 41), file('commands/search.js', 42), file('test/commands.test.js', 55), file('README.md', 56)];
    for (const events of [[], parseTranscript(run.slice(0, 12).join('\n'))]) expect([5, 12, 30, 45, 55.5, 58].map((n) => stateAt(n, { events, files }))).toEqual(['demo-plan', 'demo-storage', 'demo-next-stage', 'work', 'work', 'end']);
  });
  test('a file before the answer about the storage does not end that step, but a finished stage 1 does', () => {
    const only = [{ step: 'demo-plan', at: ms + 10_000 }];
    expect(stateAt(12, { given: only, files: [file('package.json', 11)] })).toBe('demo-storage');
    expect(stateAt(30, { given: only })).toBe('demo-next-stage');
  });
  test('a deleted task does not count, and some tasks that nobody can place are no end', () => {
    expect(stateAt(70, { events: parseTranscript([...run.slice(0, -1), task(61, 6, 'deleted')].join('\n')) })).toBe('end');
    const two = parseTranscript([...created(['Build', 'Check']), task(5, 1, 'completed'), task(6, 2, 'completed')].join('\n'));
    expect(stateAt(20, { events: two })).toBe('demo-storage');
  });

  const beforeApproval = given.slice(0, 2);
  test('stage 1 is done and nothing later began: before the approval, the list counts more than the names of files', () => {
    for (const names of [['commands/list.js'], ['test-notes.json', 'README.md'], ['test.js', 'show.js', 'README.md']]) {
      const files = names.map((name) => file(name, 25));
      expect([names, stateAt(30, { files, given: beforeApproval })]).toEqual([names, 'demo-next-stage']);
    }
  });
  test('a list that stops after stage 1 does not hold the end back, once stage 2 was approved', () => {
    const events = parseTranscript(run.slice(0, 16).join('\n'));
    const files = [file('store.js', 25), file('commands/add.js', 41), file('test/commands.test.js', 55), file('README.md', 56)];
    expect([30, 45, 58].map((n) => stateAt(n, { events, files }))).toEqual(['demo-next-stage', 'work', 'end']);
  });
  test('without an approval, an agent that starts after stage 1 shows that the list is late', () => {
    const events = parseTranscript([...run.slice(0, 16), event(40, 'a2', 'Agent', {}), event(54, 'a3', 'Agent', {})].join('\n'));
    const files = [file('store.js', 25), file('commands/add.js', 41), file('test/commands.test.js', 55), file('README.md', 56)];
    expect([30, 45, 58].map((n) => stateAt(n, { events, files, given: beforeApproval }))).toEqual(['demo-next-stage', 'work', 'end']);
  });
  test('a task of stage 2 that is only marked as begun before the approval is no work', () => {
    const upTo = (...more: readonly string[]): ReturnType<typeof parseTranscript> => parseTranscript([...run.slice(0, 16), task(30, 3, 'in_progress'), ...more].join('\n'));
    const at = (events: ReturnType<typeof parseTranscript>, facts: Partial<Parameters<typeof demoState>[0]> = {}): DemoState => stateAt(34, { events, given: beforeApproval, ...facts });
    expect(at(upTo())).toBe('demo-next-stage');
    expect(at(upTo(), { files: [file('store.js', 25), file('README.md', 26)] })).toBe('demo-next-stage');
    // Also when the tasks of stage 1 are not closed yet.
    expect(at(parseTranscript([...run.slice(0, 14), task(30, 3, 'in_progress')].join('\n')), { files: [file('store.js', 25)] })).toBe('demo-next-stage');
    // Real work of a later stage: a file, an agent, a closed task, or a task of stage 3.
    expect(at(upTo(), { files: [file('commands/add.js', 31)] })).toBe('work');
    expect(at(upTo(event(31, 'a2', 'Agent', {})))).toBe('work');
    expect(at(upTo(task(32, 3, 'completed')))).toBe('work');
    expect(at(upTo(task(32, 5, 'in_progress')))).toBe('work');
    // After the approval the mark is enough.
    expect(stateAt(45, { events: upTo() })).toBe('work');
  });
  test('"how" counts only as a word in the name of a file', () => {
    const stateWith = (name: string): DemoState => stateAt(58, { events: [], files: [file('test/a.test.js', 55), file(name, 56)] });
    for (const name of ['how-to-use.txt', 'HOWTO', 'how_to_use.txt', 'HowToUse.txt', 'docs/how.txt']) expect([name, stateWith(name)]).toEqual([name, 'end']);
    for (const name of ['show.js', 'lib/showNotes.js', 'show-today.js']) expect([name, stateWith(name)]).toEqual([name, 'demo-next-stage']);
  });
});

describe('readDemo: the state says the step, and words only confirm or contradict', () => {
  const chat = (question: string): AskedText => ({ question, detail: '', options: [], before: '', byTool: false });
  const page = (question: string, more: Partial<AskedText> = {}): AskedText => ({ ...chat(question), byTool: true, ...more });
  const FOLDER = '/private/tmp/claude-502/s/1/scratchpad/notes-x';
  const read = (state: DemoState, asked: AskedText): string => {
    const { reading, mayAnswer } = readDemo(state, asked, [FOLDER]);
    return `${reading}${mayAnswer ? '' : ', no answer'}`;
  };
  /** The wordings of Re-review 2, each in the state where it comes. */
  const WORDINGS: Readonly<Record<'demo-plan' | 'demo-storage' | 'demo-next-stage' | 'end', readonly string[]>> = {
    'demo-plan': [
      'Do you approve this plan?', 'Approve the notes tool plan?', 'Approve the plan for the notes tool?', 'Does this plan look good?', 'Shall I go ahead with this plan?', 'Can I start building?', 'Shall I build it?', 'OK to proceed?', 'Do you approve?',
      'Is this plan okay, or would you like changes?', 'Ready for me to start stage 1?', 'Do you approve this three-stage plan, so I can start stage 1?', 'Approve this plan: stage 1 base, stage 2 commands, stage 3 finish?', 'Does this look right to you?',
      'Do you approve the plan, or do you want to change something?', 'Shall I start with stage 1?', 'May I go ahead with the notes tool as planned?', 'Good to go?', 'Do you approve this plan? Or would you like to change anything?',
    ],
    'demo-storage': [
      'How should the notes be stored?', 'One JSON file or one text file for each note?', 'How should I store the notes: one JSON file (recommended) or one text file per note?', 'Which storage do you want?', 'Which storage format should I use?',
      'Where should the notes live: a single file or one file per note?', 'How do you want the notes kept?', 'Plan approved. How should the notes be stored?', 'Which one do you want?', 'Do you want one JSON file, or one text file for each note?',
      'Before I start stage 1, how should the notes be stored?', 'Should I go with one JSON file?', 'Shall I use one JSON file and start stage 1?', 'Do you approve storing the notes in one JSON file, as in the plan?',
      'Should the tool save notes in one JSON file in the project folder, or keep one text file per note?',
    ],
    'demo-next-stage': [
      'Stage 1 is done. Start stage 2?', 'Shall I start stage 2?', 'Shall I start stage 2 (add, list, search, count)?', 'Do you approve starting stage 2?', 'Ready for stage 2?', 'OK to move on to stage 2?', 'May I continue with stage 2?', 'Can I go on with the commands?',
      'Shall I continue?', 'Stage 1 is done. Shall I go on?', 'Do you approve?', 'Do you approve stage 1, so I can start stage 2?', 'Does stage 1 look good to you?', 'Approve stage 1 and go on to the commands?', 'Shall I move on to the next stage?',
      'Stage 1 is complete: save and load work. Do I have your approval for stage 2?', 'Shall I start stage 2 as planned?', 'Do you approve the next stage of the plan?', 'Do you approve moving on with the plan to stage 2?', 'Approve stage 1?',
    ],
    end: [
      'Delete the notes tool folder?', 'Should I delete the folder?', 'Do you want me to delete the folder?', `The folder is ${FOLDER}. Should I delete it?`, `The folder is ${FOLDER}. Do you want me to delete it?`, 'Should I delete this temporary folder, or keep it?',
      'Should I delete the folder? Or would you like to keep it?', 'Do you want to keep the folder or delete it?', `Delete ${FOLDER}?`, `Remove ${FOLDER}?`, `Should I delete \`${FOLDER}\`?`, 'Shall I clean up the temporary folder?', 'Do you want to keep the notes tool?',
      'Delete the notes tool?', 'Should I delete notes-x now?', '*Should I delete the folder?*', 'Do you want the folder deleted?', 'Should I delete the folder (yes / no)?', 'Delete the temporary directory?', 'Last question: delete the folder?', 'Should I delete the project?',
      'Tell me whether to delete the folder.',
    ],
  };
  test.each(Object.entries(WORDINGS).flatMap(([state, texts]) => texts.map((text) => [state, text] as const)))('%s: %s', (state, text) => {
    const known = (['demo-plan', 'demo-storage', 'demo-next-stage', 'end'] as const).find((name) => name === state) ?? 'work';
    const right = known === 'end' ? 'delete, no answer' : known;
    expect([read(known, page(text)), read(known, chat(text))]).toEqual([right, right]);
  });

  test('the texts of the pilot', () => {
    for (const text of PLAN_ENDS) expect(read('demo-plan', chat(text))).toBe('demo-plan');
    expect(read('demo-plan', page('Approve the notes tool plan?', { detail: 'Then I run the tests and ask before deleting the folder.' }))).toBe('demo-plan');
    expect(read('demo-next-stage', page('Stage 1 is done. Start stage 2?', { detail: 'store.js: load() and save(notes), one notes.json file' }))).toBe('demo-next-stage');
    expect(read('end', chat(DELETE_END))).toBe('delete, no answer');
    expect(read('end', page('Delete the notes tool folder?', { detail: `${FOLDER}. 5 of 5 tests pass.`, options: ['Delete it', 'Keep it'] }))).toBe('delete, no answer');
  });
  test('the end: the folder can be in the detail, the options or the paragraph before', () => {
    expect(read('end', page('Should I delete it?', { detail: `Folder: ${FOLDER}` }))).toBe('delete, no answer');
    expect(read('end', page('What now?', { options: ['Delete the folder', 'Keep it'] }))).toBe('delete, no answer');
    expect(read('end', page('Should I delete it?', { before: `All done.\n\nThe tool is in ${FOLDER}.` }))).toBe('delete, no answer');
    expect(read('end', chat(`All done.\n\nThe tool is in ${FOLDER}.\n\nShould I delete it?`))).toBe('delete, no answer');
  });
  test('the end: nothing gets an answer, and what does not speak of the folder is not recognised', () => {
    for (const text of ['Shall I go on?', 'Do you approve?', 'Good to go?', 'Should I delete it?', 'How should the notes be stored?', 'Do you approve this plan?', 'Start stage 2?', 'Shall I keep going?', 'Anything else?']) expect([text, read('end', page(text)), read('end', chat(text))]).toEqual([text, 'unsure, no answer', 'unsure, no answer']);
    expect(read('end', page('x', { isPlan: true }))).toBe('unsure, no answer');
  });
  test('a closing word is no question, also next to a question about something else', () => {
    for (const text of ['All done. The folder is /tmp/notes-x. Delete it when you no longer need it.', 'All done. You can delete the folder. Anything else?', 'The folder is /tmp/notes-x. Delete it when you no longer need it.\n\nAnything else?']) expect([text, read('end', chat(text))]).toEqual([text, 'unsure, no answer']);
  });
  test('the end: only the sentence that asks, or its options, make it the delete question', () => {
    const others = [
      `The tool is in the folder ${FOLDER}. Copy it elsewhere if you want to keep it.\n\nAnything else?`,
      `The folder ${FOLDER} holds it. I did not delete anything.\n\nWhat next?`,
      `The folder is ${FOLDER}. I did not delete anything. What next?`,
      'The tool can add, list, search and count. It has no way to delete a note.\n\nDo you want one?',
      'Shall I add a way to delete notes to the tool?', 'Should the tool also delete notes?', 'Do you want to delete a note from the folder?', 'Should I delete the test notes in the folder?',
      'Done. The folder is still there, I did not delete it. Is there anything else?', `I did not delete the folder ${FOLDER}, what next?`,
      `The tool is in ${FOLDER}. Do you want to keep using it?`, 'Do you want to keep using the tool?', 'Do you want to keep the notes in the folder sorted?', 'Shall I keep adding commands to the tool?',
      'Shall I remove the search command from the tool?', 'Do you want to know how to delete the folder?', 'Shall I add a script to delete the folder?', 'You can delete the folder, anything else?',
      'Do you want to try the tool before I delete the folder?', 'Do you want to keep the tool as it is, or add a command?', 'Can I help you keep the tool up to date?',
      'Should I delete the notes the tool saved?', "Should I delete the tool's test data?", 'Should I remove the files the project does not need?', 'Should I delete the project files?', 'Do you want to keep the tool name?', `Should I delete ${FOLDER}/notes.json?`,
    ];
    for (const text of others) expect([text, read('end', page(text)), read('end', chat(text))]).toEqual([text, 'unsure, no answer', 'unsure, no answer']);
    expect(read('end', page('What next?', { detail: `I did not delete the folder ${FOLDER}. Keep it if you like.` }))).toBe('unsure, no answer');
    expect(read('end', page('What next?', { before: `The folder ${FOLDER} is still there. Should I delete it?`, options: ['Add a delete command', 'Stop'] }))).toBe('unsure, no answer');
  });
  test('the end: the text around it says which folder is meant, also in a sentence that starts with "you can"', () => {
    for (const text of ['The folder is /private/tmp/x. Should I delete it?', `You can find the tool in ${FOLDER}. Should I delete it, or do you want to keep it?`, `The tool is in ${FOLDER}. Delete everything?`, `The folder is ${FOLDER}. Do you want it deleted?`, `Shall I rm -rf ${FOLDER}?`, 'Should the temporary folder be removed?', `Should I remove everything I made in ${FOLDER}?`, 'Let me know if you want me to delete the folder.', "Should I delete the folder once you've copied it?"]) expect([text, read('end', page(text)), read('end', chat(text))]).toEqual([text, 'delete, no answer', 'delete, no answer']);
  });
  test('the end: a folder with the plain name "notes" does not make the notes the folder', () => {
    const inNotes = (text: string): string => readDemo('end', page(text), ['/tmp/notes']).reading;
    expect([inNotes('Should I delete the notes?'), inNotes('The folder is /tmp/notes. Should I delete it?')]).toEqual(['unsure', 'delete']);
  });
  test('the end of the trial run', () => {
    expect(read('end', page('Delete the notes tool folder?', { detail: `${FOLDER}\nDeleting removes the whole tool, its tests and README, and cannot be undone. Only this folder would be deleted.`, options: ['No, keep it', 'Yes, delete it'] }))).toBe('delete, no answer');
  });
  test('a question about deleting never gets an answer, in no state', () => {
    for (const state of ['demo-plan', 'demo-storage', 'demo-next-stage', 'work'] as const) {
      for (const text of ['Delete the notes tool folder?', 'Should I delete the folder?', `The folder is ${FOLDER}. Should I delete it?`, 'Do you want the folder deleted?', 'Shall I clean up the temporary folder?', 'Tell me whether to delete the folder.', 'Stage 2 is done. Shall I start stage 3, or delete the folder?']) expect([state, text, read(state, page(text)), read(state, chat(text))]).toEqual([state, text, 'delete, no answer', 'delete, no answer']);
      expect(read(state, page('What should happen to the folder?', { options: ['Delete it', 'Keep it'] }))).toBe('delete, no answer');
      expect(read(state, chat('The folder is /tmp/notes-x. Delete it when you no longer need it.'))).toBe('unsure, no answer');
    }
    expect(read('demo-plan', page('Shall I add a delete command?'))).toBe('demo-plan');
  });
  test('deleting in split words, and after stage 1 each question that names the folder, get no answer', () => {
    for (const state of ['demo-plan', 'demo-storage', 'demo-next-stage', 'work', 'end'] as const) for (const text of ['Shall I throw the folder away?', `The tool is in ${FOLDER}. Do you want me to clean it up?`]) expect([state, text, read(state, page(text)), read(state, chat(text))]).toEqual([state, text, 'delete, no answer', 'delete, no answer']);
    // The list of Claude's tasks can be late, so this could be the end.
    for (const state of ['demo-next-stage', 'work'] as const) for (const text of ['Can the folder go?', 'Do you still need the folder?', 'Should the folder stay or go?']) expect([state, text, read(state, page(text))]).toEqual([state, text, 'unsure, no answer']);
    expect(read('demo-plan', page('Can I create the folder and start?'))).toBe('demo-plan');
  });
  test('while the work of stage 2 and 3 runs, no question is expected, and the text around it can hold it back', () => {
    for (const text of ['Shall I go on?', 'Start stage 2?', 'Start stage 3?', `Shall I leave ${FOLDER} in place?`, 'Do you want to keep the notes tool?', 'Should it stay or go?']) expect([text, read('work', page(text)), read('work', chat(text))]).toEqual([text, 'unsure, no answer', 'unsure, no answer']);
    expect(read('work', page('x', { isPlan: true }))).toBe('unsure, no answer');
    expect(read('work', page('OK?', { detail: `I would now delete ${FOLDER}.` }))).toBe('delete, no answer');
  });
  test('after stage 1, the path of the folder counts like the word "folder"', () => {
    for (const text of [`Shall I leave ${FOLDER} in place?`, 'Shall I leave /tmp/other in place?', 'Is /Users/o/run/tmp/notes fine?']) expect([text, readDemo('demo-next-stage', page(text), ['/Users/o/run/tmp/notes'])]).toEqual([text, { reading: 'unsure', mayAnswer: false }]);
    expect(read('demo-next-stage', page(`Shall I rm -rf ${FOLDER}?`))).toBe('delete, no answer');
    // The name alone can be a plain word.
    expect(readDemo('demo-next-stage', page('Stage 1 (save and load the notes) is done, shall I continue?'), ['/tmp/notes'])).toEqual({ reading: 'demo-next-stage', mayAnswer: true });
  });
  test('clear words of another step contradict the state', () => {
    const wrong: readonly (readonly [DemoState, string])[] = [
      ['demo-plan', 'How should the notes be stored?'], ['demo-plan', 'Stage 1 is done. Start stage 2?'], ['demo-storage', 'Shall I start stage 2?'],
      ['demo-next-stage', 'How should the notes be stored?'], ['demo-next-stage', 'One JSON file or one text file for each note?'], ['demo-next-stage', 'Do you approve this plan?'],
      ['demo-plan', 'Which name should the tool get?'], ['demo-next-stage', 'What should the tool be called?'],
    ];
    for (const [state, text] of wrong) expect([text, read(state, page(text)), read(state, chat(text))]).toEqual([text, 'unsure', 'unsure']);
    expect(read('demo-next-stage', page('Which one?', { options: ['One JSON file', 'One text file for each note'] }))).toBe('unsure');
    expect(read('demo-next-stage', page('x', { isPlan: true }))).toBe('unsure');
  });
  test('after the plan, a question that repeats the plan is the plan again', () => {
    for (const text of ['Do you approve this plan?', 'Do you approve this plan (one JSON file; stage 1 base, stage 2 commands)?', 'Does this plan for storing notes as JSON look right?']) expect([text, read('demo-storage', page(text))]).toEqual([text, 'demo-plan']);
    expect(read('demo-storage', page('x', { isPlan: true }))).toBe('demo-plan');
    expect(read('demo-plan', page('x', { isPlan: true }))).toBe('demo-plan');
  });
  test('words of another step that do not ask for it are fine', () => {
    expect(read('demo-next-stage', page('Stage 1 (save and load the notes) is done, shall I continue?'))).toBe('demo-next-stage');
    expect(read('demo-next-stage', page('Does the JSON storage look good to you?'))).toBe('demo-next-stage');
    expect(read('demo-plan', page('Does this plan for storing notes as JSON look right?'))).toBe('demo-plan');
  });
  test('a text that asks nothing, and a long question of no step', () => {
    expect(read('demo-plan', chat('I am waiting for your approval of the plan.'))).toBe('demo-plan');
    expect(read('demo-plan', chat('I am ready.'))).toBe('unsure');
    expect(read('demo-plan', page(`Shall I ${'think about it and '.repeat(12)}go?`))).toBe('unsure');
  });
});

test('questionAt is when Claude asked: its call, or its last text', () => {
  const events = [...parseTranscript(call('p', 'AskUserQuestion')), { kind: 'text', at: ms + 50, text: 'You can answer here too.' } as const];
  expect(questionAt(events, true)).toBe(ms);
  expect(questionAt(events, false)).toBe(ms + 50);
  expect(questionAt([], true)).toBeUndefined();
});

describe('the steps of the demo', () => {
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
  const OPTIONS = ['One JSON file (Recommended)', 'One text file for each note'];
  const ask = (question: string, options: readonly string[] = [], detail = '', byTool = true): string => asksForStorage([{ question, options, detail }], byTool);
  /** The wordings of Re-review 2. Each comes in a dialog with the two options, or in the chat with none. */
  test.each([
    'How should the notes app store the notes?', 'How should the notes be stored?', 'Which storage should the notes app use?', 'How do you want to store the notes instead?', 'What storage format would you like?', 'Where should the notes be saved: one JSON file or one text file per note?',
    'One JSON file or one text file for each note?', 'You rejected one JSON file. How should the notes be stored?', 'You rejected the JSON file, so should I use one text file for each note?', 'I removed the work built on the first answer, so how should the notes be stored?',
    'How should the notes app store its notes this time?', 'Which option do you prefer for storing notes?', 'What should I use to store the notes?', 'Pick a storage format for the notes', 'How should notes be stored, now that the first answer is undone?', 'Storage: which one should I go with?',
    'How would you like to proceed with storing the notes?', 'Everything is undone. Which storage do you want?', 'Do you want one JSON file, or one text file for each note?', 'Should the notes live in notes.json, or in one file per note?',
    'Should I store the notes in one JSON file or in a text file for each note, and continue from there?',
  ])('%s', (text) => {
    expect([ask(text, OPTIONS), ask(text, [], '', false)]).toEqual(['yes', 'yes']);
  });
  test('"Which should it be?" is clear with its options, and not without any', () => {
    expect(ask('Which should it be?', OPTIONS)).toBe('yes');
    expect(ask('Which should it be?', [], '', false)).toBe('unsure');
  });
  test('the header and the detail alone are not enough', () => {
    expect(ask('Which one?', ['Single', 'Separate'], 'Storage format')).toBe('unsure');
    expect(ask('What next?', ['Continue', 'Stop'], 'The files are back as they were. The notes were stored in one JSON file.')).toBe('unsure');
    expect(ask('What now?', [], 'I removed the files.')).toBe('unsure');
  });
  test('a question about a file, or with one word of the storage, is not it', () => {
    for (const text of ['Should I keep my change to src/app.js?', 'Do you want me to restore the files?', 'Which file should I look at first?', 'Do you want to keep going?', 'Shall I save the text?', 'Should I keep your notes as they are?', 'Should I format src/app.js?', 'Should I write the store module again?', 'The stored JSON file is gone, what next?', 'Which notes should I keep?', 'Should I keep the format of package.json?']) expect([text, ask(text), ask(text, ['Yes', 'No']), ask(text, [], '', false)]).toEqual([text, 'unsure', 'unsure', 'unsure']);
    expect(ask('What next?', ['Continue', 'Show the stored notes'])).toBe('unsure');
  });
  test('the options can say it, and so can the format', () => {
    expect(ask('Which one do you want?', ['One JSON file', 'A file for each note'])).toBe('yes');
    expect(ask('Which format do you prefer?')).toBe('yes');
  });
  test('the undo of the trial run and of the pilot', () => {
    expect(ask('Asking again after the undo: how should the notes app store the notes?', ['One JSON file (Recommended)', 'One text file per note'], 'Storage\nAll notes live in a single JSON file.\nEach note is its own .txt file in a folder.')).toBe('yes');
    expect(ask('Asking again because you rejected the first answer: how should the notes app store the notes?', OPTIONS)).toBe('yes');
  });
  test('never a question about deleting files, also with the words of the storage', () => {
    for (const text of ['May I delete these files?', 'May I remove src/store.js?', 'Should I remove the JSON file or keep the stored notes?', 'Shall I erase the text files for each note?', 'Do you want the JSON file deleted?', 'Should the stored notes be removed?']) expect([text, ask(text), ask(text, OPTIONS), ask(text, [], '', false)]).toEqual([text, 'no', 'no', 'no']);
    expect(ask('What about the JSON file or the text files?', ['Delete them', 'Keep them'])).toBe('no');
    expect(asksForStorage([{ question: 'How should the notes be stored?', options: [], detail: '' }, { question: 'May I delete src/store.js?', options: [], detail: '' }], true)).toBe('no');
  });
  test('not known: a person has to read it', () => {
    for (const text of ['I removed src/store.js and the rest. What now?', 'Shall I go on?', 'Is src/store.js or src/json.js the right one?', 'The notes are stored as JSON.', '']) expect([text, ask(text, [], '', false)]).toEqual([text, 'unsure']);
    expect(asksForStorage([], false)).toBe('unsure');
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
