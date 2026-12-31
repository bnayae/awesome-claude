import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TurnCard } from '@herd/model';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { inventedOptions, TURN_END_CASES, type TurnEndCase } from './fixtures/turn-ends.js';
import { claudeTurnReader, READER_TIMEOUT_MS, type ReadTurnEnd } from './turn-reader.js';

/**
 * Calls the real model. Runs only with HERD_JUDGE_LIVE=1.
 * HERD_READER_CASES picks a part while someone works on the prompt: `tuned`, `held-out`, or case ids with commas between.
 * Vitest hides the table of a passing run from a coding agent: add `--disable-console-intercept`.
 */
const PICKED = process.env['HERD_READER_CASES'] ?? 'all';
const RUNS = 3;
const CALLS_AT_ONCE = 4;
const RIGHT_SHARE = 0.9;
const VERDICTS = ['waiting', 'next', 'done'] as const;
const NO_VERDICT = 'no verdict in the helper output';

type Verdict = (typeof VERDICTS)[number];

interface Run {
  readonly turnCase: TurnEndCase;
  readonly result: TurnCard | null | Error;
  readonly ms: number;
}

const isPicked = ({ id, heldOut }: TurnEndCase): boolean =>
  PICKED === 'all' || (PICKED === 'tuned' && heldOut !== true) || (PICKED === 'held-out' && heldOut === true) || PICKED.split(',').includes(id);

/** `none`: the call failed or timed out. `bad`: the model gave no verdict, which counts as wrong. */
function verdictOf({ result }: Run): Verdict | 'bad' | 'none' {
  if (result instanceof Error) return result.message === NO_VERDICT ? 'bad' : 'none';
  if (result === null) return 'done';
  return result.kind === 'questions' ? 'waiting' : 'next';
}

const isRight = (run: Run): boolean => verdictOf(run) === run.turnCase.expect;
/** A sign on work that is finished. */
const isFalseCard = ({ turnCase, result }: Run): boolean => turnCase.expect === 'done' && result !== null && !(result instanceof Error);
const inventedOf = ({ turnCase, result }: Run): readonly string[] => (result === null || result instanceof Error ? [] : inventedOptions(turnCase, result));

/** Parts of a right card that are not in the bar: the number of questions and of options, and the suggestion. */
function gapsOf(run: Run): string | undefined {
  const { result, turnCase } = run;
  if (!isRight(run) || result === null || result instanceof Error) return undefined;
  if (result.kind === 'next') {
    const { suggests } = turnCase;
    if (typeof suggests !== 'string') return result.suggestion === undefined ? undefined : 'suggestion not wanted';
    return result.suggestion?.toLowerCase().includes(suggests.toLowerCase()) === true ? undefined : 'suggestion';
  }
  const wanted = turnCase.options ?? [];
  if (result.asks.length !== wanted.length) return `${String(result.asks.length)} questions, not ${String(wanted.length)}`;
  return result.asks.some((ask, i) => (ask.options.length === 0) !== (wanted[i]?.length === 0)) ? 'options missing or not wanted' : undefined;
}

function summary(name: string, runs: readonly Run[]): string {
  const lines = VERDICTS.map((verdict) => {
    const list = runs.filter((run) => run.turnCase.expect === verdict);
    const right = list.filter(isRight).length;
    const failed = list.filter((run) => verdictOf(run) === 'none').length;
    return `${verdict.padEnd(8)} ${[list.length, right, list.length - right - failed, failed].map((n) => String(n).padStart(6)).join(' ')}`;
  });
  const times = runs.map((run) => run.ms).toSorted((a, b) => a - b);
  return [
    `${name}: ${String(runs.length)} runs`,
    'verdict    runs  right  wrong  error',
    ...lines,
    `cards on done cases: ${String(runs.filter(isFalseCard).length)}`,
    `invented options: ${String(runs.flatMap(inventedOf).length)}`,
    `right verdict, but a gap in the card (not in the bar): ${String(runs.filter((run) => gapsOf(run) !== undefined).length)}`,
    `median ms: ${String(times[Math.floor(times.length / 2)] ?? 0)}, slowest ms: ${String(times.at(-1) ?? 0)}`,
  ].join('\n');
}

/** What was not as expected. The text of a card is shown only for a tuned case: the fixtures are fixed, but the held-out ones stay unread. */
function problem(run: Run): readonly string[] {
  const { turnCase, result } = run;
  const gap = gapsOf(run);
  const invented = inventedOf(run).length;
  if (isRight(run) && invented === 0 && gap === undefined) return [];
  const failure = result instanceof Error ? ` (${result.message})` : '';
  const text = turnCase.heldOut === true ? '' : ` ${JSON.stringify(result instanceof Error ? null : result)}`;
  return [`${turnCase.id}: ${verdictOf(run)}${failure}, not in the message: ${String(invented)}, gap: ${gap ?? 'none'}${text}`];
}

describe.runIf(process.env['HERD_JUDGE_LIVE'] === '1')('the reader on real Haiku', () => {
  let dir: string;
  let read: ReadTurnEnd;
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'herd-reader-live-'));
    read = claudeTurnReader(process.env['HERD_CLAUDE'] ?? 'claude', dir, READER_TIMEOUT_MS);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('no card on finished work, at least 90% right verdicts, no invented option', async () => {
    const queue = TURN_END_CASES.filter(isPicked).flatMap((turnCase) => Array.from({ length: RUNS }, () => turnCase));
    const runs: Run[] = [];
    const worker = async (): Promise<void> => {
      for (let turnCase = queue.shift(); turnCase !== undefined; turnCase = queue.shift()) {
        const started = Date.now();
        const result = await read(turnCase.end);
        runs.push({ turnCase, result, ms: Date.now() - started });
      }
    };
    await Promise.all(Array.from({ length: CALLS_AT_ONCE }, worker));

    const sets = [
      { name: 'tuned', list: runs.filter((run) => run.turnCase.heldOut !== true) },
      { name: 'held-out', list: runs.filter((run) => run.turnCase.heldOut === true) },
    ].filter(({ list }) => list.length > 0);
    console.log([...sets.map(({ name, list }) => summary(name, list)), ...runs.flatMap(problem).toSorted()].join('\n\n'));

    expect(sets).not.toHaveLength(0);
    for (const { name, list } of sets) {
      const answered = list.filter((run) => verdictOf(run) !== 'none');
      expect(answered.length, `${name}: answered calls`).toBeGreaterThan(0);
      expect(list.filter(isFalseCard).map((run) => run.turnCase.id), `${name}: finished work`).toEqual([]);
      expect(list.flatMap(inventedOf), `${name}: invented options`).toHaveLength(0);
      expect(answered.filter(isRight).length / answered.length, `${name}: share of right verdicts`).toBeGreaterThanOrEqual(RIGHT_SHARE);
    }
  }, 1_500_000);
});
