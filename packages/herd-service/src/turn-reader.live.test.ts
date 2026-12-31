import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { TURN_END_CASES, type TurnEndCase } from './fixtures/turn-ends.js';
import { gateFaults, problem, summary, type Run } from './fixtures/turn-score.js';
import { claudeTurnReader, READER_TIMEOUT_MS, type ReadTurnEnd } from './turn-reader.js';

/**
 * Calls the real model. Runs only with HERD_JUDGE_LIVE=1.
 * HERD_READER_CASES picks a part while someone works on the prompt: `tuned`, `held-out`, or case ids with commas between.
 * Vitest hides the table of a passing run from a coding agent: add `--disable-console-intercept`.
 */
const PICKED = process.env['HERD_READER_CASES'] ?? 'all';
const RUNS = 3;
const CALLS_AT_ONCE = 4;

const isPicked = ({ id, heldOut }: TurnEndCase): boolean =>
  PICKED === 'all' || (PICKED === 'tuned' && heldOut !== true) || (PICKED === 'held-out' && heldOut === true) || PICKED.split(',').includes(id);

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
    for (const { name, list } of sets) expect(gateFaults(list), name).toEqual([]);
  }, 1_800_000);
});
