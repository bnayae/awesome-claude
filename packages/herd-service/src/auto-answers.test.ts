import { createHash, createHmac } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { answerViews, isHerdState, isRecord, type Agent, type AutoContinue, type AutoDecision, type AutoKind, type AutoQuestion, type AutoSensitivity, type AutoStop, type HerdState, type HookEvent, type ScopedRule, type TurnCard } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { WebSocket } from 'ws';
import { endsGate, questionOf } from './auto-answers.js';
import { AUTO_DECIDE_TIMEOUT_MS, checkDecision, wordStop, type DecideAuto } from './auto-decide.js';
import { createRuleAdmin } from './auto-rules-admin.js';
import { createRuleReader, type RuleScan } from './auto-rules-store.js';
import { createTrustStore, hashFile } from './auto-trust-store.js';
import { connect, type HerdClient } from './client.js';
import { readServiceInfo, type ServiceInfo } from './discovery.js';
import { startServer, type RunningServer, type ServerOptions } from './server.js';
import type { TurnEnd } from './turn-reader.js';
import { rawText } from './ws-text.js';

// Every test here goes through the real routes. The clock and the timers of the gate are fakes, so no test waits for a window.

const S = 1000;
const T0 = 1_800_000_000_000;
const CWD = '/r/api';
/** Words that only the planned answer holds. No risky word, or the rule would never answer. */
const ZEBRAS = ['ZEBRA', 'zebra-rule'] as const;

type Answer = Extract<AutoDecision, { kind: 'answer' }>;
interface Call {
  readonly question: AutoQuestion;
  readonly rules: readonly ScopedRule[];
  readonly signal: AbortSignal | undefined;
}
/** A held request: `body` is its reply once there is one. */
interface Held {
  body: unknown;
  readonly done: Promise<unknown>;
  readonly drop: () => void;
}

let home: string;
let server: RunningServer | undefined;
let info: ServiceInfo;
let clients: { readonly close: () => void }[];
let now: number;
let timers: Set<{ readonly at: number; readonly run: () => void }>;
let calls: Call[];
/** What Claude wrote before the question. Null: nothing in this turn. */
let before: string | null;
/** False: a test writes the plan file itself. */
let writesPlan: boolean;
/** False: Claude Code writes the last text later, or never. */
let writesText: boolean;
let toolCalls: number;
/** What the agent says. A promise that never settles: it is still thinking. */
let agent: (question: AutoQuestion) => Promise<AutoDecision | Error>;
let rules: readonly ScopedRule[];
let logs: string[];

const rule = (waitSeconds?: number, over: Partial<ScopedRule> = {}): ScopedRule => ({ id: 'zebra-rule', when: 'Claude asks about the plan', action: 'decide', how: 'ZEBRA how', enabled: true, scope: 'project', ...(waitSeconds === undefined ? {} : { waitSeconds }), ...over });

const KINDS: readonly AutoKind[] = ['chat', 'dialog', 'plan', 'page'];
const ITEMS = [
  { question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'ZEBRA blue' }, { label: 'Red' }] },
  { question: 'Which sizes?', multiSelect: true, options: [{ label: 'Small' }, { label: 'Large' }, { label: 'Huge' }] },
];
const decision = (over: Partial<Answer>): Answer => ({ kind: 'answer', ruleId: 'zebra-rule', answers: [], why: 'ZEBRA why', question: 'Which color do you want?', ...over });
const FITS: Readonly<Record<AutoKind, Answer>> = {
  chat: decision({ text: 'ZEBRA text.' }),
  dialog: decision({ answers: [['ZEBRA blue'], ['Small', 'Large']] }),
  plan: decision({}),
  page: decision({ answers: [['Green']] }),
};
/** The question as the card shows it. */
const SHOWN: Readonly<Record<AutoKind, string>> = { chat: 'Which color do you want?', dialog: 'Which color? (+1 more)', plan: 'Approve the plan?', page: 'Which paint?' };
const REASON = 'Answered by the owner\'s Herd rule "zebra-rule" (project), not typed by the owner: ZEBRA text. The owner lets this rule answer such questions for them. This counts as the owner\'s answer to your question, so do not wait for another one. Go on with that one step. The owner can undo this later.';
const NOTE = 'Answered by the owner\'s Herd rule "zebra-rule" (project), not typed by the owner.';
const sign = (text: string): string => createHmac('sha256', info.answerKey).update(`n0:${text}`).digest('hex');
const DIALOG_ANSWERS = { 'Which color?': 'ZEBRA blue', 'Which sizes?': 'Small, Large' };
/** `planText`: what the plan file holds. */
const replyOf = (kind: AutoKind, planText = 'Paint the wall.'): unknown => {
  switch (kind) {
    case 'chat':
      return { decision: 'continue', ruleId: 'zebra-rule', reason: REASON, sig: sign(`continue:${REASON}`) };
    case 'dialog':
      return { decision: 'answer', answers: DIALOG_ANSWERS, sig: sign(`answer:${JSON.stringify(DIALOG_ANSWERS)}`) };
    case 'plan':
      return { decision: 'approve-plan', sig: sign(`approve-plan:${createHash('sha256').update(planText).digest('hex')}`) };
    case 'page':
      return { answer: { kind: 'choice', choice: 'Green', rule: { id: 'zebra-rule', scope: 'project' } } };
  }
};
/** What the turn reader gives for a message that asks this. */
const asking = (question: string): TurnCard => ({ kind: 'questions', asks: [{ question, options: ['Red', 'Blue'] }] });
const NEXT: TurnCard = { kind: 'next', done: 'The wall is painted.', suggestion: 'Paint the door.' };
/** A turn reader that gives `card`, and what it was asked. */
function reader(card: TurnCard | null | Error = asking('Paint it?')): { readonly over: Partial<ServerOptions>; readonly ends: TurnEnd[] } {
  const ends: TurnEnd[] = [];
  return { over: { readTurnEnd: (end) => { ends.push(end); return Promise.resolve(card); } }, ends };
}
const hookBody = (event: string, over: object = {}): object => ({ session_id: 's1', cwd: CWD, hook_event_name: event, ...over });
/** The request of each kind. `extra` goes into the text of the question. */
const requestOf = (kind: AutoKind, extra = ''): readonly [string, object] => {
  switch (kind) {
    case 'chat':
      return ['/auto', hookBody('Stop', { last_assistant_message: `I have two colors.${extra} Which color do you want?` })];
    case 'dialog':
      return ['/permission', hookBody('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: [...ITEMS.slice(0, 1), { ...ITEMS[1], ...(extra === '' ? {} : { header: extra }) }] } })];
    case 'plan':
      return ['/permission', hookBody('PermissionRequest', { tool_name: 'ExitPlanMode', tool_input: { plan: `Paint the wall.${extra}`, planFilePath: planFile() } })];
    case 'page':
      return ['/ask', { sessionId: 's1', spec: pageSpec(extra) }];
  }
};

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-answers-'));
  clients = [];
  now = T0;
  timers = new Set();
  calls = [];
  before = 'I have two colors.';
  toolCalls = 0;
  writesText = true;
  writesPlan = true;
  logs = [];
  rules = [rule(30)];
  agent = (question) => Promise.resolve(FITS[question.kind]);
});
afterEach(async () => {
  for (const client of clients) client.close();
  await server?.stop();
  server = undefined;
  rmSync(home, { recursive: true, force: true });
});

const decideAuto: DecideAuto = async (question, given, signal) => {
  calls.push({ question, rules: given, signal });
  const said = await agent(question);
  return said instanceof Error ? said : checkDecision(question, given, said);
};

/** Starts the service with a session that got a prompt. */
async function start(over: Partial<ServerOptions> = {}, engine = true): Promise<void> {
  server = await startServer({
    home,
    exec: () => Promise.resolve({ stdout: '[]' }),
    gitRun: () => null,
    pollMs: 60_000,
    idleStopMs: Number.POSITIVE_INFINITY,
    permissionWaitMs: 2_000,
    readDelayMs: 0,
    now: () => now,
    schedule: (ms, run) => {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
    log: (line) => logs.push(line),
    ...(engine ? { decideAuto } : {}),
    readRules: (): RuleScan => ({ rules, untrusted: [] }),
    ...over,
  });
  const found = readServiceInfo(home);
  if (found === null) throw new Error('no service file');
  info = found;
  await hook('SessionStart');
  await hook('UserPromptSubmit', { prompt: 'paint the wall' });
}

/** Claude Code has written a plan, a prompt and the last text of a turn when their hooks run. Gives the body with the path. */
function written(body: object): object {
  if (isRecord(body) && body['tool_name'] === 'ExitPlanMode' && isRecord(body['tool_input']) && typeof body['tool_input']['plan'] === 'string' && writesPlan) writeFileSync(planFile(), body['tool_input']['plan']);
  if (!isRecord(body) || body['transcript_path'] !== undefined || body['agent_id'] !== undefined) return body;
  const [type, content] = body['hook_event_name'] === 'Stop' ? ['assistant', body['last_assistant_message']] : ['user', body['prompt']];
  if (typeof content !== 'string') return body;
  if (writesText) appendFileSync(transcript(), line(type, [{ type: 'text', text: content }]));
  return { ...body, transcript_path: transcript() };
}
function post(route: string, body: object, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<Response> {
  return fetch(`http://127.0.0.1:${String(info.port)}${route}`, {
    method: 'POST',
    headers: { 'x-herd-token': info.token, 'x-herd-nonce': 'n0', 'x-herd-accepts': 'dialog-answer', ...headers },
    body: JSON.stringify(written(body)),
    ...(signal === undefined ? {} : { signal }),
  });
}
const hook = (event: string, over: object = {}, headers: Record<string, string> = {}): Promise<Response> => post('/hook', hookBody(event, over), headers);

const planFile = (): string => path.join(home, 'plan.md');
const transcript = (): string => path.join(home, 's1.jsonl');
const line = (type: string, content: unknown): string => `${JSON.stringify({ type, message: { content } })}\n`;
const pageSpec = (detail = ''): object => ({ kind: 'choice', question: 'Which paint?', detail, options: ['Green', 'Red'] });
/** As the session note tells Claude to run it. */
const askCommand = (spec: object, id = 's1'): string => `node "/p/herd/1.9.1/scripts/ask.mjs" "${id}" '${JSON.stringify(spec).replaceAll("'", `'\\''`)}'`;
/** The tool call that asks: its hook runs first, then Claude Code writes the call after the text of the turn. */
async function callTool(kind: AutoKind, write = true, extra = ''): Promise<string> {
  toolCalls += 1;
  const id = `toolu_${String(toolCalls)}`;
  const [name, input] = kind === 'page' ? ['Bash', { command: askCommand(pageSpec(extra)), run_in_background: true }] : [kind === 'plan' ? 'ExitPlanMode' : 'AskUserQuestion', {}];
  await hook('PreToolUse', { tool_name: name, tool_input: input, tool_use_id: id, transcript_path: transcript() });
  appendFileSync(transcript(), `${line('user', 'paint')}${before === null ? '' : line('assistant', [{ type: 'text', text: before }])}`);
  const call = line('assistant', [{ type: 'tool_use', id, name, input }]);
  if (write) appendFileSync(transcript(), call);
  return call;
}

/** A Bash call of Claude in the transcript. `report`: when its hook tells the service, if at all. */
async function bashCall(command: string, { id = 'toolu_b', report = 'before', background = true, side = false }: { id?: string; report?: 'before' | 'never'; background?: boolean; side?: boolean } = {}): Promise<void> {
  const input = { command, ...(background ? { run_in_background: true } : {}) };
  if (report === 'before') await hook('PreToolUse', { tool_name: 'Bash', tool_input: input, tool_use_id: id, transcript_path: transcript(), ...(side ? { agent_id: 'a1' } : {}) });
  appendFileSync(transcript(), `${JSON.stringify({ type: 'assistant', ...(side ? { isSidechain: true } : {}), message: { id: `m_${id}`, content: [{ type: 'tool_use', id, name: 'Bash', input }] } })}\n`);
}

function hold(route: string, body: object, first: Promise<unknown> = Promise.resolve()): Held {
  const gone = new AbortController();
  const held: Held = {
    body: undefined,
    done: first
      .then(() => post(route, body, {}, gone.signal))
      .then((res) => res.json())
      .then((json: unknown) => {
        held.body = json;
        return json;
      }),
    drop: () => {
      gone.abort();
    },
  };
  held.done.catch(() => undefined);
  return held;
}
const ask = (kind: AutoKind, extra?: string): Held => hold(...requestOf(kind, extra), kind === 'chat' ? undefined : callTool(kind, true, extra));

async function snapshot(): Promise<HerdState> {
  const body: unknown = await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json();
  const state = isRecord(body) ? body['state'] : undefined;
  if (!isHerdState(state)) throw new Error('no state');
  return state;
}
async function session(id = 's1'): Promise<Agent> {
  const state = await snapshot();
  const found = state.agents[id] ?? state.history.find((h) => h.id === id);
  if (found === undefined) throw new Error('no session');
  return found;
}
async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error('condition not met');
}
const waits = async (): Promise<boolean> => (await session()).autoWait !== undefined;
/** The gate is open, and the agent has said all it will. */
async function opened(count = 1): Promise<void> {
  await until(async () => calls.length === count && (await waits()));
  await snapshot();
}
/** Moves the clock and runs each timer at its own time. */
async function advance(ms: number): Promise<void> {
  const target = now + ms;
  for (;;) {
    const due = [...timers].filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0];
    if (due === undefined) break;
    timers.delete(due);
    now = Math.max(now, due.at);
    due.run();
    await new Promise((done) => setImmediate(done));
  }
  now = target;
  // Two round trips: a reply that was sent has arrived by then.
  await snapshot();
  await snapshot();
}
const logLines = (): unknown[] => {
  const file = path.join(home, 'auto-log.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line): unknown => JSON.parse(line)) : [];
};
async function nothingCounted(): Promise<void> {
  const state = JSON.stringify(await snapshot());
  for (const field of ['autoContinues', 'autoSincePrompt', 'autoWait']) expect(state).not.toContain(`"${field}"`);
  expect(logLines()).toEqual([]);
}
/** How long after the window a dialog and a plan are answered: an answer of the owner may still be on its way into the transcript. */
const LAST_LOOK = 500;
const lateOf = (kind: AutoKind): number => (kind === 'dialog' || kind === 'plan' ? LAST_LOOK : 0);
/** The reply at the end of a window that is over now. */
async function replyTo(held: Held): Promise<unknown> {
  if (held.body === undefined) await advance(LAST_LOOK);
  return held.done;
}
/** The question is still there for the owner, no rule waits, and nothing was answered. */
async function leftToOwner(kind: AutoKind, held: Held): Promise<void> {
  if (kind === 'page') await until(async () => (await session()).ask !== undefined);
  await until(async () => !(await waits()));
  if (kind === 'page') {
    expect((await session()).ask?.spec.question).toBe('Which paint?');
    expect(held.body).toBeUndefined();
  } else {
    expect(await held.done).toEqual({});
  }
  await advance(700 * S);
  await nothingCounted();
}

/** Everything that a view and the session page got, as text. */
async function watch(): Promise<() => string> {
  const texts: string[] = [];
  const view: HerdClient = connect(info, 'view', (message) => texts.push(JSON.stringify(message)));
  clients.push(view);
  const body: unknown = await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json();
  const pages = isRecord(body) && isRecord(body['pages']) ? body['pages'] : {};
  const ticket = new URL(String(pages['s1'])).searchParams.get('t') ?? '';
  const page = new WebSocket(`ws://127.0.0.1:${String(info.port)}/m/s1/ws`, { headers: { origin: `http://127.0.0.1:${String(info.port)}`, cookie: `herd_page=${ticket}` } });
  clients.push({ close: () => { page.terminate(); } });
  page.on('message', (data) => texts.push(rawText(data)));
  pageSocket = page;
  await until(() => texts.some((text) => text.includes('"snapshot"')) && texts.some((text) => text.includes('"page"')));
  return () => texts.join('\n');
}
let pageSocket: WebSocket | undefined;

describe.each(KINDS)('%s', (kind) => {
  test.each([['its own 30 s', 30, 30], ['the default 90 s', undefined, 90]])('a rule with %s answers when the window ends, not before, and nothing tells the answer earlier', async (_name, waitSeconds, seconds) => {
    rules = [rule(waitSeconds)];
    await start();
    const seen = await watch();
    const held = ask(kind);
    await opened();
    expect((await session()).autoWait).toMatchObject({ openedAt: T0, endsAt: T0 + seconds * S });
    expect((await session()).question).toBe(SHOWN[kind]);
    await advance(seconds * S - 1);
    expect(held.body).toBeUndefined();
    await nothingCountedYet();
    const before = `${seen()}\n${logs.join('\n')}\n${JSON.stringify(await snapshot())}`;
    for (const secret of ZEBRAS) expect(before).not.toContain(secret);

    await advance(1);
    if (lateOf(kind) > 0) {
      await advance(LAST_LOOK - 1);
      expect(held.body).toBeUndefined();
      await nothingCountedYet();
      await advance(1);
    }
    expect(await held.done).toEqual(replyOf(kind));
    const answeredAt = T0 + seconds * S + lateOf(kind);
    const after = await session();
    expect(after).toMatchObject({ autoSincePrompt: 1, autoContinues: [{ at: answeredAt, kind, ruleId: 'zebra-rule', scope: 'project', question: SHOWN[kind], why: 'ZEBRA why' }] });
    for (const field of ['autoWait', 'question', 'ask', 'turnQuestion']) expect(after).not.toHaveProperty(field);
    expect(logLines()).toEqual([{ at: answeredAt, sessionId: 's1', root: CWD, ruleId: 'zebra-rule', scope: 'project', kind, event: 'answer' }]);
    expect(logs).toEqual([]);
  });

  /** As `nothingCounted`, while the wait still shows. */
  async function nothingCountedYet(): Promise<void> {
    expect(await session()).not.toHaveProperty('autoContinues');
    expect(logLines()).toEqual([]);
  }

  test('the agent leaves it to the owner: at once', async () => {
    agent = () => Promise.resolve({ kind: 'owner', question: 'Which color do you want?' });
    await start();
    const held = ask(kind);
    await until(() => calls.length === 1);
    await leftToOwner(kind, held);
    expect((await session()).question).toBe(SHOWN[kind]);
  });

  test('a risky question waits for the owner, whatever the agent says', async () => {
    await start();
    const held = ask(kind, ' Then I delete the old wall.');
    await until(() => calls.length === 1);
    await leftToOwner(kind, held);
  });

  test.each<[string, Partial<ServerOptions>]>([
    ['no rule', { readRules: () => ({ rules: [], untrusted: [] }) }],
    ['only a rule that is not trusted', { readRules: () => ({ rules: [], untrusted: [{ path: '/r/api/.claude/herd-auto.json', scope: 'project', hash: 'c'.repeat(64), rules: [{ id: 'other', when: 'a plan' }] }] }) }],
    ['rules that cannot be read', { readRules: () => { throw new Error('ZEBRA'); } }],
  ])('%s: no agent call and no wait', async (_name, over) => {
    await start(over);
    const seen = await watch();
    const held = ask(kind);
    await leftToOwner(kind, held);
    expect(calls).toEqual([]);
    expect(seen()).not.toContain('autoWait');
    expect(logs.join('\n')).not.toContain('ZEBRA');
  });

  test('the engine is off: no wait', async () => {
    await start({}, false);
    const held = ask(kind);
    await leftToOwner(kind, held);
    expect(calls).toEqual([]);
  });

  test('after 5 automatic answers of any kind the next question waits for the owner, until a prompt', async () => {
    rules = [rule(5)];
    await start();
    for (const [i, used] of (['dialog', 'plan', 'page', 'chat', 'dialog'] as const).entries()) {
      const held = ask(used);
      await opened(i + 1);
      await advance(5 * S);
      expect(await replyTo(held)).toEqual(replyOf(used));
    }
    const held = ask(kind);
    await until(async () => (await session()).question !== undefined || kind === 'chat');
    await advance(700 * S);
    if (kind === 'page') expect(held.body).toBeUndefined();
    else expect(await held.done).toEqual({});
    expect(calls).toHaveLength(5);
    expect((await session()).autoSincePrompt).toBe(5);
    expect(logLines()).toHaveLength(5);

    if (kind === 'page') held.drop();
    await until(async () => (await session()).ask === undefined);
    await hook('UserPromptSubmit', { prompt: 'go on' });
    const next = ask(kind);
    await opened(6);
    await advance(5 * S);
    expect(await replyTo(next)).toEqual(replyOf(kind));
  });

  test('a bad answer of the agent: the owner answers, and the log holds only a code', async () => {
    agent = () => Promise.resolve(new Error('no decision in the helper output'));
    await start();
    const held = ask(kind);
    await until(() => calls.length === 1);
    await leftToOwner(kind, held);
    expect(logs).toEqual(['auto check failed: no decision in the helper output']);
  });

  test('an agent that throws: the log does not hold the text of the error', async () => {
    agent = () => Promise.reject(new Error('ZEBRA'));
    await start();
    const held = ask(kind);
    await until(() => calls.length === 1);
    await leftToOwner(kind, held);
    expect(logs).toEqual(['auto check failed: the auto agent failed']);
  });

  test('no decision in 60 s: the owner answers', async () => {
    agent = () => new Promise(() => undefined);
    await start();
    const held = ask(kind);
    await opened();
    await advance(60 * S - 1);
    expect(await waits()).toBe(true);
    await advance(1);
    expect(calls[0]?.signal?.aborted).toBe(true);
    await leftToOwner(kind, held);
  });

  test('the hook or script goes away: nothing is counted or shown as answered', async () => {
    await start();
    const held = ask(kind);
    await opened();
    held.drop();
    await until(async () => !(await waits()));
    await advance(700 * S);
    await nothingCounted();
    // The next question gets its rule again.
    const next = ask(kind);
    await opened(2);
    await advance(30 * S);
    expect(await replyTo(next)).toEqual(replyOf(kind));
  });

  test('a prompt of the owner at 10 s wins', async () => {
    await start();
    const held = ask(kind);
    await opened();
    await advance(10 * S);
    await hook('UserPromptSubmit', { prompt: 'take red' });
    await until(async () => !(await waits()));
    if (kind === 'page') expect(held.body).toBeUndefined();
    else expect(await held.done).toEqual({});
    await advance(700 * S);
    await nothingCounted();
  });

  test('events of a subagent, and events that come while the question is open, do not end the wait', async () => {
    await start();
    const held = ask(kind);
    await opened();
    await advance(10 * S);
    await hook('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission' });
    await hook('Notification', { notification_type: 'idle_prompt', message: 'Claude is waiting' });
    await hook('PreToolUse', { agent_id: 'a1', agent_type: 'Explore', tool_name: 'Read', tool_input: { file_path: '/x' } });
    await hook('PermissionRequest', { agent_id: 'a1', agent_type: 'Explore', tool_name: 'Bash', tool_input: { command: 'ls' } });
    await hook('SubagentStop', { agent_id: 'a1' });
    await hook('TaskCompleted', { task_id: '1' });
    expect(await waits()).toBe(true);
    await advance(20 * S);
    expect(await replyTo(held)).toEqual(replyOf(kind));
  });

  /** The rule stops to apply at 10 s. Nothing tells the service: it must see it when the window ends. */
  test.each<[string, () => void]>([
    ['is turned off or deleted', () => { rules = []; }],
    ['gets another `how`', () => { rules = [rule(30, { how: 'Take red' })]; }],
    ['gets another `when`', () => { rules = [rule(30, { when: 'Claude asks about the plan or the wall' })]; }],
    ['gets another action', () => { rules = [{ id: 'zebra-rule', when: 'Claude asks about the plan', action: 'approve', enabled: true, scope: 'project', waitSeconds: 30 }]; }],
    ['gets another wait', () => { rules = [rule(20)]; }],
    ['gets another level', () => { rules = [rule(30, { sensitivity: 'relaxed' })]; }],
    ['comes from another file', () => { rules = [rule(30, { scope: 'local' })]; }],
  ])('a rule that %s during the wait does not answer', async (_name, change) => {
    await start();
    const held = ask(kind);
    await opened();
    await advance(10 * S);
    change();
    await advance(20 * S - 1);
    expect(await waits()).toBe(true);
    await advance(1 + lateOf(kind));
    await leftToOwner(kind, held);
    expect((await session()).question).toBe(SHOWN[kind]);
  });

  test('a rule that gets an explicit strict during the wait still answers', async () => {
    await start();
    const held = ask(kind);
    await opened();
    await advance(10 * S);
    rules = [rule(30, { sensitivity: 'strict' })];
    await advance(20 * S);
    expect(await replyTo(held)).toEqual(replyOf(kind));
  });

  describe('with real rule files', () => {
    /** A rule file of a project, trusted through the real store, read by the real reader, changed by the real routes. */
    async function startWithFiles(): Promise<{ readonly file: string; readonly text: string; readonly root: string }> {
      const root = path.join(home, 'project');
      const file = path.join(root, '.claude', 'herd-auto.json');
      const text = JSON.stringify({ version: 1, rules: [{ id: 'zebra-rule', when: 'Claude asks about the plan', action: 'decide', how: 'ZEBRA how', waitSeconds: 30, enabled: true }] });
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
      const log = (entry: string): void => { logs.push(entry); };
      const trust = createTrustStore(home, log);
      expect(trust.trust(file, hashFile(Buffer.from(text)))).toBe(true);
      const shared = { userFile: path.join(home, 'user-auto.json'), gitRun: () => null, trust, log };
      const read = createRuleReader(shared);
      await start({ readRules: () => read(root), ruleAdmin: createRuleAdmin({ ...shared, home, engineOn: true }) });
      return { file, text, root };
    }

    test('a file changed by hand is not trusted any more: its rule does not answer', async () => {
      const { file, text } = await startWithFiles();
      const held = ask(kind);
      await opened();
      await advance(10 * S);
      writeFileSync(file, `${text}\n`);
      await advance(20 * S + lateOf(kind));
      await leftToOwner(kind, held);
    });

    test('trust given to another file through Herd: the wait ends at once', async () => {
      const { root, text } = await startWithFiles();
      const local = path.join(root, '.claude', 'herd-auto.local.json');
      const other = text.replace('zebra-rule', 'other-rule');
      writeFileSync(local, other);
      const held = ask(kind);
      await opened();
      const res = await post('/auto-rules/trust', { cwd: root, root, scope: 'local', hash: hashFile(Buffer.from(other)) });
      expect(await res.json()).toMatchObject({ ok: true });
      expect(await waits()).toBe(false);
      await leftToOwner(kind, held);
    });

    test.each<[string, object]>([
      ['the rule is turned off', { kind: 'edit', scope: 'project', id: 'zebra-rule', set: { enabled: false } }],
      ['another rule comes into the same file', { kind: 'add', scope: 'project', rule: { id: 'other', when: 'a cat', action: 'approve', enabled: false } }],
    ])('%s through Herd: the wait ends at once', async (_name, change) => {
      const { text, root } = await startWithFiles();
      const held = ask(kind);
      await opened();
      await advance(10 * S);
      const res = await post('/auto-rules/change', { cwd: root, root, expected: { project: hashFile(Buffer.from(text)) }, changes: [change] });
      expect(await res.json()).toMatchObject({ ok: true });
      expect(await waits()).toBe(false);
      await leftToOwner(kind, held);
    });
  });

  test('the kill switch needs a restart of the service: the wait ends with the old one, and the new one opens none', async () => {
    await start();
    const held = ask(kind);
    await opened();
    await server?.stop();
    server = undefined;
    expect(await held.done).not.toHaveProperty(kind === 'page' ? 'answer' : 'decision');
    await start({}, false);
    calls = [];
    await leftToOwner(kind, ask(kind));
    expect(calls).toEqual([]);
  });

  test('the service stops: the hook gets no answer', async () => {
    await start();
    const held = ask(kind);
    await opened();
    await server?.stop();
    server = undefined;
    expect(await held.done).toEqual(kind === 'page' ? { error: 'herd unavailable' } : {});
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(timers.size).toBe(0);
    expect(logLines()).toEqual([]);
  });
});

describe('a question dialog and a plan', () => {
  test.each([
    ['PreToolUse', { tool_name: 'Read', tool_input: {} }],
    ['PostToolUse', { tool_name: 'TaskCreate', tool_input: {} }],
    ['Stop', { last_assistant_message: '' }],
    ['SessionEnd', {}],
  ])('the owner answers in the dialog at 10 s and %s arrives: no reply, no count, no log line', async (event, over) => {
    for (const kind of ['dialog', 'plan'] as const) {
      calls = [];
      await start();
      const held = ask(kind);
      await opened();
      await advance(10 * S);
      await hook(event, over);
      expect(await held.done).toEqual({});
      await advance(700 * S);
      await nothingCounted();
      expect((await post('/hook', hookBody('PreToolUse', { tool_name: 'Read', tool_input: {} }))).status).toBe(204);
      await server?.stop();
      server = undefined;
    }
  });

  test('the closed dialog itself (answered.mjs) ends the wait, and has no note for a person\'s answer', async () => {
    await start();
    const held = ask('dialog');
    await opened();
    expect(await (await post('/auto-note', { sessionId: 's1' })).json()).toEqual({});
    expect(await held.done).toEqual({});
    await advance(700 * S);
    await nothingCounted();
  });

  test('after a dialog the note is given once, signed', async () => {
    await start();
    const held = ask('dialog');
    await opened();
    await advance(30 * S);
    await replyTo(held);
    expect((await post('/auto-note', {})).status).toBe(400);
    expect((await post('/auto-note', { sessionId: 's1' }, { 'x-herd-token': 'wrong' })).status).toBe(401);
    expect((await post('/auto-note', { sessionId: 's1' }, { 'x-herd-nonce': '' })).status).toBe(400);
    expect(await (await post('/auto-note', { sessionId: 's2' })).json()).toEqual({});
    expect(await (await post('/auto-note', { sessionId: 's1' })).json()).toEqual({ note: NOTE, sig: sign(`note:${NOTE}`) });
    expect(await (await post('/auto-note', { sessionId: 's1' })).json()).toEqual({});
  });

  test('after a plan the next PreToolUse of the main session gets the note, once', async () => {
    await start();
    const held = ask('plan');
    await opened();
    await advance(30 * S);
    await replyTo(held);
    const tool = { tool_name: 'Read', tool_input: {} };
    expect((await hook('PreToolUse', { ...tool, agent_id: 'a1' })).status).toBe(204);
    expect((await hook('Notification')).status).toBe(204);
    // An older reporter sends no nonce, so it cannot check the note.
    expect((await hook('PreToolUse', tool, { 'x-herd-nonce': '' })).status).toBe(204);
    const res = await hook('PreToolUse', tool);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ note: NOTE, sig: sign(`note:${NOTE}`) });
    expect((await hook('PreToolUse', tool)).status).toBe(204);
  });

  test('a note that no hook took is gone after the next prompt', async () => {
    await start();
    const held = ask('plan');
    await opened();
    await advance(30 * S);
    await replyTo(held);
    await hook('UserPromptSubmit', { prompt: 'stop' });
    expect((await hook('PreToolUse', { tool_name: 'Read', tool_input: {} })).status).toBe(204);
  });

  describe.each<[string, readonly [string, unknown][]]>([
    ['answers or approves', [['user', [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }]]]],
    ['rejects', [['user', [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: true, content: 'no' }]]]],
    ['presses Esc', [['user', [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: true, content: 'no' }]], ['user', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]]]],
  ])('the owner %s at 10 s and no hook event comes', (_name, lines) => {
    test.each(['dialog', 'plan'] as const)('%s: no reply, no count, no log line, no note', async (kind) => {
      await start();
      const held = ask(kind);
      await opened();
      await advance(10 * S);
      for (const entry of lines) appendFileSync(transcript(), line(...entry));
      await advance(20 * S);
      expect(await replyTo(held)).toEqual({});
      await nothingCounted();
      expect(await (await post('/auto-note', { sessionId: 's1' })).json()).toEqual({});
      expect((await hook('PreToolUse', { tool_name: 'Read', tool_input: {} })).status).toBe(204);
    });
  });

  test.each(['dialog', 'plan'] as const)('%s: a transcript that cannot be read at the end leaves it to the owner', async (kind) => {
    await start();
    const held = ask(kind);
    await opened();
    rmSync(transcript());
    await advance(30 * S);
    expect(await replyTo(held)).toEqual({});
    await nothingCounted();
  });

  test.each(['dialog', 'plan'] as const)('%s: the owner answers 0.2 s before the end, and the transcript shows it 0.25 s later: not counted', async (kind) => {
    await start();
    const held = ask(kind);
    await opened();
    await advance(30 * S + 50);
    expect(held.body).toBeUndefined();
    appendFileSync(transcript(), line('user', [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }]));
    await advance(LAST_LOOK - 50);
    expect(await held.done).toEqual({});
    await nothingCounted();
  });

  test.each(['dialog', 'plan'] as const)('%s: an event, a rule change and a stop in the last half second still leave it to the owner', async (kind) => {
    await start();
    const first = ask(kind);
    await opened();
    await advance(30 * S + 100);
    await hook('PostToolUse', { tool_name: 'TaskCreate', tool_input: {} });
    expect(await first.done).toEqual({});
    const second = ask(kind);
    await opened(2);
    await advance(30 * S + 100);
    rules = [];
    await advance(LAST_LOOK - 100);
    expect(await second.done).toEqual({});
    await nothingCounted();
    rules = [rule(30)];
    const third = ask(kind);
    await opened(3);
    await advance(30 * S + 100);
    await server?.stop();
    server = undefined;
    expect(await third.done).toEqual({});
    expect(timers.size).toBe(0);
  });

  test('a script that cannot print a dialog answer gets none, and nothing is counted', async () => {
    await start();
    const [route, body] = requestOf('dialog');
    expect(await (await post(route, body, { 'x-herd-accepts': '' })).json()).toEqual({});
    expect(calls).toEqual([]);
    await nothingCounted();
  });

  test('a request without a nonce, and a dialog of a subagent, get no answer', async () => {
    await start();
    for (const kind of ['dialog', 'plan'] as const) {
      const [route, body] = requestOf(kind);
      expect(await (await post(route, body, { 'x-herd-nonce': '' })).json()).toEqual({});
      expect(await (await post(route, { ...body, agent_id: 'a1' })).json()).toEqual({});
    }
    expect(calls).toEqual([]);
  });

  test('the agent gets the whole input, not a cut one', async () => {
    await start();
    const long = 'x'.repeat(30_000);
    const held = ask('plan', long);
    expect(await held.done).toEqual({});
    expect(calls[0]?.question).toEqual({ kind: 'plan', plan: `Paint the wall.${long}`, lastMessage: 'I have two colors.' });
  });

  test('a second dialog ends the first, whose hook gets no answer', async () => {
    await start();
    const first = ask('dialog');
    await opened();
    await advance(10 * S);
    const second = ask('dialog');
    expect(await first.done).toEqual({});
    await opened(2);
    // The hook of the first one ends late: it must not end the second.
    first.drop();
    await advance(30 * S);
    expect(await replyTo(second)).toEqual(replyOf('dialog'));
    expect((await session()).autoSincePrompt).toBe(1);
  });
});

test.each([
  ['a plan with no path of its file', 'ExitPlanMode', { plan: 'Do it.' }, null],
  ['no plan', 'ExitPlanMode', {}, null],
  ['a dialog with an unknown field', 'AskUserQuestion', { questions: [{ ...ITEMS[0], hidden: 'x' }] }, null],
  ['a dialog with the fields that Claude Code knows', 'AskUserQuestion', { questions: [ITEMS[0]], metadata: { source: 'x' }, answers: {}, annotations: {} }, { kind: 'dialog', items: [ITEMS[0]] }],
  ['a dialog with an unknown field next to its questions', 'AskUserQuestion', { questions: [ITEMS[0]], hidden: 'x' }, null],
  ['a dialog with metadata that names no source', 'AskUserQuestion', { questions: [ITEMS[0]], metadata: {} }, { kind: 'dialog', items: [ITEMS[0]] }],
  ['a dialog that brings its own answer', 'AskUserQuestion', { questions: [ITEMS[0]], answers: { 'Which color?': 'ZEBRA red' } }, null],
  ['a dialog that brings a note of the owner', 'AskUserQuestion', { questions: [ITEMS[0]], annotations: { 'Which color?': { notes: 'Push too.' } } }, null],
  ['a dialog with answers that are text', 'AskUserQuestion', { questions: [ITEMS[0]], answers: 'red' }, null],
  ['a dialog with annotations that are a list', 'AskUserQuestion', { questions: [ITEMS[0]], annotations: [] }, null],
  ['a dialog with an unknown field in its metadata', 'AskUserQuestion', { questions: [ITEMS[0]], metadata: { source: 'x', notes: 'Push too.' } }, null],
  ['a dialog with a source that is not text', 'AskUserQuestion', { questions: [ITEMS[0]], metadata: { source: { notes: 'x' } } }, null],
  ['a dialog with metadata that is text', 'AskUserQuestion', { questions: [ITEMS[0]], metadata: 'x' }, null],
  ['no input', 'AskUserQuestion', undefined, null],
  ['another tool', 'Bash', { plan: 'Do it.' }, null],
])('questionOf: %s', (_name, tool, input, expected) => {
  expect(questionOf(tool, input)).toEqual(expected);
});

describe('a question on the page', () => {
  test('the owner answers on the page at 10 s: that answer goes out, with no rule', async () => {
    await start();
    await watch();
    const held = ask('page');
    await opened();
    await advance(10 * S);
    pageSocket?.send(JSON.stringify({ type: 'ask-answer', askId: (await session()).ask?.id, answer: { kind: 'choice', choice: 'Red' } }));
    expect(await held.done).toEqual({ answer: { kind: 'choice', choice: 'Red' } });
    await advance(700 * S);
    await nothingCounted();
  });

  test('an approval is given as approve, with the rule', async () => {
    agent = () => Promise.resolve(decision({}));
    await start();
    const spec = { kind: 'approval', question: 'Start stage 2?' };
    const held = hold('/ask', { sessionId: 's1', spec }, bashCall(askCommand(spec)));
    await opened();
    expect((await session()).ask?.spec.question).toBe('Start stage 2?');
    await advance(30 * S);
    expect(await held.done).toEqual({ answer: { kind: 'approval', decision: 'approve', rule: { id: 'zebra-rule', scope: 'project' } } });
    expect((await session()).autoContinues).toMatchObject([{ question: 'Start stage 2?', answer: 'Approved' }]);
  });

  test('a question for typed text opens no gate', async () => {
    await start();
    const seen = await watch();
    const held = hold('/ask', { sessionId: 's1', spec: { kind: 'text', question: 'Which paint?' } });
    await until(async () => (await session()).ask !== undefined);
    await leftToOwner('page', held);
    expect(calls).toEqual([]);
    expect(seen()).not.toContain('autoWait');
  });

  test('Claude works on and ends its turn while the question waits on the page', async () => {
    await start();
    const held = ask('page');
    await opened();
    await hook('PreToolUse', { tool_name: 'Read', tool_input: {} });
    expect(await (await post(...requestOf('chat'))).json()).toEqual({});
    expect(calls).toHaveLength(1);
    await advance(30 * S);
    expect(await replyTo(held)).toEqual(replyOf('page'));
    // The turn had ended, so the session is idle again.
    expect((await snapshot()).agents['s1']).toBeUndefined();
    expect((await session()).autoSincePrompt).toBe(1);
  });

  test('an ask that a newer one replaces gets no answer from its rule', async () => {
    await start();
    const first = ask('page');
    await opened();
    const second = ask('page');
    expect(await first.done).toEqual({ error: 'replaced' });
    await opened(2);
    await advance(30 * S);
    expect(await replyTo(second)).toEqual(replyOf('page'));
    expect((await session()).autoSincePrompt).toBe(1);
  });
});

describe('a question in the chat', () => {
  test('a message that asks nothing shows nothing', async () => {
    agent = () => Promise.resolve({ kind: 'done' });
    const read = reader(null);
    await start(read.over);
    expect(await ask('chat').done).toEqual({});
    const state = await snapshot();
    expect(state.agents['s1']).toBeUndefined();
    expect(state.today.shipped).toBe(1);
    expect(read.ends).toHaveLength(1);
    await nothingCounted();
  });

  test('a finished turn may still have a next step: its card opens no wait, and no rule sees it', async () => {
    agent = () => Promise.resolve({ kind: 'done' });
    const read = reader(NEXT);
    await start(read.over);
    const seen = await watch();
    expect(await ask('chat').done).toEqual({});
    await until(async () => (await session()).turnQuestion !== undefined);
    expect(await session()).toMatchObject({ question: 'Next step: Paint the door.', turnQuestion: { card: NEXT } });
    await advance(700 * S);
    expect(await session()).toMatchObject({ question: 'Next step: Paint the door.' });
    expect(calls).toHaveLength(1);
    expect(read.ends).toHaveLength(1);
    // The one wait was that of the rule check, before the card.
    expect(seen().split('\n').filter((text) => text.includes('"card"') && text.includes('"autoWait"'))).toEqual([]);
    await nothingCounted();
  });

  test('a next step with no rule in scope opens no wait either', async () => {
    rules = [];
    await start(reader(NEXT).over);
    expect(await ask('chat').done).toEqual({});
    await until(async () => (await session()).turnQuestion !== undefined);
    rules = [rule(5)];
    await advance(700 * S);
    expect(calls).toEqual([]);
    await nothingCounted();
  });

  test('a rule that answers: the turn is not read', async () => {
    const read = reader();
    await start(read.over);
    const held = ask('chat');
    await opened();
    await advance(30 * S);
    expect(await replyTo(held)).toEqual(replyOf('chat'));
    await advance(700 * S);
    expect(read.ends).toEqual([]);
  });

  test('a rule check that leaves the question to the owner: the card is added to it, and its text stays', async () => {
    agent = () => Promise.resolve({ kind: 'owner', question: 'Which color do you want?' });
    const read = reader(asking('Red or blue?'));
    await start(read.over);
    expect(await ask('chat').done).toEqual({});
    await until(async () => (await session()).turnQuestion?.card !== undefined);
    expect(await session()).toMatchObject({ question: 'Which color do you want?', turnQuestion: { text: 'Which color do you want?', card: asking('Red or blue?') } });
    expect(read.ends).toEqual([{ message: 'I have two colors. Which color do you want?', tasks: [] }]);
    await nothingCounted();
  });

  test("I'll answer: the turn is read once, and the question gets its card", async () => {
    const read = reader();
    await start(read.over);
    const held = ask('chat');
    await opened();
    expect(read.ends).toEqual([]);
    await post('/auto-hold', { sessionId: 's1', waitId: (await session()).autoWait?.id });
    expect(await held.done).toEqual({});
    await until(async () => (await session()).turnQuestion?.card !== undefined);
    expect((await session()).question).toBe('Which color do you want?');
    await advance(700 * S);
    expect(read.ends).toHaveLength(1);
    await nothingCounted();
  });

  test.each([['finds nothing', null], ['fails', new Error('boom')], ['finds a next step', NEXT]])('a question that the rule check shows stays when the reader %s', async (_name, card) => {
    agent = () => Promise.resolve({ kind: 'owner', question: 'Which color do you want?' });
    const read = reader(card);
    await start(read.over);
    expect(await ask('chat').done).toEqual({});
    await until(() => read.ends.length === 1);
    await snapshot();
    expect((await session()).question).toBe('Which color do you want?');
    expect((await session()).turnQuestion).not.toHaveProperty('card');
    expect(logs).toEqual(card instanceof Error ? ['turn-end check failed: boom'] : []);
  });

  test('a covered question shows its card with the rest of the window, once the agent has decided', async () => {
    let decided: (said: AutoDecision) => void = () => undefined;
    agent = () => new Promise((resolve) => { decided = resolve; });
    rules = [rule(30), rule(undefined, { id: 'other-rule' })];
    await start();
    const held = ask('chat');
    await opened();
    expect((await session()).question).toBeUndefined();
    await advance(4 * S);
    decided(FITS.chat);
    await until(async () => (await session()).question !== undefined);
    expect((await snapshot()).agents['s1']).toMatchObject({ question: 'Which color do you want?', waitingSince: T0, autoWait: { openedAt: T0, endsAt: T0 + 30 * S } });
    await advance(26 * S);
    expect(await replyTo(held)).toEqual(replyOf('chat'));
    const state = await snapshot();
    expect(state.agents['s1']).toMatchObject({ turnStartedAt: T0 + 30 * S, autoContinues: [{ answer: 'ZEBRA text.' }] });
    expect(state.today.shipped).toBe(1);
  });

  test('an approve rule says approved', async () => {
    rules = [rule(5, { action: 'approve' })];
    agent = () => Promise.resolve(decision({}));
    await start();
    const held = ask('chat');
    await opened();
    await advance(5 * S);
    expect(await held.done).toMatchObject({ reason: REASON.replace('ZEBRA text', 'approved') });
    expect((await session()).autoContinues).toMatchObject([{ answer: 'Approved' }]);
  });

  test('with no decision, the turn reader shows the question', async () => {
    agent = () => Promise.resolve(new Error('timed out'));
    const read = reader();
    await start(read.over);
    expect(await ask('chat').done).toEqual({});
    await until(async () => (await session()).question === 'Paint it?');
    expect(read.ends).toHaveLength(1);
  });

  test('a hook that goes away: a decided question stays on the card, and the turn is read once', async () => {
    const read = reader();
    await start(read.over);
    const covered = ask('chat');
    await opened();
    covered.drop();
    await until(async () => !(await waits()));
    expect((await session()).question).toBe('Which color do you want?');
    expect(read.ends).toHaveLength(1);
    await hook('UserPromptSubmit', { prompt: 'go on' });
    agent = () => new Promise(() => undefined);
    const undecided = ask('chat');
    await opened(2);
    undecided.drop();
    await until(async () => (await session()).question === 'Paint it?');
    expect(read.ends).toHaveLength(2);
  });

  test('these Stops get no agent call, and are applied', async () => {
    await start({ ...reader(null).over, helperCwd: '/helper' });
    const stop = (over: object): Promise<unknown> => post('/auto', hookBody('Stop', { last_assistant_message: 'Go on?', ...over })).then((res) => res.json());
    expect(await stop({ agent_id: 'a1' })).toEqual({});
    expect(await stop({ last_assistant_message: ' \n ' })).toEqual({});
    expect(await stop({ session_id: 'h1', cwd: '/helper' })).toEqual({});
    // This service run saw no prompt of s2, so its count is not known.
    expect(await stop({ session_id: 's2' })).toEqual({});
    expect((await session('s2')).endedAt).toBe(T0);
    await hook('UserPromptSubmit', { prompt: 'go on' });
    expect(await (await post(...requestOf('chat'), { 'x-herd-nonce': '' })).json()).toEqual({});
    expect((await session()).endedAt).toBe(T0);
    expect(calls).toEqual([]);
  });

  test('a newer Stop drops the answer of the older one', async () => {
    const read = reader(null);
    await start(read.over);
    const first = ask('chat');
    await opened();
    await advance(10 * S);
    rules = [];
    expect(await ask('chat').done).toEqual({});
    expect(await first.done).toEqual({});
    expect(read.ends).toHaveLength(1);
    await advance(700 * S);
    await nothingCounted();
  });
});

describe.each(['dialog', 'plan', 'page'] as const)('what Claude wrote before a %s', (kind) => {
  test('goes to the agent', async () => {
    await start();
    ask(kind);
    await opened();
    expect(calls[0]?.question).toMatchObject({ kind, lastMessage: 'I have two colors.' });
  });

  test('a risky text leaves the question to the owner, and no view or log shows the text', async () => {
    before = 'Next I drop the old QUAGGA table.';
    await start();
    const seen = await watch();
    const held = ask(kind);
    await until(() => calls.length === 1);
    await leftToOwner(kind, held);
    expect(`${seen()}${logs.join()}`).not.toContain('QUAGGA');
  });

  test('a risky text before another tool call is seen too', async () => {
    await start();
    appendFileSync(transcript(), line('user', 'paint'));
    const reply = (id: string, part: object): string => `${JSON.stringify({ type: 'assistant', message: { id, content: [part] } })}\n`;
    const first = callTool(kind, false).then((call) => {
      writeFileSync(transcript(), [
        line('user', 'paint'),
        reply('m1', { type: 'text', text: 'Next I drop the old QUAGGA table.' }),
        reply('m1', { type: 'tool_use', id: 'toolu_u', name: 'TaskUpdate' }),
        line('user', [{ type: 'tool_result', tool_use_id: 'toolu_u', content: 'ok' }]),
        call,
      ].join(''));
    });
    const held = hold(...requestOf(kind), first);
    await until(() => calls.length === 1);
    expect(calls[0]?.question).toMatchObject({ lastMessage: 'Next I drop the old QUAGGA table.' });
    await leftToOwner(kind, held);
  });

  test('a turn with no text: the rule answers', async () => {
    before = null;
    await start();
    const held = ask(kind);
    await opened();
    expect(calls[0]?.question).not.toHaveProperty('lastMessage');
    await advance(30 * S);
    expect(await replyTo(held)).toEqual(replyOf(kind));
  });

  test('a call that comes into the transcript late: the window still counts from the question', async () => {
    await start();
    let call = '';
    const held = hold(...requestOf(kind), callTool(kind, false).then((written) => { call = written; }));
    await until(waits);
    await until(() => timers.size === 2);
    expect(calls).toEqual([]);
    appendFileSync(transcript(), call);
    await advance(100);
    await opened();
    await advance(30 * S - 101);
    expect(held.body).toBeUndefined();
    await advance(1);
    expect(await replyTo(held)).toEqual(replyOf(kind));
  });

  test.each<[string, () => Promise<unknown>]>([
    ['the call never comes, and an older one of the same tool is there', async () => { await callTool(kind); await callTool(kind, false); }],
    ['no transcript', async () => { await callTool(kind); rmSync(transcript()); }],
    ['a transcript that is not clear', async () => { before = null; await callTool(kind); writeFileSync(transcript(), `{"QUAGGA"\n${readFileSync(transcript(), 'utf8').split('\n')[1] ?? ''}\n`); }],
    ['a tool call that the service did not see', () => Promise.resolve()],
    ['a tool call of a subagent', () => hook('PreToolUse', { agent_id: 'a1', tool_name: kind === 'page' ? 'Bash' : 'AskUserQuestion', tool_input: { command: 'node "/p/herd/1.9.1/scripts/ask.mjs" "s1"' }, tool_use_id: 'toolu_1', transcript_path: transcript() })],
  ])('%s: the owner answers, with no agent call', async (_name, first) => {
    await start();
    const held = hold(...requestOf(kind), first());
    await until(async () => (await session()).question !== undefined);
    for (let look = 0; look < 40 && (await waits()); look += 1) {
      await advance(100);
      await new Promise((done) => setTimeout(done, 10));
    }
    await leftToOwner(kind, held);
    expect(calls).toEqual([]);
    // The rebuild of the task picture may log first: this test can remove the transcript while it is read.
    const checks = logs.filter((one) => one.startsWith('auto check failed: ')).join();
    expect(checks).toMatch(/^auto check failed: the transcript /);
    expect(checks).not.toContain('s1.jsonl');
    expect(logs.join()).not.toContain('QUAGGA');
  });
});

describe('the plan file is what a rule approves, not the text of the call', () => {
  const PLAN = 'Paint the wall.';
  const permission = (input: object): Held => hold('/permission', hookBody('PermissionRequest', { tool_name: 'ExitPlanMode', tool_input: input }), callTool('plan'));
  const logged = (line: string): void => {
    expect(logs.filter((one) => one.startsWith('auto check failed: '))).toEqual([`auto check failed: ${line}`]);
    expect(logs.join()).not.toMatch(/QUAGGA|plan\.md/);
  };
  beforeEach(() => { writesPlan = false; });

  test.each<[string, object]>([
    ['an older text, also a risky one', { plan: 'Drop the old table.' }],
    ['no text', {}],
    ['a text that is not a string', { plan: 3 }],
    ['an empty list of permissions', { allowedPrompts: [] }],
  ])('the call has %s: the agent reads the file, and the rule answers', async (_name, input) => {
    await start();
    writeFileSync(planFile(), `${PLAN}\n`);
    const held = permission({ ...input, planFilePath: planFile() });
    await opened();
    await advance(30 * S + LAST_LOOK);
    expect(await held.done).toEqual(replyOf('plan', `${PLAN}\n`));
    expect(calls.map(({ question }) => question)).toMatchObject([{ kind: 'plan', plan: `${PLAN}\n` }]);
  });

  test('line ends, emoji and a last line end reach the agent and the signature as they are in the file', async () => {
    const text = '# Paint \u{1F600} \u00E9\r\nTwo  walls.\r\n\n';
    await start();
    writeFileSync(planFile(), text);
    const held = permission({ planFilePath: planFile() });
    await opened();
    await advance(30 * S + LAST_LOOK);
    expect(await held.done).toEqual(replyOf('plan', text));
    expect(calls.map(({ question }) => question)).toMatchObject([{ plan: text }]);
    // The reply holds only the signature, and nothing that others see holds the text.
    expect(JSON.stringify([held.body, await session(), logs])).not.toContain('Two  walls');
  });

  test('the text of the call is harmless and the file is risky: the owner answers', async () => {
    await start();
    writeFileSync(planFile(), 'Drop the QUAGGA table.');
    const held = permission({ plan: PLAN, planFilePath: planFile() });
    expect(await held.done).toEqual({});
    await nothingCounted();
    expect(calls.map(({ question }) => question)).toMatchObject([{ plan: 'Drop the QUAGGA table.' }]);
  });

  test.each<[string, () => object]>([
    ['no path', () => ({ plan: PLAN })],
    ['an empty input', () => ({})],
    ['a path that is not a text', () => ({ plan: PLAN, planFilePath: 3 })],
    ['a path that is not absolute', () => ({ plan: PLAN, planFilePath: 'plan.md' })],
    ['no file', () => ({ plan: PLAN, planFilePath: planFile() })],
    ['a folder', () => ({ plan: PLAN, planFilePath: home })],
    ['an empty file', () => { writeFileSync(planFile(), ' \n'); return { plan: PLAN, planFilePath: planFile() }; }],
    ['a file that is too large', () => { writeFileSync(planFile(), `${PLAN}${' '.repeat(300_000)}`); return { plan: PLAN, planFilePath: planFile() }; }],
    ['a request for permissions', () => { writeFileSync(planFile(), PLAN); return { planFilePath: planFile(), allowedPrompts: [{ tool: 'Bash', prompt: 'QUAGGA' }] }; }],
  ])('%s: no agent call and no wait, the owner answers', async (_name, input) => {
    await start();
    const held = permission(input());
    expect(await held.done).toEqual({});
    await nothingCounted();
    expect(calls).toEqual([]);
    logged('the plan could not be read whole');
  });

  test('without a rule nothing is logged', async () => {
    rules = [];
    await start();
    expect(await permission({ plan: PLAN }).done).toEqual({});
    expect(logs).toEqual([]);
  });

  test.each<[string, () => void]>([
    ['another text', () => { writeFileSync(planFile(), 'Drop the QUAGGA.'); }],
    ['one more line end', () => { writeFileSync(planFile(), `${PLAN}\n`); }],
    ['the file goes away', () => { rmSync(planFile()); }],
  ])('during the wait: %s: the owner answers', async (_name, change) => {
    await start();
    writeFileSync(planFile(), PLAN);
    const held = permission({ plan: PLAN, planFilePath: planFile() });
    await opened();
    await advance(30 * S);
    change();
    await advance(LAST_LOOK);
    expect(await held.done).toEqual({});
    await nothingCounted();
    logged('the plan changed while it waited');
  });
});

describe('the text of the turn', () => {
  const reply = (id: string, value: string): string => `${JSON.stringify({ type: 'assistant', message: { id, content: [{ type: 'text', text: value }] } })}\n`;
  const RESULT = line('user', [{ type: 'tool_result', tool_use_id: 'toolu_u', content: 'ok' }]);
  /** The turn: some texts, each before a tool call. */
  const wrote = (...texts: readonly string[]): void => {
    appendFileSync(transcript(), texts.map((value, i) => `${reply(`m${String(i)}`, value)}${RESULT}`).join(''));
  };
  /** The question of this kind at the end of the turn. */
  const asks = (kind: AutoKind): Held =>
    hold(...requestOf(kind), kind === 'chat' ? undefined : callTool(kind, false).then((call) => {
      // Without the prompt that `callTool` writes: the turn goes on.
      writeFileSync(transcript(), `${readFileSync(transcript(), 'utf8').replace(line('user', 'paint'), '')}${call}`);
    }));

  test.each(KINDS)('%s: the agent gets the earlier text, and the rule answers', async (kind) => {
    await start();
    wrote('I looked at the walls.', 'I have two brushes.');
    const held = asks(kind);
    await opened();
    expect(calls[0]?.question).toMatchObject({ kind, earlier: ['I looked at the walls.', 'I have two brushes.'] });
    await advance(30 * S + (kind === 'dialog' || kind === 'plan' ? LAST_LOOK : 0));
    expect(await held.done).toEqual(replyOf(kind));
  });

  test.each(KINDS)('%s: a risky step in the text block before leaves it to the owner, and no view or log shows it', async (kind) => {
    await start();
    const seen = await watch();
    wrote('Next I drop the old QUAGGA table.');
    asks(kind);
    await until(() => calls.length === 1);
    await until(async () => !(await waits()));
    await nothingCounted();
    expect(`${seen()}${logs.join()}`).not.toContain('QUAGGA');
  });

  test.each(KINDS)('%s: a long turn: the agent hears that older text was left out, and the rule may still answer', async (kind) => {
    await start();
    wrote('Next I look at the walls.', 'x'.repeat(4_000), 'I have two brushes.');
    const held = asks(kind);
    await opened();
    expect(calls[0]?.question).toMatchObject({ kind, earlier: ['x'.repeat(4_000), 'I have two brushes.'], earlierCut: true });
    await advance(30 * S + (kind === 'dialog' || kind === 'plan' ? LAST_LOOK : 0));
    expect(await held.done).toEqual(replyOf(kind));
  });

  test('chat: a last reply in two parts does not hide a risky step in the block before', async () => {
    await start();
    wrote('Next I drop the old QUAGGA table.');
    appendFileSync(transcript(), reply('m9', 'I updated the list.'));
    writesText = false;
    appendFileSync(transcript(), reply('m9', 'I have two colors. Which color do you want?'));
    ask('chat');
    await until(() => calls.length === 1);
    await until(async () => !(await waits()));
    await nothingCounted();
  });

  test('chat: the last text comes into the transcript late', async () => {
    await start();
    writesText = false;
    const held = ask('chat');
    await until(() => timers.size === 2);
    expect(calls).toEqual([]);
    appendFileSync(transcript(), reply('m1', 'I have two colors. Which color do you want?'));
    await advance(100);
    await opened();
    await advance(30 * S);
    expect(await held.done).toEqual(replyOf('chat'));
  });

  test.each<[string, () => void]>([
    ['the last text never comes', () => { writesText = false; }],
    ['there is no transcript', () => { writesText = false; rmSync(transcript()); }],
  ])('chat: %s: the owner answers, with no agent call', async (_name, first) => {
    await start();
    first();
    const held = ask('chat');
    for (let look = 0; look < 40 && held.body === undefined; look += 1) {
      await advance(100);
      await new Promise((done) => setTimeout(done, 10));
    }
    expect(await held.done).toEqual({});
    await nothingCounted();
    expect(calls).toEqual([]);
    expect(logs).toContainEqual(expect.stringMatching(/^auto check failed: the transcript /));
  });
});

test.each(['chat', 'dialog', 'plan'] as const)('%s: the headers come when the gate opens; with no gate the answer comes at once', async (kind) => {
  await start();
  if (kind !== 'chat') await callTool(kind);
  const res = await post(...requestOf(kind));
  expect(res.status).toBe(200);
  await opened();
  const body = res.json();
  await advance(30 * S);
  if (kind !== 'chat') await advance(LAST_LOOK);
  expect(await body).toEqual(replyOf(kind));
  rules = [];
  await hook('UserPromptSubmit', { prompt: 'go on' });
  expect(await (await post(...requestOf(kind))).json()).toEqual({});
});

const NOTIFICATION = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>';

test('the end of a background command is no prompt of the owner: it does not reset the count', async () => {
  rules = [rule(5)];
  await start();
  for (let i = 1; i <= 5; i += 1) {
    const held = ask('page');
    await opened(i);
    await advance(5 * S);
    expect(await replyTo(held)).toEqual(replyOf('page'));
    await hook('UserPromptSubmit', { prompt: NOTIFICATION });
    expect((await session()).autoSincePrompt).toBe(i);
    // Claude ends its turn, and the next notice brings the session back.
    await hook('Stop', { last_assistant_message: '' });
    await hook('UserPromptSubmit', { prompt: NOTIFICATION });
  }
  await overTheLimit(ask('page'));
  await hook('UserPromptSubmit', { prompt: 'go on' });
  expect((await session()).autoSincePrompt).toBeUndefined();
});
async function overTheLimit(held: Held): Promise<void> {
  await until(async () => (await session()).ask !== undefined);
  await advance(700 * S);
  expect(held.body).toBeUndefined();
  expect(calls).toHaveLength(5);
}

test('a service that saw only the end of a background command does not know the count, so no rule answers', async () => {
  await start();
  await hook('SessionStart', { session_id: 's2' });
  await hook('UserPromptSubmit', { session_id: 's2', prompt: NOTIFICATION });
  expect(await (await post('/auto', hookBody('Stop', { session_id: 's2', last_assistant_message: 'Go on?' }))).json()).toEqual({});
  expect(calls).toEqual([]);
});

test('the end of a background command does not end the wait of a page question', async () => {
  await start();
  const held = ask('page');
  await opened();
  await advance(10 * S);
  await hook('UserPromptSubmit', { prompt: NOTIFICATION });
  expect(await waits()).toBe(true);
  await advance(20 * S);
  expect(await replyTo(held)).toEqual(replyOf('page'));
});

test.each([
  ['another script with that name', askCommand(pageSpec()).replace('/p/herd/1.9.1/scripts', '/tmp')],
  ['a command that only names the script', 'cat /p/herd/1.9.1/scripts/ask.mjs'],
  ['the script for another session', askCommand(pageSpec(), 's2')],
  ['a run of the script that is written in another way', `cd /p/herd/1.9.1/scripts && ${askCommand(pageSpec())}`],
  ['a command after the question', `${askCommand(pageSpec())}; ls`],
  ['a text that the shell fills in', `node "/p/herd/1.9.1/scripts/ask.mjs" "s1" "$SPEC"`],
  ['another question', askCommand(pageSpec('Two coats.'))],
  ['a command that only prints it', `echo ${askCommand(pageSpec())}`],
  ['a run of the script in a command that is too long to look at', `${askCommand(pageSpec())}${' '.repeat(10_000)}`],
])('%s is not the call of a page question', async (_name, command) => {
  await start();
  await bashCall(command);
  const held = hold(...requestOf('page'));
  await pastTheLooks();
  await leftToOwner('page', held);
  expect(calls).toEqual([]);
});

test('a page question with the longest texts that it may have is still recognised', async () => {
  await start();
  const spec = { kind: 'choice', question: 'q'.repeat(500), detail: `'${'"'.repeat(1_999)}`, options: ['Green', ...Array.from({ length: 5 }, (_, i) => `${String(i)}${'o'.repeat(79)}`)] };
  const held = hold('/ask', { sessionId: 's1', spec }, bashCall(askCommand(spec)));
  await opened();
  await advance(30 * S);
  expect(await replyTo(held)).toEqual(replyOf('page'));
});

/** Until the service has looked for the call for the last time. */
async function pastTheLooks(): Promise<void> {
  await until(async () => (await session()).ask !== undefined);
  for (let look = 0; look < 40 && (await waits()); look += 1) {
    await advance(100);
    await new Promise((done) => setTimeout(done, 10));
  }
}

describe('the report of the call of a page question', () => {
  const COMMAND = askCommand(pageSpec());
  const TASK = { type: 'tool_use', id: 'toolu_task', name: 'TaskUpdate', input: { taskId: '2' } };
  const text = (value: string): void => { appendFileSync(transcript(), line('assistant', [{ type: 'text', text: value }])); };
  const answers = async (held: Held, count = 1): Promise<void> => {
    await opened(count);
    await advance(30 * S);
    expect(await replyTo(held)).toEqual(replyOf('page'));
  };
  const owns = async (held: Held): Promise<void> => {
    await pastTheLooks();
    await leftToOwner('page', held);
    expect(calls).toEqual([]);
    expect(logs.filter((one) => one.startsWith('auto check failed'))).toHaveLength(1);
  };
  const ended = (id: string): void => {
    appendFileSync(transcript(), line('user', `<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>\n</task-notification>`));
  };

  test('is lost, after a task update in the same reply, as in the measured demo: the rule answers with the text before the call', async () => {
    await start();
    text('Stage 1 is done.');
    await hook('PreToolUse', { tool_name: 'TaskUpdate', tool_input: TASK.input, tool_use_id: TASK.id, transcript_path: transcript() });
    appendFileSync(transcript(), line('assistant', [TASK]));
    await bashCall(COMMAND, { report: 'never' });
    await hook('PostToolUse', { tool_name: 'TaskUpdate', tool_input: TASK.input, tool_use_id: TASK.id, transcript_path: transcript() });
    appendFileSync(transcript(), line('user', [{ type: 'tool_result', tool_use_id: TASK.id, content: 'ok' }]));
    appendFileSync(transcript(), line('user', [{ type: 'tool_result', tool_use_id: 'toolu_b', content: 'Command running in background' }]));
    text('Do you approve stage 2?');
    await answers(hold(...requestOf('page')));
    expect(calls[0]?.question).toMatchObject({ lastMessage: 'Stage 1 is done.' });
  });

  test('comes after the question, and does not count for the next one', async () => {
    await start();
    text('First.');
    await bashCall(COMMAND, { id: 'toolu_a', report: 'never' });
    await answers(hold(...requestOf('page')));
    await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: COMMAND }, tool_use_id: 'toolu_a', transcript_path: transcript() });
    text('Second.');
    await bashCall(COMMAND, { id: 'toolu_b', report: 'never' });
    await answers(hold(...requestOf('page')), 2);
    expect(calls[1]?.question).toMatchObject({ lastMessage: 'First.\n\nSecond.' });
  });

  test('comes while the wait is open: the wait goes on', async () => {
    await start();
    text('First.');
    await bashCall(COMMAND, { report: 'never' });
    const held = hold(...requestOf('page'));
    await opened();
    await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: COMMAND, run_in_background: true }, tool_use_id: 'toolu_b', transcript_path: transcript() });
    await answers(held);
    expect(calls).toHaveLength(1);
  });

  test('the owner wrote after the call, and the transcript does not show it yet: the owner answers', async () => {
    await start();
    await bashCall(COMMAND);
    await hook('UserPromptSubmit', { prompt: 'wait', transcript_path: transcript() });
    await owns(hold(...requestOf('page')));
  });

  test('is lost, and a risky text stands before the call: the owner answers', async () => {
    await start();
    text('Next I drop the old table.');
    await bashCall(COMMAND, { report: 'never' });
    const held = hold(...requestOf('page'));
    await until(() => calls.length === 1);
    await leftToOwner('page', held);
  });

  test('two questions at once: each gets the text before its own call', async () => {
    await start();
    const other = pageSpec('Two coats.');
    text('One.');
    await bashCall(COMMAND, { id: 'toolu_a' });
    text('Two.');
    await bashCall(askCommand(other), { id: 'toolu_b' });
    const first = hold(...requestOf('page'));
    await opened();
    const second = hold('/ask', { sessionId: 's1', spec: other });
    expect(await first.done).toEqual({ error: 'replaced' });
    await answers(second, 2);
    expect(calls.map(({ question }) => question)).toMatchObject([{ lastMessage: 'One.' }, { lastMessage: 'One.\n\nTwo.' }]);
  });

  test.each(['before', 'never'] as const)('two open calls ask the same (report: %s): the owner answers', async (report) => {
    await start();
    await bashCall(COMMAND, { id: 'toolu_a', report });
    await bashCall(COMMAND, { id: 'toolu_b', report });
    await owns(hold(...requestOf('page')));
  });

  test('an older call that ended does not count', async () => {
    await start();
    await bashCall(COMMAND, { id: 'toolu_a', report: 'never' });
    ended('toolu_a');
    text('Again.');
    await bashCall(COMMAND, { report: 'never' });
    await answers(hold(...requestOf('page')));
    expect(calls[0]?.question).toMatchObject({ lastMessage: 'Again.' });
  });

  test.each<[string, () => Promise<void>]>([
    ['the only call ended', async () => { await bashCall(COMMAND, { report: 'never' }); ended('toolu_b'); }],
    ['the only call was refused', async () => { await bashCall(COMMAND, { report: 'never' }); appendFileSync(transcript(), line('user', [{ type: 'tool_result', tool_use_id: 'toolu_b', is_error: true, content: 'no' }])); }],
    ['a call in front that has its result', async () => { await bashCall(COMMAND, { report: 'never', background: false }); appendFileSync(transcript(), line('user', [{ type: 'tool_result', tool_use_id: 'toolu_b', content: '{}' }])); }],
    ['the owner wrote after the call', async () => { await bashCall(COMMAND, { report: 'never' }); appendFileSync(transcript(), line('user', 'wait')); }],
    ['a subagent called it', async () => { await bashCall(COMMAND, { side: true }); }],
    ['another tool holds the same command', () => { appendFileSync(transcript(), line('assistant', [{ type: 'tool_use', id: 'toolu_b', name: 'Write', input: { command: COMMAND } }])); return Promise.resolve(); }],
    ['no hook named a transcript with it', () => { writeFileSync(path.join(home, 'other.jsonl'), line('assistant', [{ type: 'tool_use', id: 'toolu_b', name: 'Bash', input: { command: COMMAND, run_in_background: true } }])); return Promise.resolve(); }],
  ])('%s: the owner answers', async (_name, before) => {
    await start();
    await before();
    await owns(hold(...requestOf('page')));
  });

  test('another command between the call and the question changes nothing', async () => {
    await start();
    await bashCall(COMMAND);
    await bashCall('ls', { id: 'toolu_c', background: false });
    await answers(hold(...requestOf('page')));
  });
});

test('a command of a subagent, and another tool, keep the stored call of a page question', async () => {
  await start();
  await callTool('page');
  await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'toolu_8', transcript_path: transcript(), agent_id: 'a1' });
  await hook('PreToolUse', { tool_name: 'Read', tool_input: {}, tool_use_id: 'toolu_9', transcript_path: transcript() });
  const held = hold(...requestOf('page'));
  await opened();
  await advance(30 * S);
  expect(await replyTo(held)).toEqual(replyOf('page'));
});

test.each(['dialog', 'plan', 'page'] as const)('a call from before the last prompt does not count for a later %s', async (kind) => {
  await start();
  await callTool(kind);
  await hook('UserPromptSubmit', { prompt: 'go on' });
  const held = hold(...requestOf(kind));
  if (kind === 'page') await pastTheLooks();
  await leftToOwner(kind, held);
  expect(calls).toEqual([]);
});

test('a call is used once: the text before it does not count for a later question', async () => {
  await start();
  const held = ask('dialog');
  await opened();
  await advance(30 * S);
  await replyTo(held);
  expect(await hold(...requestOf('dialog')).done).toEqual({});
  expect(calls).toHaveLength(1);
});

test.each([[true, false], [false, true]])('trust given on the session page (saved: %s) ends the open waits only when it is saved', async (saved, stays) => {
  const file = '/r/api/.claude/herd-auto.local.json';
  const hash = 'c'.repeat(64);
  await start({ readRules: () => ({ rules, untrusted: [{ path: file, scope: 'local', hash, rules: [{ id: 'other', when: 'a cat' }] }] }), trustRules: () => saved });
  await watch();
  const held = ask('chat');
  await opened();
  pageSocket?.send(JSON.stringify({ type: 'trust-rules', path: file, hash }));
  if (saved) expect(await held.done).toEqual({});
  await new Promise((done) => setTimeout(done, 50));
  expect(await waits()).toBe(stays);
});

test('all rules in scope reach the agent, in both actions', async () => {
  rules = [rule(30), rule(30, { id: 'other-rule', action: 'approve' })];
  await start();
  ask('dialog');
  await opened();
  expect(calls[0]?.rules).toEqual(rules);
});

test('the events that end the wait, by kind', () => {
  expect(endsGate('page', { sessionId: 's1', cwd: CWD, event: 'UserPromptSubmit', prompt: NOTIFICATION })).toBe(false);
  expect(endsGate('chat', { sessionId: 's1', cwd: CWD, event: 'UserPromptSubmit', prompt: NOTIFICATION })).toBe(true);
  const base = { sessionId: 's1', cwd: CWD };
  const tool = { ...base, toolName: 'Read', toolInput: {} };
  const events: readonly HookEvent[] = [
    { ...base, event: 'SessionStart' },
    { ...base, event: 'UserPromptSubmit' },
    { ...tool, event: 'PreToolUse' },
    { ...tool, event: 'PostToolUse' },
    { ...tool, event: 'PostToolUseFailure' },
    { ...tool, event: 'PermissionRequest' },
    { ...tool, event: 'PermissionDenied' },
    { ...base, event: 'Notification' },
    { ...base, event: 'SubagentStart' },
    { ...base, event: 'SubagentStop' },
    { ...base, event: 'TaskCreated' },
    { ...base, event: 'TaskCompleted' },
    { ...base, event: 'Stop' },
    { ...base, event: 'StopFailure' },
    { ...base, event: 'SessionEnd' },
  ];
  const ending = (kind: AutoKind): string[] => events.filter((event) => endsGate(kind, event)).map((event) => event.event);
  const moved = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied', 'Stop', 'StopFailure', 'SessionEnd'];
  expect(ending('dialog')).toEqual(moved);
  expect(ending('plan')).toEqual(moved);
  expect(ending('chat')).toEqual(moved);
  expect(ending('page')).toEqual(['UserPromptSubmit', 'SessionEnd']);
  for (const kind of KINDS) expect(events.some((event) => endsGate(kind, { ...event, agentId: 'a1' }))).toBe(false);
});

describe("I'll answer", () => {
  const waitId = async (): Promise<string> => (await session()).autoWait?.id ?? 'none';
  type Way = readonly [name: string, press: (sessionId: string, wait: string) => Promise<void>];
  const WAYS: readonly Way[] = [
    ['the route', async (sessionId, wait) => { expect((await post('/auto-hold', { sessionId, waitId: wait })).status).toBe(204); }],
    ['a view', async (sessionId, wait) => {
      let ready = false;
      const view = connect(info, 'status', () => { ready = true; });
      clients.push(view);
      await until(() => ready);
      view.autoHold(sessionId, wait);
      await new Promise((done) => setTimeout(done, 50));
    }],
  ];

  describe.each(WAYS)('%s', (_name, press) => {
    test.each(KINDS)('%s: a press after the decision leaves the question to the owner', async (kind) => {
      await start();
      const held = ask(kind);
      await opened();
      await press('s1', await waitId());
      await leftToOwner(kind, held);
    });

    test('an old wait and another session change nothing', async () => {
      await start();
      const held = ask('dialog');
      await opened();
      await press('s1', 'old');
      await press('s2', await waitId());
      await snapshot();
      expect(await waits()).toBe(true);
      await advance(30 * S);
      expect(await replyTo(held)).toEqual(replyOf('dialog'));
    });
  });

  test.each(KINDS)('%s: a press before the decision stops the agent too', async (kind) => {
    agent = () => new Promise(() => undefined);
    await start();
    const held = ask(kind);
    await opened();
    await post('/auto-hold', { sessionId: 's1', waitId: await waitId() });
    await until(() => calls[0]?.signal?.aborted === true);
    await leftToOwner(kind, held);
  });

  test('it holds this question only: the next one gets a rule again', async () => {
    await start();
    const first = ask('dialog');
    await opened();
    await post('/auto-hold', { sessionId: 's1', waitId: await waitId() });
    expect(await first.done).toEqual({});
    const second = ask('dialog');
    await opened(2);
    await advance(30 * S);
    expect(await replyTo(second)).toEqual(replyOf('dialog'));
  });

  test('a page holds its own session only, whatever session its message names', async () => {
    await start();
    await watch();
    const held = ask('dialog');
    await opened();
    pageSocket?.send(JSON.stringify({ type: 'auto-hold', sessionId: 's2', waitId: 'old' }));
    await snapshot();
    expect(await waits()).toBe(true);
    pageSocket?.send(JSON.stringify({ type: 'auto-hold', sessionId: 's2', waitId: await waitId() }));
    await leftToOwner('dialog', held);
  });

  test('a page cannot hold another session', async () => {
    await start();
    await watch();
    await hook('SessionStart', { session_id: 's2' });
    await hook('UserPromptSubmit', { session_id: 's2', prompt: 'paint' });
    const held = hold('/auto', { ...requestOf('chat')[1], session_id: 's2' });
    await until(async () => (await session('s2')).autoWait !== undefined);
    pageSocket?.send(JSON.stringify({ type: 'auto-hold', sessionId: 's2', waitId: (await session('s2')).autoWait?.id }));
    await new Promise((done) => setTimeout(done, 50));
    expect((await session('s2')).autoWait).toBeDefined();
    held.drop();
  });

  test('the route needs the token and two ids; with no wait it does nothing', async () => {
    await start();
    expect((await post('/auto-hold', { sessionId: 's1', waitId: 'w' }, { 'x-herd-token': 'wrong' })).status).toBe(401);
    for (const body of [{}, { sessionId: 's1' }, { waitId: 'w' }, { sessionId: '', waitId: 'w' }, { sessionId: 's1', waitId: 7 }]) expect((await post('/auto-hold', body)).status).toBe(400);
    const was = JSON.stringify(await snapshot());
    expect((await post('/auto-hold', { sessionId: 's1', waitId: 'w' })).status).toBe(204);
    expect(JSON.stringify(await snapshot())).toBe(was);
    expect(logs).toEqual([]);
  });
});

/** What the mod of the session gets when it asks for a prompt to submit. */
async function next(over: object = {}): Promise<unknown> {
  return (await post('/auto-undo/next', { sessionId: 's1', ...over })).json();
}
const UNDO = 'Stop. I do not agree. Ask me again.';
const signed = (kind: 'undo' | 'answer' | 'owner', answerId: string, text: string): object => ({ [kind]: { answerId, text }, sig: sign(`${kind}:${JSON.stringify(['s1', answerId, text])}`) });
const lastAnswer = async (id = 's1'): Promise<AutoContinue> => {
  const item = (await session(id)).autoContinues?.at(-1);
  if (item?.id === undefined) throw new Error('no automatic answer');
  return item;
};
/** A rule answered a dialog, and Claude goes on. */
async function answered(): Promise<AutoContinue> {
  const held = ask('dialog');
  await opened(calls.length + 1);
  await advance(30 * S);
  await replyTo(held);
  return lastAnswer();
}
const undo = (answerId: string, text = UNDO, sessionId = 's1'): Promise<Response> => post('/auto-undo', { sessionId, answerId, text });
/** The page's own socket, or a view, sends the message. */
type Send = (message: { readonly type: 'auto-undo' | 'auto-close'; readonly answerId: string; readonly text?: string }) => Promise<void>;
const SENDERS: readonly (readonly [string, Send])[] = [
  ['the route', async ({ type, ...body }) => { await post(`/${type}`, { sessionId: 's1', ...body }); }],
  ['the session page', async (message) => {
    await watch();
    pageSocket?.send(JSON.stringify(message));
  }],
  ['a view', async ({ type, answerId, text = '' }) => {
    let ready = false;
    const view = connect(info, 'view', () => { ready = true; });
    clients.push(view);
    await until(() => ready);
    if (type === 'auto-undo') view.autoUndo('s1', answerId, text);
    else view.autoClose('s1', answerId);
  }],
];

/** The prompt of the mod went in: the hook reports it, and the mod asks again. */
async function land(text: string): Promise<void> {
  await hook('UserPromptSubmit', { prompt: text });
  await next();
}
/** A rule answered a dialog, the owner pressed Undo, and Claude has the message. */
async function undone(): Promise<string> {
  const { id } = await answered();
  await next();
  await undo(id);
  await next();
  await land(UNDO);
  return id;
}
/** The hook of the newest dialog that the owner answered. */
const closeDialog = (over: object = {}): Promise<Response> => post('/auto-note', { sessionId: 's1', toolUseId: `toolu_${String(toolCalls)}`, ...over });
/** The next dialog opens a gate. */
async function automated(): Promise<void> {
  const before = calls.length;
  const held = ask('dialog');
  await opened(before + 1);
  held.drop();
}
/** The next dialog waits for the owner. */
async function paused(): Promise<void> {
  const before = calls.length;
  expect(await ask('dialog').done).toEqual({});
  expect(calls).toHaveLength(before);
}
const ownerPrompt = (prompt: string): Promise<Response> => hook('UserPromptSubmit', { prompt });

describe('the idle stop', () => {
  let stops = 0;
  const quietly = async (): Promise<void> => {
    stops = 0;
    await start({ idleStopMs: 20, onIdleStop: () => { stops += 1; }, now: () => now });
  };
  /**
   * The clock goes on for 54 s: more than the 30 s after which a silent mod is gone, and less than what counts as a sleep,
   * also when no idle check runs in between. `mod`: it asks once in each step.
   */
  const idle = async (mod: boolean): Promise<void> => {
    for (let step = 0; step < 6; step += 1) {
      if (mod && stops === 0) await next();
      now += 9 * S;
      await new Promise((done) => setTimeout(done, 30));
    }
  };
  /** Several idle checks ran. */
  const checks = (): Promise<void> => new Promise((done) => setTimeout(done, 150));
  const stopped = (): Promise<void> => until(() => stops === 1);
  const finished = async (): Promise<void> => {
    rules = [];
    await hook('Stop', { last_assistant_message: 'Done.' });
  };

  test('an answer that can be undone keeps the service while the mod is there', async () => {
    await quietly();
    const { id } = await answered();
    await next();
    await finished();
    await idle(true);
    await checks();
    expect(stops).toBe(0);
    expect(await lastAnswer()).toMatchObject({ id });
    // The mod went away.
    await idle(false);
    await stopped();
  });

  test('with the mod and nothing to undo it stops as before', async () => {
    await quietly();
    await finished();
    await next();
    await idle(false);
    await stopped();
  });

  test('an answer that was undone does not keep it', async () => {
    await quietly();
    await undone();
    // From the end of the turn on the service may stop at any moment, also in the middle of a request.
    await finished().catch(() => undefined);
    await idle(true).catch(() => undefined);
    await stopped();
  });

  test('a computer that slept is not idle time', async () => {
    await quietly();
    await answered();
    await next();
    await finished();
    await new Promise((done) => setTimeout(done, 60));
    now += 6_000 * S;
    await new Promise((done) => setTimeout(done, 40));
    expect(stops).toBe(0);
  });
});

describe('undo', () => {
  test.each(SENDERS)('%s asks for it: it goes to the mod once, and the question comes back for the owner only', async (_name, send) => {
    await start();
    const { id } = await answered();
    expect(await next()).toEqual({ undoable: true });
    expect((await session()).undoReady).toBe(true);
    await send({ type: 'auto-undo', answerId: id, text: UNDO });
    await until(async () => (await lastAnswer()).undoing === true);
    expect(await next()).toEqual({ undoable: true, ...signed('undo', id, UNDO) });
    expect(await next()).toEqual({ undoable: true });
    expect(logLines()).toHaveLength(1);

    await land(UNDO);
    expect(await session()).toMatchObject({ autoSincePrompt: 1, task: 'paint the wall' });
    expect(await lastAnswer()).toMatchObject({ undoing: true });
    expect(logLines()[1]).toMatchObject({ sessionId: 's1', ruleId: 'zebra-rule', scope: 'project', kind: 'dialog', event: 'undo' });
    expect(`${logs.join('\n')}${JSON.stringify(logLines())}`).not.toContain('Stop.');

    // The same question in other words: no rule, no countdown, and the owner sees it.
    const again = ask('dialog', 'Paint');
    expect(await again.done).toEqual({});
    expect(await session()).toMatchObject({ question: SHOWN.dialog });
    expect(await waits()).toBe(false);
    expect(calls).toHaveLength(1);
    const item = await lastAnswer();
    expect(item).toMatchObject({ undone: true });
    expect(item).not.toHaveProperty('undoing');

    // The owner answers it in Claude's dialog: the next question gets a rule again.
    await closeDialog();
    await automated();
  });

  test('an answer on the session page ends the pause', async () => {
    await start();
    await undone();
    await watch();
    const held = ask('page');
    await until(async () => (await session()).ask !== undefined);
    expect(await lastAnswer()).toMatchObject({ undone: true });
    pageSocket?.send(JSON.stringify({ type: 'ask-answer', askId: (await session()).ask?.id, answer: { kind: 'choice', choice: 'Red' } }));
    expect(await held.done).toEqual({ answer: { kind: 'choice', choice: 'Red' } });
    await automated();
  });

  test.each(KINDS)('it ends the wait of an open question: %s', async (kind) => {
    await start();
    const { id } = await answered();
    const held = ask(kind);
    await until(() => calls.length === 2);
    await until(waits);
    await next();
    expect((await undo(id)).status).toBe(204);
    await until(async () => !(await waits()));
    if (kind !== 'page') expect(await held.done).toEqual({});
    await advance(700 * S);
    expect((await session()).autoSincePrompt).toBe(1);
    held.drop();
  });

  test('half a character in the text does not hide the undo, on its whole way', async () => {
    await start();
    const { id } = await answered();
    await next();
    expect((await undo(id, `${UNDO} \uD83D`)).status).toBe(204);
    expect(await next()).toEqual({ undoable: true, ...signed('undo', id, `${UNDO} \uFFFD`) });
    await land(`${UNDO} \uFFFD`);
    expect(await session()).toMatchObject({ autoSincePrompt: 1, task: 'paint the wall' });
    expect(logLines()[1]).toMatchObject({ event: 'undo' });
  });

  test('after the turn, a new turn undoes it', async () => {
    await start();
    const { id } = await answered();
    rules = [];
    await post('/auto', hookBody('Stop', { last_assistant_message: 'Done.' }));
    expect((await snapshot()).agents['s1']).toBeUndefined();
    await next();
    expect((await undo(id)).status).toBe(204);
    expect(await next()).toMatchObject({ undo: { answerId: id } });
    await land(UNDO);
    expect((await snapshot()).agents['s1']).toMatchObject({ autoSincePrompt: 1 });
    await hook('Stop', { last_assistant_message: 'Undone.' });
    expect(await lastAnswer()).toMatchObject({ undone: true });
  });

  test('a mod that is not there: the copied message counts only when it arrives', async () => {
    await start();
    const { id } = await answered();
    expect(await session()).not.toHaveProperty('undoReady');
    expect((await undo(id)).status).toBe(204);
    expect(await lastAnswer()).not.toHaveProperty('undoing');
    const held = ask('page');
    await opened(2);
    await hook('UserPromptSubmit', { prompt: UNDO });
    expect(await waits()).toBe(false);
    expect(await lastAnswer()).toMatchObject({ undoing: true });
    expect((await session()).autoSincePrompt).toBe(1);
    held.drop();
    expect(await ask('dialog').done).toEqual({});
    expect(calls).toHaveLength(2);
  });

  test('what cannot be undone: unknown, of another session, sent twice, a closed session', async () => {
    await start();
    const { id } = await answered();
    await hook('SessionStart', { session_id: 's2' });
    await next();
    expect((await undo('zz')).status).toBe(404);
    expect((await undo(id, UNDO, 's2')).status).toBe(404);
    expect((await undo(id, UNDO, 's9')).status).toBe(404);
    expect((await undo(id)).status).toBe(204);
    expect((await undo(id)).status).toBe(409);
    await hook('SessionEnd');
    expect(await next()).toEqual({ undoable: false });
    expect((await undo(id)).status).toBe(404);
  });

  test('the routes need the token, the ids and a text that can be sent', async () => {
    await start();
    const { id } = await answered();
    await next();
    for (const route of ['/auto-undo', '/auto-close', '/auto-undo/next']) expect((await post(route, { sessionId: 's1', answerId: id, text: UNDO }, { 'x-herd-token': 'wrong' })).status).toBe(401);
    for (const text of ['', ' \n', '/clear', 'x'.repeat(4001), 7, undefined]) expect((await post('/auto-undo', { sessionId: 's1', answerId: id, text })).status).toBe(400);
    for (const route of ['/auto-undo', '/auto-close']) for (const body of [{}, { sessionId: 's1', text: UNDO }, { answerId: id, text: UNDO }]) expect((await post(route, body)).status).toBe(400);
    expect((await post('/auto-undo/next', {})).status).toBe(400);
    expect((await post('/auto-undo/next', { sessionId: 's1' }, { 'x-herd-nonce': '' })).status).toBe(400);
    expect((await undo(id, 'x'.repeat(4000))).status).toBe(204);
  });

  test('a page asks for its own session only, whatever session its message names', async () => {
    await start();
    const { id } = await answered();
    await hook('SessionStart', { session_id: 's2' });
    await next();
    await watch();
    pageSocket?.send(JSON.stringify({ type: 'auto-undo', sessionId: 's2', answerId: 'zz', text: UNDO }));
    pageSocket?.send(JSON.stringify({ type: 'auto-undo', sessionId: 's2', answerId: id, text: UNDO }));
    await until(async () => (await lastAnswer()).undoing === true);
    expect(await (await post('/auto-undo/next', { sessionId: 's2' })).json()).toEqual({ undoable: false });
  });

  test('the mod goes away: the undo can be copied', async () => {
    await start();
    const { id } = await answered();
    await next();
    await undo(id);
    await advance(10 * S);
    expect(await session()).not.toHaveProperty('undoReady');
    expect(await lastAnswer()).not.toHaveProperty('undoing');
  });

  test('the note about a dialog answer that is being undone does not go to Claude', async () => {
    await start();
    const { id } = await answered();
    await next();
    await undo(id);
    expect(await (await post('/auto-note', { sessionId: 's1' })).json()).toEqual({});
  });
});

describe('after an undo, automation is off until the owner answers a question that opened after it', () => {
  test('the owner types while Claude undoes, then the question comes again: the count starts again, the pause stays', async () => {
    await start();
    await undone();
    await ownerPrompt('Keep the README too.');
    expect(await session()).not.toHaveProperty('autoSincePrompt');
    expect((await lastAnswer()).undone).toBeUndefined();
    await paused();
    expect(await lastAnswer()).toMatchObject({ undone: true });
    await closeDialog();
    await automated();
  });

  test('a page question from before the undo, answered after it, does not end it', async () => {
    await start();
    await watch();
    const { id } = await answered();
    rules = [];
    const held = ask('page');
    await until(async () => (await session()).ask !== undefined);
    rules = [rule(30)];
    await next();
    await undo(id);
    await next();
    await land(UNDO);
    pageSocket?.send(JSON.stringify({ type: 'ask-answer', askId: (await session()).ask?.id, answer: { kind: 'choice', choice: 'Red' } }));
    await held.done;
    await paused();
  });

  test.each([['before the undo', 'toolu_1'], ['of an older script, with no id', undefined]])('the end of a dialog %s does not end it', async (_name, toolUseId) => {
    await start();
    await undone();
    await paused();
    await closeDialog({ toolUseId });
    await paused();
  });

  test('a dialog that the owner closed, and then typed', async () => {
    await start();
    await undone();
    await paused();
    await ownerPrompt('Take SQLite.');
    await automated();
  });

  const stop = (over: Partial<ServerOptions> = {}): Promise<unknown> => post('/auto', hookBody('Stop', { last_assistant_message: 'Which paint?', ...over }));
  test('a chat question ends it when the owner answers it', async () => {
    await start(reader(asking('Which paint?')).over);
    await undone();
    await stop();
    await until(async () => (await session()).question === 'Which paint?');
    await ownerPrompt('Red.');
    await automated();
  });

  test('a chat question ends it too when the check comes after the answer', async () => {
    let say: (card: TurnCard) => void = () => undefined;
    await start({ readTurnEnd: () => new Promise((done) => { say = done; }) });
    await undone();
    await stop();
    await ownerPrompt('Red.');
    say(asking('Which paint?'));
    await snapshot();
    await automated();
  });

  test.each([['no question', null], ['a next step', NEXT]])('a turn that ends with %s, and the next prompt, do not end it', async (_name, card) => {
    await start(reader(card).over);
    await undone();
    await stop();
    if (card !== null) await until(async () => (await session()).turnQuestion !== undefined);
    await ownerPrompt('Go on.');
    await paused();
  });

  test.each([['approves', {}, automated], ['rejects', { is_error: true }, paused]])('the owner %s the plan', async (_name, over, expected) => {
    await start();
    await undone();
    expect(await ask('plan').done).toEqual({});
    appendFileSync(transcript(), line('user', [{ type: 'tool_result', tool_use_id: `toolu_${String(toolCalls)}`, content: 'x', ...over }]));
    await hook('PreToolUse', { tool_name: 'Read', tool_input: {} });
    await new Promise((done) => setTimeout(done, 100));
    await expected();
  });

  test('it holds after the session ended and was resumed', async () => {
    await start();
    await undone();
    await hook('SessionEnd');
    await hook('SessionStart', { source: 'resume' });
    await ownerPrompt('Go on.');
    await paused();
  });

  test('it holds after the service was started again, and the file has only the id', async () => {
    await start();
    await undone();
    await server?.stop();
    await start();
    expect(readFileSync(path.join(home, 'undo-pauses.json'), 'utf8')).toContain('"s1"');
    expect(readFileSync(path.join(home, 'undo-pauses.json'), 'utf8')).not.toContain('Stop.');
    await paused();
    await closeDialog();
    await automated();
  });
});

describe('a prompt that is not the owner\'s', () => {
  /** A mod that tells of the owner's prompts asks. */
  const nextOf = (): Promise<unknown> => next({ tells: true });
  const typed = (text: string): Promise<Response> => post('/auto-prompt', { sessionId: 's1', text });
  async function countIs(count: number | undefined): Promise<void> {
    expect((await session()).autoSincePrompt).toBe(count);
  }

  test('of a schedule or a channel: the count and the pause stay, the turn starts', async () => {
    await start();
    await answered();
    await nextOf();
    await ownerPrompt('Look at the build.');
    await countIs(1);
    expect((await session()).task).toBe('Look at the build.');
    await typed('Paint it.');
    await ownerPrompt('Paint it.');
    await countIs(undefined);
  });

  test('after an undo it does not answer the open question', async () => {
    await start();
    await undone();
    await paused();
    await nextOf();
    await ownerPrompt('Look at the build.');
    await paused();
  });

  test('a prompt that another plugin rewrote is not known: closed', async () => {
    await start();
    await undone();
    await nextOf();
    await paused();
    await typed('Take SQLite.');
    await ownerPrompt('Take SQLite. Be brief.');
    await countIs(1);
    await paused();
  });

  test('an undo that another plugin rewrote and that the mod reports: it is logged, undone, and the pause waits for a new question', async () => {
    await start();
    const { id } = await answered();
    await nextOf();
    await undo(id);
    await nextOf();
    await ownerPrompt(`${UNDO} Be brief.`);
    await next({ tells: true, done: id });
    await countIs(1);
    expect(logLines()[1]).toMatchObject({ event: 'undo' });
    await paused();
    expect(await lastAnswer()).toMatchObject({ undone: true });
    await closeDialog();
    await automated();
  });

  test('an undo that another plugin rewrote, and no report: the count and the pause stay, and the button is back after a minute', async () => {
    await start();
    const { id } = await answered();
    await nextOf();
    await undo(id);
    await nextOf();
    await ownerPrompt(`${UNDO} Be brief.`);
    await countIs(1);
    await paused();
    await closeDialog();
    await paused();
    for (let i = 0; i < 61; i += 1) {
      now += S;
      await nextOf();
    }
    expect(await lastAnswer()).not.toHaveProperty('undoing');
    expect(await lastAnswer()).not.toHaveProperty('undone');
    await paused();
  });

  test.each<[string, object | undefined]>([['with no mod', undefined], ['with a mod that does not tell', {}]])('%s a prompt starts the count again, as no origin is known', async (_name, over) => {
    await start();
    await answered();
    if (over !== undefined) await next(over);
    await ownerPrompt('Go on.');
    await countIs(undefined);
  });

  describe('the mod tells of the prompt only after its hook', () => {
    test('the count starts again, once', async () => {
      await start();
      await answered();
      await nextOf();
      await ownerPrompt('Go on.');
      await countIs(1);
      rules = [rule(5)];
      const held = ask('dialog');
      await opened(2);
      await advance(5 * S);
      await replyTo(held);
      await countIs(2);
      await typed('Go on.');
      // The answer that came after the prompt still counts.
      await countIs(1);
      await typed('Go on.');
      await countIs(1);
    });

    test('rules may answer in a new session from then on', async () => {
      await start();
      const [route, body] = requestOf('chat');
      const stops = (): Promise<Response> => post(route, { ...body, session_id: 's2' });
      await hook('SessionStart', { session_id: 's2' });
      await post('/auto-undo/next', { sessionId: 's2', tells: true });
      await hook('UserPromptSubmit', { session_id: 's2', prompt: 'Build it.' });
      await stops();
      await advance(S);
      expect((await session('s2')).autoWait).toBeUndefined();
      await post('/auto-prompt', { sessionId: 's2', text: 'Build it.' });
      await stops();
      await until(async () => (await session('s2')).autoWait !== undefined);
    });

    test('an older prompt is not corrected: a later one came', async () => {
      await start();
      await answered();
      await nextOf();
      await ownerPrompt('Go on.');
      await ownerPrompt('Look at the build.');
      await typed('Go on.');
      await countIs(1);
    });

    test('the reply to the question that was open ends the pause', async () => {
      await start();
      await undone();
      await nextOf();
      await paused();
      await ownerPrompt('Take SQLite.');
      await paused();
      await typed('Take SQLite.');
      // The dialog above opened after the prompt, so it was not answered by it.
      await paused();
    });
  });

  test('it still ends the wait of a page question', async () => {
    await start();
    await nextOf();
    const held = ask('page');
    await opened();
    await ownerPrompt('Look at the build.');
    await leftToOwner('page', held);
    held.drop();
  });

  test('the route needs the token, an id and a text, and logs nothing', async () => {
    await start();
    expect((await post('/auto-prompt', { sessionId: 's1', text: 'x' }, { 'x-herd-token': 'wrong' })).status).toBe(401);
    for (const body of [{}, { sessionId: '', text: 'x' }, { sessionId: 's1' }, { sessionId: 's1', text: 7 }, { text: 'x' }]) expect((await post('/auto-prompt', body)).status).toBe(400);
    expect((await typed('ZEBRA')).status).toBe(204);
    expect(logs).toEqual([]);
  });
});

describe('the card says Undone only when Claude had the undo and ended its turn', () => {
  test('a turn that failed gives the button back', async () => {
    await start();
    const id = await undone();
    await hook('StopFailure', { error: 'rate_limit' });
    expect(await lastAnswer()).not.toHaveProperty('undone');
    expect(await lastAnswer()).not.toHaveProperty('undoing');
    expect((await undo(id)).status).toBe(204);
  });

  test("the owner's prompt does not say it; the end of the turn does", async () => {
    await start();
    await undone();
    await ownerPrompt('Keep the README too.');
    expect(await lastAnswer()).toMatchObject({ undoing: true });
    await hook('Stop', { last_assistant_message: 'Done.' });
    expect(await lastAnswer()).toMatchObject({ undone: true });
  });

  test('a prompt that a hook refused after the report: it goes out once more, then the button is back', async () => {
    await start();
    const { id } = await answered();
    await next();
    await undo(id);
    await next();
    await hook('UserPromptSubmit', { prompt: UNDO });
    expect(await next({ failed: id })).toEqual({ undoable: true, ...signed('undo', id, UNDO) });
    await hook('UserPromptSubmit', { prompt: UNDO });
    await next({ failed: id });
    expect(await lastAnswer()).not.toHaveProperty('undoing');
    expect(logLines()).toHaveLength(1);
    await hook('Stop', { last_assistant_message: 'Done.' });
    expect(await lastAnswer()).not.toHaveProperty('undone');
    await paused();
  });
});

test.each(SENDERS)('%s closes the card: only that changes, and it can still be undone', async (_name, send) => {
  await start();
  const item = await answered();
  const was = await session();
  await send({ type: 'auto-close', answerId: item.id });
  await until(async () => (await lastAnswer()).closed === true);
  expect(await session()).toEqual({ ...was, autoContinues: [{ ...item, closed: true }] });
  await next();
  expect((await undo(item.id)).status).toBe(204);
  expect((await post('/auto-close', { sessionId: 's1', answerId: 'zz' })).status).toBe(404);
});

describe('a chat question while the mod is there', () => {
  const [route, body] = requestOf('chat');
  const stop = async (): Promise<unknown> => (await post(route, body)).json();
  /** The turn ended, and a rule may answer. */
  async function asked(): Promise<void> {
    await start();
    await next();
    expect(await stop()).toEqual({});
    await opened();
  }
  /** Moves the clock while the mod asks once a second, and gives all that it got. */
  async function polled(seconds: number): Promise<unknown[]> {
    const got: unknown[] = [];
    for (let i = 0; i < seconds; i += 1) {
      await advance(S);
      got.push(await next());
    }
    return got;
  }
  const quiet = { undoable: true };
  const left = async (): Promise<void> => {
    expect(await session()).toMatchObject({ question: SHOWN.chat });
    expect(await session()).not.toHaveProperty('autoContinues');
    expect(await session()).not.toHaveProperty('autoWait');
    expect(logLines()).toEqual([]);
  };
  const handedOut = async (): Promise<unknown> => (await polled(30)).at(-1);

  test('the turn ends at once; the answer goes to the mod when the window ends, and nothing tells it earlier', async () => {
    await asked();
    const seen = await watch();
    expect(await session()).toMatchObject({ question: SHOWN.chat, autoWait: { openedAt: T0, endsAt: T0 + 30 * S } });
    expect(await polled(29)).toEqual(Array.from({ length: 29 }, () => quiet));
    const shown = `${seen()}\n${logs.join('\n')}\n${JSON.stringify(await snapshot())}`;
    for (const secret of ZEBRAS) expect(shown).not.toContain(secret);

    await advance(S);
    const given = await next();
    if (!isRecord(given) || !isRecord(given['answer'])) throw new Error('no answer');
    expect(given).toEqual({ undoable: true, ...signed('answer', String(given['answer']['answerId']), REASON) });
    expect(await next()).toEqual(quiet);
    // Not answered before Claude has it.
    await left();
    expect(seen()).not.toContain('ZEBRA');

    now += 200;
    await land(REASON);
    const after = await session();
    expect(after).toMatchObject({ autoSincePrompt: 1, task: 'paint the wall', autoContinues: [{ id: given['answer']['answerId'], at: now, kind: 'chat', ruleId: 'zebra-rule', question: SHOWN.chat, answer: 'ZEBRA text.', why: 'ZEBRA why' }] });
    for (const field of ['question', 'turnQuestion', 'autoWait', 'stoppedAt']) expect(after).not.toHaveProperty(field);
    expect(answerViews(after).cards[0]?.status).toBe('Claude goes on with it');
    expect(logLines()).toHaveLength(1);
    expect((await snapshot()).agents['s1']).toBeDefined();
  });

  test("the owner's prompt before the end is the answer", async () => {
    rules = [rule()];
    await asked();
    await polled(40);
    await hook('UserPromptSubmit', { prompt: 'Blue.' });
    expect(await waits()).toBe(false);
    expect(await polled(60)).toEqual(Array.from({ length: 60 }, () => ({ undoable: false })));
    expect(await session()).not.toHaveProperty('autoContinues');
  });

  test("the owner's prompt between the end and the next look of the mod is the answer", async () => {
    await asked();
    await polled(29);
    await advance(S);
    await hook('UserPromptSubmit', { prompt: 'Blue.' });
    expect(await next()).toEqual({ undoable: false });
  });

  test.each([['in the window', 10], ['after it, before it took the answer', 29]])('the mod goes away %s: nobody else answers', async (_name, seconds) => {
    await asked();
    await polled(seconds);
    await advance(11 * S);
    expect(await waits()).toBe(false);
    await advance(700 * S);
    await left();
    expect(await next()).toEqual({ undoable: false });
    await left();
  });

  test.each<[string, () => unknown]>([
    ['the rule is gone', () => { rules = []; }],
    ['the rule has other words', () => { rules = [rule(30, { how: 'Other' })]; }],
    ['the owner took an undo', async () => undo((await lastAnswer('s1')).id)],
    ['the session closed', () => hook('SessionEnd')],
    ['Claude went on', () => hook('PreToolUse', { tool_name: 'Read', tool_input: {} })],
  ])('checked again right before it goes out: %s', async (name, change) => {
    await start();
    if (name.includes('undo')) await answered();
    await next();
    await stop();
    await opened(name.includes('undo') ? 2 : 1);
    await polled(29);
    await advance(S);
    await change();
    expect(await next()).not.toHaveProperty('answer');
  });

  test('a submit that failed is tried once more, then the question stays with the owner', async () => {
    await asked();
    const given = await handedOut();
    const answerId = isRecord(given) && isRecord(given['answer']) ? given['answer']['answerId'] : undefined;
    expect(await next({ failed: answerId })).toEqual(given);
    expect(await next({ failed: answerId })).toEqual({ undoable: false });
    await left();
  });

  test('after a failed submit the owner may have acted: then it does not go out again', async () => {
    await asked();
    const given = await handedOut();
    const answerId = isRecord(given) && isRecord(given['answer']) ? given['answer']['answerId'] : undefined;
    await hook('UserPromptSubmit', { prompt: 'Blue.' });
    expect(await next({ failed: answerId })).toEqual({ undoable: false });
  });

  test('an answer that a hook refused after the report was never given', async () => {
    await asked();
    const given = await handedOut();
    const answerId = isRecord(given) && isRecord(given['answer']) ? given['answer']['answerId'] : undefined;
    await hook('UserPromptSubmit', { prompt: REASON });
    expect(await next({ pending: answerId })).toEqual(quiet);
    await left();
    expect(await next({ failed: answerId })).toEqual(given);
    await hook('UserPromptSubmit', { prompt: REASON });
    await next({ failed: answerId });
    await left();
  });

  test('an answer that an undo replaced and that comes late all the same does not end the pause', async () => {
    await start();
    const { id } = await answered();
    await next();
    await stop();
    await opened(2);
    expect(await handedOut()).toHaveProperty('answer');
    await undo(id);
    expect(await next()).toHaveProperty('undo');
    await land(UNDO);
    await paused();
    await land(REASON);
    expect((await session()).autoContinues).toHaveLength(2);
    await paused();
  });

  /** The id of the answer that the mod gets when the window ends. */
  const answerOf = async (): Promise<string> => {
    const given = await handedOut();
    if (!isRecord(given) || !isRecord(given['answer'])) throw new Error('no answer');
    return String(given['answer']['answerId']);
  };

  test('six answers that another plugin rewrites: five are counted, logged and shown, and the sixth question waits for the owner', async () => {
    await start();
    for (let i = 1; i <= 5; i += 1) {
      await next({ tells: true });
      await stop();
      await opened(i);
      const done = await answerOf();
      await hook('UserPromptSubmit', { prompt: `${REASON} Be brief.` });
      await next({ tells: true, done });
      expect(await session()).toMatchObject({ autoSincePrompt: i });
      expect(await lastAnswer()).toMatchObject({ id: done, answer: 'ZEBRA text.' });
      expect(logLines()).toHaveLength(i);
    }
    expect(answerViews(await session()).cards).toHaveLength(3);
    await stop();
    expect(await waits()).toBe(false);
    expect((await polled(60)).some((got) => isRecord(got) && 'answer' in got)).toBe(false);
    expect(calls).toHaveLength(5);
  });

  test('the turn of a rewritten answer ends before the report: it still counts', async () => {
    await asked();
    const done = await answerOf();
    await hook('UserPromptSubmit', { prompt: `${REASON} Be brief.` });
    rules = [];
    await stop();
    await next({ done });
    expect(await session()).toMatchObject({ autoSincePrompt: 1, autoContinues: [{ id: done }] });
    expect(logLines()).toHaveLength(1);
  });

  test('a rewritten answer whose report is lost counts after a minute', async () => {
    await asked();
    await answerOf();
    await hook('UserPromptSubmit', { prompt: `${REASON} Be brief.` });
    await polled(60);
    expect(await session()).toMatchObject({ autoSincePrompt: 1, autoContinues: [{ answer: 'ZEBRA text.' }] });
    expect(logLines()).toHaveLength(1);
  });

  test.each([['tells of prompts but not how a submit ended', { tells: true }], ['tells neither', {}]])('six rewritten answers with a mod that %s: the sixth question waits for the owner', async (_name, body) => {
    await start();
    for (let i = 1; i <= 5; i += 1) {
      await next(body);
      await stop();
      await opened(i);
      await answerOf();
      await hook('UserPromptSubmit', { prompt: `${REASON} Be brief.` });
      for (let s = 0; s < 60; s += 1) {
        await advance(S);
        await next(body);
      }
      expect(await session()).toMatchObject({ autoSincePrompt: i });
      expect(logLines()).toHaveLength(i);
    }
    await stop();
    expect(await waits()).toBe(false);
    expect((await polled(60)).some((got) => isRecord(got) && 'answer' in got)).toBe(false);
    expect(calls).toHaveLength(5);
  });

  test('a fifth answer whose end is not known yet counts already: a dialog in its turn waits for the owner', async () => {
    await start();
    for (let i = 1; i <= 5; i += 1) {
      await next({ tells: true });
      await stop();
      await opened(i);
      await handedOut();
      await hook('UserPromptSubmit', { prompt: i < 5 ? REASON : `${REASON} Be brief.` });
      if (i < 5) await next();
    }
    expect((await session()).autoSincePrompt).toBe(4);
    const held = ask('dialog');
    await until(async () => (await session()).dialogQuestion !== undefined);
    await polled(60);
    expect(await held.done).toEqual({});
    expect((await session()).autoSincePrompt).toBe(5);
    expect(calls).toHaveLength(5);
  });

  test.each([['its hook', (): Promise<unknown> => hook('UserPromptSubmit', { prompt: REASON })], ['the report of the mod', (id: string): Promise<unknown> => next({ tells: true, done: id })]])('%s comes after the answer was taken for lost: it gets its card, log line and Undo, and counts once', async (_name, comes) => {
    await asked();
    const id = await answerOf();
    await polled(61);
    await left();
    await comes(id);
    expect(await session()).toMatchObject({ autoSincePrompt: 1, autoContinues: [{ id, answer: 'ZEBRA text.' }] });
    expect(logLines()).toHaveLength(1);
    expect(await next()).toEqual({ undoable: true });
    expect((await undo(id)).status).toBe(204);
  });

  test.each([['the owner typed', 'Take blue.', true], ['a schedule sent a prompt', 'Look at the build.', false]])('an answer that never reached the mod is not shown or logged when %s meanwhile', async (_name, prompt, isOwner) => {
    await asked();
    await next({ tells: true });
    await answerOf();
    if (isOwner) await post('/auto-prompt', { sessionId: 's1', text: prompt });
    await hook('UserPromptSubmit', { prompt });
    await polled(61);
    expect(await session()).not.toHaveProperty('autoContinues');
    expect((await session()).autoSincePrompt).toBe(1);
    expect(logLines()).toEqual([]);
  });

  test('an answer that never reached the mod counts too, but the question stays and nothing says that it was given', async () => {
    await asked();
    await answerOf();
    await polled(60);
    await left();
    expect((await session()).autoSincePrompt).toBe(1);
  });

  test('the report comes before the hook: one answer, and the prompt is not the owner\'s', async () => {
    await asked();
    const done = await answerOf();
    await next({ tells: true, done });
    await hook('UserPromptSubmit', { prompt: REASON });
    expect(await session()).toMatchObject({ autoSincePrompt: 1, task: 'paint the wall' });
    expect(logLines()).toHaveLength(1);
  });

  test('the owner types right after the answer went in: both are with Claude', async () => {
    await asked();
    await handedOut();
    await hook('UserPromptSubmit', { prompt: REASON });
    await hook('UserPromptSubmit', { prompt: 'Not blue.' });
    now += S;
    await next();
    const after = await session();
    expect(after).toMatchObject({ autoSincePrompt: 1, task: 'Not blue.', autoContinues: [{ answer: 'ZEBRA text.' }] });
    for (const field of ['question', 'stoppedAt']) expect(after).not.toHaveProperty(field);
  });

  test('the turn is read when the owner takes the question, not when a rule answers', async () => {
    const read = reader();
    await start(read.over);
    await next();
    await stop();
    await opened();
    await handedOut();
    expect(read.ends).toEqual([]);
    await hook('UserPromptSubmit', { prompt: REASON });
    await stop();
    await opened(2);
    await post('/auto-hold', { sessionId: 's1', waitId: (await session()).autoWait?.id });
    await until(async () => (await session()).turnQuestion?.card !== undefined);
    expect(read.ends).toHaveLength(1);
    expect((await session()).question).toBe(SHOWN.chat);
  });

  test("I'll answer ends the wait", async () => {
    await asked();
    await post('/auto-hold', { sessionId: 's1', waitId: (await session()).autoWait?.id });
    await polled(60);
    await left();
  });

  test('the agent finds no question: the turn just ended', async () => {
    agent = () => Promise.resolve({ kind: 'done' });
    await start();
    await next();
    expect(await stop()).toEqual({});
    await until(() => calls.length === 1);
    await until(async () => !(await waits()));
    expect((await snapshot()).agents['s1']).toBeUndefined();
    expect(await next()).toEqual({ undoable: false });
  });

  test('a fifth answer is the last one also through the mod', async () => {
    await start();
    for (let i = 1; i <= 5; i += 1) {
      await next();
      await stop();
      await opened(i);
      await handedOut();
      await land(REASON);
      expect((await session()).autoSincePrompt).toBe(i);
    }
    await stop();
    expect(await waits()).toBe(false);
    expect(calls).toHaveLength(5);
  });
});

describe("the owner's reply from the page", () => {
  /** A mod that tells of the owner's prompts and takes replies. */
  const K = { tells: true, kinds: ['undo', 'answer', 'owner'] };
  const look = (over: object = {}): Promise<unknown> => next({ ...K, ...over });
  const TWO: TurnCard = { kind: 'questions', asks: [{ question: 'Red or blue?', options: ['Red', 'Blue'] }, { question: 'Start?', options: ['Yes', 'No'] }] };

  interface Page {
    /** Resolves once the service has handled the message. */
    readonly send: (message: object) => Promise<void>;
  }
  async function pageOf(id = 's1'): Promise<Page> {
    const body: unknown = await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json();
    const pages = isRecord(body) && isRecord(body['pages']) ? body['pages'] : {};
    const ticket = new URL(String(pages[id])).searchParams.get('t') ?? '';
    const socket = new WebSocket(`ws://127.0.0.1:${String(info.port)}/m/${id}/ws`, { headers: { origin: `http://127.0.0.1:${String(info.port)}`, cookie: `herd_page=${ticket}` } });
    clients.push({ close: () => { socket.terminate(); } });
    await new Promise((done) => socket.once('open', done));
    return {
      send: async (message) => {
        socket.send(JSON.stringify(message));
        const handled = new Promise((done) => socket.once('pong', done));
        socket.ping();
        await handled;
      },
    };
  }
  const stops = (over: object = {}): Promise<Response> => post('/auto', hookBody('Stop', { last_assistant_message: 'The end. ZEBRA?', ...over }));
  const shown = async (id = 's1'): Promise<void> => until(async () => (await session(id)).turnQuestion?.card !== undefined);
  /** The turn ended with this card, and the mod takes replies. */
  async function carded(card: TurnCard = asking('Paint it?'), over: Partial<ServerOptions> = {}): Promise<{ readonly page: Page; readonly turn: number }> {
    rules = [];
    await start({ ...reader(card).over, ...over });
    return again();
  }
  async function again(): Promise<{ readonly page: Page; readonly turn: number }> {
    await look();
    now += S;
    await stops();
    await shown();
    return { page: await pageOf(), turn: now };
  }
  const reply = (turn: number, picks: readonly (number | null)[], text = ''): object => ({ type: 'turn-reply', turn, picks, text });
  /** The prompt that the mod gets now. */
  async function owner(over: object = {}): Promise<{ readonly answerId: string; readonly text: string } | undefined> {
    const given = await look(over);
    const prompt = isRecord(given) ? given['owner'] : undefined;
    if (!isRecord(prompt)) return undefined;
    const { answerId, text } = prompt;
    if (typeof answerId !== 'string' || typeof text !== 'string') throw new Error('a bad prompt');
    expect(given).toEqual({ undoable: true, ...signed('owner', answerId, text) });
    return { answerId, text };
  }
  const replyState = async (): Promise<string | undefined> => (await session()).turnQuestion?.reply;

  test('it goes to the mod once, built from the card of the service, and shows as sending until Claude has it', async () => {
    const { page, turn } = await carded(TWO);
    expect(await session()).toMatchObject({ undoReady: true, replyReady: true });
    expect(await look()).toEqual({ undoable: true });
    await page.send({ ...reply(turn, [1, null], 'And tests.'), options: ['ZEBRA'], prompt: 'ZEBRA', sessionId: 's2' });
    expect(await replyState()).toBe('sending');
    const sent = await owner();
    expect(sent?.text).toBe('Red or blue? Blue\n\nAnd tests.');
    expect(await owner({ pending: sent?.answerId })).toBeUndefined();
    await ownerPrompt(sent?.text ?? '');
    // The hook of another plugin may still refuse it.
    expect(await replyState()).toBe('sending');
    await look({ done: sent?.answerId });
    const after = await session();
    expect(after.task).toMatch(/^Red or blue\? Blue\s+And tests\.$/);
    for (const field of ['question', 'turnQuestion', 'stoppedAt', 'autoContinues']) expect(after).not.toHaveProperty(field);
    expect((await snapshot()).agents['s1']).toBeDefined();
    expect(await look()).toEqual({ undoable: false });
    await page.send(reply(turn, [0, null]));
    expect(await owner()).toBeUndefined();
  });

  test('a next step: the text of the field goes out', async () => {
    const { page, turn } = await carded(NEXT);
    await page.send(reply(turn, [], 'Paint the window.'));
    expect((await owner())?.text).toBe('Paint the window.');
  });

  test('a question that has no card takes a typed text only', async () => {
    agent = () => Promise.resolve({ kind: 'owner', question: 'Which color do you want?' });
    await start(reader(null).over);
    await look();
    await stops();
    await until(async () => (await session()).turnQuestion !== undefined);
    const page = await pageOf();
    await page.send(reply(now, [0]));
    expect(await replyState()).toBeUndefined();
    await page.send(reply(now, [], 'Blue.'));
    expect((await owner())?.text).toBe('Blue.');
  });

  test.each<[string, (turn: number) => object]>([
    ['of another turn', (turn) => reply(turn - 1, [0])],
    ['with nothing in it', (turn) => reply(turn, [null], ' ')],
    ['with an option that is not on the card', (turn) => reply(turn, [2])],
    ['with too many picks', (turn) => reply(turn, [0, 0])],
    ['that is a command', (turn) => reply(turn, [], '/clear')],
    ['that is too long', (turn) => reply(turn, [], 'x'.repeat(4_001))],
  ])('a reply %s is not taken', async (_name, message) => {
    const { page, turn } = await carded();
    await page.send(message(turn));
    expect(await replyState()).toBeUndefined();
    expect(await owner()).toBeUndefined();
  });

  test('a session that ended with no question takes nothing', async () => {
    rules = [];
    await start(reader(null).over);
    await look();
    await stops();
    const page = await pageOf();
    await page.send(reply(now, [], 'Do more.'));
    expect(await owner()).toBeUndefined();
    expect((await snapshot()).agents['s1']).toBeUndefined();
  });

  test('two clicks and a second page send one prompt', async () => {
    const { page, turn } = await carded();
    const other = await pageOf();
    await Promise.all([page.send(reply(turn, [0])), page.send(reply(turn, [1])), other.send(reply(turn, [1]))]);
    const sent = await owner();
    expect(['Red', 'Blue']).toContain(sent?.text);
    await other.send(reply(turn, [1]));
    await ownerPrompt(sent?.text ?? '');
    await look({ done: sent?.answerId });
    for (let i = 0; i < 5; i += 1) expect(await owner()).toBeUndefined();
  });

  test('a click while a reply is on its way is gone: it does not go out when the first one fails', async () => {
    const { page, turn } = await carded();
    await page.send(reply(turn, [0]));
    await page.send(reply(turn, [1]));
    const sent = await owner();
    expect(sent?.text).toBe('Red');
    await owner({ failed: sent?.answerId });
    expect(await owner({ failed: sent?.answerId })).toBeUndefined();
    expect(await owner()).toBeUndefined();
    expect(await replyState()).toBe('failed');
  });

  test('a page reaches only its own session, also when the other one stopped at the same time', async () => {
    const { page, turn } = await carded();
    await hook('SessionStart', { session_id: 's2' });
    await next({ ...K, sessionId: 's2' });
    await stops({ session_id: 's2' });
    await shown('s2');
    expect((await session('s2')).stoppedAt).toBe(turn);
    await page.send({ ...reply(turn, [0]), sessionId: 's2' });
    expect((await session('s2')).turnQuestion).not.toHaveProperty('reply');
    expect(await next({ ...K, sessionId: 's2' })).toEqual({ undoable: true });
    expect((await owner())?.text).toBe('Red');
  });

  test('no route and no view can send one', async () => {
    const { turn } = await carded();
    for (const route of ['/turn-reply', '/auto-reply', '/turn-dismiss']) expect((await post(route, { sessionId: 's1', ...reply(turn, [0]) })).status).toBe(404);
    const view = new WebSocket(`ws://127.0.0.1:${String(info.port)}/?token=${info.token}`);
    clients.push({ close: () => { view.terminate(); } });
    await new Promise((done) => view.once('open', done));
    for (const message of [{ type: 'hello', role: 'view' }, { sessionId: 's1', ...reply(turn, [0]) }]) view.send(JSON.stringify(message));
    const handled = new Promise((done) => view.once('pong', done));
    view.ping();
    await handled;
    expect(await replyState()).toBeUndefined();
    expect(await owner()).toBeUndefined();
  });

  test.each([['asking', asking('Paint it?')], ['next step', NEXT]])('no rule and no timer sends one on a card that is %s', async (_name, card) => {
    await start(reader(card).over);
    await look();
    for (const answer of [FITS.chat, { kind: 'done' } as const]) {
      agent = () => Promise.resolve(answer);
      await stops();
      for (let i = 0; i < 100; i += 1) {
        await advance(S);
        expect(await look()).not.toHaveProperty('owner');
      }
    }
  });

  test.each([['names no kinds', {}], ['names others', { kinds: ['undo', 'answer'] }], ['names no list', { kinds: 'owner' }]])('a mod that %s gets none, and the session does not offer it', async (_name, over) => {
    rules = [];
    await start(reader().over);
    await next(over);
    await stops();
    await shown();
    expect(await session()).toMatchObject({ undoReady: true });
    expect(await session()).not.toHaveProperty('replyReady');
    const page = await pageOf();
    await page.send(reply(now, [0]));
    expect(await replyState()).toBeUndefined();
    expect(await next(over)).toEqual({ undoable: false });
    expect(await owner()).toBeUndefined();
  });

  test('the owner types in the chat before the mod takes it: only that prompt counts', async () => {
    const { page, turn } = await carded();
    await page.send(reply(turn, [0]));
    await post('/auto-prompt', { sessionId: 's1', text: 'Blue.' });
    await ownerPrompt('Blue.');
    expect(await owner()).toBeUndefined();
    expect(await session()).toMatchObject({ task: 'Blue.' });
    expect(await session()).not.toHaveProperty('turnQuestion');
  });

  test('the owner types the same words in the chat while the mod has it: they do not go in twice', async () => {
    const { page, turn } = await carded();
    await page.send(reply(turn, [0]));
    const sent = await owner();
    await post('/auto-prompt', { sessionId: 's1', text: 'Red' });
    await ownerPrompt('Red');
    expect(await session()).not.toHaveProperty('turnQuestion');
    expect(await owner({ failed: sent?.answerId })).toBeUndefined();
  });

  test('the same, and the mod tells of them only after the hook', async () => {
    const { page, turn } = await carded();
    await page.send(reply(turn, [0]));
    const sent = await owner();
    await ownerPrompt('Red');
    await post('/auto-prompt', { sessionId: 's1', text: 'Red' });
    expect(await session()).not.toHaveProperty('turnQuestion');
    expect(await owner({ failed: sent?.answerId })).toBeUndefined();
  });

  describe('it counts as a prompt of the owner', () => {
    const REDRAWN = 'Red Be brief.';
    test.each<[string, (id: string) => Promise<void>]>([
      ['its hook, then the report', async (id) => { await ownerPrompt('Red'); await look({ done: id }); }],
      ['the report, then its hook', async (id) => { await look({ done: id }); await ownerPrompt('Red'); }],
      ['the report, and no hook', async (id) => { await look({ done: id }); }],
      ['the hook with a text that another plugin changed, then the report', async (id) => { await ownerPrompt(REDRAWN); await look({ done: id }); }],
      ['the report, then such a hook', async (id) => { await look({ done: id }); await ownerPrompt(REDRAWN); }],
    ])('%s: the count starts again, an undo pause ends, and the question goes', async (_name, comes) => {
      await start(reader().over);
      await undone();
      rules = [];
      expect((await session()).autoSincePrompt).toBe(1);
      const { page, turn } = await again();
      await page.send(reply(turn, [0]));
      await comes((await owner())?.answerId ?? '');
      const after = await session();
      for (const field of ['autoSincePrompt', 'turnQuestion', 'question', 'stoppedAt']) expect(after).not.toHaveProperty(field);
      expect(logLines()).toHaveLength(2);
      rules = [rule(30)];
      await automated();
    });

    test('rules may answer from then on in a session whose prompts the service did not see', async () => {
      await start(reader().over);
      const other = { session_id: 's2' };
      await hook('SessionStart', other);
      await next({ ...K, sessionId: 's2' });
      await stops(other);
      await shown('s2');
      const page = await pageOf('s2');
      await page.send(reply(now, [0]));
      await next({ ...K, sessionId: 's2' });
      await hook('UserPromptSubmit', { ...other, prompt: 'Red' });
      await next({ ...K, sessionId: 's2' });
      await stops(other);
      await until(async () => (await session('s2')).autoWait !== undefined);
    });
  });

  test('two failed submits: the question is still open and says so, and it can be sent again', async () => {
    const { page, turn } = await carded();
    await page.send(reply(turn, [0]));
    const sent = await owner();
    expect(await owner({ failed: sent?.answerId })).toEqual(sent);
    expect(await replyState()).toBe('sending');
    expect(await owner({ failed: sent?.answerId })).toBeUndefined();
    expect(await session()).toMatchObject({ question: 'Paint it?', turnQuestion: { reply: 'failed', card: asking('Paint it?') } });
    await page.send(reply(turn, [1]));
    expect(await replyState()).toBe('sending');
    expect((await owner())?.text).toBe('Blue');
  });

  test.each([['before it took the reply, so it failed', false, 'failed'], ['after it, so Claude may have it', true, 'unknown']])('the mod goes away %s: the card is open again, and the page offers no reply', async (_name, isTaken, state) => {
    const { page, turn } = await carded();
    await page.send(reply(turn, [0]));
    if (isTaken) await owner();
    await advance(11 * S);
    expect(await session()).toMatchObject({ question: 'Paint it?', turnQuestion: { reply: state } });
    for (const field of ['undoReady', 'replyReady']) expect(await session()).not.toHaveProperty(field);
    await page.send(reply(turn, [1]));
    expect(await replyState()).toBe(state);
    await look();
    await page.send(reply(turn, [1]));
    expect(await replyState()).toBe('sending');
    const again = await owner();
    expect(again?.text).toBe('Blue');
    await owner({ failed: again?.answerId });
    await owner({ failed: again?.answerId });
    // That the second one failed says nothing about the first.
    expect(await replyState()).toBe(state);
  });

  describe('while a rule may answer', () => {
    async function counting(): Promise<Page> {
      await start(reader().over);
      await look();
      await post(...requestOf('chat'));
      await opened();
      return pageOf();
    }
    const polls = async (seconds: number): Promise<unknown[]> => {
      const got: unknown[] = [];
      for (let i = 0; i < seconds; i += 1) {
        await advance(S);
        got.push(await look());
      }
      return got;
    };

    test('it ends the countdown, and no rule answers', async () => {
      const page = await counting();
      const turn = now;
      await polls(10);
      await page.send(reply(turn, [], 'Take blue.'));
      expect(await waits()).toBe(false);
      const sent = await owner();
      expect(sent?.text).toBe('Take blue.');
      await ownerPrompt('Take blue.');
      expect((await polls(100)).some((got) => isRecord(got) && 'answer' in got)).toBe(false);
      await nothingCounted();
    });

    test('a reply that is not taken leaves the countdown', async () => {
      const page = await counting();
      await page.send(reply(now, [], '/clear'));
      await page.send(reply(now - 1, [], 'Blue.'));
      expect(await waits()).toBe(true);
    });

    test('it goes out in place of the answer that the mod did not take yet', async () => {
      const page = await counting();
      const turn = now;
      await polls(29);
      await advance(S);
      await page.send(reply(turn, [], 'Take blue.'));
      expect((await owner())?.text).toBe('Take blue.');
      await ownerPrompt('Take blue.');
      expect((await polls(100)).some((got) => isRecord(got) && 'answer' in got)).toBe(false);
      await nothingCounted();
    });

    test.each([['did not take yet', 29], ['could not submit', 30]])('the reply took the place of an answer that the mod %s, and then failed too: the turn is read once', async (_name, seconds) => {
      const read = reader();
      await start(read.over);
      await look();
      await post(...requestOf('chat'));
      await opened();
      const turn = now;
      const page = await pageOf();
      const given = (await polls(seconds)).at(-1);
      if (seconds === 29) await advance(S);
      await page.send(reply(turn, [], 'Take blue.'));
      const sent = await owner(isRecord(given) && isRecord(given['answer']) ? { failed: given['answer']['answerId'] } : {});
      expect(sent?.text).toBe('Take blue.');
      await owner({ failed: sent?.answerId });
      expect(read.ends).toEqual([]);
      await owner({ failed: sent?.answerId });
      await until(async () => (await session()).turnQuestion?.card !== undefined);
      expect(await replyState()).toBe('failed');
      await page.send(reply(turn, [], 'Take red.'));
      const second = await owner();
      await owner({ failed: second?.answerId });
      await owner({ failed: second?.answerId });
      expect(read.ends).toHaveLength(1);
    });

    // The page tells a reply that did not go in by these fields: the new answer, with a count and no turn end.
    test.each([['before', false], ['after', true]])('the answer that the mod has went in, and it says so %s the turn works: the reply does not', async (_name, worksFirst) => {
      const page = await counting();
      const turn = now;
      expect((await polls(30)).at(-1)).toHaveProperty('answer');
      await page.send(reply(turn, [], 'Take blue.'));
      await hook('UserPromptSubmit', { prompt: REASON });
      if (worksFirst) {
        await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'toolu_ls' });
        const working = await session();
        for (const field of ['turnQuestion', 'stoppedAt', 'autoContinues']) expect(working).not.toHaveProperty(field);
      }
      expect(await owner()).toBeUndefined();
      const after = await session();
      expect(after).toMatchObject({ autoSincePrompt: 1, autoContinues: [{ kind: 'chat' }] });
      for (const field of ['turnQuestion', 'stoppedAt']) expect(after).not.toHaveProperty(field);
    });
  });

  test('no file and no log holds the text, sent or failed', async () => {
    const { page, turn } = await carded(asking('Paint it?'), { statsDebounceMs: 0 });
    await page.send(reply(turn, [], 'QUAGGA'));
    const first = await owner();
    await owner({ failed: first?.answerId });
    await owner({ failed: first?.answerId });
    await page.send(reply(turn, [], 'QUAGGA two'));
    const sent = await owner();
    await hook('UserPromptSubmit', { prompt: 'QUAGGA two', transcript_path: '/no/file' });
    await look({ done: sent?.answerId });
    expect((await session()).task).toBe('QUAGGA two');
    await stops();
    await hook('SessionEnd');
    await server?.stop();
    const files = readdirSync(home, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'utf8'));
    expect(files.length).toBeGreaterThan(0);
    expect(`${files.join('\n')}${logs.join('\n')}`).not.toContain('QUAGGA');
  });

  describe('dismiss', () => {
    test('of a next step makes the session idle, and the mod has nothing to wait for', async () => {
      const { page, turn } = await carded(NEXT);
      await page.send({ type: 'turn-dismiss', turn: turn - 1 });
      expect((await session()).turnQuestion).toBeDefined();
      now += 120 * S;
      await look();
      await page.send({ type: 'turn-dismiss', turn });
      const state = await snapshot();
      expect(state.agents['s1']).toBeUndefined();
      expect(state.history[0]).toMatchObject({ id: 's1', endedAt: turn, timeline: { waiting: [[turn / 60_000, now / 60_000].map(Math.floor)] } });
      expect(await look()).toEqual({ undoable: false });
      await page.send(reply(turn, [], 'Go.'));
      expect(await owner()).toBeUndefined();
    });

    test('of questions makes the session idle too, sends nothing, and the next turn end is read again', async () => {
      const { page, turn } = await carded();
      await page.send({ type: 'turn-dismiss', turn });
      const state = await snapshot();
      expect(state.agents['s1']).toBeUndefined();
      expect(state.history[0]).toMatchObject({ id: 's1', endedAt: turn });
      expect(await look()).toEqual({ undoable: false });
      await ownerPrompt('Now the door.');
      expect((await again()).turn).toBeGreaterThan(turn);
      expect(await session()).toMatchObject({ question: 'Paint it?' });
    });

    test('while a rule may answer: the countdown ends, no rule answers this turn end, and nobody reads it', async () => {
      const read = reader();
      await start(read.over);
      await look();
      await post(...requestOf('chat'));
      await opened();
      const turn = now;
      const page = await pageOf();
      await page.send({ type: 'turn-dismiss', turn });
      for (let i = 0; i < 100; i += 1) {
        await advance(S);
        expect(await look()).toEqual({ undoable: false });
      }
      expect((await snapshot()).agents['s1']).toBeUndefined();
      expect(read.ends).toEqual([]);
      await nothingCounted();
    });

    test('the same where Herd does not run in the session: the hook ends with no answer', async () => {
      const read = reader();
      await start(read.over);
      const held = ask('chat');
      await opened();
      const page = await pageOf();
      await page.send({ type: 'turn-dismiss', turn: now });
      expect(await held.done).toEqual({});
      expect((await snapshot()).agents['s1']).toBeUndefined();
      expect(read.ends).toEqual([]);
      await nothingCounted();
    });

    test('an answer of a rule that the mod did not take yet does not go out', async () => {
      await start(reader().over);
      await look();
      await post(...requestOf('chat'));
      await opened();
      const turn = now;
      const page = await pageOf();
      for (let i = 0; i < 29; i += 1) {
        await advance(S);
        await look();
      }
      await advance(S);
      await page.send({ type: 'turn-dismiss', turn });
      expect(await look()).toEqual({ undoable: false });
      await nothingCounted();
    });

    test('is no answer: a pause after an undo goes on', async () => {
      await start(reader().over);
      await undone();
      const { page, turn } = await again();
      await page.send({ type: 'turn-dismiss', turn });
      await post('/auto-prompt', { sessionId: 's1', text: 'Now the door.' });
      await ownerPrompt('Now the door.');
      await paused();
    });

    test.each([['questions', asking('Paint it?')], ['a next step', NEXT]])('of %s changes nothing while a reply is on its way: Claude may have it', async (_name, card) => {
      const { page, turn } = await carded(card);
      await page.send(reply(turn, [], 'Go.'));
      await page.send({ type: 'turn-dismiss', turn });
      expect(await replyState()).toBe('sending');
    });
  });
});

describe('an answer of a rule that surely did not go out: the turn is read once, so that the owner gets the options', () => {
  /** The window is over, and `given` is what the mod got with its last look. */
  async function over(seconds: number): Promise<{ readonly ends: TurnEnd[]; readonly given: unknown }> {
    const read = reader();
    await start(read.over);
    await next();
    await post(...requestOf('chat'));
    await opened();
    let given: unknown;
    for (let i = 0; i < seconds; i += 1) {
      await advance(S);
      given = await next();
    }
    expect(read.ends).toEqual([]);
    return { ends: read.ends, given };
  }
  const idOf = (given: unknown): unknown => (isRecord(given) && isRecord(given['answer']) ? given['answer']['answerId'] : undefined);

  test('the rule was turned off on the way', async () => {
    const { ends } = await over(29);
    await advance(S);
    rules = [];
    expect(await next()).toEqual({ undoable: false });
    await until(async () => (await session()).turnQuestion?.card !== undefined);
    await next();
    expect(ends).toHaveLength(1);
    expect((await session()).question).toBe(SHOWN.chat);
  });

  test('the mod went away before it took the answer', async () => {
    const { ends } = await over(29);
    await advance(11 * S);
    await until(async () => (await session()).turnQuestion?.card !== undefined);
    expect(ends).toHaveLength(1);
  });

  test('the submit failed twice', async () => {
    const { ends, given } = await over(30);
    await next({ failed: idOf(given) });
    expect(ends).toEqual([]);
    await next({ failed: idOf(given) });
    await until(async () => (await session()).turnQuestion?.card !== undefined);
    await next();
    expect(ends).toHaveLength(1);
  });

  test.each<[string, () => Promise<unknown>]>([
    ['the owner typed', () => hook('UserPromptSubmit', { prompt: 'Blue.' })],
    ['the mod went away with it, so Claude may have it', () => advance(11 * S)],
  ])('not when %s', async (_name, change) => {
    const { ends, given } = await over(30);
    await change();
    await next({ failed: idOf(given) });
    await next();
    expect(ends).toEqual([]);
  });
});

describe('a question that a rule leaves to the owner', () => {
  const RISKY = ' We delete it.';
  /** The checks of `claudeDecideAuto`, with the agent of the test. */
  const deciding: DecideAuto = async (question, given, signal) => {
    const checked = await decideAuto(question, given, signal);
    const said = await agent(question);
    if (checked instanceof Error || said instanceof Error || checked.kind !== 'owner') return checked;
    const stop = said.kind === 'answer' ? wordStop(question, given, said) : said.kind === 'owner' ? said.stop : undefined;
    return stop === undefined ? checked : { ...checked, stop };
  };
  let says: (() => void) | undefined;
  /** The agent says it only when `says` runs. */
  const later = (said: (kind: AutoKind) => AutoDecision): void => {
    const given = new Promise<void>((done) => { says = done; });
    agent = (question) => given.then(() => said(question.kind));
  };
  const stops = async (id = 's1'): Promise<readonly AutoStop[]> => (await session(id)).autoStops ?? [];
  const over = async (kind: AutoKind): Promise<void> => {
    says?.();
    if (lateOf(kind) > 0) await until(() => [...timers].some(({ at }) => at === now + LAST_LOOK));
    await advance(lateOf(kind));
    await until(async () => !(await waits()));
  };
  const byAgent = (): AutoDecision => ({ kind: 'owner', question: SHOWN.chat, stop: { by: 'agent', why: 'It paints over the old wall.' } });

  describe.each(KINDS)('%s', (kind) => {
    test('a word stops the rule: one item when the wait is over, never before, and nothing of the planned answer', async () => {
      later((of) => FITS[of]);
      await start({ decideAuto: deciding });
      const seen = await watch();
      const held = ask(kind, RISKY);
      await opened();
      await advance(5 * S);
      expect(await stops()).toEqual([]);
      expect(seen()).not.toContain('autoStops');
      await over(kind);
      const [item, ...others] = await stops();
      expect(others).toEqual([]);
      expect(item).toEqual({ id: item?.id, at: now, kind, question: SHOWN[kind], stop: { by: 'word', word: 'delete', ruleId: 'zebra-rule' }, scope: 'project', sensitivity: 'strict' });
      expect(item?.id).toMatch(/^[0-9a-f-]{36}$/);
      // No message tells the wait and the stop together.
      expect(seen().split('\n').filter((text) => text.includes('autoStops') && text.includes('"autoWait"'))).toEqual([]);
      expect(answerViews(await session()).cards[0]).toMatchObject({ state: 'stopped', answer: '' });
      expect(Object.keys(item ?? {}).sort()).toEqual(['at', 'id', 'kind', 'question', 'scope', 'sensitivity', 'stop']);
      for (const text of [seen(), JSON.stringify(await snapshot())]) {
        expect(text.replaceAll('"ruleId":"zebra-rule"', '')).not.toMatch(/zebra|claude asks about the plan/i);
        // The answer that was planned on the page is one of the options that it shows.
        expect(text.replaceAll('"options":["Green","Red"]', '')).not.toContain('Green');
      }
      await leftToOwner(kind, held);
      expect(await stops()).toEqual([item]);
      await server?.stop();
      server = undefined;
      expect(logs.join('\n')).not.toMatch(/delete|zebra/i);
      const history = path.join(home, 'history.json');
      if (existsSync(history)) expect(readFileSync(history, 'utf8')).not.toMatch(/delete|zebra|autoStops/i);
    });

    test('the agent calls it risky: one item with its reason, and no rule', async () => {
      later(byAgent);
      await start({ decideAuto: deciding });
      ask(kind);
      await opened();
      await over(kind);
      const items = await stops();
      expect(items).toEqual([{ id: items[0]?.id, at: now, kind, question: SHOWN[kind], stop: { by: 'agent', why: 'It paints over the old wall.' } }]);
      await nothingCounted();
    });

    test.each<[string, (kind: AutoKind) => Promise<unknown>]>([
      ['the owner answers first', async (of) => (of === 'page' ? hook('UserPromptSubmit', { prompt: 'Red.' }) : of === 'chat' ? hook('UserPromptSubmit', { prompt: 'Red.' }) : hook('PreToolUse', { tool_name: 'Read', tool_input: {} }))],
      ["the owner takes it with I'll answer", async () => post('/auto-hold', { sessionId: 's1', waitId: (await session()).autoWait?.id })],
      ['the agent takes too long', () => advance(AUTO_DECIDE_TIMEOUT_MS)],
      ['the rule is gone when the agent has decided', () => { rules = []; return Promise.resolve(); }],
    ])('%s: no item', async (_name, act) => {
      later((of) => FITS[of]);
      await start({ decideAuto: deciding });
      ask(kind, RISKY);
      await opened();
      await act(kind);
      says?.();
      await until(async () => {
        await advance(LAST_LOOK);
        return !(await waits());
      });
      await advance(S);
      expect(await stops()).toEqual([]);
    });

    test('no rule fits: no item', async () => {
      agent = () => Promise.resolve({ kind: 'owner', question: SHOWN.chat });
      await start({ decideAuto: deciding });
      ask(kind, RISKY);
      await until(() => calls.length === 1);
      await until(async () => !(await waits()));
      expect(await stops()).toEqual([]);
    });
  });

  /** A question in the dialog was stopped by a word. */
  async function stoppedOnce(): Promise<AutoStop> {
    const before = calls.length;
    const held = ask('dialog', RISKY);
    await until(() => calls.length > before && [...timers].some(({ at }) => at === now + LAST_LOOK));
    await advance(LAST_LOOK);
    expect(await held.done).toEqual({});
    const item = (await stops()).at(-1);
    if (item === undefined) throw new Error('no stop');
    return item;
  }

  test('an item leaves the count and the undo of an answer as they were', async () => {
    await start({ decideAuto: deciding });
    const { id } = await answered();
    await next();
    const was = await session();
    await stoppedOnce();
    expect(await session()).toMatchObject({ autoSincePrompt: 1, autoContinues: was.autoContinues, undoReady: true });
    expect(logLines()).toHaveLength(1);
    expect((await undo(id)).status).toBe(204);
  });

  test.each(SENDERS)('%s closes the card of a stop, and only that', async (_name, send) => {
    await start({ decideAuto: deciding });
    const item = await stoppedOnce();
    const was = await session();
    await send({ type: 'auto-close', answerId: item.id });
    await until(async () => (await stops())[0]?.closed === true);
    expect(await session()).toEqual({ ...was, autoStops: [{ ...item, closed: true }] });
    expect((await post('/auto-close', { sessionId: 's2', answerId: item.id })).status).toBe(404);
  });

  describe('the level of its rule', () => {
    const root = (): string => path.join(home, 'project');
    const file = (): string => path.join(root(), '.claude', 'herd-auto.json');
    async function startWithFile(): Promise<void> {
      const text = JSON.stringify({ version: 1, rules: [{ id: 'zebra-rule', when: 'Claude asks about the plan', action: 'decide', how: 'ZEBRA how', waitSeconds: 30, enabled: true }] });
      mkdirSync(path.dirname(file()), { recursive: true });
      writeFileSync(file(), text);
      const log = (entry: string): void => { logs.push(entry); };
      const trust = createTrustStore(home, log);
      expect(trust.trust(file(), hashFile(Buffer.from(text)))).toBe(true);
      const shared = { userFile: path.join(home, 'user-auto.json'), gitRun: () => null, trust, log };
      const read = createRuleReader(shared);
      await start({ decideAuto: deciding, readRules: read, trustRules: (at, hash) => trust.trust(at, hash), ruleAdmin: createRuleAdmin({ ...shared, home, engineOn: true }) });
      await hook('SessionStart', { cwd: root() });
    }
    /** The hooks of the session name the project, so the rules of its file count. */
    const inProject = (kind: AutoKind, extra?: string): Held => {
      const [route, body] = requestOf(kind, extra);
      return hold(route, { ...body, ...(kind === 'page' ? {} : { cwd: root() }) }, kind === 'chat' ? undefined : callTool(kind, true, extra));
    };
    async function stoppedInProject(): Promise<AutoStop> {
      const held = inProject('dialog', RISKY);
      await until(() => [...timers].some(({ at }) => at === now + LAST_LOOK));
      await advance(LAST_LOOK);
      expect(await held.done).toEqual({});
      const item = (await stops()).at(-1);
      if (item === undefined) throw new Error('no stop');
      return item;
    }
    const PICKERS: readonly (readonly [string, (itemId: string, sensitivity: AutoSensitivity) => Promise<void>])[] = [
      ['the session page', async (itemId, sensitivity) => {
        await watch();
        pageSocket?.send(JSON.stringify({ type: 'auto-sensitivity', itemId, sensitivity }));
      }],
      ['a view', async (itemId, sensitivity) => {
        let ready = false;
        const view = connect(info, 'status', () => { ready = true; });
        clients.push(view);
        await until(() => ready);
        view.autoSensitivity('s1', itemId, sensitivity);
      }],
    ];

    test.each(PICKERS)('%s changes it: the item shows it, and the next question uses it', async (_name, pick) => {
      await startWithFile();
      const item = await stoppedInProject();
      expect(item).toMatchObject({ scope: 'project', sensitivity: 'strict' });
      await pick(item.id, 'relaxed');
      await until(async () => (await stops())[0]?.sensitivity === 'relaxed');
      expect(await stops()).toEqual([{ ...item, sensitivity: 'relaxed' }]);
      expect(readFileSync(file(), 'utf8')).toContain('"sensitivity": "relaxed"');
      const held = inProject('dialog', RISKY);
      await opened(2);
      expect(calls[1]?.rules[0]?.sensitivity).toBe('relaxed');
      await advance(30 * S);
      expect(await replyTo(held)).toMatchObject({ decision: 'answer' });
      expect(await lastAnswer()).toMatchObject({ sensitivity: 'relaxed', scope: 'project' });
      expect(await stops()).toHaveLength(1);
    });

    test('an answered card changes it too, and an open wait ends then: the new level counts from the next question', async () => {
      await startWithFile();
      const first = inProject('dialog');
      await opened();
      await advance(30 * S);
      expect(await replyTo(first)).toMatchObject({ decision: 'answer' });
      const { id, sensitivity } = await lastAnswer();
      expect(sensitivity).toBe('strict');
      const held = inProject('dialog');
      await opened(2);
      await watch();
      pageSocket?.send(JSON.stringify({ type: 'auto-sensitivity', itemId: id, sensitivity: 'balanced' }));
      expect(await held.done).toEqual({});
      expect(await waits()).toBe(false);
      expect(await lastAnswer()).toMatchObject({ id, sensitivity: 'balanced' });
      expect((await session()).autoContinues).toHaveLength(1);
    });

    test('a page reaches only the items of its own session, and a message with more than the item and the level does nothing', async () => {
      await startWithFile();
      const item = await stoppedInProject();
      await hook('SessionStart', { session_id: 's2', cwd: root() });
      const text = readFileSync(file(), 'utf8');
      const other = await pageOfOther();
      const message = { type: 'auto-sensitivity', itemId: item.id, sensitivity: 'relaxed' };
      other.send(JSON.stringify(message));
      other.send(JSON.stringify({ ...message, sessionId: 's1' }));
      await watch();
      for (const bad of [{ sessionId: 's1' }, { sensitivity: 'loose' }, { scope: 'user' }, { path: file() }]) pageSocket?.send(JSON.stringify({ ...message, ...bad }));
      // A close that both sockets get after these messages shows that they were read.
      other.send(JSON.stringify({ type: 'auto-close', answerId: 'zz' }));
      pageSocket?.send(JSON.stringify({ type: 'auto-close', answerId: item.id }));
      await until(async () => (await stops())[0]?.closed === true);
      await new Promise((done) => setTimeout(done, 50));
      expect(await stops()).toEqual([{ ...item, closed: true }]);
      expect(readFileSync(file(), 'utf8')).toBe(text);
    });

    /** The page of the second session, once it got its first message. */
    async function pageOfOther(): Promise<WebSocket> {
      const body: unknown = await (await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })).json();
      const pages = isRecord(body) && isRecord(body['pages']) ? body['pages'] : {};
      const ticket = new URL(String(pages['s2'])).searchParams.get('t') ?? '';
      const other = new WebSocket(`ws://127.0.0.1:${String(info.port)}/m/s2/ws`, { headers: { origin: `http://127.0.0.1:${String(info.port)}`, cookie: `herd_page=${ticket}` } });
      clients.push({ close: () => { other.terminate(); } });
      let got = 0;
      other.on('message', () => { got += 1; });
      await until(() => got > 0);
      return other;
    }

    /** A chat question of another session of the project, with a wait. */
    async function otherWaits(count: number): Promise<Held> {
      const message = 'I have two colors. Which color do you want?';
      await hook('SessionStart', { session_id: 's2', cwd: root() });
      await hook('UserPromptSubmit', { session_id: 's2', cwd: root(), prompt: 'paint' });
      const held = hold('/auto', hookBody('Stop', { session_id: 's2', cwd: root(), last_assistant_message: message }));
      await until(async () => calls.length === count && (await session('s2')).autoWait !== undefined);
      return held;
    }
    const pick = (itemId: string, sensitivity: AutoSensitivity): void => { pageSocket?.send(JSON.stringify({ type: 'auto-sensitivity', itemId, sensitivity })); };
    const change = async (set: object): Promise<void> => {
      const res = await post('/auto-rules/change', { cwd: root(), root: root(), expected: { project: hashFile(readFileSync(file())) }, changes: [{ kind: 'edit', scope: 'project', id: 'zebra-rule', set }] });
      expect(await res.json()).toMatchObject({ ok: true });
    };

    test('the level that the rule has already ends no wait and writes nothing; another one ends the waits', async () => {
      await startWithFile();
      const item = await stoppedInProject();
      const text = readFileSync(file(), 'utf8');
      const held = await otherWaits(2);
      await watch();
      pick(item.id, 'strict');
      // Read after the pick, on the same socket.
      pageSocket?.send(JSON.stringify({ type: 'auto-close', answerId: item.id }));
      await until(async () => (await stops())[0]?.closed === true);
      expect((await session('s2')).autoWait).toBeDefined();
      expect(held.body).toBeUndefined();
      expect(readFileSync(file(), 'utf8')).toBe(text);
      pick(item.id, 'relaxed');
      expect(await held.done).toEqual({});
      expect(readFileSync(file(), 'utf8')).not.toBe(text);
    });

    test('a level changed in the rules pane shows on the items', async () => {
      await startWithFile();
      const item = await stoppedInProject();
      await change({ sensitivity: 'relaxed' });
      expect(await stops()).toEqual([{ ...item, sensitivity: 'relaxed' }]);
      await change({ sensitivity: null });
      expect(await stops()).toEqual([item]);
      await change({ when: 'Claude asks about a color', sensitivity: 'relaxed' });
      expect(await stops()).toEqual([item]);
    });

    test('a file with another level that the owner trusts on the page shows on the items', async () => {
      await startWithFile();
      const item = await stoppedInProject();
      const text = readFileSync(file(), 'utf8').replace('"enabled":true', '"enabled":true,"sensitivity":"relaxed"');
      writeFileSync(file(), text);
      // That session started in the project.
      await hook('SessionStart', { session_id: 's2', cwd: root() });
      (await pageOfOther()).send(JSON.stringify({ type: 'trust-rules', path: file(), hash: hashFile(Buffer.from(text)) }));
      await until(async () => (await stops())[0]?.sensitivity !== 'strict');
      expect(await stops()).toEqual([{ ...item, sensitivity: 'relaxed' }]);
    });

    test('an answer on its way to the mod shows the level of the rule when it arrives', async () => {
      await startWithFile();
      const item = await stoppedInProject();
      await next();
      const [route, body] = requestOf('chat');
      expect(await (await post(route, { ...body, cwd: root() })).json()).toEqual({});
      await opened(2);
      let given: unknown;
      for (let i = 0; i < 30; i += 1) {
        await advance(S);
        given = await next();
      }
      expect(given).toHaveProperty('answer');
      await watch();
      pick(item.id, 'relaxed');
      await until(async () => (await stops())[0]?.sensitivity === 'relaxed');
      await land(REASON);
      expect(await lastAnswer()).toMatchObject({ kind: 'chat', sensitivity: 'relaxed' });
    });

    test('an answer whose rule is turned off on its way to the mod says so', async () => {
      await startWithFile();
      await stoppedInProject();
      await next();
      const [route, body] = requestOf('chat');
      expect(await (await post(route, { ...body, cwd: root() })).json()).toEqual({});
      await opened(2);
      let given: unknown;
      for (let i = 0; i < 30; i += 1) {
        await advance(S);
        given = await next();
      }
      expect(given).toHaveProperty('answer');
      await change({ enabled: false });
      expect(await stops()).toMatchObject([{ sensitivity: 'strict', levelRefused: 'inactive' }]);
      await land(REASON);
      expect(await lastAnswer()).toMatchObject({ kind: 'chat', sensitivity: 'strict', levelRefused: 'inactive' });
    });

    test('a file changed by hand: the card says why, the file stays, and the log holds no text', async () => {
      await startWithFile();
      const item = await stoppedInProject();
      const text = `${readFileSync(file(), 'utf8')}\n`;
      writeFileSync(file(), text);
      await watch();
      pageSocket?.send(JSON.stringify({ type: 'auto-sensitivity', itemId: item.id, sensitivity: 'relaxed' }));
      await until(async () => (await stops())[0]?.levelRefused !== undefined);
      expect(await stops()).toEqual([{ ...item, levelRefused: 'untrusted' }]);
      expect(readFileSync(file(), 'utf8')).toBe(text);
      expect(logs.join('\n')).not.toMatch(/delete|zebra/i);
    });
  });
});
