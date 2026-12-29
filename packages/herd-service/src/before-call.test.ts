import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { LAST_MESSAGE_MAX } from '@herd/model';
import { EARLIER_TEXT_MAX, isUnanswered, readBeforeCall, readBeforeStop, textBeforeAsk, textBeforeCall, textBeforeStop, wasDone } from './before-call.js';

const ID = 'toolu_1';
/** A line of Claude's reply that holds the call. */
const said = (...content: object[]): string => JSON.stringify({ type: 'assistant', message: { id: 'm', content } });
/** A line of an earlier reply in the same turn. */
const earlier = (...content: object[]): string => JSON.stringify({ type: 'assistant', message: { id: 'm0', content } });
const oldest = (...content: object[]): string => JSON.stringify({ type: 'assistant', message: { id: 'm00', content } });
const text = (value: string): object => ({ type: 'text', text: value });
const call = (id = ID, name = 'AskUserQuestion'): object => ({ type: 'tool_use', id, name, input: {} });
const prompt = (content: unknown, over: object = {}): string => JSON.stringify({ type: 'user', message: { content }, ...over });
const result = prompt([{ type: 'tool_result', tool_use_id: 'toolu_0', content: 'SECRET' }]);
/** What Claude Code 2.1.358 writes when a background command ends. */
const NOTICE = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>';
const other = JSON.stringify({ type: 'attachment', attachment: { text: 'x' } });

describe('textBeforeAsk', () => {
  const SPEC = { kind: 'approval', question: 'Go on?' } as const;
  const asks = (id: string, over: object = {}): object => ({ type: 'tool_use', id, name: 'Bash', input: { command: `node "/p/herd/1.9.1/scripts/ask.mjs" "s1" '${JSON.stringify(SPEC)}'`, run_in_background: true, ...over } });
  const page = { path: '/t', sessionId: 's1', spec: SPEC, used: new Set<string>() };
  const done = (id: string, over: object = {}): string => prompt([{ type: 'tool_result', tool_use_id: id, content: 'x', ...over }]);
  const notice = (id: string): string => NOTICE.replace('<status>', `<tool-use-id>${id}</tool-use-id>\n<status>`);
  const start = [prompt('go'), said(text('Next I paint.'))];
  const FOUND = { found: true, text: 'Next I paint.', toolUseId: ID };
  const NOT_FOUND = { found: false };

  test.each<[string, string[], object, object?]>([
    ['the only call', [...start, said(asks(ID))], FOUND],
    ['a background call with its first result', [...start, said(asks(ID)), done(ID)], FOUND],
    ['a call in front that runs', [...start, said(asks(ID, { run_in_background: false }))], FOUND],
    ['a call in front with its result', [...start, said(asks(ID, { run_in_background: false })), done(ID)], NOT_FOUND],
    ['a call that failed', [...start, said(asks(ID)), done(ID, { is_error: true })], NOT_FOUND],
    ['a call that ended', [...start, said(asks(ID)), prompt(notice(ID))], NOT_FOUND],
    ['a call that ended, as a waiting notice', [...start, said(asks(ID)), JSON.stringify({ type: 'queue-operation', content: notice(ID) })], NOT_FOUND],
    ['a call of a turn before', [...start, said(asks(ID)), prompt('again')], NOT_FOUND],
    ['a call before the session was compacted', [...start, said(asks(ID)), prompt('sum', { isCompactSummary: true })], NOT_FOUND],
    ['a call of a subagent', [...start, JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [asks(ID)] } })], NOT_FOUND],
    ['an older question that was looked for', [...start, said(asks('toolu_0')), said(asks(ID))], FOUND, { used: new Set(['toolu_0']) }],
    ['a reported call that is not written yet, with an open one before it', [...start, said(asks('toolu_0'))], NOT_FOUND, { reported: ID }],
    ['a late report of an older call', [...start, said(asks('toolu_0')), said(asks(ID))], FOUND, { reported: 'toolu_0', used: new Set(['toolu_0']) }],
  ])('%s', (_name, lines, expected, over = {}) => {
    expect(textBeforeAsk(lines, { ...page, ...over }, true)).toEqual(expected);
  });

  test('two open calls, and a line that cannot be read, are errors with no text in them', () => {
    expect(textBeforeAsk([...start, said(asks('toolu_0')), said(asks(ID))], page, true)).toEqual(new Error('the transcript shows more than one call for the question'));
    expect(textBeforeAsk([...start, '{"SECRET', said(asks(ID))], page, true)).toEqual(new Error('the transcript is not clear before the question'));
  });
});

describe('textBeforeCall', () => {
  test.each<[string, string[], string | undefined, string[]?]>([
    ['one line for each part, as Claude Code writes it', [prompt('go'), other, said({ type: 'thinking', thinking: 'x' }), said(text('Next I paint.')), said(call())], 'Next I paint.'],
    ['one line with all parts', [prompt('go'), said(text('Next I paint.'), call(), text('later'))], 'Next I paint.'],
    ['two texts in a row', [prompt('go'), said(text('One.')), said(text('Two.')), said(call())], 'One.\n\nTwo.'],
    ['a tool call with no result yet between the text and the question', [prompt('go'), said(text('One.')), said(call('toolu_0', 'Read')), said(text('Two.')), said(call())], 'One.\n\nTwo.'],
    ['text before an earlier tool call is earlier text', [prompt('go'), earlier(text('Old.')), earlier(call('toolu_0', 'Read')), result, said(text('Next I paint.')), said(call())], 'Next I paint.', ['Old.']],
    ['only text before an earlier tool call: the last one counts', [prompt('go'), oldest(text('Oldest.')), oldest(call('toolu_a', 'Read')), result, earlier(text('Next I drop')), earlier(text('the old table.')), earlier(call('toolu_0', 'TaskUpdate')), result, said(call())], 'Next I drop\n\nthe old table.', ['Oldest.']],
    ['only text before two earlier tool calls', [prompt('go'), oldest(text('Next I drop the old table.')), oldest(call('toolu_a', 'TaskUpdate')), result, earlier(call('toolu_0', 'Read')), result, said(call())], 'Next I drop the old table.'],
    ['text of the turn before, and a tool call in this one', [prompt('go'), oldest(text('Old turn.')), prompt('again'), earlier(call('toolu_0', 'Read')), result, said(call())], undefined],
    ['the result of a parallel call inside the same reply', [prompt('go'), earlier(text('Old.')), said(text('Next I paint.')), said(call('toolu_0', 'Read')), result, said(call())], 'Next I paint.', ['Old.']],
    ['a turn with no text', [prompt('go'), said(text('Old turn.')), prompt('again'), said(call())], undefined],
    ['a turn that started with blocks', [said(text('Old turn.')), prompt([text('again')]), said(call())], undefined],
    ['a note of Claude Code inside the turn', [prompt('go'), said(text('Next I paint.')), prompt('note', { isMeta: true }), said(call())], 'Next I paint.'],
    ['the end of a background command inside the turn', [prompt('go'), said(text('Next I paint.')), prompt(NOTICE, { origin: { kind: 'task-notification' } }), said(call())], 'Next I paint.'],
    ['the end of a background command as a block', [prompt('go'), said(text('Next I paint.')), prompt([text(NOTICE)]), said(call())], 'Next I paint.'],
    ['a prompt that only names a notification', [prompt('go'), said(text('Old turn.')), prompt('What is <task-notification>?'), said(call())], undefined],
    ['text of a subagent', [prompt('go'), JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [text('Sub.')] } }), said(call())], undefined],
    ['blank text', [prompt('go'), said(text('  \n')), said(call())], undefined],
    ['lines after the call', [prompt('go'), said(text('Next I paint.')), said(call()), said(text('Later.')), 'not json'], 'Next I paint.'],
  ])('%s', (_name, lines, expected, before) => {
    expect(textBeforeCall(lines, ID, true)).toEqual({ found: true, ...(expected === undefined ? {} : { text: expected }), ...(before === undefined ? {} : { earlier: before }) });
  });

  test('the earlier blocks of the turn come oldest first', () => {
    const lines = [prompt('go'), said(text('Old turn.')), prompt('again'), oldest(text('One.')), oldest(text('Two.')), result, earlier(text('Three.')), result, said(text('Four.')), said(call())];
    expect(textBeforeCall(lines, ID, true)).toEqual({ found: true, text: 'Four.', earlier: ['One.\n\nTwo.', 'Three.'] });
  });

  test('a long turn: older text than the agent reads is not needed, so a part of the file is enough', () => {
    const reply = (id: string, value: string): string => JSON.stringify({ type: 'assistant', message: { id, content: [text(value)] } });
    const long = 'x'.repeat(EARLIER_TEXT_MAX);
    const end = [result, said(text('Shall I go on?')), said(call())];
    expect(textBeforeCall([reply('m1', 'cut'), result, reply('m2', long), ...end], ID, false)).toEqual({ found: true, text: 'Shall I go on?', earlier: [long], earlierCut: true });
    expect(textBeforeCall([reply('m1', 'cut'), result, reply('m2', long.slice(1)), ...end], ID, false)).toBeInstanceOf(Error);
    // The start of the block may be cut.
    expect(textBeforeCall([reply('m2', long), ...end], ID, false)).toBeInstanceOf(Error);
  });

  test('a call that is not there, also when only a result names it', () => {
    expect(textBeforeCall([prompt('go'), said(call('toolu_9')), prompt([{ type: 'tool_result', tool_use_id: ID }])], ID, true)).toEqual({ found: false });
  });

  test.each<[string, string[], boolean]>([
    ['a broken line in the turn', [prompt('go'), '{"type":"assistant"', said(call())], true],
    ['a message with no content', [prompt('go'), JSON.stringify({ type: 'assistant', message: {} }), said(call())], true],
    ['the summary of a compacted session', [prompt('summary', { isCompactSummary: true }), said(call())], true],
    ['a part of the file that starts inside the turn', [said(call())], false],
    ['a part of the file that may have cut the text', [said(text('end of it.')), said(call())], false],
  ])('%s: an Error without its text', (_name, lines, whole) => {
    expect(textBeforeCall(lines, ID, whole)).toEqual(new Error('the transcript is not clear before the question'));
  });
});

describe('earlier text that is left out', () => {
  const reply = (id: string, ...content: object[]): string => JSON.stringify({ type: 'assistant', message: { id, content } });
  const long = 'x'.repeat(EARLIER_TEXT_MAX);
  /** A turn whose text before the last block has the length of the limit. */
  const turn = (first: readonly string[], ...last: object[]): string[] => [prompt('go'), ...first, reply('m2', text(long)), reply('m2', call('toolu_b', 'Read')), result, reply('m3', text('Shall I go on?')), ...last.map((part) => reply('m3', part))];
  const older = [reply('m1', text('Next I drop the old table.')), reply('m1', call('toolu_a', 'Read')), result];
  const silent = [reply('m1', call('toolu_a', 'Read')), result];
  const readers: [string, (first: readonly string[], whole?: boolean) => unknown][] = [
    ['a call', (first, whole = true) => textBeforeCall(turn(first, call()), ID, whole)],
    ['a Stop', (first, whole = true) => textBeforeStop(turn(first), 'Shall I go on?', whole)],
  ];

  test.each(readers)('%s: older text over the limit sets the flag', (_name, read) => {
    expect(read(older)).toEqual({ found: true, text: 'Shall I go on?', earlier: [long], earlierCut: true });
  });

  test.each(readers)('%s: at the limit there is no flag, also with an older tool call that has no text', (_name, read) => {
    expect(read([])).toEqual({ found: true, text: 'Shall I go on?', earlier: [long] });
    expect(read(silent)).toEqual({ found: true, text: 'Shall I go on?', earlier: [long] });
  });

  test.each(readers)('%s: when the older part cannot be read, text may be left out', (_name, read) => {
    expect(read(['not json', ...silent])).toMatchObject({ found: true, earlier: [long], earlierCut: true });
    expect(read([prompt('summary', { isCompactSummary: true }), ...silent])).toMatchObject({ found: true, earlierCut: true });
  });

  test('a part of the file that starts after the start of the turn', () => {
    const lines = turn(silent).slice(1);
    expect(textBeforeStop(lines, 'Shall I go on?', false)).toMatchObject({ found: true, earlier: [long], earlierCut: true });
  });

  test('the file reader passes the flag on', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'herd-before-'));
    const file = path.join(dir, 's1.jsonl');
    const never = new AbortController().signal;
    const schedule = (): (() => void) => () => undefined;
    writeFileSync(file, `${turn(older, call()).join('\n')}\n`);
    expect(await readBeforeCall({ path: file, toolUseId: ID }, schedule, never)).toMatchObject({ earlierCut: true });
    writeFileSync(file, `${turn(older).join('\n')}\n`);
    expect(await readBeforeStop(file, 'Shall I go on?', schedule, never)).toMatchObject({ earlierCut: true });
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('textBeforeStop', () => {
  const ASKS = 'Shall I go on?';
  test.each<[string, string[], string[]?]>([
    ['only the question', [prompt('go'), said(text(ASKS))]],
    ['Claude Code gives the last text of the reply, trimmed', [prompt('go'), said(text('  Next I paint.  ')), said(text(`\n${ASKS}\n\n`))], ['  Next I paint.  ']],
    ['two texts in one line', [prompt('go'), said(text('Next I paint.'), text(ASKS))], ['Next I paint.']],
    ['text before a tool call', [prompt('go'), oldest(text('Next I drop the old table.')), oldest(call('toolu_a', 'TaskUpdate')), result, earlier(text('I updated the list.')), earlier(call('toolu_0', 'Read')), result, said(text(ASKS))], ['Next I drop the old table.', 'I updated the list.']],
    ['text of the turn before', [prompt('go'), oldest(text('Old turn.')), prompt('again'), said(text(ASKS))]],
    ['a hook that let the turn go on', [prompt('go'), oldest(text('Next I paint.')), prompt('Stop hook feedback', { isMeta: true }), said(text(ASKS))], ['Next I paint.']],
    ['lines of Claude Code after it', [prompt('go'), said(text(ASKS)), other, JSON.stringify({ type: 'last-prompt' }), JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [text('Sub.')] } })]],
  ])('%s', (_name, lines, before) => {
    const isSplit = before?.at(-1)?.trim() === 'Next I paint.';
    expect(textBeforeStop(lines, ASKS, true)).toMatchObject({ found: true, ...(isSplit ? { splitReply: true } : {}), ...(before === undefined ? {} : { earlier: before }) });
    if (before === undefined) expect(textBeforeStop(lines, ASKS, true)).not.toHaveProperty('earlier');
    if (!isSplit) expect(textBeforeStop(lines, ASKS, true)).not.toHaveProperty('splitReply');
  });

  test.each<[string, string[]]>([
    ['nothing', []],
    ['the last text is not written yet', [prompt('go'), said(text('Next I drop the old table.')), said(call('toolu_0', 'Read')), result]],
    ['another text is the last one', [prompt('go'), said(text('Next I drop the old table.'))]],
    ['a longer text that ends the same', [prompt('go'), said(text(`Next I drop the old table. ${ASKS}`))]],
    ['the same text before a tool call', [prompt('go'), said(text(ASKS)), said(call('toolu_0', 'Read')), result]],
    ['the same text before a hook let the turn go on', [prompt('go'), said(text(ASKS)), prompt('Stop hook feedback', { isMeta: true })]],
  ])('%s: not there yet', (_name, lines) => {
    expect(textBeforeStop(lines, ASKS, true)).toEqual({ found: false });
  });

  test('of a long text the hook keeps the end', () => {
    const long = `START${'x'.repeat(LAST_MESSAGE_MAX)}`;
    expect(textBeforeStop([prompt('go'), said(text(long))], long.slice(-LAST_MESSAGE_MAX), true)).toEqual({ found: true, text: long });
  });

  test.each<[string, string[], boolean]>([
    ['a broken last line', [prompt('go'), said(text(ASKS)), '{"type":"assistant"'], true],
    ['a broken line in the turn', [prompt('go'), '{"type":"assistant"', said(text(ASKS))], true],
    ['the summary of a compacted session', [prompt('summary', { isCompactSummary: true }), said(text(ASKS))], true],
    ['a part of the file that starts inside the turn', [said(text(ASKS))], false],
  ])('%s: an Error', (_name, lines, whole) => {
    expect(textBeforeStop(lines, ASKS, whole)).toBeInstanceOf(Error);
  });
});

describe('readBeforeCall', () => {
  let dir: string;
  let file: string;
  /** The times it waited. Each runs `onWait` in place of a timer. */
  let waited: number[];
  let onWait: () => void;
  const schedule = (ms: number, run: () => void): (() => void) => {
    waited.push(ms);
    onWait();
    setImmediate(run);
    return () => undefined;
  };
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'herd-before-'));
    file = path.join(dir, 's1.jsonl');
    waited = [];
    onWait = () => undefined;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const read = (signal = new AbortController().signal): ReturnType<typeof readBeforeCall> => readBeforeCall({ path: file, toolUseId: ID }, schedule, signal);

  test('a call that is there is found at once', async () => {
    writeFileSync(file, `${prompt('go')}\n${said(text('Next I paint.'))}\n${said(call())}\n`);
    expect(await read()).toEqual({ text: 'Next I paint.' });
    expect(waited).toEqual([]);
  });

  test('a call that comes late is found, also when its line is written in two parts', async () => {
    writeFileSync(file, `${prompt('go')}\n${said(text('Next I paint.'))}\n`);
    const line = said(call());
    onWait = () => {
      if (waited.length === 3) appendFileSync(file, line.slice(0, 20));
      if (waited.length === 4) appendFileSync(file, `${line.slice(20)}\n`);
    };
    expect(await read()).toEqual({ text: 'Next I paint.' });
    expect(waited).toHaveLength(4);
  });

  test('a call that never comes: an Error after 2 s of looks', async () => {
    writeFileSync(file, `${prompt('go')}\n`);
    expect(await read()).toEqual(new Error('the transcript does not show the question'));
    expect(waited.reduce((sum, ms) => sum + ms, 0)).toBe(2_000);
  });

  test('only the end of a long transcript is read', async () => {
    writeFileSync(file, `${prompt('x'.repeat(2_000_000))}\n${prompt('é'.repeat(1_000))}\n${said(text('Next I paint.'))}\n${said(call())}\n`);
    expect(await read()).toEqual({ text: 'Next I paint.' });
  });

  test('a turn that started before the end of the transcript that is read first', async () => {
    const big = prompt([{ type: 'tool_result', tool_use_id: 'toolu_0', content: 'x'.repeat(2_000_000) }]);
    writeFileSync(file, `${prompt('go')}\n${earlier(text('Next I drop the old table.'))}\n${big}\n${said(text('Next I paint.'))}\n${said(call())}\n`);
    expect(await read()).toEqual({ text: 'Next I paint.', earlier: ['Next I drop the old table.'] });
  });

  test('at a Stop the last lines may come late', async () => {
    writeFileSync(file, `${prompt('go')}\n${earlier(text('Next I drop the old table.'))}\n`);
    onWait = () => {
      if (waited.length === 2) appendFileSync(file, `${result}\n`);
      if (waited.length === 3) appendFileSync(file, `${said(text('Shall I go on?'))}\n`);
    };
    const stop = (): ReturnType<typeof readBeforeStop> => readBeforeStop(file, 'Shall I go on?', schedule, new AbortController().signal);
    expect(await stop()).toEqual({ text: 'Shall I go on?', earlier: ['Next I drop the old table.'] });
    expect(waited).toHaveLength(3);
    // It never comes.
    writeFileSync(file, `${prompt('go')}\n`);
    onWait = () => undefined;
    expect(await stop()).toEqual(new Error('the transcript does not show the question'));
  });

  test('a file that is missing or not a regular file: an Error at once, without the path', async () => {
    expect(await read()).toEqual(new Error('the transcript could not be read'));
    execFileSync('mkfifo', [file]);
    expect(await read()).toEqual(new Error('the transcript could not be read'));
    expect(waited).toEqual([]);
  });

  test.each<[string, string[], boolean]>([
    ['the call has no result', [said(call()), other], true],
    ['only another call has a result', [said(call()), result], true],
    ['the owner answered or approved', [said(call()), prompt([{ type: 'tool_result', tool_use_id: ID, content: 'ok' }])], false],
    ['the owner rejected or pressed Esc', [said(call()), prompt([{ type: 'tool_result', tool_use_id: ID, is_error: true, content: 'no' }]), prompt([text('[Request interrupted by user for tool use]')])], false],
    ['a broken line may be the result', [said(call()), `{"tool_use_id":"${ID}"`], false],
    ['the call is not there', [prompt('go')], false],
  ])('isUnanswered: %s', async (_name, lines, expected) => {
    writeFileSync(file, `${lines.join('\n')}\n`);
    expect(await isUnanswered({ path: file, toolUseId: ID })).toBe(expected);
  });

  test.each([
    ['holds the id of the call', `{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"${ID}"`, false],
    ['is about something else', '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_0"', true],
  ])('isUnanswered: a last line that is still being written and %s', async (_name, half, expected) => {
    writeFileSync(file, `${said(call())}\n${half}`);
    expect(await isUnanswered({ path: file, toolUseId: ID })).toBe(expected);
  });

  test('isUnanswered: a file that cannot be read counts as answered', async () => {
    expect(await isUnanswered({ path: file, toolUseId: ID })).toBe(false);
  });

  const plan = said(call(ID, 'ExitPlanMode'));
  const ended = (over: object): string => prompt([{ type: 'tool_result', tool_use_id: ID, content: 'SECRET', ...over }]);
  const done = (): Promise<boolean> => wasDone({ path: file, toolUseId: ID }, schedule);
  test.each<[string, string[], boolean]>([
    ['an approved plan', [plan, ended({})], true],
    ['an approved plan, and Claude went on', [plan, ended({ is_error: false }), said(call('toolu_2', 'Read'))], true],
    ['a rejected plan', [plan, ended({ is_error: true })], false],
    ['a result whose error field is not clear', [plan, ended({ is_error: 'no' })], false],
    ['a result of a subagent', [plan, prompt([{ type: 'tool_result', tool_use_id: ID }], { isSidechain: true })], false],
    ['no result', [plan, other], false],
    ['the result of another call', [plan, result], false],
    ['a result without its call', [ended({})], false],
  ])('wasDone: %s', async (_name, lines, expected) => {
    writeFileSync(file, `${lines.join('\n')}\n`);
    expect(await done()).toBe(expected);
  });

  test('wasDone: a result that comes late is found', async () => {
    writeFileSync(file, `${plan}\n`);
    onWait = () => {
      if (waited.length === 3) appendFileSync(file, `${ended({})}\n`);
    };
    expect(await done()).toBe(true);
    expect(waited).toEqual([100, 100, 100]);
  });

  test('wasDone: it stops looking after 2 s, and a file that cannot be read says no', async () => {
    writeFileSync(file, `${plan}\n`);
    expect(await done()).toBe(false);
    expect(waited).toHaveLength(20);
    rmSync(file);
    expect(await done()).toBe(false);
  });

  test('an end of the gate stops the looks', async () => {
    writeFileSync(file, `${prompt('go')}\n`);
    const gone = new AbortController();
    onWait = () => {
      if (waited.length === 2) gone.abort();
    };
    expect(await read(gone.signal)).toBeInstanceOf(Error);
    expect(waited).toHaveLength(2);
  });
});
