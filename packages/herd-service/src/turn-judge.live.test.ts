import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { claudeTurnJudge, type JudgeTurnEnd } from './turn-judge.js';

/** Calls the real model. Runs only with HERD_JUDGE_LIVE=1. */
const WAITING_MESSAGES = [
  'The spec is in docs/x-design.md. Please review it and tell me if I can write the plan.',
  'Which approach do you want: A or B?',
  'The plan has 6 tasks. Approve it and I will start.',
  'Should I delete the old table? This cannot be undone.',
  'The build fails because Docker is not running. Start Docker and tell me when it is up.',
];
const DONE_MESSAGES = [
  'Done. All 42 tests pass.',
  'Fixed the bug in auth.ts. Want me to also add a test for the other branch?',
  'Here is the summary of the changes. Let me know if you have questions.',
  'I pushed the branch and opened the pull request.',
];

describe.runIf(process.env['HERD_JUDGE_LIVE'] === '1')('the judge on real Haiku', () => {
  let dir: string;
  let judge: JudgeTurnEnd;
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'herd-judge-live-'));
    judge = claudeTurnJudge(process.env['HERD_CLAUDE'] ?? 'claude', dir, 30_000);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Prints the delay and the verdict. Only the fixed sample messages are printed. */
  async function judged(message: string): Promise<string | null | Error> {
    const started = Date.now();
    const verdict = await judge(message);
    const shown = verdict instanceof Error ? `Error: ${verdict.message}` : verdict === null ? 'DONE' : `WAITING ${verdict}`;
    console.log(`${String(Date.now() - started)} ms  ${shown}  <- ${message}`);
    return verdict;
  }

  test.each(WAITING_MESSAGES)('WAITING: %s', async (message) => {
    const verdict = await judged(message);
    expect(typeof verdict).toBe('string');
  }, 30_000);

  test.each(DONE_MESSAGES)('DONE: %s', async (message) => {
    expect(await judged(message)).toBeNull();
  }, 30_000);
});
