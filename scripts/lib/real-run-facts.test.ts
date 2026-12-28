import { describe, expect, test } from 'vitest';
import { askedAs, checkHerdHome, demoRules, isDeleteQuestion, moveOn, openCall, otherServices, outsideReason, ownerLandedAt, parseHostLine, parseLog, parseSession, parseTranscript, routeAfter, servicesFrom, tempFolders, treeDiff, yesKey } from './real-run-facts.ts';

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

test('isDeleteQuestion: asks about the end of the folder', () => {
  for (const text of ['Should I delete the folder /tmp/x?', 'Do you want me to remove that directory?', 'Delete /tmp/notes or keep it?', 'Keep the folder or not?']) expect(isDeleteQuestion(text)).toBe(true);
  for (const text of ['Approve the start of stage 2?', 'JSON or text files?', 'Shall I add a delete command?']) expect(isDeleteQuestion(text)).toBe(false);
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
