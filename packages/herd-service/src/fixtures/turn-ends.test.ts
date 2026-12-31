import { LAST_MESSAGE_MAX } from '@herd/model';
import { describe, expect, test } from 'vitest';
import { inventedOptions, TURN_END_CASES, type TurnEndCase } from './turn-ends.js';

const VERDICTS = ['waiting', 'next', 'done'] as const;
const of = (expected: TurnEndCase['expect']): readonly TurnEndCase[] => TURN_END_CASES.filter((c) => c.expect === expected);

describe('the turn ends', () => {
  test('at least 40 cases with unique ids, and at least 10 of each verdict', () => {
    expect(TURN_END_CASES.length).toBeGreaterThanOrEqual(40);
    expect(new Set(TURN_END_CASES.map((c) => c.id)).size).toBe(TURN_END_CASES.length);
    for (const verdict of VERDICTS) expect(of(verdict).length).toBeGreaterThanOrEqual(10);
  });

  test('10 are held out, with at least 3 of each verdict', () => {
    expect(TURN_END_CASES.filter((c) => c.heldOut)).toHaveLength(10);
    for (const verdict of VERDICTS) expect(of(verdict).filter((c) => c.heldOut).length).toBeGreaterThanOrEqual(3);
  });

  test('each case has the expected parts of its verdict, and a message that a hook can send', () => {
    for (const { expect: verdict, options, suggests, end } of TURN_END_CASES) {
      expect(options !== undefined).toBe(verdict === 'waiting');
      expect(suggests !== undefined).toBe(verdict === 'next');
      expect(end.message.length).toBeLessThanOrEqual(LAST_MESSAGE_MAX);
    }
  });
});

describe('inventedOptions', () => {
  const turnCase: TurnEndCase = {
    id: 'x',
    end: { message: 'Which approach: 1. In the client, or 2. in the queue? And start now?', tasks: [] },
    expect: 'waiting',
    options: [['In the client', 'In the queue'], ['Yes', 'No']],
  };
  const invented = (...options: readonly string[]): readonly string[] => inventedOptions(turnCase, { kind: 'questions', asks: [{ question: 'Q?', options }] });

  test('takes an option in the words of the message, also shorter or longer', () => {
    expect(invented('in the client', 'Queue', '2. In the queue', 'Yes', 'No')).toEqual([]);
  });

  test('finds an option that the message does not offer', () => {
    expect(invented('Both', 'Yes, delete everything', 'In the server', 'a', 'approach')).toEqual(['Both', 'Yes, delete everything', 'In the server', 'a', 'approach']);
    expect(inventedOptions({ ...turnCase, options: [[]] }, { kind: 'questions', asks: [{ question: 'Q?', options: ['Yes'] }] })).toEqual(['Yes']);
  });

  test('a next step has no options', () => {
    expect(inventedOptions(turnCase, { kind: 'next', done: 'Stage 1.' })).toEqual([]);
  });
});
