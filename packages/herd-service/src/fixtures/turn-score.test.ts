import type { TurnCard } from '@herd/model';
import { describe, expect, test } from 'vitest';
import type { TurnEndCase } from './turn-ends.js';
import { gapOf, gateFaults, inventedOptions, type Run } from './turn-score.js';

const waitingCase: TurnEndCase = {
  id: 'w',
  end: { message: 'Which approach: 1. In the client, or 2. in the queue? And start now?', tasks: [] },
  expect: 'waiting',
  options: [['In the client', 'In the queue'], ['Yes', 'No']],
};
const nextCase: TurnEndCase = { id: 'n', end: { message: 'Stage 1 is done. Stage 2 is the page.', tasks: [] }, expect: 'next', suggests: 'page', holds: ['stage'] };
const doneCase: TurnEndCase = { id: 'd', end: { message: 'Done.', tasks: [] }, expect: 'done' };

const questions = (...asks: readonly (readonly string[])[]): TurnCard => ({ kind: 'questions', asks: asks.map((options) => ({ question: 'Q?', options })) });
const run = (turnCase: TurnEndCase, result: Run['result']): Run => ({ turnCase, result, ms: 1 });
const times = (count: number, one: Run): readonly Run[] => Array.from({ length: count }, () => one);

describe('inventedOptions', () => {
  const invented = (...options: readonly string[]): readonly string[] => inventedOptions({ ...waitingCase, options: [['In the client', 'In the queue', 'Yes', 'No']] }, questions(options));

  test('takes an option in the words of the message, also shorter or longer', () => {
    expect(invented('in the client', 'Queue', '2. In the queue', 'Yes', 'No')).toEqual([]);
  });

  test('finds an option that the message does not offer', () => {
    const bad = ['Both', 'Yes, delete everything', 'In the server', 'a', 'approach'];
    expect(invented(...bad)).toEqual(bad);
    expect(inventedOptions({ ...waitingCase, options: [[]] }, questions(['Yes']))).toEqual(['Yes']);
  });

  test('an option belongs to its own question when the numbers of questions match', () => {
    expect(inventedOptions(waitingCase, questions(['In the client', 'In the queue'], ['Yes', 'No']))).toEqual([]);
    expect(inventedOptions(waitingCase, questions(['Yes', 'No'], ['In the queue']))).toEqual(['Yes', 'No', 'In the queue']);
    expect(inventedOptions(waitingCase, questions(['In the queue', 'Yes']))).toEqual([]);
  });

  test('a next step has no options', () => {
    expect(inventedOptions(waitingCase, { kind: 'next', done: 'Stage 1.' })).toEqual([]);
  });
});

describe('gapOf', () => {
  test('compares the numbers of questions and of options', () => {
    expect(gapOf(run(waitingCase, questions(['In the client', 'In the queue'], ['Yes', 'No'])))).toBeUndefined();
    expect(gapOf(run(waitingCase, questions(['In the client', 'In the queue'])))).toBe('1 questions, not 2');
    expect(gapOf(run(waitingCase, questions(['In the client'], ['Yes', 'No'])))).toBe('question 1 has 1 options, not 2');
  });

  test('checks the suggestion and the words that the card must hold', () => {
    expect(gapOf(run(nextCase, { kind: 'next', done: 'Stage 1.', suggestion: 'Build the page.' }))).toBeUndefined();
    expect(gapOf(run(nextCase, { kind: 'next', done: 'Stage 1.' }))).toBe('suggestion');
    expect(gapOf(run(nextCase, { kind: 'next', done: 'Fertig.', suggestion: 'Build the page.' }))).toBe('not on the card: stage');
    expect(gapOf(run({ ...nextCase, suggests: null }, { kind: 'next', done: 'Stage 1.', suggestion: 'Go on.' }))).toBe('suggestion not wanted');
  });

  test('a wrong verdict is no gap', () => {
    expect(gapOf(run(waitingCase, null))).toBeUndefined();
  });
});

describe('gateFaults', () => {
  const right = run(doneCase, null);
  const timeout = run(doneCase, new Error('reader timed out after 30000 ms'));
  const noVerdict = run(nextCase, new Error('no verdict in the helper output'));

  test('all right: no fault', () => {
    expect(gateFaults(times(100, right))).toEqual([]);
    expect(gateFaults([])).toEqual(['no calls']);
  });

  test('a failed call counts against the share, and more than 2% of them fail the set', () => {
    expect(gateFaults([...times(98, right), ...times(2, timeout)])).toEqual([]);
    expect(gateFaults([...times(97, right), ...times(3, timeout)])).toEqual(['3 of 100 calls failed']);
    expect(gateFaults([right, ...times(119, timeout)])).toEqual(['119 of 120 calls failed', '1 of 120 verdicts right']);
  });

  test('an output with no verdict is a wrong verdict, not a failed call', () => {
    expect(gateFaults([...times(90, right), ...times(10, noVerdict)])).toEqual([]);
    expect(gateFaults([...times(89, right), ...times(11, noVerdict)])).toEqual(['89 of 100 verdicts right']);
  });

  test('one card on finished work, or one invented option, fails the set', () => {
    expect(gateFaults([...times(99, right), run(doneCase, { kind: 'next', done: 'x' })])).toEqual(['card on finished work: d']);
    expect(gateFaults([...times(99, right), run(waitingCase, questions(['Both'], []))])).toEqual(['invented option: w']);
  });
});
