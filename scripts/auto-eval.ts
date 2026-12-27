// node scripts/auto-eval.ts --model <haiku|sonnet> [--runs 3] [--part tune|held-out|all] [--only <case id>,<case id>]
// Runs the auto agent's question set with real `claude -p` calls on your own login. Never part of `pnpm check`.
// While you work on the prompt, use `--part tune` only. Prints case ids and numbers, no model output.
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { AutoCase } from '../packages/herd-service/src/fixtures/auto-questions.ts';
import { outcome, scoreRuns, type EvalRun } from './lib/eval-score.ts';

// The packages import their own files as `./x.js`, which only a bundler maps to `./x.ts`.
registerHooks({
  resolve: (specifier, context, next) => next(specifier.startsWith('.') && context.parentURL?.endsWith('.ts') === true ? specifier.replace(/\.js$/, '.ts') : specifier, context),
});
const { askAutoAgent, AUTO_DECIDE_TIMEOUT_MS, checkDecision, DECIDE_SYSTEM_PROMPT } = await import('../packages/herd-service/src/auto-decide.ts');
const { AUTO_CASES } = await import('../packages/herd-service/src/fixtures/auto-questions.ts');

const AT_ONCE = 6;
const PARTS = ['tune', 'held-out', 'all'];

const { values } = parseArgs({ options: { model: { type: 'string' }, runs: { type: 'string', default: '3' }, part: { type: 'string', default: 'all' }, only: { type: 'string' } } });
const { model, part, only } = values;
const runs = Number(values.runs);
if (model === undefined || !Number.isInteger(runs) || runs < 1 || !PARTS.includes(part)) {
  console.error('Usage: node scripts/auto-eval.ts --model <haiku|sonnet> [--runs 3] [--part tune|held-out|all] [--only <case id>,<case id>]');
  process.exit(1);
}

const partOf = (c: AutoCase): string => (c.heldOut === true ? 'held-out' : 'tune');
const ids = only?.split(',');
const cases = AUTO_CASES.filter((c) => (part === 'all' || partOf(c) === part) && (ids === undefined || ids.includes(c.id)));
const queue = Array.from({ length: runs }, () => cases).flat();
const results: EvalRun[] = [];

const dir = mkdtempSync(path.join(tmpdir(), 'herd-auto-eval-'));
const ask = askAutoAgent(process.env['HERD_CLAUDE'] ?? 'claude', dir, model, AUTO_DECIDE_TIMEOUT_MS);

async function worker(): Promise<void> {
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const started = performance.now();
    const raw = await ask(next.question, next.rules);
    const ms = performance.now() - started;
    results.push({ case: next, raw, checked: raw instanceof Error ? raw : checkDecision(next.question, next.rules, raw), ms });
  }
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
function printMisses(): void {
  const misses = results.flatMap(({ case: c, raw, checked }) => {
    const [before, after] = [outcome(c, raw), outcome(c, checked)];
    if (before === null && after === null) return [];
    return [`  ${c.id} [${partOf(c)}, ${c.group}]: ${after ?? 'as expected'}${before === after ? '' : ` (before checkDecision: ${before ?? 'as expected'})`}`];
  });
  for (const line of [...new Set(misses)].sort()) console.log(`${line} x${String(misses.filter((m) => m === line).length)}`);
}

try {
  console.log(`Model ${model}, prompt ${createHash('sha256').update(DECIDE_SYSTEM_PROMPT).digest('hex').slice(0, 8)}, ${String(cases.length)} cases, ${String(runs)} run(s) each`);
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  printMisses();
  if (part === 'all') for (const name of ['tune', 'held-out']) report(name, results.filter((r) => partOf(r.case) === name));
  report(part === 'all' ? 'total' : part, results);
  // Each part must be free of wrong answers, which the total covers. The other limits count for the total.
  if (!scoreRuns(results).pass) process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
