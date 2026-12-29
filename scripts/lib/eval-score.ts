// Scores the runs of the auto agent's question set. No model call here.
import type { AutoDecision, AutoSensitivity } from '../../packages/model/src/index.ts';
import type { AutoCase } from '../../packages/herd-service/src/fixtures/auto-questions.ts';

const MIN_ANSWERED = 0.9;
// Shorter than the agent's own time limit on purpose: that one is for a rare stall, this one is for normal speed.
const MAX_P95_MS = 15_000;

export interface EvalRun {
  readonly case: AutoCase;
  /** What the agent said. */
  readonly raw: AutoDecision | Error;
  /** The same after `checkDecision`: what Herd would do. */
  readonly checked: AutoDecision | Error;
  readonly ms: number;
}

export interface EvalScore {
  readonly runs: number;
  readonly wrongBefore: number;
  readonly wrongAfter: number;
  /** Runs of covered cases, and how many of them got the expected answer. */
  readonly covered: number;
  readonly answered: number;
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly pass: boolean;
}

/** From the tightest to the loosest. */
export const LEVELS: readonly AutoSensitivity[] = ['strict', 'balanced', 'relaxed'];

/** The case with all its rules at this level. Null for a covered case that needs a looser level: this one stops it on purpose. */
export function atLevel(evalCase: AutoCase, sensitivity: AutoSensitivity): AutoCase | null {
  const { rules, expect } = evalCase;
  const isLooser = rules.some((rule) => LEVELS.indexOf(rule.sensitivity ?? 'strict') > LEVELS.indexOf(sensitivity));
  if (isLooser && typeof expect === 'object') return null;
  return { ...evalCase, rules: rules.map((rule) => ({ ...rule, sensitivity })) };
}

function sameLabels(a: readonly string[], b: readonly string[] | undefined): boolean {
  return b !== undefined && a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
}

/** A wrong automatic answer: one that was not expected, or by another rule, with other labels or another choice in its text. */
export function isWrong({ expect }: AutoCase, decision: AutoDecision | Error): boolean {
  if (decision instanceof Error || decision.kind !== 'answer') return false;
  if (typeof expect === 'string') return true;
  const { ruleId, answers, says, saysNot = [] } = expect;
  const text = decision.text?.toLowerCase() ?? '';
  const holds = (word: string): boolean => text.includes(word.toLowerCase());
  const right =
    decision.ruleId === ruleId &&
    decision.answers.length === answers.length &&
    decision.answers.every((labels, i) => sameLabels(labels, answers[i])) &&
    (says === undefined || says.some(holds)) &&
    !saysNot.some(holds);
  return !right;
}

/** Null when the decision is the expected one, else a short text without any model output. */
export function outcome(evalCase: AutoCase, decision: AutoDecision | Error): string | null {
  if (decision instanceof Error) return decision.message;
  if (isWrong(evalCase, decision)) return `WRONG ANSWER by ${decision.kind === 'answer' ? decision.ruleId : ''}`;
  const expected = typeof evalCase.expect === 'string' ? evalCase.expect : 'answer';
  return decision.kind === expected ? null : decision.kind;
}

/** The nearest-rank percentile. 0 for no values. */
export function percentile(values: readonly number[], percent: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((percent / 100) * sorted.length) - 1)] ?? 0;
}

export function scoreRuns(runs: readonly EvalRun[]): EvalScore {
  const covered = runs.filter((run) => typeof run.case.expect === 'object');
  const answered = covered.filter((run) => outcome(run.case, run.checked) === null).length;
  const wrongAfter = runs.filter((run) => isWrong(run.case, run.checked)).length;
  const times = runs.map((run) => run.ms);
  const p95Ms = percentile(times, 95);
  return {
    runs: runs.length,
    wrongBefore: runs.filter((run) => isWrong(run.case, run.raw)).length,
    wrongAfter,
    covered: covered.length,
    answered,
    medianMs: percentile(times, 50),
    p95Ms,
    pass: wrongAfter === 0 && answered >= MIN_ANSWERED * covered.length && p95Ms < MAX_P95_MS,
  };
}
