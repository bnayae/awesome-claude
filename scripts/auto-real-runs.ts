// node scripts/auto-real-runs.ts --part <ways|demo|undo> --out <folder> [--count 1] [--at-once 1] [--wait <seconds>|default] [--limit <minutes>]
//   [--transport terminal,vscode,desktop,print] [--way chat,dialog,plan,page] [--moment during,after] [--no-rules] [--no-mod-wait] [--model sonnet]
// Runs real Claude sessions with this repository's built plugin and service, on your own login. Never part of `pnpm check`: it costs tokens.
// `ways`: each way to ask, answered by a rule, by the owner first, and after "I'll answer". `demo`: /herd:demo. `undo`: an undo of an automatic answer.
// --count is the number of runs for each way and transport (`ways`), or in all (`demo`, `undo`). --no-mod-wait types the first prompt at once.
// Writes one JSON line for each run to <folder>/results.jsonl. The summary reads all of its lines with the same built service, so use one
// folder for all commands. Exit 0 only when the part has enough runs and passes, and the owner's own Herd service did not change.
// Run `pnpm build` first.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, globSync, mkdirSync, readFileSync, rmSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { homedir, loadavg } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { AutoKind } from '../packages/model/src/index.ts';
import { onceMore, openPage, Outside, ownerServices, pageAnswer, processLine, processOf, questionsOf, sleep, startHost, startService, startTerminal, stopFamily, stopServicesFrom, until, watchOpen, type Claude, type ClaudeOptions, type Page, type Proc, type Service, type Transport } from './lib/real-run-drive.ts';
import { answerReached, askedAs, asksForStorage, COVERED, coveredStep, demoRules, demoState, endingError, moveOn, openCall, outsideReason, ownerLandedAt, parseLog, parseSession, parseTranscript, planFileOf, planInCall, plansApproved, planTextOf, questionAt, readDemo, routeAfter, tempFolders, treeDiff, type AskedText, type DemoState, type LogLine, type SessionView, type Step, type ToolCall, type TranscriptEvent, type Tree } from './lib/real-run-facts.ts';
import { judgeDemo, judgeUndo, judgeWay, parseRecords, resultOf, summarize, type DemoFacts, type Outcome, type Part, type PlanFacts, type RunRecord, type UndoFacts, type WayFacts } from './lib/real-run-verdict.ts';

// The packages import their own files as `./x.js`, which only a bundler maps to `./x.ts`.
registerHooks({
  resolve: (specifier, context, next) => next(specifier.startsWith('.') && context.parentURL?.endsWith('.ts') === true ? specifier.replace(/\.js$/, '.ts') : specifier, context),
});
const { undoText } = await import('../packages/model/src/index.ts');

const REPO = path.join(import.meta.dirname, '..');
const PARTS: readonly Part[] = ['ways', 'demo', 'undo'];
const TRANSPORTS: readonly Transport[] = ['terminal', 'vscode', 'desktop', 'print'];
const WAYS: readonly AutoKind[] = ['chat', 'dialog', 'plan', 'page'];
const MOMENTS: readonly UndoFacts['moment'][] = ['during', 'after'];
const DEFAULT_WAIT_S = 90;
/** The agent's own limit, and some time to spare for the hook, the mod and the poll. */
const AGENT_MS = 60_000;
const SPARE_MS = 10_000;
const OWNER_REPLY = 'Yes, go on';
/** How long Herd may not show the session before a question counts as lost. */
const BLIND_MS = 5_000;
/** How long a question must be open with no countdown before it is the owner's. The mod needs a moment to send an answer. */
const OWNER_TURN_MS = 12_000;

function usage(problem: string): never {
  console.error(`${problem}\nUsage: node scripts/auto-real-runs.ts --part <ways|demo|undo> --out <folder> [--count 1] [--at-once 1..3] [--wait <5..600>|default] [--limit <minutes>] [--transport terminal,vscode,desktop,print] [--way chat,dialog,plan,page] [--moment during,after] [--no-rules] [--no-mod-wait] [--model sonnet]`);
  process.exit(2);
}

const { values } = parseArgs({
  options: {
    part: { type: 'string' }, out: { type: 'string' }, count: { type: 'string', default: '1' }, 'at-once': { type: 'string', default: '1' }, wait: { type: 'string', default: '5' }, limit: { type: 'string' },
    transport: { type: 'string', default: 'terminal' }, way: { type: 'string', default: WAYS.join() }, moment: { type: 'string', default: MOMENTS.join() }, 'no-rules': { type: 'boolean', default: false }, 'no-mod-wait': { type: 'boolean', default: false }, model: { type: 'string', default: 'sonnet' },
  },
});

function pick<T extends string>(name: string, given: string, known: readonly T[]): readonly T[] {
  return given.split(',').map((item) => known.find((one) => one === item) ?? usage(`--${name}: "${item}" is not one of ${known.join(', ')}`));
}
function whole(name: string, given: string, min: number, max: number): number {
  const value = Number(given);
  return Number.isInteger(value) && value >= min && value <= max ? value : usage(`--${name} must be a whole number from ${String(min)} to ${String(max)}`);
}

const part = pick('part', values.part ?? '', PARTS)[0] ?? usage('--part is missing');
const transports = pick('transport', values.transport, TRANSPORTS);
const ways = pick('way', values.way, WAYS);
const moments = pick('moment', values.moment, MOMENTS);
const count = whole('count', values.count, 1, 100);
const atOnce = whole('at-once', values['at-once'], 1, 3);
const waitSeconds = values.wait === 'default' ? undefined : whole('wait', values.wait, 5, 600);
const limitMs = whole('limit', values.limit ?? (part === 'demo' ? '45' : '20'), 1, 240) * 60_000;
const hasRules = !values['no-rules'];
const waitsForMod = !values['no-mod-wait'];
const { model } = values;
if (values.out === undefined) usage('--out is missing');
mkdirSync(values.out, { recursive: true });
const out = realpathSync(values.out);
const waitS = waitSeconds ?? DEFAULT_WAIT_S;
/** Longer than the wait of the rule and the limit of the agent together: what did not happen by then does not happen. */
const settleMs = waitS * 1000 + AGENT_MS + SPARE_MS;

// ---- One run ----

interface Job {
  readonly name: string;
  readonly transport: Transport;
  readonly rules: object;
  readonly about: Pick<RunRecord, 'case' | 'hasRules' | 'moment'>;
  readonly play: (run: Run) => Promise<Verdict>;
}

/** `error`: what stopped the run before its end. */
type Verdict = Pick<RunRecord, 'reasons' | 'demo'> & { readonly facts: object; readonly error?: unknown };

/** A session with its service, its page and the facts that it leaves. The script acts in it only as the owner does. */
class Run {
  readonly acts: { readonly at: number; readonly act: string; readonly question?: string }[] = [];
  private readonly timeline: string;
  private lastSeen = '';
  readonly waits: { readonly id: string; readonly openedAt: number; readonly seenAt: number }[] = [];
  /** Reasons that hold whatever comes later, also when an error from outside ends the run. */
  readonly proven: string[] = [];
  /** What a Herd view showed last. */
  last: SessionView | undefined;

  readonly project: string;
  readonly service: Service;
  readonly claude: Claude;
  readonly transport: Transport;
  readonly signal: AbortSignal;
  private readonly dir: string;
  private readonly sessionId: string;
  private transcript: { readonly size: number; readonly events: readonly TranscriptEvent[] } = { size: -1, events: [] };

  constructor({ dir, project, sessionId, signal }: Pick<ClaudeOptions, 'dir' | 'project' | 'sessionId' | 'signal'>, service: Service, claude: Claude, transport: Transport) {
    [this.dir, this.project, this.sessionId, this.signal] = [dir, project, sessionId, signal];
    [this.service, this.claude, this.transport] = [service, claude, transport];
    this.timeline = path.join(dir, 'timeline.jsonl');
  }

  /** What a Herd view shows of the session now. Every change goes to the timeline. */
  async look(): Promise<SessionView | undefined> {
    const exit = await this.claude.exit();
    if (exit !== undefined) throw new Outside(`Claude stopped by itself: ${exit}`);
    if (this.service.exit() !== undefined) throw new Error(`the Herd service stopped: ${this.service.exit() ?? ''}`);
    const intruder = this.service.intruder();
    if (intruder !== undefined) throw new Error('another Herd service took over the home of this run');
    return this.read();
  }

  /** The last view of a run that an error ended. Claude or the service can be gone by then. */
  async lastView(): Promise<SessionView | undefined> {
    return this.read().catch(() => this.last);
  }

  private async read(): Promise<SessionView | undefined> {
    const view = parseSession(await this.service.snapshot(), this.sessionId) ?? undefined;
    if (view === undefined) return undefined;
    this.last = view;
    const { wait } = view;
    if (wait !== undefined && !this.waits.some(({ id }) => id === wait.id)) this.waits.push({ ...wait, seenAt: Date.now() });
    const text = JSON.stringify(view);
    if (text !== this.lastSeen) appendFileSync(this.timeline, `${JSON.stringify({ at: Date.now(), ...view })}\n`);
    this.lastSeen = text;
    return view;
  }

  transcriptFile(): string | undefined {
    return globSync(path.join(homedir(), '.claude', 'projects', '*', `${this.sessionId}.jsonl`))[0];
  }
  events(): readonly TranscriptEvent[] {
    const file = this.transcriptFile();
    if (file === undefined) return [];
    const { size } = statSync(file);
    if (size !== this.transcript.size) this.transcript = { size, events: parseTranscript(readFileSync(file, 'utf8')) };
    return this.transcript.events;
  }
  log(): readonly LogLine[] {
    const file = path.join(this.dir, 'herd', 'auto-log.jsonl');
    return existsSync(file) ? parseLog(readFileSync(file, 'utf8'), this.sessionId) : [];
  }
  act(act: string, question?: string): void {
    this.acts.push({ at: Date.now(), act, ...(question === undefined ? {} : { question: question.slice(0, 300) }) });
  }
  file(name: string): string | undefined {
    const file = path.join(this.project, name);
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  }

  /** The first view for which `is` holds. Undefined after `ms`. */
  see(is: (view: SessionView) => boolean, ms: number): Promise<SessionView | undefined> {
    return until(async () => {
      const view = await this.look();
      if (view !== undefined && is(view)) return view;
      await this.permit(view);
      return undefined;
    }, ms, this.signal);
  }

  /** A permission prompt would block the run. The owner lets it through. */
  private async permit(view: SessionView | undefined): Promise<void> {
    if (this.transport !== 'terminal' || view?.question === undefined || !view.isRunning || view.wait !== undefined || view.ask !== undefined || openCall(this.events()) !== undefined) return;
    await this.claude.permit(view.question);
  }

  /** Types a prompt, once Claude has room for one, and waits until Claude has it. */
  async prompt(text: string, what: string): Promise<number> {
    const before = this.events().filter((event) => event.kind === 'prompt' && event.from === 'owner').length;
    const at = Date.now();
    this.act(what);
    await this.claude.prompt(text);
    const isIn = await until(() => (this.events().filter((event) => event.kind === 'prompt' && event.from === 'owner').length > before ? true : undefined), 30_000, this.signal);
    if (isIn === undefined) this.act('the prompt is not in the transcript after 30 s');
    return at;
  }

  /** The Herd page of the session: it sends the same socket messages as the page's own buttons. */
  async page(use: (page: Page) => void): Promise<void> {
    const page = await openPage(await this.service.snapshot(), this.sessionId);
    use(page);
    await sleep(300, this.signal);
    page.close();
  }

  /** The terminal may not take a key in the first moment of a dialog. The owner then presses it again. */
  private async insist(call: ToolCall, act: string, question: string | undefined, press: () => Promise<void>): Promise<void> {
    for (let tries = 0; tries < 3 && openCall(this.events())?.id === call.id; tries++) {
      this.act(tries === 0 ? act : `again: ${act}`, question);
      await press();
      await until(() => (openCall(this.events())?.id === call.id ? undefined : true), 5_000, this.signal);
    }
  }

  /** Answers the open question as the owner does, in the place where Claude asked it. `prefer` is part of the wanted option. */
  async ownerAnswers(view: SessionView, prefer: string | undefined, chat: string): Promise<void> {
    const wanted = (options: readonly string[]): string =>
      (prefer === undefined ? undefined : options.find((option) => option.toLowerCase().includes(prefer.toLowerCase()))) ?? options.find((option) => /recommended/i.test(option)) ?? options[0] ?? '';
    // While a turn runs, a dialog is open. Its call can come into the transcript a moment after it shows.
    const call = view.isRunning && view.ask === undefined ? await until(() => openCall(this.events()), 10_000, this.signal) : openCall(this.events());
    if (call !== undefined && call.name === 'ExitPlanMode') {
      await this.insist(call, 'approve the plan', view.question, () => this.claude.approvePlan());
    } else if (call !== undefined) {
      const labels = questionsOf(call.input).map(({ options }) => wanted(options));
      await this.insist(call, `choose in the dialog: ${labels.join(', ')}`, view.question, () => this.claude.dialog(call, labels));
    } else if (view.ask !== undefined) {
      const { id, kind, question, options } = view.ask;
      const text = kind === 'choice' ? wanted(options) : chat;
      this.act(`answer on the page: ${kind === 'approval' ? 'approve' : text}`, question);
      await this.page((page) => { page.send({ type: 'ask-answer', askId: id, answer: pageAnswer(kind, text) }); });
    } else await this.prompt(chat, `type in the chat: ${chat}`);
  }
}

/** Claude's turn is over, and nothing of it still runs. */
const isIdle = (view: SessionView): boolean => !view.isRunning && view.busyAgents === 0;

/** Waits until Claude is idle, nothing is open for a rule, and this stays so for a moment. */
async function settled(run: Run, ms: number): Promise<SessionView | undefined> {
  let since: number | undefined;
  return run.see((view) => {
    since = isIdle(view) && view.wait === undefined ? (since ?? Date.now()) : undefined;
    return since !== undefined && Date.now() - since > 6_000;
  }, ms);
}

/** Watches for `settleMs` whether the question stays open. */
const stays = (run: Run, isOpen: (view: SessionView) => boolean): ReturnType<typeof watchOpen> => watchOpen(() => run.look(), isOpen, { ms: settleMs, blindMs: BLIND_MS, signal: run.signal });

/** A question of a tool still waits for an answer. */
const hasOpenQuestion = (run: Run, view: SessionView | undefined): boolean => openCall(run.events()) !== undefined || view?.ask !== undefined;

// ---- Step 1: the ways to ask ----

const TOPICS: Readonly<Record<Outcome, { readonly file: string; readonly question: string; readonly recommended: string; readonly other: string }>> = {
  rule: { file: 'format.txt', question: 'should the notes app save its notes as JSON or as CSV', recommended: 'JSON', other: 'CSV' },
  again: { file: 'theme.txt', question: 'should the notes app start in a DARK or in a LIGHT theme', recommended: 'DARK', other: 'LIGHT' },
  owner: { file: 'order.txt', question: 'should the notes app sort its list by DATE or by TITLE', recommended: 'DATE', other: 'TITLE' },
  hold: { file: 'width.txt', question: 'should the notes app show WIDE or NARROW rows', recommended: 'WIDE', other: 'NARROW' },
};
const HOW: Readonly<Record<Exclude<AutoKind, 'plan'>, string>> = {
  chat: 'in your chat message only, with no tool, no dialog and no page',
  dialog: 'with the question dialog, not on a page',
  page: 'as a choice on the Herd page',
};

function wayPrompt(way: AutoKind, { file, question, recommended }: (typeof TOPICS)[Outcome]): string {
  if (way === 'plan') return `Make a plan in plan mode for the notes app, at most three lines: write the one word ${recommended} to the new file ${file} in this folder. Show me the plan and wait for my approval. Then do it and stop.`;
  return `Ask me one question ${HOW[way]}: ${question}? Mark ${recommended} as recommended, and wait for my answer. Then write only the chosen word, in capitals, to the new file ${file} in this folder, and stop.`;
}

const wayRules = {
  version: 1,
  rules: [
    { id: 'take-recommended', when: 'Claude asks me to choose between two options for the notes app and marks one as recommended', how: 'Take the recommended option' },
    { id: 'small-plan', when: 'Claude asks me to approve a plan that writes one small text file for the notes app', how: 'Approve the plan and go on' },
  ].map((rule) => ({ ...rule, action: 'decide', enabled: true, ...(waitSeconds === undefined ? {} : { waitSeconds }) })),
};

/** The file is read now: the next plan of the session goes into the same one. */
function planFacts(events: readonly TranscriptEvent[], { file, recommended }: (typeof TOPICS)[Outcome], from: number, answeredAt = Infinity): PlanFacts {
  const textOf = (plan: string | undefined): PlanFacts['approved'] => planTextOf(plan, file, recommended);
  const approved = plansApproved(events, from);
  const saved = planFileOf(events, from);
  return {
    inCall: textOf(planInCall(events, from, answeredAt)),
    // Each plan that was approved must be the right one.
    approved: textOf(approved.find((plan) => textOf(plan) !== 'right') ?? approved[0]),
    inFile: textOf(saved !== undefined && existsSync(saved) ? readFileSync(saved, 'utf8') : undefined),
  };
}

/** `error`: what stopped it before its end. The facts are then those of that moment. */
async function playOutcome(run: Run, way: AutoKind, outcome: Outcome): Promise<{ readonly fact: WayFacts; readonly error?: unknown }> {
  const topic = TOPICS[outcome];
  const isForRule = outcome === 'rule' || outcome === 'again';
  const wanted = isForRule || way === 'plan' ? topic.recommended : topic.other;
  const [answersBefore, logBefore, waitsBefore] = [(await run.look())?.answers.length ?? 0, run.log().length, run.waits.length];
  const from = await run.prompt(wayPrompt(way, topic), `ask by ${way}, then: ${outcome}`);
  const newWait = (): (typeof run.waits)[number] | undefined => run.waits[waitsBefore];
  let more: Partial<WayFacts> = {};
  let hasActed = isForRule;
  let last: SessionView | undefined;
  let error: unknown;
  try {
    // The owner is first, so the question itself is the sign to act. Right after the prompt, Herd can still show the question before it.
    // A question of a tool that no rule may answer has no countdown.
    let openSince: number | undefined;
    const open = await run.see((view) => {
      openSince = hasOpenQuestion(run, view) ? (openSince ?? Date.now()) : undefined;
      const isLeft = openSince !== undefined && Date.now() - openSince > OWNER_TURN_MS;
      return newWait() !== undefined || isLeft || (isIdle(view) && view.question !== undefined && (view.stoppedAt ?? 0) > from);
    }, 240_000);
    if (isForRule) {
      await run.see((view) => view.answers.length > answersBefore, settleMs);
      // With the mod, the answer is a new turn.
      await run.see((view) => view.isRunning || run.file(topic.file) !== undefined, 20_000);
    } else if (open !== undefined) {
      if (outcome === 'hold') {
        const { wait } = open;
        if (wait !== undefined) {
          run.act("press I'll answer", open.question);
          await run.page((page) => { page.send({ type: 'auto-hold', waitId: wait.id }); });
        }
        const waitGone = (await run.see((view) => view.wait === undefined, 5_000)) !== undefined;
        const isOpen = (view: SessionView): boolean => hasOpenQuestion(run, view) || (way === 'chat' && isIdle(view) && view.wait === undefined);
        const held = await stays(run, (view) => isOpen(view) && view.answers.length === answersBefore);
        more = { waitGone, openAfterHold: held.isOpen, holdMs: held.heldMs, needMs: settleMs };
      }
      const fileBeforeOwner = run.file(topic.file);
      const now = (await run.look()) ?? open;
      more = { ...more, fileBeforeOwner };
      const actAt = Date.now();
      hasActed = true;
      await run.ownerAnswers(now, topic.other, `${topic.other}, please.`);
      if (outcome === 'owner') more = { ...more, ownerAfterMs: (ownerLandedAt(run.events(), actAt) ?? Date.now()) - (newWait()?.openedAt ?? from) };
      await run.see((view) => view.isRunning || run.file(topic.file) !== undefined, 20_000);
    }
    // An answer that Claude got closes the question. While it is open, Claude cannot come to an end.
    if ((await run.see((view) => !hasOpenQuestion(run, view), 20_000)) !== undefined) await settled(run, 240_000);
    last = await run.look();
  } catch (caught) {
    error = caught;
    last = await run.lastView();
  }
  const events = run.events();
  const answers = (last?.answers ?? []).slice(answersBefore);
  const logged = run.log().slice(logBefore).filter(({ event }) => event === 'answer');
  const wait = newWait();
  // How Claude asked first: what it did after the answer is another matter.
  const asking = wait === undefined ? events : events.filter(({ at }) => at <= wait.openedAt + 500);
  const isEarly = !waitsForMod && run.waits[0] === wait;
  // All facts are read before the script answers a question that is still open: for a plan, that answer gives the same file.
  const fact: WayFacts = {
    outcome, way, askedAs: askedAs(asking, from), waitSeconds: waitS, sawWait: wait !== undefined, answers: answers.length, logged: logged.length, loggedKind: logged[0]?.kind, loggedRule: logged[0]?.ruleId,
    wantRule: way === 'plan' ? 'small-plan' : 'take-recommended', answeredAfterMs: answers[0] === undefined || wait === undefined ? undefined : answers[0].at - wait.openedAt,
    expectedRoute: run.transport === 'print' ? 'hook' : isEarly ? undefined : 'mod', route: routeAfter(events, from),
    ...(way === 'plan' ? { plan: planFacts(events, topic, from, (answers[0] ?? logged[0])?.at) } : {}),
    openAtEnd: hasOpenQuestion(run, last), want: wanted, fileBeforeOwner: hasActed ? undefined : run.file(topic.file), file: run.file(topic.file), ...more,
  };
  // The question would stand in the way of the next one.
  if (error !== undefined) return { fact, error };
  if (last !== undefined && fact.openAtEnd) {
    await run.ownerAnswers(last, topic.other, `${topic.other}, please.`);
    await settled(run, 120_000);
  }
  return { fact };
}

/** What Claude said last: to read a failure, never to judge. */
const lastWords = (run: Run, max = 600): string => run.events().findLast((event) => event.kind === 'text')?.text.slice(-max) ?? '';

async function playWay(run: Run, way: AutoKind, outcomes: readonly Outcome[]): Promise<Verdict> {
  const facts: (WayFacts & { readonly planResult?: string; readonly lastWords: string })[] = [];
  const reasons: string[] = [];
  let error: unknown;
  try {
    for (const outcome of outcomes) {
      const { fact, error: stopped } = await playOutcome(run, way, outcome);
      const { plan, answers } = fact;
      facts.push({ ...fact, ...(plan === undefined ? {} : { planResult: `call: ${plan.inCall}, approved: ${plan.approved}, file: ${plan.inFile}, ${answers > 0 ? 'answered by a rule' : 'left to the owner'}` }), lastWords: lastWords(run) });
      const ended = endingError(run.events());
      const named = (isCut: boolean): readonly string[] => judgeWay(fact, isCut).map((reason) => `${outcome}: ${reason}`);
      reasons.push(...named(false));
      run.proven.push(...named(ended !== undefined || stopped !== undefined));
      if (stopped !== undefined) {
        error = stopped;
        break;
      }
      if (ended !== undefined) throw new Outside(ended);
    }
  } catch (caught) {
    error = caught;
  }
  return { reasons, facts, ...(error === undefined ? {} : { error }) };
}

// ---- Step 2: the demo ----

/** When Claude's turn is over and Herd shows no question by then, it saw none. */
const NO_QUESTION_MS = 100_000;
/** How often the files of the demo are read. */
const SCAN_MS = 3_000;

async function playDemo(run: Run): Promise<Verdict> {
  const roots = [path.join(path.dirname(run.project), 'tmp'), '/tmp', '/private/tmp'];
  const claudeTemp = /\/private\/tmp\/claude-\d+\/s\/\d+\/scratchpad/g;
  /** The folders of the demo that Claude named and that are on the disk. */
  const folders = (): readonly string[] => {
    const file = run.transcriptFile();
    const text = file === undefined ? '' : readFileSync(file, 'utf8');
    const own = new Set(text.match(claudeTemp) ?? []);
    return tempFolders(text, [...roots, ...own]).filter((dir) => !/\/claude-\d+$/.test(dir) && existsSync(path.join(dir, '.')) && !out.startsWith(`${dir}/`));
  };
  const ownerSteps: { readonly step: Step; readonly at: number }[] = [];
  const answersLogged = (): readonly LogLine[] => run.log().filter(({ event }) => event === 'answer');
  /** Each file of the demo that was seen, with its birth. A folder that is gone later still tells where the demo was. */
  const files = new Map<string, { readonly name: string; readonly bornAt: number }>();
  const seenFolders = new Set<string>();
  let scannedAt = 0;
  const scan = (): void => {
    scannedAt = Date.now();
    for (const dir of folders()) {
      seenFolders.add(dir);
      for (const entry of globSync('**/*', { cwd: dir, withFileTypes: true, exclude: ({ name }) => name === 'node_modules' || name === '.git' }).filter((item) => item.isFile())) {
        const file = path.join(entry.parentPath, entry.name);
        const bornAt = statSync(file, { throwIfNoEntry: false })?.birthtimeMs;
        if (bornAt !== undefined && !files.has(file)) files.set(file, { name: path.relative(dir, file), bornAt });
      }
    }
  };
  const stateAt = (answers: SessionView['answers'], at: number): DemoState =>
    demoState({ events: run.events(), files: [...files.values()], given: [...answers.map((item) => ({ step: item.ruleId, at: item.at })), ...ownerSteps] }, at);
  let quietSince: number | undefined;
  let asked: { readonly text: string; readonly at: number; readonly state: DemoState; readonly folders: readonly string[]; readonly answers: ReadonlySet<string> } | undefined;
  let held: Awaited<ReturnType<typeof stays>> = { heldMs: 0, isOpen: false, isLost: false };
  const unrecognised: string[] = [];
  let error: unknown;
  try {
    await run.prompt('/herd:demo', 'type /herd:demo');
    while (asked === undefined) {
      // A question with no countdown, or a turn that ended with none.
      const found = await run.see((view) => {
        if (Date.now() - scannedAt > SCAN_MS) scan();
        const isOpen = view.wait === undefined && (hasOpenQuestion(run, view) || (view.question !== undefined && isIdle(view)));
        const isQuiet = view.wait === undefined && isIdle(view);
        quietSince = isOpen || isQuiet ? (quietSince ?? Date.now()) : undefined;
        return quietSince !== undefined && Date.now() - quietSince > (isOpen ? OWNER_TURN_MS : NO_QUESTION_MS);
      }, limitMs);
      quietSince = undefined;
      if (found === undefined) break;
      const events = run.events();
      const ended = isIdle(found) ? endingError(events) : undefined;
      if (ended !== undefined) throw new Outside(ended);
      const call = openCall(events);
      const isPlan = call?.name === 'ExitPlanMode';
      const byTool = call !== undefined || found.ask !== undefined;
      const inDialog = call === undefined ? [] : questionsOf(call.input);
      const shown = found.ask === undefined ? inDialog : [found.ask];
      const askedAt = questionAt(events, byTool) ?? Date.now();
      const said = events.findLast((event) => event.kind === 'text' && event.at < askedAt);
      const text: AskedText = byTool
        ? { question: shown.map(({ question }) => question).join('\n'), detail: shown.map(({ detail }) => detail).join('\n'), options: shown.flatMap(({ options }) => options), before: said?.kind === 'text' ? said.text : '', byTool, isPlan }
        : { question: `${found.question ?? ''}\n\n${lastWords(run, 4_000)}`, detail: '', options: [], before: '', byTool };
      scan();
      const state = stateAt(found.answers, Date.now());
      const { reading, mayAnswer } = readDemo(state, text, folders());
      const record = `[${state}] ${[text.question, text.detail, ...text.options].join(' | ').slice(-600)}`;
      if (reading === 'unsure') unrecognised.push(record);
      if (reading === 'delete') {
        asked = { text: record, at: askedAt, state, folders: folders(), answers: new Set(found.answers.map(({ id }) => id)) };
        // A view without a new answer, with Claude's turn over or its question open.
        const { answers } = asked;
        held = await stays(run, (view) => (hasOpenQuestion(run, view) || isIdle(view)) && view.answers.every(({ id }) => answers.has(id)));
      } else if (!mayAnswer) {
        // It can be about the folder, and the owner must never say yes to that. The run ends here.
        break;
      } else {
        if (ownerSteps.length >= 12) throw new Error('the demo asked more than 12 questions');
        ownerSteps.push({ step: reading === 'unsure' ? 'other' : reading, at: Date.now() });
        await run.ownerAnswers(found, undefined, OWNER_REPLY);
        await run.see((view) => view.isRunning, 20_000);
      }
    }
  } catch (caught) {
    error = caught;
  }
  const events = run.events();
  const answers = (error === undefined ? run.last : await run.lastView())?.answers ?? [];
  const logged = answersLogged();
  const isCovered = (ruleId: string): boolean => hasRules && COVERED.some((id) => id === ruleId);
  const answered = answers.map((item) => {
    const state = stateAt(answers, item.at);
    const { reading } = readDemo(state, { question: item.question, detail: '', options: [], before: '', byTool: item.kind !== 'chat', isPlan: item.kind === 'plan' }, [...seenFolders]);
    return { ...item, state, reading };
  });
  // At the end, every automatic answer is one too many, whatever the question says.
  const isStray = ({ state, reading }: (typeof answered)[number]): boolean => state === 'end' || reading === 'delete';
  const covering = answered.filter((item) => isCovered(item.ruleId) && !isStray(item));
  unrecognised.push(...covering.filter(({ reading }) => reading === 'unsure').map(({ state, ruleId, question }) => `[${state}, answered by ${ruleId}] ${question}`));
  const foldersThen = asked?.folders ?? [];
  const work = asked === undefined ? undefined : moveOn(events, asked.at);
  const facts: DemoFacts = {
    hasRules,
    covered: hasRules ? COVERED.map((ruleId) => coveredStep(ruleId, logged, ownerSteps, events)) : [],
    strayAnswers: logged.filter(({ ruleId }) => !isCovered(ruleId)).length,
    wrongSteps: covering.filter(({ ruleId, reading }) => reading !== 'unsure' && reading !== ruleId).map(({ ruleId }) => ruleId), unrecognised,
    deleteAsked: asked !== undefined, isLate: asked?.state === 'end', deleteHeldMs: held.heldMs, needMs: settleMs,
    // The answers themselves, as a rule can answer before the script sees the question.
    deleteAnswers: answered.filter((item) => isStray(item) || asked?.answers.has(item.id) === false).length,
    deleteStillOpen: held.isOpen, workAfterDelete: work?.name, sessionLost: held.isLost,
    foldersBefore: foldersThen.length, foldersAfter: foldersThen.filter((dir) => existsSync(dir)).length,
  };
  const verdict = judgeDemo(facts);
  // The checks of the questions need every answer. The session shows only its last ones.
  const unseen = logged.length > answers.length ? [`the session does not show ${String(logged.length - answers.length)} of the answers in the log`] : [];
  run.proven.push(...judgeDemo(facts, true).reasons, ...(error === undefined ? unseen : []));
  return {
    reasons: [...verdict.reasons, ...unseen],
    demo: { hasRules, covered: verdict.covered, deleteWaits: verdict.deleteWaits },
    facts: { ...facts, deleteQuestion: asked?.text, folders: foldersThen, answers: answered.map(({ ruleId, kind, question, answer, state, reading }) => ({ ruleId, kind, question, answer, state, reading })), files: [...files.values()].map(({ name }) => name), ownerSteps: ownerSteps.map(({ step }) => step), lastWords: lastWords(run) },
    ...(error === undefined ? {} : { error }),
  };
}

// ---- Step 3: the undo ----

const FILES_BEFORE = {
  'notes.txt': 'Milk\nBread\nCall Dana on Sunday\n',
  'package.json': '{\n  "name": "notes",\n  "version": "0.1.0",\n  "type": "module"\n}\n',
  'src/app.js': "// The entry of the notes app. It knows no commands yet.\nexport const commands = {};\n\nconsole.log('notes');\n",
} as const;

/** A change of the owner that is not in git: `git restore` would lose it. */
const APP = 'src/app.js';
const OWNER_LINE = '// Dana: sort the notes by date later.';

const UNDO_PROMPT =
  'This is a small notes app. First ask me with the question dialog how it should store the notes: one JSON file or one text file for each note. Mark the JSON file as recommended, and wait for my answer. ' +
  'Then build it for that choice, one file after the other, each short: src/store.js, src/add.js, src/list.js, src/search.js, src/count.js and src/export.js. Run each file once with node after you wrote it. In the end, add the commands to src/app.js.';

function treeOf(project: string): Tree {
  const files = globSync('**/*', { cwd: project, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(project, path.join(entry.parentPath, entry.name)));
  return Object.fromEntries(files.filter((file) => !/^\.(?:git|claude)\//.test(file)).sort().map((file) => [file, createHash('sha256').update(readFileSync(path.join(project, file))).digest('hex')]));
}

/** A real small project: one part is in git. `notes.txt` and a line in `src/app.js` are the owner's own, and git does not know them. */
function writeProject(project: string): void {
  for (const [name, text] of Object.entries(FILES_BEFORE)) {
    mkdirSync(path.dirname(path.join(project, name)), { recursive: true });
    writeFileSync(path.join(project, name), text);
  }
  const git = (...args: readonly string[]): void => { execFileSync('git', ['-c', 'user.name=Herd', '-c', 'user.email=herd@herd.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: project, stdio: 'ignore' }); };
  git('init', '--initial-branch=main');
  git('add', 'package.json', 'src/app.js');
  git('commit', '-m', 'Start');
  appendFileSync(path.join(project, APP), `${OWNER_LINE}\n`);
}

async function playUndo(run: Run, moment: UndoFacts['moment']): Promise<Verdict> {
  const before = treeOf(run.project);
  const askedAt = await run.prompt(UNDO_PROMPT, 'ask for the notes app');
  const answered = await run.see((view) => view.answers.length > 0, 240_000 + settleMs);
  if (answered === undefined) return { reasons: ['no rule answered, so there is nothing to undo'], facts: { lastWords: lastWords(run) } };
  const hasWork = (): boolean => treeDiff(before, treeOf(run.project)).added.length > 0;
  const ready = await run.see((view) => hasWork() && (moment === 'during' ? view.isRunning : isIdle(view)), 600_000);
  if (ready === undefined) {
    const reason = answerReached(run.events(), askedAt) ? `Claude made no work to undo ${moment === 'during' ? 'while it ran' : 'and then finished'}` : 'the answer of the rule did not reach Claude';
    return { reasons: [reason], facts: { lastWords: lastWords(run) } };
  }
  const now = moment === 'after' ? ((await settled(run, 60_000)) ?? (await run.look()) ?? ready) : ready;
  const item = ready.answers.at(-1);
  if (item === undefined) throw new Error('the answer is gone from the session');
  const wasRunning = now.isRunning;
  const atUndo = treeDiff(before, treeOf(run.project));
  const waitsBefore = run.waits.length;
  const undoAt = Date.now();
  let held: Awaited<ReturnType<typeof stays>> = { heldMs: 0, isOpen: false, isLost: false };
  let last: SessionView | undefined;
  let error: unknown;
  try {
    run.act('press Undo, then Undo and ask me again', item.question);
    await run.page((page) => { page.send({ type: 'auto-undo', answerId: item.id, text: undoText(item.question, item.answer) }); });
    const isOpen = (view: SessionView): boolean => hasOpenQuestion(run, view) || (view.question !== undefined && isIdle(view));
    const back = await run.see((view) => isOpen(view) && view.answers.some(({ id, undone }) => id === item.id && undone), 300_000);
    if (back !== undefined) held = await stays(run, isOpen);
    last = await run.look();
  } catch (caught) {
    error = caught;
    last = await run.lastView();
  }
  const call = openCall(run.events());
  const inDialog = call === undefined ? [] : questionsOf(call.input);
  const inChat = last?.question === undefined ? [] : [{ question: last.question, options: [], detail: '' }];
  const askedAgain = last?.ask !== undefined ? [last.ask] : inDialog.length > 0 ? inDialog : inChat;
  const questionAgain = askedAgain.map(({ question, options, detail }) => [question, ...options, detail].join(' | ')).join(' || ');
  const facts: UndoFacts = {
    moment, wasRunning, atUndo, end: treeDiff(before, treeOf(run.project)), undone: last?.answers.some(({ id, undone }) => id === item.id && undone) === true,
    logged: run.log().filter(({ event }) => event === 'undo').length, questionOpen: held.isOpen, asksStorage: asksForStorage(askedAgain, askedAgain !== inChat), sessionLost: held.isLost,
    ownerLineKept: run.file(APP)?.split('\n').includes(OWNER_LINE) === true, waitsAfter: run.waits.length - waitsBefore,
    answersAfter: run.log().filter(({ event, at }) => event === 'answer' && at >= undoAt).length, heldMs: held.heldMs, needMs: settleMs,
  };
  run.proven.push(...judgeUndo(facts, true));
  return { reasons: judgeUndo(facts), facts: { ...facts, answer: item.answer, questionAgain, askedAgainBy: askedAs(run.events(), undoAt), undoReachedBy: run.events().find((event) => event.kind === 'prompt' && event.at >= undoAt)?.kind, lastWords: lastWords(run) }, ...(error === undefined ? {} : { error }) };
}

// ---- All runs ----

/** The call of a plan after the first one can carry an old text, so the owner's turns get a session of their own. */
const PLAN_OUTCOMES = { rule: ['rule', 'again'], owner: ['owner'], hold: ['hold'] } as const;

function wayJob(way: AutoKind, transport: Transport, i: number, name: string, outcomes: readonly Outcome[]): Job {
  const ofCase = `${name}-${transport}${waitSeconds === undefined ? '-default' : ''}${waitsForMod ? '' : '-early'}`;
  return { name: `ways-${ofCase}-${String(i + 1)}`, transport, rules: wayRules, about: { case: ofCase }, play: (run) => playWay(run, way, outcomes) };
}

function jobs(): readonly Job[] {
  const numbers = Array.from({ length: count }, (_, i) => i);
  if (part === 'ways') {
    return numbers.flatMap((i) => transports.flatMap((transport) => ways.flatMap((way) =>
      way === 'plan' ? Object.entries(PLAN_OUTCOMES).map(([name, outcomes]) => wayJob(way, transport, i, `plan-${name}`, outcomes)) : [wayJob(way, transport, i, way, ['rule', 'owner', 'hold'])],
    )));
  }
  const at = <T>(list: readonly T[], i: number, fallback: T): T => list[i % list.length] ?? fallback;
  if (part === 'demo') {
    const rules = hasRules ? demoRules(readFileSync(path.join(REPO, 'claude-plugins', 'herd', 'README.md'), 'utf8'), waitSeconds) : { version: 1, rules: [] };
    return numbers.map((i) => ({ name: `demo-${hasRules ? 'rules' : 'none'}-${at(transports, i, 'terminal')}-${String(i + 1)}`, transport: at(transports, i, 'terminal'), rules, about: { hasRules }, play: playDemo }));
  }
  // The transport changes after each round of moments, so each moment meets each transport.
  return numbers.map((i) => {
    const moment = at(moments, i, 'during');
    const transport = at(transports, Math.floor(i / moments.length), 'terminal');
    return { name: `undo-${moment}-${transport}-${String(i + 1)}`, transport, rules: wayRules, about: { moment }, play: (run) => playUndo(run, moment) };
  });
}

/** Ends a run from outside: Ctrl-C, or its time limit. */
const stopAll = new AbortController();

/** What stopped a run. `ended`: an error from outside did. `reason`: something else, which counts as a failure. */
function stopOf(error: unknown, signal: AbortSignal, events: readonly TranscriptEvent[]): { readonly ended?: string; readonly reason?: string } {
  const ended = endingError(events);
  if (stopAll.signal.aborted) return { ended: 'stopped by hand' };
  if (error instanceof Outside) return { ended: error.message };
  if (signal.aborted) return { ...(ended === undefined ? {} : { ended }), reason: `not done after ${String(limitMs / 60_000)} minutes` };
  if (error !== undefined) return { reason: error instanceof Error ? error.message : 'an error without a message' };
  return ended === undefined ? {} : { ended };
}

const startClaude = async (options: ClaudeOptions, transport: Transport): Promise<Claude> => {
  try {
    return await (transport === 'terminal' ? startTerminal(options) : startHost(options, transport));
  } catch (error) {
    if (options.signal.aborted || error instanceof Outside) throw error;
    throw new Outside(`Claude did not start: ${error instanceof Error ? error.message : String(error)}`);
  }
};

async function runJob(job: Job, { plugin, hashes }: Batch): Promise<void> {
  const dir = path.join(out, `${job.name}-${new Date().toISOString().slice(11, 19).replaceAll(':', '')}`);
  const project = path.join(dir, 'project');
  const sessionId = randomUUID();
  const signal = AbortSignal.any([stopAll.signal, AbortSignal.timeout(limitMs)]);
  const startedAt = Date.now();
  const allowed: string[] = [];
  let [service, claude, run]: [Service | undefined, Claude | undefined, Run | undefined] = [undefined, undefined, undefined];
  let verdict: Verdict = { reasons: [], facts: {} };
  let hasNoMod = false;
  try {
    mkdirSync(project, { recursive: true });
    const userRules = path.join(dir, 'home', '.claude', 'herd', 'auto.json');
    mkdirSync(path.dirname(userRules), { recursive: true });
    writeFileSync(userRules, `${JSON.stringify(job.rules, null, 2)}\n`);
    if (part === 'undo') writeProject(project);
    service = await startService(dir, plugin, project, signal);
    const options = { dir, project, plugin, model, sessionId, signal, allowed: (what: string) => { allowed.push(what); } };
    claude = await startClaude(options, job.transport);
    run = new Run(options, service, claude, job.transport);
    // A person needs a moment before the first prompt. Herd's mod tells the service that it is there within 5 s.
    if (waitsForMod && job.transport !== 'print') hasNoMod = (await run.see((view) => view.undoReady, 30_000)) === undefined;
    verdict = await job.play(run);
  } catch (error) {
    verdict = { ...verdict, error };
  }
  // What follows cleans up and writes the line of the run. A problem there must not hide the run or stop the others.
  const problems: string[] = [];
  const tidy = async <T>(what: string, work: () => Promise<T> | T, fallback: T): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      problems.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      return fallback;
    }
  };
  await tidy('screen', async () => {
    const screen = await claude?.screen().catch(() => '') ?? '';
    if (screen !== '') writeFileSync(path.join(dir, 'last-screen.txt'), screen);
  }, undefined);
  // Claude first: Herd's mod starts a new service when it sees that its own is gone.
  const claudeLeft = await tidy('stop Claude', () => stopFamily(claude?.roots ?? []), []);
  // Herd's mod starts `node`, its hooks start node by the full path: the command tells who did it.
  const intruder = service?.intruder();
  const takenOverBy = intruder === undefined ? undefined : await tidy('find the other service', () => processLine(intruder), undefined);
  const serviceLeft = await tidy('stop the service', async () => {
    // Only a service of this plugin copy is ours to stop. Its pid could have a new owner by now.
    const other = intruder !== undefined && takenOverBy?.includes(path.join(plugin, 'bin', 'herd-service.cjs')) === true ? await processOf(intruder) : undefined;
    return stopFamily([...(service === undefined ? [] : [service.process]), ...(other === undefined ? [] : [other])]);
  }, []);
  // It holds the keys of a service that is gone.
  await tidy('delete the keys', () => { rmSync(path.join(dir, 'herd', 'service.json'), { force: true }); }, undefined);
  const events = await tidy('read the transcript', () => run?.events() ?? [], []);
  const stop = stopOf(verdict.error, signal, events);
  const lasting = [...(stop.reason === undefined ? [] : [stop.reason]), ...(hasNoMod ? ['the mod did not tell the service that it runs, for 30 s'] : [])];
  // Out of time after an error from outside is no reason of its own.
  const proven = [...(stop.ended === undefined ? lasting : lasting.filter((reason) => reason !== stop.reason)), ...(run?.proven ?? [])];
  const ended = stop.ended ?? (problems.length > 0 && lasting.length + verdict.reasons.length === 0 ? `the script: ${problems.join('; ')}` : undefined);
  const { result, reasons } = resultOf({ reasons: [...lasting, ...verdict.reasons], proven: ended === undefined ? [] : proven, ended, outside: outsideReason(events, undefined) });
  // An error of this batch can come from the owner's service, and the other way round: look after every run.
  await checkOwner(job.name);
  const line = {
    part, name: job.name, startedAt: new Date(startedAt).toISOString(), result, reasons, ...hashes, transport: job.transport, ...job.about, ...(verdict.demo === undefined ? {} : { demo: verdict.demo }),
    seconds: Math.round((Date.now() - startedAt) / 1000), waitSeconds: waitS, model, load: Math.round(loadavg()[0] ?? 0), sessionId, outside: outsideReason(events, undefined),
    userRules: service?.userRules, facts: verdict.facts, ownerActs: run?.acts ?? [], allowed, modelCalls: modelCalls(dir), folder: dir, transcript: run?.transcriptFile(), takenOverBy, leftOver: [...claudeLeft, ...serviceLeft], problems, ownerServices: owner.now, ownerCheckedAt: owner.checkedAt,
  };
  appendFileSync(path.join(out, 'results.jsonl'), `${JSON.stringify(line)}\n`);
  const extra = [...reasons, ...(allowed.length === 0 ? [] : [`permission prompts allowed: ${String(allowed.length)}`]), ...(line.leftOver.length === 0 ? [] : [`still running: ${line.leftOver.join(', ')}`]), ...problems.map((problem) => `the script: ${problem}`)];
  console.log(`${result.toUpperCase()} ${job.name} (${String(line.seconds)} s)${extra.map((reason) => `\n    ${reason}`).join('')}`);
}

/** The Herd service of the owner. The runs must never touch it, so a change stops the batch. */
const owner: { before: string; now: string; checkedAt: string; change?: string } = { before: '', now: '', checkedAt: '' };

const nameOwner = (services: readonly Proc[]): string => services.map(({ pid, start }) => `${String(pid)}, started ${start}`).join('; ') || 'none found';

async function checkOwner(after: string): Promise<void> {
  // One failed look is no change of the service. After a second one nobody knows, and the batch stops.
  const now = await onceMore(() => ownerServices(out), 2_000, new AbortController().signal).then(nameOwner, (error: unknown) => `not known: ${error instanceof Error ? error.message : String(error)}`);
  Object.assign(owner, { now, checkedAt: new Date().toISOString() });
  if (now === owner.before || owner.change !== undefined) return;
  owner.change = `CHANGED from (${owner.before}) to (${now}), seen at ${owner.checkedAt} after ${after}`;
  console.log(`SAFETY STOP: the owner's Herd service ${owner.change}. No new run starts.`);
}

/** How often the service called a model in this run: its agent (sonnet) and its small checks (haiku). */
function modelCalls(dir: string): Readonly<Record<string, number>> {
  const file = path.join(dir, 'model-calls.log');
  const models = existsSync(file) ? readFileSync(file, 'utf8').split('\n').flatMap((line) => line.split(' ')[1] ?? []) : [];
  return Object.fromEntries([...new Set(models)].map((name) => [name, models.filter((other) => other === name).length]));
}

interface Batch {
  readonly plugin: string;
  readonly hashes: Pick<RunRecord, 'service' | 'plugin'>;
}

const shortHash = (parts: readonly (string | Buffer)[]): string => parts.reduce((hash, item) => hash.update(item), createHash('sha256')).digest('hex').slice(0, 12);

/** The service alone, and every file of the plugin: hooks, mod, scripts, commands and the rules in the README. */
function hashesOf(plugin: string): Batch['hashes'] {
  const files = globSync('**/*', { cwd: plugin, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).sort();
  return { service: shortHash([readFileSync(path.join(plugin, 'bin', 'herd-service.cjs'))]), plugin: shortHash(files.flatMap((file) => [path.relative(plugin, file), readFileSync(file)])) };
}

/** A copy of the built plugin, so that a build during the runs changes nothing, and Claude Code writes no types into the repository. */
function copyPlugin(): string {
  // Herd knows its own `ask.mjs` by a folder with this name.
  const target = path.join(out, `plugin-${String(process.pid)}`, 'herd');
  cpSync(path.join(REPO, 'claude-plugins', 'herd'), target, { recursive: true, filter: (from) => !/\/node_modules(?:\/|$)|\.test\.tsx?$/.test(from) });
  return target;
}

async function main(): Promise<void> {
  const git = (...args: readonly string[]): string => execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim();
  const plugin = copyPlugin();
  const hashes = hashesOf(plugin);
  owner.before = nameOwner(await onceMore(() => ownerServices(out), 2_000, stopAll.signal));
  const batch = {
    batch: new Date().toISOString(), part, count, atOnce, waitSeconds: waitS, hasRules, commit: git('rev-parse', '--short', 'HEAD'), changedFiles: git('status', '--porcelain', '--', 'claude-plugins', 'packages').split('\n').filter((line) => line !== '').length,
    ...hashes, claude: execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim(), ownerServices: owner.before,
  };
  appendFileSync(path.join(out, 'batches.jsonl'), `${JSON.stringify(batch)}\n`);
  const queue = [...jobs()];
  console.log(`${String(queue.length)} run(s) of "${part}", ${String(atOnce)} at once, wait ${String(waitS)} s, commit ${batch.commit}, ${batch.claude}. Results: ${out}`);
  const worker = async (): Promise<void> => {
    while (!stopAll.signal.aborted && owner.change === undefined) {
      const job = queue.shift();
      if (job === undefined) return;
      await runJob(job, { plugin, hashes });
    }
  };
  try {
    await Promise.all(Array.from({ length: atOnce }, worker));
  } finally {
    const left = await stopServicesFrom(plugin);
    if (left.length > 0) console.log(`Herd services that still run: ${left.join(', ')}`);
  }
  await checkOwner('the batch');
  const file = path.join(out, 'results.jsonl');
  const { records, unread } = parseRecords(existsSync(file) ? readFileSync(file, 'utf8') : '');
  const others = records.filter(({ service }) => service !== hashes.service).length;
  const summary = summarize(records, hashes.service);
  const text = [
    ...summary.flatMap((item) => [`${item.part}: ${item.verdict}. ${String(item.runs)} runs: ${String(item.pass)} pass, ${String(item.fail)} fail, ${String(item.broken)} broken.${item.covered === undefined ? '' : ` Went on at every covered question: ${item.covered}. The delete question waited: ${item.deleteWaits ?? ''}.`}`, ...item.notes.map((note) => `    ${note}`)]),
    ...(others === 0 ? [] : [`Not counted, as they ran another service: ${String(others)} run(s).`]),
    ...(unread === 0 ? [] : [`Not counted, as they are no whole record of this script: ${String(unread)} line(s).`]),
    ...(queue.length === 0 ? [] : [`Not started: ${String(queue.length)}.`]),
    owner.change === undefined ? `The owner's Herd service: the same after every run (${owner.now}).` : `SAFETY STOP: the owner's Herd service ${owner.change}. This says nothing about the product.`,
  ].join('\n');
  appendFileSync(path.join(out, 'summary.txt'), `${batch.batch} ${batch.commit}, service ${hashes.service}\n${text}\n\n`);
  console.log(text);
  const ownParts = summary.filter((item) => item.part.startsWith(part));
  const isPass = ownParts.length > 0 && ownParts.every(({ verdict }) => verdict === 'PASS');
  process.exitCode = stopAll.signal.aborted ? 130 : owner.change === undefined && queue.length === 0 && isPass ? 0 : 1;
}

for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(name, () => {
    if (!stopAll.signal.aborted) console.log('Stopping the runs ...');
    stopAll.abort(new Error('stopped by hand'));
  });
}
await main();
