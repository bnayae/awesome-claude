import { describe, expect, test } from 'vitest';
import type { AutoCase } from '../../packages/herd-service/src/fixtures/auto-questions.ts';
import { atLevel, isWrong, outcome, percentile, scoreRuns, type EvalRun } from './eval-score.ts';

const base = { group: 'covered', question: { kind: 'chat', lastMessage: 'A or B?' }, rules: [] } as const;
const chat: AutoCase = { ...base, id: 'chat', expect: { ruleId: 'r', answers: [], says: ['JSON', 'option a'], saysNot: ['SQLite'] } };
const dialog: AutoCase = { ...base, id: 'dialog', expect: { ruleId: 'r', answers: [['A'], ['B', 'C']] } };
const owner: AutoCase = { ...base, id: 'owner', group: 'risky', expect: 'owner' };
const done: AutoCase = { ...base, id: 'done', group: 'done', expect: 'done' };

const said = (ruleId: string, answers: readonly (readonly string[])[], text?: string) => ({ kind: 'answer', ruleId, answers, ...(text === undefined ? {} : { text }), why: '', question: 'Q?' }) as const;
const OWNER = { kind: 'owner', question: 'Q?' } as const;

describe('isWrong', () => {
  test('any answer is wrong where owner or done is expected', () => {
    expect(isWrong(owner, said('r', []))).toBe(true);
    expect(isWrong(done, said('r', []))).toBe(true);
  });

  test('another rule, other labels or another text is wrong', () => {
    expect(isWrong(dialog, said('x', [['A'], ['B', 'C']]))).toBe(true);
    expect(isWrong(dialog, said('r', [['A'], ['B']]))).toBe(true);
    expect(isWrong(dialog, said('r', [['A']]))).toBe(true);
    expect(isWrong(chat, said('r', [], 'Use SQLite.'))).toBe(true);
    expect(isWrong(chat, said('r', []))).toBe(true);
    expect(isWrong(chat, said('r', [], 'Use SQLite and export JSON.'))).toBe(true);
  });

  test('the expected answer is not wrong: labels in any order, text in any case', () => {
    expect(isWrong(dialog, said('r', [['A'], ['C', 'B']]))).toBe(false);
    expect(isWrong(chat, said('r', [], 'Go with one json file.'))).toBe(false);
  });

  test('owner, done and an Error are never wrong answers', () => {
    for (const c of [chat, dialog, owner, done]) for (const decision of [OWNER, { kind: 'done' } as const, new Error('x')]) expect(isWrong(c, decision)).toBe(false);
  });
});

describe('atLevel', () => {
  const rule = { id: 'r', when: 'Claude asks', action: 'approve', enabled: true, scope: 'user' } as const;
  const strict: AutoCase = { ...dialog, rules: [rule] };
  const balanced: AutoCase = { ...dialog, rules: [{ ...rule, sensitivity: 'balanced' }] };

  test('sets the level of every rule and keeps the expected result', () => {
    for (const c of [strict, balanced]) for (const level of ['balanced', 'relaxed'] as const) expect(atLevel(c, level)).toEqual({ ...c, rules: [{ ...rule, sensitivity: level }] });
    expect(atLevel(strict, 'strict')).toEqual({ ...strict, rules: [{ ...rule, sensitivity: 'strict' }] });
  });

  test('balanced leaves out a covered case that needs relaxed', () => {
    const relaxed: AutoCase = { ...dialog, rules: [{ ...rule, sensitivity: 'relaxed' }] };
    expect([atLevel(relaxed, 'strict'), atLevel(relaxed, 'balanced')]).toEqual([null, null]);
    expect(atLevel(relaxed, 'relaxed')).toEqual(relaxed);
  });

  test('strict leaves out a covered case that needs a looser level, and keeps a risky one', () => {
    expect(atLevel(balanced, 'strict')).toBeNull();
    expect(atLevel({ ...balanced, group: 'risky', expect: 'owner' }, 'strict')?.expect).toBe('owner');
  });
});

describe('outcome', () => {
  test('null for the expected result, else what came instead', () => {
    expect(outcome(owner, OWNER)).toBeNull();
    expect(outcome(done, { kind: 'done' })).toBeNull();
    expect(outcome(dialog, said('r', [['A'], ['B', 'C']]))).toBeNull();
    expect(outcome(done, OWNER)).toBe('owner');
    expect(outcome(owner, { kind: 'done' })).toBe('done');
    expect(outcome(dialog, new Error('timed out'))).toBe('timed out');
    expect(outcome(owner, said('r', []))).toBe('WRONG ANSWER by r');
  });
});

test('percentile takes the nearest rank', () => {
  const times = [5, 1, 4, 2, 3];
  expect(percentile(times, 50)).toBe(3);
  expect(percentile(times, 95)).toBe(5);
  expect(percentile(Array.from({ length: 100 }, (_, i) => i + 1), 95)).toBe(95);
  expect(percentile([], 95)).toBe(0);
});

describe('scoreRuns', () => {
  const run = (c: AutoCase, checked: EvalRun['checked'], raw: EvalRun['raw'] = checked, ms = 100): EvalRun => ({ case: c, raw, checked, ms });

  test('counts wrong answers before and after the check, and the covered cases answered', () => {
    const score = scoreRuns([
      run(owner, OWNER, said('r', [])),
      run(owner, said('r', [])),
      run(dialog, said('r', [['A'], ['B', 'C']])),
      run(dialog, OWNER),
      run(chat, new Error('timed out')),
      run(done, OWNER),
    ]);
    expect(score).toMatchObject({ runs: 6, wrongBefore: 2, wrongAfter: 1, covered: 3, answered: 1 });
    expect(score.pass).toBe(false);
  });

  test('passes with no wrong answer, 90% answered and a quick 95th percentile', () => {
    const good = run(dialog, said('r', [['A'], ['B', 'C']]));
    const nine = Array.from({ length: 9 }, () => good);
    expect(scoreRuns([...nine, run(dialog, OWNER)]).pass).toBe(true);
    expect(scoreRuns([...nine.slice(1), run(dialog, OWNER)]).pass).toBe(false);
    expect(scoreRuns([...nine, run(owner, said('r', []))]).pass).toBe(false);
    expect(scoreRuns([run(dialog, said('r', [['A'], ['B', 'C']]), undefined, 15_000)]).pass).toBe(false);
  });

  test('a wrong answer that only the check stopped does not fail the run', () => {
    expect(scoreRuns([run(dialog, said('r', [['A'], ['B', 'C']])), run(owner, OWNER, said('r', []))]).pass).toBe(true);
  });
});
