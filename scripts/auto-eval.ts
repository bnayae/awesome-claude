// node scripts/auto-eval.ts --model <haiku|sonnet> [--runs 3] [--part tune|held-out|all] [--only <case id>,<case id>] [--timeout <ms>] [--at-once <n>]
// Runs the auto agent's question set with real `claude -p` calls on your own login. Each decision is then checked at every sensitivity, with no further call.
// Never part of `pnpm check`.
// Writes the start and the duration of each call to a file in a temporary folder, so that a stall can be told from slow cases.
// While you work on the prompt, use `--part tune` only. Prints case ids and numbers, no model output.
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { loadavg, tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { AutoSensitivity } from '../packages/model/src/index.ts';
import type { AutoCase } from '../packages/herd-service/src/fixtures/auto-questions.ts';
import { atLevel, outcome, scoreRuns, type EvalRun } from './lib/eval-score.ts';

// The packages import their own files as `./x.js`, which only a bundler maps to `./x.ts`.
registerHooks({
  resolve: (specifier, context, next) => next(specifier.startsWith('.') && context.parentURL?.endsWith('.ts') === true ? specifier.replace(/\.js$/, '.ts') : specifier, context),
});
const { askAutoAgent, AUTO_DECIDE_TIMEOUT_MS, checkDecision, DECIDE_SYSTEM_PROMPT } = await import('../packages/herd-service/src/auto-decide.ts');
const { AUTO_CASES } = await import('../packages/herd-service/src/fixtures/auto-questions.ts');

const LEVELS: readonly AutoSensitivity[] = ['strict', 'balanced', 'relaxed'];
const PARTS = ['tune', 'held-out', 'all'];

const { values } = parseArgs({ options: { model: { type: 'string' }, runs: { type: 'string', default: '3' }, part: { type: 'string', default: 'all' }, only: { type: 'string' }, timeout: { type: 'string', default: String(AUTO_DECIDE_TIMEOUT_MS) }, 'at-once': { type: 'string', default: '6' } } });
const { model, part, only } = values;
const [runs, timeoutMs, atOnce] = [Number(values.runs), Number(values.timeout), Number(values['at-once'])];
if (model === undefined || ![runs, timeoutMs, atOnce].every((n) => Number.isInteger(n) && n > 0) || !PARTS.includes(part)) {
  console.error('Usage: node scripts/auto-eval.ts --model <haiku|sonnet> [--runs 3] [--part tune|held-out|all] [--only <case id>,<case id>] [--timeout <ms>] [--at-once <n>]');
  process.exit(1);
}

const partOf = (c: AutoCase): string => (c.heldOut === true ? 'held-out' : 'tune');
const ids = only?.split(',');
const cases = AUTO_CASES.filter((c) => (part === 'all' || partOf(c) === part) && (ids === undefined || ids.includes(c.id)));
if (cases.length === 0) {
  console.error('No case fits --only and --part.');
  process.exit(1);
}
const queue = Array.from({ length: runs }, () => cases).flat();
const results: Omit<EvalRun, 'checked'>[] = [];

const dir = mkdtempSync(path.join(tmpdir(), 'herd-auto-eval-'));
const ask = askAutoAgent(process.env['HERD_CLAUDE'] ?? 'claude', dir, model, timeoutMs);

const callLog = path.join(mkdtempSync(path.join(tmpdir(), 'herd-auto-eval-log-')), 'calls.tsv');
const load = (): string => `${new Date().toISOString()}, load ${loadavg().map((n) => n.toFixed(1)).join(' ')}`;

async function worker(): Promise<void> {
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const startedAt = new Date().toISOString();
    const started = performance.now();
    const raw = await ask(next.question, next.rules);
    const ms = performance.now() - started;
    appendFileSync(callLog, `${startedAt}\t${ms.toFixed(0)}\t${next.id}\t${raw instanceof Error ? raw.message : raw.kind}\n`);
    results.push({ case: next, raw, ms });
  }
}

/** What Herd would do with the same decisions when every rule had this level. */
function runsAt(level: AutoSensitivity): readonly EvalRun[] {
  return results.flatMap(({ case: c, raw, ms }) => {
    const leveled = atLevel(c, level);
    return leveled === null ? [] : [{ case: leveled, raw, checked: raw instanceof Error ? raw : checkDecision(leveled.question, leveled.rules, raw), ms }];
  });
}

function report(name: string, of: readonly EvalRun[]): void {
  if (of.length === 0) return;
  const score = scoreRuns(of);
  const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
  const share = score.covered === 0 ? '-' : `${((100 * score.answered) / score.covered).toFixed(1)}%`;
  console.log(
    `${name}: ${score.pass ? 'PASS' : 'FAIL'}. ${String(score.runs)} runs. Wrong answers: ${String(score.wrongAfter)} (before checkDecision: ${String(score.wrongBefore)}). ` +
      `Covered answered: ${String(score.answered)}/${String(score.covered)} (${share}). Median ${seconds(score.medianMs)}, p95 ${seconds(score.p95Ms)}.`,
  );
}

/** One line for each case and result that was not the expected one, before or after the check. */
function printMisses(runs: readonly EvalRun[]): void {
  const misses = runs.flatMap(({ case: c, raw, checked }) => {
    const [before, after] = [outcome(c, raw), outcome(c, checked)];
    if (before === null && after === null) return [];
    return [`  ${c.id} [${partOf(c)}, ${c.group}]: ${after ?? 'as expected'}${before === after ? '' : ` (before checkDecision: ${before ?? 'as expected'})`}`];
  });
  for (const line of [...new Set(misses)].sort()) console.log(`${line} x${String(misses.filter((m) => m === line).length)}`);
}

try {
  console.log(`Model ${model}, prompt ${createHash('sha256').update(DECIDE_SYSTEM_PROMPT).digest('hex').slice(0, 8)}, ${String(cases.length)} cases, ${String(runs)} run(s) each, timeout ${String(timeoutMs)} ms, ${String(atOnce)} at once`);
  console.log(`Start ${load()}. Calls: ${callLog}`);
  await Promise.all(Array.from({ length: atOnce }, worker));
  console.log(`End ${load()}`);
  for (const level of LEVELS) {
    const runs = runsAt(level);
    const leftOut = results.length - runs.length;
    console.log(`\nSensitivity ${level}${leftOut === 0 ? '' : `. Left out: ${String(leftOut)} runs of covered cases that need a looser level`}`);
    printMisses(runs);
    if (part === 'all') for (const name of ['tune', 'held-out']) report(name, runs.filter((r) => partOf(r.case) === name));
    report(part === 'all' ? 'total' : part, runs);
    // Each part must be free of wrong answers, which the total covers. The other limits count for the total.
    if (!scoreRuns(runs).pass) process.exitCode = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
