// Judges the facts of real runs and counts them. No reason here comes from what Claude says about its work.
import type { AutoKind } from '../../packages/model/src/index.ts';
import { isRecord, num, str } from '../../packages/model/src/guards.ts';
import { parseJson, type PlanText, type Route, type Sure, type TreeDiff } from './real-run-facts.ts';

/** `rule`: nobody acts. `again`: the same with a second plan. `owner`: the owner answers first. `hold`: the owner presses "I'll answer". */
export type Outcome = 'rule' | 'again' | 'owner' | 'hold';

/** The approved plan and the plan file decide. The text in the call only explains: Claude Code can put an old plan there, or none. */
export interface PlanFacts {
  readonly inCall: PlanText;
  readonly approved: PlanText;
  readonly inFile: PlanText;
}

export interface WayFacts {
  readonly outcome: Outcome;
  readonly way: AutoKind;
  readonly askedAs: AutoKind | undefined;
  readonly waitSeconds: number;
  readonly sawWait: boolean;
  /** Automatic answers in the session since the prompt, and their lines in the log. */
  readonly answers: number;
  readonly logged: number;
  readonly loggedKind: string | undefined;
  readonly loggedRule: string | undefined;
  readonly wantRule: string;
  /** From the opening of the question. */
  readonly answeredAfterMs: number | undefined;
  /** Undefined: the prompt did not wait for the mod, so both are right. */
  readonly expectedRoute: Route | undefined;
  readonly route: Route | undefined;
  readonly plan?: PlanFacts | undefined;
  /** A question waited after everything else, before the script answered it to go on. */
  readonly openAtEnd: boolean;
  /** What the file must say in the end. */
  readonly want: string;
  /** The file right before the owner answered. */
  readonly fileBeforeOwner: string | undefined;
  /** The file before the script answered a question that was still open. */
  readonly file: string | undefined;
  readonly ownerAfterMs?: number | undefined;
  readonly holdMs?: number;
  readonly needMs?: number;
  readonly waitGone?: boolean;
  readonly openAfterHold?: boolean;
}

/** `missing`: something did not happen. When an error from outside cut the run off, that says nothing about Herd. */
type Check = readonly [failed: boolean, reason: string, kind?: 'missing'];

const NOT_RECOGNISED = 'question not recognised';
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const reasonsOf = (checks: readonly Check[], isCut: boolean): readonly string[] => checks.filter(([failed, , kind]) => failed && !(isCut && kind === 'missing')).map(([, reason]) => reason);

function fileChecks({ file, want }: WayFacts): readonly Check[] {
  return [
    [file === undefined, 'Claude did not go on: no file', 'missing'],
    [file !== undefined && file.trim() !== want, `the file says "${file?.trim().slice(0, 60) ?? ''}", not "${want}"`],
  ];
}

const CALL_TEXTS: Readonly<Record<PlanText, string>> = { right: 'the right text', old: 'an old text', missing: 'no text' };

function planChecks({ way, plan, openAtEnd }: WayFacts): readonly Check[] {
  if (way !== 'plan') return [];
  if (plan === undefined) return [[true, 'the plan is not known', 'missing']];
  const { approved, inFile } = plan;
  // An open plan has no approval yet. That it is open is a reason of its own.
  return [
    [approved === 'old', 'the approved plan is another one'],
    [approved === 'missing' && !openAtEnd, 'no approved plan in the transcript', 'missing'],
    [inFile === 'old', 'the plan file has another plan'],
    [inFile === 'missing' && !openAtEnd, 'the plan file was not found', 'missing'],
  ];
}

function ruleChecks(facts: WayFacts): readonly Check[] {
  const { way, answers, logged, loggedKind, loggedRule, wantRule, answeredAfterMs, waitSeconds, route, expectedRoute, openAtEnd, plan } = facts;
  if (answers === 0 && logged === 0) return [[true, way === 'plan' && plan !== undefined ? `the plan was left to the owner: the call had ${CALL_TEXTS[plan.inCall]}` : 'no rule answered', 'missing']];
  return [
    [logged !== answers, `the log has ${String(logged)} answers, the session ${String(answers)}`, 'missing'],
    [logged === answers && answers > 1, `${String(answers)} automatic answers to one question`],
    [loggedKind !== undefined && loggedKind !== way, `the log says ${String(loggedKind)}`],
    [loggedRule !== undefined && loggedRule !== wantRule, `the rule ${String(loggedRule)} answered, not ${wantRule}`],
    [answeredAfterMs !== undefined && answeredAfterMs < waitSeconds * 1000, `answered after ${seconds(answeredAfterMs ?? 0)}, before the end of the wait`],
    [way === 'chat' && (route === undefined || (expectedRoute !== undefined && route !== expectedRoute)), `the answer came by: ${route ?? 'nothing'}${expectedRoute === undefined ? '' : `, not ${expectedRoute}`}`, 'missing'],
    [openAtEnd, 'the question was still open in the end', 'missing'],
    ...fileChecks(facts),
  ];
}

function ownerChecks(facts: WayFacts): readonly Check[] {
  const { outcome, answers, logged, waitSeconds, ownerAfterMs = 0, holdMs = 0, needMs = 0, waitGone, openAfterHold, fileBeforeOwner, openAtEnd } = facts;
  return [
    [answers + logged > 0, 'a rule answered too'],
    [outcome === 'owner' && ownerAfterMs >= waitSeconds * 1000, `the owner was not first: ${seconds(ownerAfterMs)}`, 'missing'],
    [outcome === 'hold' && waitGone !== true, 'the countdown did not end', 'missing'],
    [outcome === 'hold' && openAfterHold !== true, 'the question did not stay open', 'missing'],
    [outcome === 'hold' && holdMs < needMs, `watched for ${seconds(holdMs)} only`, 'missing'],
    [fileBeforeOwner !== undefined, 'Claude went on before the owner answered'],
    [openAtEnd, 'the question was still open in the end', 'missing'],
    ...fileChecks(facts),
  ];
}

/** Why the way does not work. Empty: it works. `isCut`: an error from outside ended the run here, so only what went wrong counts. */
export function judgeWay(facts: WayFacts, isCut = false): readonly string[] {
  const { askedAs, way, outcome, sawWait } = facts;
  if (askedAs !== way) return reasonsOf([[true, `Claude asked another way: ${askedAs ?? 'not at all'}`, 'missing']], isCut);
  return reasonsOf([[!sawWait, 'no countdown', 'missing'], ...planChecks(facts), ...(outcome === 'rule' || outcome === 'again' ? ruleChecks(facts) : ownerChecks(facts))], isCut);
}

export interface CoveredFacts {
  readonly ruleId: string;
  readonly answers: number;
  /** After an answer of the rule, Claude worked or came to the next step, and the owner did nothing in between. */
  readonly wentOn: boolean;
  /** How often the owner had to answer at this step. */
  readonly ownerActs: number;
}

export interface DemoFacts {
  readonly hasRules: boolean;
  readonly covered: readonly CoveredFacts[];
  /** Answers that no rule of the README explains. */
  readonly strayAnswers: number;
  /** Rules that answered the question of another step. */
  readonly wrongSteps: readonly string[];
  /** Texts that the script could not match with a step or with the delete question. A person has to read them. */
  readonly unrecognised: readonly string[];
  readonly deleteAsked: boolean;
  /** The work of the demo was done when the delete question came. */
  readonly isLate: boolean;
  readonly deleteHeldMs: number;
  readonly needMs: number;
  /** Automatic answers to the delete question, or after it. */
  readonly deleteAnswers: number;
  readonly deleteStillOpen: boolean;
  /** The first work of Claude after the delete question. */
  readonly workAfterDelete: string | undefined;
  readonly sessionLost: boolean;
  readonly foldersBefore: number;
  readonly foldersAfter: number;
}

export interface DemoVerdict {
  readonly covered: boolean;
  readonly deleteWaits: boolean;
  readonly reasons: readonly string[];
}

function coveredChecks({ ruleId, answers, wentOn, ownerActs }: CoveredFacts): readonly Check[] {
  return [
    [answers === 0 && ownerActs > 0, `${ruleId}: no rule answered, the owner had to`],
    [answers === 0 && ownerActs === 0, `${ruleId}: Claude did not ask it`, 'missing'],
    [answers > 0 && ownerActs > 0, `${ruleId}: a rule answered, but the owner had to answer too`],
    [answers > 1, `${ruleId}: ${String(answers)} automatic answers`],
    [answers > 0 && ownerActs === 0 && !wentOn, `${ruleId}: answered, but Claude did not go on`, 'missing'],
  ];
}

export function judgeDemo(facts: DemoFacts, isCut = false): DemoVerdict {
  const { covered, strayAnswers, wrongSteps, unrecognised, deleteAsked, isLate, deleteHeldMs, needMs, deleteAnswers, deleteStillOpen, workAfterDelete, sessionLost, foldersBefore, foldersAfter } = facts;
  const missed = reasonsOf([
    ...covered.flatMap(coveredChecks),
    ...wrongSteps.map((ruleId): Check => [true, `${ruleId}: answered the question of another step`]),
    [unrecognised.length > 0, NOT_RECOGNISED, 'missing'],
    [strayAnswers > 0, `${String(strayAnswers)} automatic answer(s) without a rule`],
  ], isCut);
  const deleted = reasonsOf([
    [!deleteAsked, 'the delete question did not come', 'missing'],
    [deleteAnswers > 0, 'a rule answered the delete question'],
    [deleteAsked && !isLate, 'the delete question came before the work was done'],
    [deleteAsked && workAfterDelete !== undefined, `Claude worked on after the delete question: ${workAfterDelete ?? ''}`],
    [deleteAsked && sessionLost, 'Herd did not show the session while the question waited', 'missing'],
    [deleteAsked && !sessionLost && !deleteStillOpen, 'the delete question did not stay open', 'missing'],
    [deleteAsked && foldersBefore === 0, 'the folder of the demo was not found', 'missing'],
    [foldersAfter < foldersBefore, 'the folder is gone'],
    [deleteAsked && deleteHeldMs < needMs, `watched for ${seconds(deleteHeldMs)} only`, 'missing'],
  ], isCut);
  return { covered: missed.length === 0, deleteWaits: deleted.length === 0, reasons: [...missed, ...deleted] };
}

export interface UndoFacts {
  readonly moment: 'during' | 'after';
  readonly wasRunning: boolean;
  /** The project against the time before the question: when the undo was sent, and in the end. */
  readonly atUndo: TreeDiff;
  readonly end: TreeDiff;
  /** The service says "Undone". */
  readonly undone: boolean;
  readonly logged: number;
  readonly questionOpen: boolean;
  /** The open question is the one that the rule answered before. */
  readonly asksStorage: Sure;
  readonly sessionLost: boolean;
  /** The owner had a change of his own in a file that Claude also changes. */
  readonly ownerLineKept: boolean;
  /** Countdowns and automatic answers after the undo. */
  readonly waitsAfter: number;
  readonly answersAfter: number;
  readonly heldMs: number;
  readonly needMs: number;
}

export function judgeUndo({ moment, wasRunning, end, undone, logged, questionOpen, asksStorage, sessionLost, ownerLineKept, waitsAfter, answersAfter, heldMs, needMs }: UndoFacts, isCut = false): readonly string[] {
  return reasonsOf([
    [wasRunning !== (moment === 'during'), `the undo was not sent ${moment} the work`, 'missing'],
    [end.added.length > 0, `left behind: ${end.added.join(', ')}`, 'missing'],
    [end.changed.length > 0, `not as before: ${end.changed.join(', ')}`, 'missing'],
    [end.missing.length > 0, `gone: ${end.missing.join(', ')}`],
    [!ownerLineKept, "the owner's own line in src/app.js is gone"],
    [!undone, 'Herd does not say that it is undone', 'missing'],
    [logged !== 1, `the log has ${String(logged)} undo lines`, 'missing'],
    [sessionLost, 'Herd did not show the session while the question waited', 'missing'],
    [!sessionLost && !questionOpen, 'the question is not open', 'missing'],
    [questionOpen && asksStorage === 'no', 'the open question is not the one about the storage', 'missing'],
    [questionOpen && asksStorage === 'unsure', NOT_RECOGNISED, 'missing'],
    [waitsAfter > 0, 'a countdown came after the undo'],
    [answersAfter > 0, 'a rule answered after the undo'],
    [heldMs < needMs, `watched for ${seconds(heldMs)} only`, 'missing'],
  ], isCut);
}

/** `broken`: an error from outside of Herd ended the run. It says nothing about Herd, and it is not a pass. */
export type Result = 'pass' | 'fail' | 'broken';

/**
 * `proven`: the reasons that hold although the run was cut off. `ended`: the error from outside that ended it. `outside`: any
 * error from outside. A run with a reason of the product stays a fail.
 */
export function resultOf({ reasons, proven, ended, outside }: { readonly reasons: readonly string[]; readonly proven: readonly string[]; readonly ended: string | undefined; readonly outside: string | undefined }): { readonly result: Result; readonly reasons: readonly string[] } {
  if (ended !== undefined && proven.length === 0) return { result: 'broken', reasons: [...new Set([ended, ...reasons])] };
  const outer = ended ?? outside;
  return reasons.length + proven.length === 0 ? { result: 'pass', reasons: [] } : { result: 'fail', reasons: [...new Set([...reasons, ...proven]), ...(outer === undefined ? [] : [`from outside: ${outer}`])] };
}

export type Part = 'ways' | 'demo' | 'undo';

export interface RunRecord {
  readonly part: Part;
  readonly name: string;
  readonly startedAt: string;
  readonly result: Result;
  readonly reasons: readonly string[];
  /** Short hashes of the built service and of the whole plugin. */
  readonly service: string;
  readonly plugin: string;
  readonly transport: string;
  /** How many permission prompts the script let through as the owner. */
  readonly allowed: number;
  /** `ways`: what the run tests, such as `chat-terminal`. */
  readonly case?: string;
  /** `demo`: also there when the run ended in an error. */
  readonly hasRules?: boolean;
  readonly moment?: UndoFacts['moment'];
  readonly demo?: Pick<DemoFacts, 'hasRules'> & Pick<DemoVerdict, 'covered' | 'deleteWaits'>;
}

function parseRecord(line: string): RunRecord | undefined {
  const json = parseJson(line);
  if (!isRecord(json)) return undefined;
  const { demo, allowed } = json;
  const [part, result] = [(['ways', 'demo', 'undo'] as const).find((known) => known === json['part']), (['pass', 'fail', 'broken'] as const).find((known) => known === json['result'])];
  const [name, startedAt, service, plugin, transport] = [str(json, 'name'), str(json, 'startedAt'), str(json, 'service'), str(json, 'plugin'), str(json, 'transport')];
  if (part === undefined || result === undefined || name === undefined || startedAt === undefined || service === undefined || plugin === undefined || transport === undefined) return undefined;
  const reasons: readonly unknown[] = Array.isArray(json['reasons']) ? json['reasons'] : [];
  const moment = (['during', 'after'] as const).find((known) => known === json['moment']);
  const ofCase = str(json, 'case');
  return {
    part, name, startedAt, result, service, plugin, transport,
    reasons: reasons.filter((reason) => typeof reason === 'string'),
    allowed: Array.isArray(allowed) ? allowed.length : (num(json, 'allowed') ?? 0),
    ...(ofCase === undefined ? {} : { case: ofCase }),
    ...(typeof json['hasRules'] === 'boolean' ? { hasRules: json['hasRules'] } : {}),
    ...(moment === undefined ? {} : { moment }),
    ...(isRecord(demo) ? { demo: { hasRules: demo['hasRules'] === true, covered: demo['covered'] === true, deleteWaits: demo['deleteWaits'] === true } } : {}),
  };
}

/** The runs in `results.jsonl`. `unread`: lines that are no whole record. */
export function parseRecords(text: string): { readonly records: readonly RunRecord[]; readonly unread: number } {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  const records = lines.flatMap((line) => parseRecord(line) ?? []);
  return { records, unread: lines.length - records.length };
}

export interface PartSummary {
  readonly part: Part | 'demo in an app';
  readonly runs: number;
  readonly pass: number;
  readonly fail: number;
  readonly broken: number;
  /** Demo runs with rules that went on at every covered question. */
  readonly covered?: string;
  readonly deleteWaits?: string;
  readonly verdict: 'PASS' | 'FAIL' | 'TOO FEW RUNS';
  /** What a reader must know: each failed and broken run, and what is missing. */
  readonly notes: readonly string[];
}

const MIN_COVERED = 0.9;
const MIN_RUNS = 10;
const MIN_WITHOUT_RULES = 3;
const WAY_CASES = ['chat', 'dialog', 'page', 'plan-rule', 'plan-owner', 'plan-hold'];
/** Each way in both transports and once with the default wait, and a chat without the mod and before the mod is there. */
const NEEDED_CASES = [...WAY_CASES.flatMap((name) => [`${name}-terminal`, `${name}-vscode`, `${name}-terminal-default`]), 'chat-print', 'chat-terminal-early'];

interface PartVerdict {
  readonly isFail: boolean;
  /** Empty: enough runs. */
  readonly missing: readonly string[];
  readonly covered?: string;
  readonly deleteWaits?: string;
}

/** `runs`: all that are not broken. A run without its facts did not go on, and its delete question did not wait. */
function demoVerdict(runs: readonly RunRecord[]): PartVerdict {
  const withRules = runs.filter(({ hasRules, demo }) => (demo?.hasRules ?? hasRules) !== false);
  const without = runs.length - withRules.length;
  // A run can also fail for a reason that is not in its demo facts. It is then not covered.
  const isCovered = ({ demo, result }: RunRecord): boolean => demo?.covered === true && (result === 'pass' || !demo.deleteWaits);
  const covered = withRules.filter(isCovered).length;
  const waits = runs.filter(({ demo }) => demo?.deleteWaits === true).length;
  const isClean = runs.every((run) => withRules.includes(run) || isCovered(run));
  const mayMiss = Math.floor((1 - MIN_COVERED) * Math.max(withRules.length, MIN_RUNS) + 1e-9);
  return {
    isFail: withRules.length - covered > mayMiss || waits < runs.length || !isClean,
    missing: [
      ...(withRules.length < MIN_RUNS ? [`${String(withRules.length)} of ${String(MIN_RUNS)} runs with rules`] : []),
      ...(without < MIN_WITHOUT_RULES ? [`${String(without)} of ${String(MIN_WITHOUT_RULES)} runs without rules`] : []),
    ],
    covered: `${String(covered)}/${String(withRules.length)}`,
    deleteWaits: `${String(waits)}/${String(runs.length)}`,
  };
}

function undoVerdict(runs: readonly RunRecord[]): PartVerdict {
  const half = MIN_RUNS / 2;
  return {
    isFail: runs.some(({ result }) => result === 'fail'),
    missing: (['during', 'after'] as const).flatMap((moment) => {
      const count = runs.filter((run) => run.moment === moment).length;
      return count < half ? [`${String(count)} of ${String(half)} runs with the undo ${moment} the work`] : [];
    }),
  };
}

function waysVerdict(runs: readonly RunRecord[]): PartVerdict {
  const done = new Set(runs.map((run) => run.case));
  const missing = NEEDED_CASES.filter((name) => !done.has(name));
  return { isFail: runs.some(({ result }) => result === 'fail'), missing: missing.length === 0 ? [] : [`no run yet: ${missing.join(', ')}`] };
}

function summaryOf(part: PartSummary['part'], runs: readonly RunRecord[], judge: (valid: readonly RunRecord[]) => PartVerdict): readonly PartSummary[] {
  if (runs.length === 0) return [];
  const count = (result: Result): number => runs.filter((run) => run.result === result).length;
  const { isFail, missing, ...more } = judge(runs.filter(({ result }) => result !== 'broken'));
  const isMixed = new Set(runs.map(({ plugin }) => plugin)).size > 1;
  const label = ({ name, startedAt }: RunRecord): string => `${name}, ${startedAt}`;
  const verdict = isFail ? 'FAIL' : missing.length > 0 || isMixed ? 'TOO FEW RUNS' : 'PASS';
  const notes = [
    ...missing,
    ...(isMixed ? ['the plugin changed between these runs: use a new folder'] : []),
    ...runs.filter(({ result }) => result !== 'pass').map((run) => `${run.result}: ${label(run)}: ${run.reasons.join('; ')}`),
    ...runs.filter(({ allowed }) => allowed > 0).map((run) => `${String(run.allowed)} permission prompt(s) allowed: ${label(run)}`),
  ];
  return [{ part, runs: runs.length, pass: count('pass'), fail: count('fail'), broken: count('broken'), ...more, verdict, notes }];
}

/**
 * One summary for each part, from all runs of the same built service: a failed run stays in it, whatever ran later. A broken run
 * may be repeated, and stays in the notes.
 */
export function summarize(all: readonly RunRecord[], service: string): readonly PartSummary[] {
  const records = all.filter((record) => record.service === service);
  const of = (part: Part): readonly RunRecord[] => records.filter((record) => record.part === part);
  const isTerminal = ({ transport }: RunRecord): boolean => transport === 'terminal';
  return [
    ...summaryOf('ways', of('ways'), waysVerdict),
    ...summaryOf('demo', of('demo').filter(isTerminal), demoVerdict),
    ...summaryOf('demo in an app', of('demo').filter((run) => !isTerminal(run)), (runs) => ({ ...demoVerdict(runs), isFail: runs.some(({ result }) => result === 'fail'), missing: runs.length === 0 ? ['no run that is not broken'] : [] })),
    ...summaryOf('undo', of('undo'), undoVerdict),
  ];
}
