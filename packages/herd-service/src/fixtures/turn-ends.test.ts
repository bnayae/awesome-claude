import { LAST_MESSAGE_MAX } from '@herd/model';
import { describe, expect, test } from 'vitest';
import { TURN_END_CASES, type TurnEndCase } from './turn-ends.js';

const VERDICTS = ['waiting', 'next', 'done'] as const;
const of = (expected: TurnEndCase['expect']): readonly TurnEndCase[] => TURN_END_CASES.filter((c) => c.expect === expected);

describe('the turn ends', () => {
  test('at least 40 cases with unique ids, and at least 10 of each verdict', () => {
    expect(TURN_END_CASES.length).toBeGreaterThanOrEqual(40);
    expect(new Set(TURN_END_CASES.map((c) => c.id)).size).toBe(TURN_END_CASES.length);
    for (const verdict of VERDICTS) expect(of(verdict).length).toBeGreaterThanOrEqual(10);
  });

  test('each case has the expected parts of its verdict, and a message that a hook can send', () => {
    for (const { expect: verdict, options, suggests, end } of TURN_END_CASES) {
      expect(options !== undefined).toBe(verdict === 'waiting');
      expect(suggests !== undefined).toBe(verdict === 'next');
      expect(end.message.length).toBeLessThanOrEqual(LAST_MESSAGE_MAX);
    }
  });
});
