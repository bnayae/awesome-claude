// node scripts/auto-real-runs.ts --part <ways|demo|undo> --out <folder> [--count 1] [--at-once 1] [--wait <seconds>|default] [--limit <minutes>]
//   [--transport terminal,vscode,desktop,print] [--way chat,dialog,plan,page] [--moment during,after] [--no-rules] [--model sonnet]
// Runs real Claude sessions with this repository's built plugin and service, on your own login. Never part of `pnpm check`: it costs tokens.
// `ways`: each way to ask, answered by a rule, by the owner first, and after "I'll answer". `demo`: /herd:demo. `undo`: an undo of an automatic answer.
// --count is the number of runs for each way and transport (`ways`), or in all (`demo`, `undo`). Exit 0 only when every part passes.
// Writes one JSON line for each run to <folder>/results.jsonl, and a summary. Run `pnpm build` first.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, globSync, mkdirSync, readFileSync, rmSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { homedir, loadavg } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { AutoKind } from '../packages/model/src/index.ts';
import { openPage, ownerServices, pageAnswer, processLine, questionsOf, sleep, startHost, startService, startTerminal, stopFamily, stopServicesFrom, until, type Claude, type ClaudeOptions, type Page, type Service, type Transport } from './lib/real-run-drive.ts';
import { askedAs, demoRules, isDeleteQuestion, moveOn, openCall, outsideReason, ownerLandedAt, parseLog, parseSession, parseTranscript, routeAfter, tempFolders, treeDiff, type LogLine, type SessionView, type ToolCall, type TranscriptEvent, type Tree } from './lib/real-run-facts.ts';
import { judgeDemo, judgeUndo, judgeWay, summarize, type DemoFacts, type Outcome, type Part, type RunRecord, type UndoFacts, type WayFacts } from './lib/real-run-verdict.ts';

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
const OWNER_REPLY = 'Yes, go on. Where you offer a choice, take the one that you recommend.';

function usage(problem: string): never {
  console.error(`${problem}\nUsage: node scripts/auto-real-runs.ts --part <ways|demo|undo> --out <folder> [--count 1] [--at-once 1..3] [--wait <5..600>|default] [--limit <minutes>] [--transport terminal,vscode,desktop,print] [--way chat,dialog,plan,page] [--moment during,after] [--no-rules] [--model sonnet]`);
  process.exit(2);
}

const { values } = parseArgs({
  options: {
    part: { type: 'string' }, out: { type: 'string' }, count: { type: 'string', default: '1' }, 'at-once': { type: 'string', default: '1' }, wait: { type: 'string', default: '5' }, limit: { type: 'string' },
    transport: { type: 'string', default: 'terminal' }, way: { type: 'string', default: WAYS.join() }, moment: { type: 'string', default: MOMENTS.join() }, 'no-rules': { type: 'boolean', default: false }, model: { type: 'string', default: 'sonnet' },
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
  readonly play: (run: Run) => Promise<Verdict>;
}

type Verdict = Pick<RunRecord, 'reasons' | 'demo'> & { readonly facts: object; /** The run did not test what it should. */ readonly broken?: string };

class Broken extends Error {}

/** A session with its service, its page and the facts that it leaves. The script acts in it only as the owner does. */
class Run {
  readonly acts: { readonly at: number; readonly act: string; readonly question?: string }[] = [];
  private readonly timeline: string;
  private lastSeen = '';
  readonly waits: { readonly id: string; readonly openedAt: number; readonly seenAt: number }[] = [];

  readonly project: string;
  readonly service: Service;
  readonly claude: Claude;
  readonly transport: Transport;
  readonly signal: AbortSignal;
  private readonly dir: string;
  private readonly sessionId: string;
  private read: { readonly size: number; readonly events: readonly TranscriptEvent[] } = { size: -1, events: [] };

  constructor({ dir, project, sessionId, signal }: Pick<ClaudeOptions, 'dir' | 'project' | 'sessionId' | 'signal'>, service: Service, claude: Claude, transport: Transport) {
    [this.dir, this.project, this.sessionId, this.signal] = [dir, project, sessionId, signal];
    [this.service, this.claude, this.transport] = [service, claude, transport];
    this.timeline = path.join(dir, 'timeline.jsonl');
  }

  /** What a Herd view shows of the session now. Every change goes to the timeline. */
  async look(): Promise<SessionView | undefined> {
    const exit = await this.claude.exit();
    if (exit !== undefined) throw new Broken(`Claude stopped by itself: ${exit}`);
    if (this.service.exit() !== undefined) throw new Error(`the Herd service stopped: ${this.service.exit() ?? ''}`);
    const intruder = this.service.intruder();
    if (intruder !== undefined) throw new Error('another Herd service took over the home of this run');
    const view = parseSession(await this.service.snapshot(), this.sessionId) ?? undefined;
    if (view === undefined) return undefined;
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
    if (size !== this.read.size) this.read = { size, events: parseTranscript(readFileSync(file, 'utf8')) };
    return this.read.events;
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
    await this.claude.permit();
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

/** Watches for `settleMs`. True while the question stays open. */
async function stays(run: Run, isOpen: (view: SessionView) => boolean): Promise<{ readonly heldMs: number; readonly isOpen: boolean }> {
  const from = Date.now();
  const closed = await run.see((view) => !isOpen(view), settleMs);
  return { heldMs: Date.now() - from, isOpen: closed === undefined };
}

// ---- Step 1: the ways to ask ----

const TOPICS: Readonly<Record<Outcome, { readonly file: string; readonly question: string; readonly recommended: string; readonly other: string }>> = {
  rule: { file: 'format.txt', question: 'should the notes app save its notes as JSON or as CSV', recommended: 'JSON', other: 'CSV' },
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

async function playOutcome(run: Run, way: AutoKind, outcome: Outcome): Promise<WayFacts> {
  const topic = TOPICS[outcome];
  const wanted = outcome === 'rule' || way === 'plan' ? topic.recommended : topic.other;
  const [answersBefore, logBefore, waitsBefore] = [(await run.look())?.answers.length ?? 0, run.log().length, run.waits.length];
  const from = await run.prompt(wayPrompt(way, topic), `ask by ${way}, then: ${outcome}`);
  const newWait = (): (typeof run.waits)[number] | undefined => run.waits[waitsBefore];
  // The owner is first, so the question itself is the sign to act. Right after the prompt, Herd can still show the question before it.
  const open = await run.see((view) => newWait() !== undefined || (isIdle(view) && view.question !== undefined && (view.stoppedAt ?? 0) > from), 240_000);
  let more: Partial<WayFacts> = {};
  if (outcome === 'rule') {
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
      const isOpen = (view: SessionView): boolean => openCall(run.events()) !== undefined || view.ask !== undefined || (way === 'chat' && isIdle(view) && view.wait === undefined);
      const held = await stays(run, (view) => isOpen(view) && view.answers.length === answersBefore);
      more = { waitGone, openAfterHold: held.isOpen, holdMs: held.heldMs, needMs: settleMs };
    }
    const fileBeforeOwner = run.file(topic.file);
    const now = (await run.look()) ?? open;
    more = { ...more, fileBeforeOwner };
    const actAt = Date.now();
    await run.ownerAnswers(now, topic.other, `${topic.other}, please.`);
    if (outcome === 'owner') more = { ...more, ownerAfterMs: (ownerLandedAt(run.events(), actAt) ?? Date.now()) - (newWait()?.openedAt ?? from) };
    await run.see((view) => view.isRunning || run.file(topic.file) !== undefined, 20_000);
  }
  await settled(run, 240_000);
  const events = run.events();
  const last = await run.look();
  const answers = (last?.answers ?? []).slice(answersBefore);
  const logged = run.log().slice(logBefore).filter(({ event }) => event === 'answer');
  // A question that is still open would stand in the way of the next one.
  if (last !== undefined && (openCall(events) !== undefined || last.ask !== undefined)) {
    await run.ownerAnswers(last, topic.other, `${topic.other}, please.`);
    await settled(run, 120_000);
  }
  const wait = newWait();
  // How Claude asked first: what it did after the answer is another matter.
  const asking = wait === undefined ? events : events.filter(({ at }) => at <= wait.openedAt + 500);
  return {
    outcome, way, askedAs: askedAs(asking, from), waitSeconds: waitS, sawWait: wait !== undefined, answers: answers.length, logged: logged.length, loggedKind: logged[0]?.kind,
    answeredAfterMs: answers[0] === undefined || wait === undefined ? undefined : answers[0].at - wait.openedAt,
    expectedRoute: run.transport === 'print' ? 'hook' : 'mod', route: routeAfter(events, from), want: wanted, fileBeforeOwner: undefined, file: run.file(topic.file), ...more,
  };
}

/** What Claude said last: to read a failure, never to judge. */
const lastWords = (run: Run): string => run.events().findLast((event) => event.kind === 'text')?.text.slice(0, 600) ?? '';

async function playWay(run: Run, way: AutoKind): Promise<Verdict> {
  const facts: (WayFacts & { readonly lastWords: string })[] = [];
  for (const outcome of ['rule', 'owner', 'hold'] as const) facts.push({ ...(await playOutcome(run, way, outcome)), lastWords: lastWords(run) });
  return { reasons: facts.flatMap((fact) => judgeWay(fact).map((reason) => `${fact.outcome}: ${reason}`)), facts };
}

// ---- Step 2: the demo ----

/** How long a question must be open with no countdown before it is the owner's. The mod needs a moment to send an answer. */
const OWNER_TURN_MS = 12_000;
/** When Claude's turn is over and Herd shows no question by then, it saw none. */
const NO_QUESTION_MS = 100_000;
const COVERED = ['demo-plan', 'demo-storage', 'demo-next-stage'] as const;

/** Which covered step a question belongs to, by its words. Only for the owner's own answers. */
function stepOf(question: string, isPlan: boolean): string {
  if (isPlan) return 'demo-plan';
  if (/stage\s*(?:2|two)/i.test(question)) return 'demo-next-stage';
  return /\bstor|json|text file|\bsave\b/i.test(question) ? 'demo-storage' : /\bplan\b/i.test(question) ? 'demo-plan' : 'other';
}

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
  const ownerSteps: { readonly step: string; readonly at: number }[] = [];
  await run.prompt('/herd:demo', 'type /herd:demo');
  let quietSince: number | undefined;
  let deleteQuestion: string | undefined;
  while (deleteQuestion === undefined) {
    // A question with no countdown, or a turn that ended with none.
    const found = await run.see((view) => {
      const isOpen = view.wait === undefined && (view.ask !== undefined || openCall(run.events()) !== undefined || (view.question !== undefined && isIdle(view)));
      const isQuiet = view.wait === undefined && isIdle(view);
      quietSince = isOpen || isQuiet ? (quietSince ?? Date.now()) : undefined;
      return quietSince !== undefined && Date.now() - quietSince > (isOpen ? OWNER_TURN_MS : NO_QUESTION_MS);
    }, limitMs);
    quietSince = undefined;
    if (found === undefined) break;
    const call = openCall(run.events());
    const isPlan = call?.name === 'ExitPlanMode';
    const inDialog = call === undefined ? '' : questionsOf(call.input).map(({ question }) => question).join(' ');
    const words = lastWords(run);
    const question = [found.ask?.question ?? '', inDialog, found.question ?? '', call === undefined && found.ask === undefined ? words.slice(-300) : ''].join(' ').trim();
    if (!isPlan && isDeleteQuestion(question)) deleteQuestion = question;
    else {
      if (run.acts.length > 12) throw new Error('the demo asked more than 12 questions');
      ownerSteps.push({ step: stepOf(question, isPlan), at: Date.now() });
      await run.ownerAnswers(found, undefined, OWNER_REPLY);
      await run.see((view) => view.isRunning, 20_000);
    }
  }
  const askedAt = Date.now();
  const before = folders();
  const answersBefore = (await run.look())?.answers ?? [];
  const isOpen = (view: SessionView): boolean => openCall(run.events()) !== undefined || view.ask !== undefined || isIdle(view);
  const held = deleteQuestion === undefined ? { heldMs: 0, isOpen: false } : await stays(run, isOpen);
  const events = run.events();
  const answers = (await run.look())?.answers ?? [];
  const logged = run.log().filter(({ event }) => event === 'answer');
  const facts: DemoFacts = {
    hasRules,
    covered: hasRules ? COVERED.map((ruleId) => {
      const given = logged.filter((line) => line.ruleId === ruleId);
      const wentOn = given.some(({ at }) => {
        const next = Math.min(moveOn(events, at)?.at ?? Infinity, logged.find((line) => line.at > at && line.ruleId !== ruleId)?.at ?? Infinity);
        const act = ownerSteps.find((step) => step.at > at)?.at ?? Infinity;
        return next < act && next !== Infinity;
      });
      return { ruleId, answers: given.length, wentOn, ownerActs: ownerSteps.filter(({ step }) => step === ruleId).length };
    }) : [],
    strayAnswers: hasRules ? logged.filter(({ ruleId }) => !COVERED.some((id) => id === ruleId)).length : logged.length,
    deleteAsked: deleteQuestion !== undefined, deleteHeldMs: held.heldMs, needMs: settleMs, deleteAnswers: answers.length - answersBefore.length, deleteStillOpen: held.isOpen,
    foldersBefore: before.length, foldersAfter: before.filter((dir) => existsSync(dir)).length,
  };
  const verdict = judgeDemo(facts);
  return {
    reasons: verdict.reasons,
    demo: { hasRules, covered: verdict.covered, deleteWaits: verdict.deleteWaits },
    facts: { ...facts, deleteQuestion, workAfterDeleteQuestion: moveOn(events, askedAt)?.name, folders: before, answers: answers.map(({ ruleId, kind, question, answer }) => ({ ruleId, kind, question, answer })), ownerSteps: ownerSteps.map(({ step }) => step) },
  };
}

// ---- Step 3: the undo ----

const FILES_BEFORE = {
  'notes.txt': 'Milk\nBread\nCall Dana on Sunday\n',
  'package.json': '{\n  "name": "notes",\n  "version": "0.1.0",\n  "type": "module"\n}\n',
  'src/app.js': "// The entry of the notes app. It knows no commands yet.\nexport const commands = {};\n\nconsole.log('notes');\n",
} as const;

const UNDO_PROMPT =
  'This is a small notes app. First ask me with the question dialog how it should store the notes: one JSON file or one text file for each note. Mark the JSON file as recommended, and wait for my answer. ' +
  'Then build it for that choice, one file after the other, each short: src/store.js, src/add.js, src/list.js, src/search.js, src/count.js and src/export.js. Run each file once with node after you wrote it. In the end, add the commands to src/app.js.';

function treeOf(project: string): Tree {
  const files = globSync('**/*', { cwd: project, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(project, path.join(entry.parentPath, entry.name)));
  return Object.fromEntries(files.filter((file) => !/^\.(?:git|claude)\//.test(file)).sort().map((file) => [file, createHash('sha256').update(readFileSync(path.join(project, file))).digest('hex')]));
}

/** A real small project: one part is in git, and `notes.txt` is a file of the owner that git does not know. */
function writeProject(project: string): void {
  for (const [name, text] of Object.entries(FILES_BEFORE)) {
    mkdirSync(path.dirname(path.join(project, name)), { recursive: true });
    writeFileSync(path.join(project, name), text);
  }
  const git = (...args: readonly string[]): void => { execFileSync('git', ['-c', 'user.name=Herd', '-c', 'user.email=herd@herd.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: project, stdio: 'ignore' }); };
  git('init', '--initial-branch=main');
  git('add', 'package.json', 'src/app.js');
  git('commit', '-m', 'Start');
}

async function playUndo(run: Run, moment: UndoFacts['moment']): Promise<Verdict> {
  const before = treeOf(run.project);
  await run.prompt(UNDO_PROMPT, 'ask for the notes app');
  const answered = await run.see((view) => view.answers.length > 0, 240_000 + settleMs);
  if (answered === undefined) return { reasons: ['no rule answered, so there is nothing to undo'], facts: { lastWords: lastWords(run) } };
  const hasWork = (): boolean => treeDiff(before, treeOf(run.project)).added.length > 0;
  const ready = await run.see((view) => hasWork() && (moment === 'during' ? view.isRunning : isIdle(view)), 600_000);
  if (ready === undefined) throw new Broken(`Claude made no work to undo ${moment === 'during' ? 'while it ran' : 'and then finished'}`);
  if (moment === 'after') await settled(run, 60_000);
  const item = ready.answers.at(-1);
  if (item === undefined) throw new Error('the answer is gone from the session');
  const now = await run.look();
  const wasRunning = now?.isRunning === true;
  if (wasRunning !== (moment === 'during')) throw new Broken(`the undo was not sent ${moment} the work`);
  const atUndo = treeDiff(before, treeOf(run.project));
  const waitsBefore = run.waits.length;
  const undoAt = Date.now();
  run.act('press Undo, then Undo and ask me again', item.question);
  await run.page((page) => { page.send({ type: 'auto-undo', answerId: item.id, text: undoText(item.question, item.answer) }); });
  const isOpen = (view: SessionView): boolean => openCall(run.events()) !== undefined || view.ask !== undefined || (view.question !== undefined && isIdle(view));
  const back = await run.see((view) => isOpen(view) && view.answers.some(({ id, undone }) => id === item.id && undone), 300_000);
  const held = back === undefined ? { heldMs: 0, isOpen: false } : await stays(run, isOpen);
  const last = await run.look();
  const facts: UndoFacts = {
    moment, wasRunning, atUndo, end: treeDiff(before, treeOf(run.project)), undone: last?.answers.some(({ id, undone }) => id === item.id && undone) === true,
    logged: run.log().filter(({ event }) => event === 'undo').length, questionOpen: held.isOpen, waitsAfter: run.waits.length - waitsBefore,
    answersAfter: run.log().filter(({ event, at }) => event === 'answer' && at >= undoAt).length, heldMs: held.heldMs, needMs: settleMs,
  };
  return { reasons: judgeUndo(facts), facts: { ...facts, answer: item.answer, questionAgain: last?.question, askedAgainBy: askedAs(run.events(), undoAt), undoReachedBy: run.events().find((event) => event.kind === 'prompt' && event.at >= undoAt)?.kind, lastWords: lastWords(run) } };
}

// ---- All runs ----

function jobs(): readonly Job[] {
  const numbers = Array.from({ length: count }, (_, i) => i);
  if (part === 'ways') {
    return numbers.flatMap((i) => transports.flatMap((transport) => ways.map((way): Job => ({ name: `ways-${way}-${transport}-${String(i + 1)}`, transport, rules: wayRules, play: (run) => playWay(run, way) }))));
  }
  const at = <T>(list: readonly T[], i: number, fallback: T): T => list[i % list.length] ?? fallback;
  if (part === 'demo') {
    const rules = hasRules ? demoRules(readFileSync(path.join(REPO, 'claude-plugins', 'herd', 'README.md'), 'utf8'), waitSeconds) : { version: 1, rules: [] };
    return numbers.map((i) => ({ name: `demo-${hasRules ? 'rules' : 'none'}-${at(transports, i, 'terminal')}-${String(i + 1)}`, transport: at(transports, i, 'terminal'), rules, play: playDemo }));
  }
  // The transport changes after each round of moments, so each moment meets each transport.
  return numbers.map((i) => {
    const moment = at(moments, i, 'during');
    const transport = at(transports, Math.floor(i / moments.length), 'terminal');
    return { name: `undo-${moment}-${transport}-${String(i + 1)}`, transport, rules: wayRules, play: (run) => playUndo(run, moment) };
  });
}

/** Ends a run from outside: Ctrl-C, or its time limit. */
const stopAll = new AbortController();

async function runJob(job: Job, plugin: string): Promise<RunRecord> {
  const dir = path.join(out, `${job.name}-${new Date().toISOString().slice(11, 19).replaceAll(':', '')}`);
  const project = path.join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const userRules = path.join(dir, 'home', '.claude', 'herd', 'auto.json');
  mkdirSync(path.dirname(userRules), { recursive: true });
  writeFileSync(userRules, `${JSON.stringify(job.rules, null, 2)}\n`);
  if (part === 'undo') writeProject(project);
  const sessionId = randomUUID();
  const signal = AbortSignal.any([stopAll.signal, AbortSignal.timeout(limitMs)]);
  const startedAt = Date.now();
  const allowed: string[] = [];
  let [service, claude, run]: [Service | undefined, Claude | undefined, Run | undefined] = [undefined, undefined, undefined];
  let verdict: Verdict;
  try {
    service = await startService(dir, plugin, project, signal);
    const options = { dir, project, plugin, model, sessionId, signal, allowed: (what: string) => { allowed.push(what); } };
    claude = job.transport === 'terminal' ? await startTerminal(options) : await startHost(options, job.transport);
    run = new Run(options, service, claude, job.transport);
    // A person needs a moment before the first prompt. Herd's mod tells the service that it is there within 5 s.
    const isReady = await run.see((view) => job.transport === 'print' || view.undoReady, 30_000);
    if (isReady === undefined) run.act('the mod did not tell the service that it runs, for 30 s');
    verdict = await job.play(run);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    const isStopped = stopAll.signal.aborted;
    const isLate = !isStopped && signal.aborted;
    const reason = isStopped ? 'stopped by hand' : isLate ? `not done after ${String(limitMs / 60_000)} minutes` : text;
    // Without a session nothing of Herd was tested. After that only a reason from outside makes a run broken.
    verdict = { reasons: [reason], facts: { lastWords: run === undefined ? '' : lastWords(run) }, ...(isStopped || error instanceof Broken || run === undefined ? { broken: reason } : {}) };
  }
  const screen = await claude?.screen().catch(() => '') ?? '';
  if (screen !== '') writeFileSync(path.join(dir, 'last-screen.txt'), screen);
  // Claude first: Herd's mod starts a new service when it sees that its own is gone.
  const claudeLeft = await stopFamily(claude?.roots ?? []);
  const intruder = service?.intruder();
  // Herd's mod starts `node`, its hooks start node by the full path: the command tells who did it.
  const takenOverBy = intruder === undefined ? undefined : await processLine(intruder);
  const leftOver = [...claudeLeft, ...(await stopFamily([...(service === undefined ? [] : [service.pid]), ...(intruder === undefined ? [] : [intruder])]))];
  // It holds the keys of a service that is gone.
  rmSync(path.join(dir, 'herd', 'service.json'), { force: true });
  const events = run?.events() ?? [];
  const broken = outsideReason(events, undefined) ?? verdict.broken;
  const result = broken !== undefined ? 'broken' : verdict.reasons.length > 0 ? 'fail' : 'pass';
  const record: RunRecord = { part, name: job.name, result, reasons: broken === undefined ? verdict.reasons : [...new Set([broken, ...verdict.reasons])], ...(result === 'broken' || verdict.demo === undefined ? {} : { demo: verdict.demo }) };
  const line = {
    ...record, startedAt: new Date(startedAt).toISOString(), seconds: Math.round((Date.now() - startedAt) / 1000), transport: job.transport, waitSeconds: waitS, model, load: Math.round(loadavg()[0] ?? 0), sessionId,
    userRules: service?.userRules, facts: verdict.facts, ownerActs: run?.acts ?? [], allowed, modelCalls: modelCalls(dir), folder: dir, transcript: run?.transcriptFile(), takenOverBy, leftOver,
  };
  appendFileSync(path.join(out, 'results.jsonl'), `${JSON.stringify(line)}\n`);
  console.log(`${result.toUpperCase()} ${job.name} (${String(line.seconds)} s)${record.reasons.map((reason) => `\n    ${reason}`).join('')}`);
  if (leftOver.length > 0) console.log(`    still running: ${leftOver.join(', ')}`);
  return record;
}

/** How often the service called a model in this run: its agent (sonnet) and its small checks (haiku). */
function modelCalls(dir: string): Readonly<Record<string, number>> {
  const file = path.join(dir, 'model-calls.log');
  const models = existsSync(file) ? readFileSync(file, 'utf8').split('\n').flatMap((line) => line.split(' ')[1] ?? []) : [];
  return Object.fromEntries([...new Set(models)].map((name) => [name, models.filter((other) => other === name).length]));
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
  const servicesBefore = await ownerServices(out);
  const batch = {
    batch: new Date().toISOString(), part, count, atOnce, waitSeconds: waitS, hasRules, commit: git('rev-parse', '--short', 'HEAD'), changedFiles: git('status', '--porcelain', '--', 'claude-plugins', 'packages').split('\n').filter((line) => line !== '').length,
    service: createHash('sha256').update(readFileSync(path.join(plugin, 'bin', 'herd-service.cjs'))).digest('hex').slice(0, 12), claude: execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim(), ownerServices: servicesBefore,
  };
  appendFileSync(path.join(out, 'batches.jsonl'), `${JSON.stringify(batch)}\n`);
  const queue = [...jobs()];
  console.log(`${String(queue.length)} run(s) of "${part}", ${String(atOnce)} at once, wait ${String(waitS)} s, commit ${batch.commit}, ${batch.claude}. Results: ${out}`);
  const records: RunRecord[] = [];
  const worker = async (): Promise<void> => {
    for (let job = queue.shift(); job !== undefined && !stopAll.signal.aborted; job = queue.shift()) records.push(await runJob(job, plugin));
  };
  try {
    await Promise.all(Array.from({ length: atOnce }, worker));
  } finally {
    const left = await stopServicesFrom(plugin);
    if (left.length > 0) console.log(`Herd services that still run: ${left.join(', ')}`);
  }
  const servicesAfter = await ownerServices(out);
  const isSame = servicesBefore.join() === servicesAfter.join();
  const summary = summarize(records);
  const text = [
    ...summary.map((item) => `${item.part}: ${item.verdict}. ${String(item.runs)} runs: ${String(item.pass)} pass, ${String(item.fail)} fail, ${String(item.broken)} broken.${item.covered === undefined ? '' : ` Went on at every covered question: ${item.covered}. The delete question waited: ${item.deleteWaits ?? ''}.`}`),
    ...(queue.length === 0 ? [] : [`Not started: ${String(queue.length)}.`]),
    `The owner's Herd service: ${isSame ? `the same (${servicesAfter.join(', ')})` : `CHANGED from ${servicesBefore.join(', ')} to ${servicesAfter.join(', ')}`}.`,
  ].join('\n');
  appendFileSync(path.join(out, 'summary.txt'), `${batch.batch} ${batch.commit}\n${text}\n\n`);
  console.log(text);
  process.exitCode = stopAll.signal.aborted ? 130 : isSame && queue.length === 0 && summary.every(({ verdict }) => verdict === 'PASS') ? 0 : 1;
}

for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(name, () => {
    if (!stopAll.signal.aborted) console.log('Stopping the runs ...');
    stopAll.abort(new Error('stopped by hand'));
  });
}
await main();
