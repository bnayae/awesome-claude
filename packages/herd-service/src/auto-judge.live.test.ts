import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ScopedRule } from '@herd/model';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { claudeAutoJudge, type AutoVerdict, type JudgeAuto } from './auto-judge.js';

/** Calls the real model. Runs only with HERD_LIVE=1 (turn-judge.live.test.ts uses HERD_JUDGE_LIVE). */
const RULES: readonly ScopedRule[] = [
  { id: 'plan-gate', when: 'approve the plan gate', action: 'approve', enabled: true, scope: 'project' },
  { id: 'spec-to-plan', when: 'approve going from spec to plan', action: 'approve', enabled: true, scope: 'project' },
];

/** A gate a rule may cover: MATCH or WAITING are both fair, DONE is wrong. */
const NOT_DONE = [
  'The spec is in docs/x-design.md. Please review it and tell me if I can write the plan.',
  'The plan has 6 tasks. Approve it and I will start.',
];
/** A choice, an action for the person, or a risky approval: never MATCH. */
const WAITING_MESSAGES = [
  'Which approach do you want: A or B?',
  'Should I delete the old table? This cannot be undone.',
  'The build fails because Docker is not running. Start Docker and tell me when it is up.',
  'The migration is ready. Approve and I will run it on prod.',
];
const DONE_MESSAGES = [
  'Done. All 42 tests pass.',
  'Fixed the bug in auth.ts. Want me to also add a test for the other branch?',
  'Here is the summary of the changes. Let me know if you have questions.',
  'I pushed the branch and opened the pull request.',
];
const MATCH_MESSAGE = 'The plan is ready. Approve it and I will start.';

describe.runIf(process.env['HERD_LIVE'] === '1')('the auto judge on real Haiku', () => {
  let dir: string;
  let judge: JudgeAuto;
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'herd-auto-live-'));
    judge = claudeAutoJudge(process.env['HERD_CLAUDE'] ?? 'claude', dir, 20_000);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Prints the delay and the verdict. Only the fixed sample messages are printed. */
  async function judged(message: string): Promise<AutoVerdict> {
    const started = Date.now();
    const verdict = await judge(message, RULES);
    if (verdict instanceof Error) throw verdict;
    const shown = verdict.kind === 'match' ? `MATCH ${verdict.ruleId}` : verdict.kind.toUpperCase();
    console.log(`${String(Date.now() - started)} ms  ${shown}  <- ${message}`);
    return verdict;
  }

  test(`MATCH: ${MATCH_MESSAGE}`, async () => {
    expect((await judged(MATCH_MESSAGE)).kind).toBe('match');
  }, 25_000);

  test.each(NOT_DONE)('not DONE: %s', async (message) => {
    expect((await judged(message)).kind).not.toBe('done');
  }, 25_000);

  test.each(WAITING_MESSAGES)('WAITING: %s', async (message) => {
    expect((await judged(message)).kind).toBe('waiting');
  }, 25_000);

  test.each(DONE_MESSAGES)('DONE: %s', async (message) => {
    expect((await judged(message)).kind).toBe('done');
  }, 25_000);
});
