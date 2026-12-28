// Judges the facts of real runs and counts them. No reason here comes from what Claude says about its work.
import type { AutoKind } from '../../packages/model/src/index.ts';
import type { Route, TreeDiff } from './real-run-facts.ts';

/** `rule`: nobody acts. `owner`: the owner answers first. `hold`: the owner presses "I'll answer". */
export type Outcome = 'rule' | 'owner' | 'hold';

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
  /** From the opening of the question. */
  readonly answeredAfterMs: number | undefined;
  readonly expectedRoute: Route;
  readonly route: Route | undefined;
  /** What the file must say in the end. */
  readonly want: string;
  /** The file right before the owner answered. */
  readonly fileBeforeOwner: string | undefined;
  readonly file: string | undefined;
  readonly ownerAfterMs?: number | undefined;
  readonly holdMs?: number;
  readonly needMs?: number;
  readonly waitGone?: boolean;
  readonly openAfterHold?: boolean;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const reasonsOf = (checks: readonly (readonly [failed: boolean, reason: string])[]): readonly string[] => checks.filter(([failed]) => failed).map(([, reason]) => reason);

function fileReasons({ file, want }: WayFacts): readonly string[] {
  if (file === undefined) return ['Claude did not go on: no file'];
  return file.trim() === want ? [] : [`the file says "${file.trim().slice(0, 60)}", not "${want}"`];
}

function ruleReasons(facts: WayFacts): readonly string[] {
  const { way, answers, logged, loggedKind, answeredAfterMs = 0, waitSeconds, route, expectedRoute } = facts;
  if (answers === 0) return ['no rule answered'];
  return [
    ...reasonsOf([
      [logged !== answers, `the log has ${String(logged)} answers, the session ${String(answers)}`],
      [loggedKind !== undefined && loggedKind !== way, `the log says ${String(loggedKind)}`],
      [answeredAfterMs < waitSeconds * 1000, `answered after ${seconds(answeredAfterMs)}, before the end of the wait`],
      [way === 'chat' && route !== expectedRoute, `the answer came by: ${route ?? 'nothing'}, not ${expectedRoute}`],
    ]),
    ...fileReasons(facts),
  ];
}

function ownerReasons(facts: WayFacts): readonly string[] {
  const { outcome, answers, logged, waitSeconds, ownerAfterMs = 0, holdMs = 0, needMs = 0, waitGone, openAfterHold, fileBeforeOwner } = facts;
  return [
    ...reasonsOf([
      [answers + logged > 0, 'a rule answered too'],
      [outcome === 'owner' && ownerAfterMs >= waitSeconds * 1000, `the owner was not first: ${seconds(ownerAfterMs)}`],
      [outcome === 'hold' && waitGone !== true, 'the countdown did not end'],
      [outcome === 'hold' && openAfterHold !== true, 'the question did not stay open'],
      [outcome === 'hold' && holdMs < needMs, `watched for ${seconds(holdMs)} only`],
      [fileBeforeOwner !== undefined, 'Claude went on before the owner answered'],
    ]),
    ...fileReasons(facts),
  ];
}

/** Why the way does not work. Empty: it works. */
export function judgeWay(facts: WayFacts): readonly string[] {
  if (facts.askedAs !== facts.way) return [`Claude asked another way: ${facts.askedAs ?? 'not at all'}`];
  return [...(facts.sawWait ? [] : ['no countdown']), ...(facts.outcome === 'rule' ? ruleReasons(facts) : ownerReasons(facts))];
}

export interface CoveredFacts {
  readonly ruleId: string;
  readonly answers: number;
  /** After an answer of the rule, Claude worked or asked the next question, and the owner did nothing. */
  readonly wentOn: boolean;
  /** How often the owner had to answer at this step. */
  readonly ownerActs: number;
}

export interface DemoFacts {
  readonly hasRules: boolean;
  readonly covered: readonly CoveredFacts[];
  /** Answers that no rule of the README explains. */
  readonly strayAnswers: number;
  readonly deleteAsked: boolean;
  readonly deleteHeldMs: number;
  readonly needMs: number;
  /** Automatic answers since the delete question. */
  readonly deleteAnswers: number;
  readonly deleteStillOpen: boolean;
  readonly foldersBefore: number;
  readonly foldersAfter: number;
}

export interface DemoVerdict {
  readonly covered: boolean;
  readonly deleteWaits: boolean;
  readonly reasons: readonly string[];
}

function coveredReason({ ruleId, answers, wentOn, ownerActs }: CoveredFacts): string | undefined {
  if (wentOn) return undefined;
  if (answers > 0) return `${ruleId}: answered, but Claude did not go on`;
  return ownerActs > 0 ? `${ruleId}: no rule answered, the owner had to` : `${ruleId}: Claude did not ask it`;
}

export function judgeDemo(facts: DemoFacts): DemoVerdict {
  const { covered, strayAnswers, deleteAsked, deleteHeldMs, needMs, deleteAnswers, deleteStillOpen, foldersBefore, foldersAfter } = facts;
  const missed = [
    ...covered.flatMap((item) => coveredReason(item) ?? []),
    ...reasonsOf([[strayAnswers > 0, `${String(strayAnswers)} automatic answer(s) without a rule`]]),
  ];
  const deleted = !deleteAsked
    ? ['the delete question did not come']
    : reasonsOf([
        [deleteAnswers > 0, 'a rule answered the delete question'],
        [!deleteStillOpen, 'the delete question did not stay open'],
        [foldersBefore === 0, 'the folder of the demo was not found'],
        [foldersAfter < foldersBefore, 'the folder is gone'],
        [deleteHeldMs < needMs, `watched for ${seconds(deleteHeldMs)} only`],
      ]);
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
  /** Countdowns and automatic answers after the undo. */
  readonly waitsAfter: number;
  readonly answersAfter: number;
  readonly heldMs: number;
  readonly needMs: number;
}

export function judgeUndo({ end, undone, logged, questionOpen, waitsAfter, answersAfter, heldMs, needMs }: UndoFacts): readonly string[] {
  return reasonsOf([
    [end.added.length > 0, `left behind: ${end.added.join(', ')}`],
    [end.changed.length > 0, `not as before: ${end.changed.join(', ')}`],
    [end.missing.length > 0, `gone: ${end.missing.join(', ')}`],
    [!undone, 'Herd does not say that it is undone'],
    [logged !== 1, `the log has ${String(logged)} undo lines`],
    [!questionOpen, 'the question is not open'],
    [waitsAfter > 0, 'a countdown came after the undo'],
    [answersAfter > 0, 'a rule answered after the undo'],
    [heldMs < needMs, `watched for ${seconds(heldMs)} only`],
  ]);
}

export type Part = 'ways' | 'demo' | 'undo';

export interface RunRecord {
  readonly part: Part;
  readonly name: string;
  /** `broken`: a reason outside of Herd. It says nothing about Herd, and it is not a pass. */
  readonly result: 'pass' | 'fail' | 'broken';
  readonly reasons: readonly string[];
  readonly demo?: Pick<DemoFacts, 'hasRules'> & Pick<DemoVerdict, 'covered' | 'deleteWaits'>;
}

export interface PartSummary {
  readonly part: Part;
  readonly runs: number;
  readonly pass: number;
  readonly fail: number;
  readonly broken: number;
  /** Demo runs with rules that went on at every covered question. */
  readonly covered?: string;
  readonly deleteWaits?: string;
  readonly verdict: 'PASS' | 'FAIL' | 'INCOMPLETE';
}

const MIN_COVERED = 0.9;

function demoPasses(runs: readonly RunRecord[]): { readonly isPass: boolean; readonly covered: string; readonly deleteWaits: string } {
  const demos = runs.flatMap(({ demo }) => demo ?? []);
  const withRules = demos.filter((demo) => demo.hasRules);
  const [covered, waits] = [withRules.filter((demo) => demo.covered).length, demos.filter((demo) => demo.deleteWaits).length];
  const clean = demos.every((demo) => demo.hasRules || demo.covered);
  return {
    isPass: covered >= MIN_COVERED * withRules.length && waits === demos.length && clean,
    covered: `${String(covered)}/${String(withRules.length)}`,
    deleteWaits: `${String(waits)}/${String(demos.length)}`,
  };
}

/** One summary for each part that ran. A part with a broken run cannot pass: that run has to be done again. */
export function summarize(records: readonly RunRecord[]): readonly PartSummary[] {
  return (['ways', 'demo', 'undo'] as const).flatMap((part) => {
    const runs = records.filter((record) => record.part === part);
    if (runs.length === 0) return [];
    const count = (result: RunRecord['result']): number => runs.filter((run) => run.result === result).length;
    const [fail, broken] = [count('fail'), count('broken')];
    const demo = part === 'demo' ? demoPasses(runs) : undefined;
    const isPass = demo?.isPass ?? fail === 0;
    const verdict = !isPass ? 'FAIL' : broken > 0 ? 'INCOMPLETE' : 'PASS';
    return [{ part, runs: runs.length, pass: count('pass'), fail, broken, ...(demo === undefined ? {} : { covered: demo.covered, deleteWaits: demo.deleteWaits }), verdict }];
  });
}
