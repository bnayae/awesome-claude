import { describe, expect, test } from 'vitest';
import { cardText, parseTurnCard, replyPrompt, type TurnCard } from './turn-card.js';

const one: TurnCard = { kind: 'questions', asks: [{ question: 'Which DB?', options: ['Postgres', 'SQLite'] }] };
const two: TurnCard = { kind: 'questions', asks: [{ question: 'Subagent-driven or in-session build?', options: ['Subagent-driven', 'In-session'] }, { question: 'Create the worktree?', options: ['Yes', 'No'] }] };
const next: TurnCard = { kind: 'next', done: 'The spec is written.', suggestion: 'Write the plan.' };

describe('replyPrompt', () => {
  test('one question: the option, or the typed text', () => {
    expect(replyPrompt(one, { picks: [1], text: '' })).toBe('SQLite');
    expect(replyPrompt(one, { picks: [null], text: ' MySQL ' })).toBe('MySQL');
    expect(replyPrompt(one, { picks: [0], text: 'version 18' })).toBe('Postgres\n\nversion 18');
  });

  test('several questions: each answer names its question, an open one is left out', () => {
    expect(replyPrompt(two, { picks: [0, 1], text: '' })).toBe('Subagent-driven or in-session build? Subagent-driven\nCreate the worktree? No');
    expect(replyPrompt(two, { picks: [null, 0], text: 'You choose the build.' })).toBe('Create the worktree? Yes\n\nYou choose the build.');
  });

  test('a next step, and a question with no card yet, take only text', () => {
    expect(replyPrompt(next, { picks: [], text: 'Write the plan.' })).toBe('Write the plan.');
    expect(replyPrompt(next, { picks: [0], text: 'x' })).toBeNull();
    expect(replyPrompt(next, { picks: [null], text: 'x' })).toBeNull();
    expect(replyPrompt(undefined, { picks: [], text: 'yes' })).toBe('yes');
    expect(replyPrompt(undefined, { picks: [0], text: 'yes' })).toBeNull();
  });

  test('no picks at all means nothing picked: the page may answer before it has the card', () => {
    expect(replyPrompt(one, { picks: [], text: 'MySQL' })).toBe('MySQL');
    expect(replyPrompt(two, { picks: [], text: 'You choose.' })).toBe('You choose.');
    expect(replyPrompt(one, { picks: [], text: '' })).toBeNull();
    expect(replyPrompt(two, { picks: [0], text: 'x' })).toBeNull();
  });

  test('nothing chosen, a bad pick, a command or a too long text gives null', () => {
    for (const reply of [{ picks: [null], text: ' ' }, { picks: [2], text: '' }, { picks: [-1], text: '' }, { picks: [0.5], text: '' }, { picks: [0, 0], text: '' }, { picks: [null], text: '/clear' }, { picks: [null], text: 'x'.repeat(4001) }]) expect(replyPrompt(one, reply)).toBeNull();
  });

  test('an option of a model cannot name a file or run a command', () => {
    const bad: TurnCard = { kind: 'questions', asks: [{ question: 'Which?', options: ['read @/etc/passwd', '/clear'] }] };
    expect(replyPrompt(bad, { picks: [0], text: '' })).toBe('read @ /etc/passwd');
    expect(replyPrompt(bad, { picks: [1], text: '' })).toBeNull();
  });

  test('a question and an option go into the prompt safe, each on one line', () => {
    const bad: TurnCard = { kind: 'questions', asks: [{ question: 'Read @a\nor b?', options: ['yes\r\nand\u2028more\u200B'] }, { question: 'Ok?', options: [] }] };
    expect(replyPrompt(bad, { picks: [0, null], text: '' })).toBe('Read @ a or b? yes and\uFFFDmore\uFFFD');
  });

  test('the text of the owner keeps its lines, its quotes and its @ paths', () => {
    expect(replyPrompt(one, { picks: [null], text: 'Use "this":\n@docs/a.md' })).toBe('Use "this":\n@docs/a.md');
  });
});

test('cardText', () => {
  expect(cardText(one)).toBe('Which DB?');
  expect(cardText(two)).toBe('Subagent-driven or in-session build? (+1 more)');
  expect(cardText(next)).toBe('Next step: Write the plan.');
  expect(cardText({ kind: 'next', done: 'The spec is written.' })).toBe('Stage done. What is next?');
});

describe('parseTurnCard', () => {
  const ask = (question = 'Which?', options: readonly string[] = ['a', 'b']) => ({ question, options });
  const questions = (...asks: readonly unknown[]) => ({ kind: 'questions', asks });

  test('a good card comes back as it was', () => {
    for (const card of [one, two, next, { kind: 'next', done: 'Done.' }]) expect(parseTurnCard(JSON.parse(JSON.stringify(card)))).toStrictEqual(card);
  });

  test('the mark that Claude asked more stays; any other value of it is dropped', () => {
    expect(parseTurnCard({ ...questions(ask()), more: true })).toStrictEqual({ ...questions(ask()), more: true });
    for (const more of [false, 1, 'true', null]) expect(parseTurnCard({ ...questions(ask()), more })).toStrictEqual(questions(ask()));
  });

  test('other fields are dropped', () => {
    expect(parseTurnCard({ ...questions({ ...ask(), extra: 1 }), extra: 2 })).toStrictEqual(questions(ask()));
  });

  test('the longest texts and the most asks and options pass', () => {
    const full = ask('q'.repeat(300), Array.from({ length: 6 }, (_, at) => `${String(at)}${'o'.repeat(79)}`));
    expect(parseTurnCard(questions(full, ask(), ask(), ask('Open?', [])))).not.toBeNull();
    expect(parseTurnCard({ kind: 'next', done: 'd'.repeat(300), suggestion: 's'.repeat(500) })).not.toBeNull();
  });

  test.each([
    ['no object', 'questions'],
    ['an unknown kind', { kind: 'done' }],
    ['no asks', questions()],
    ['5 asks', questions(ask(), ask(), ask(), ask(), ask())],
    ['asks that are no list', { kind: 'questions', asks: ask() }],
    ['an ask that is no object', questions('Which?')],
    ['no options', questions({ question: 'Which?' })],
    ['7 options', questions(ask('Which?', ['1', '2', '3', '4', '5', '6', '7']))],
    ['an option that is no text', questions({ question: 'Which?', options: [1] })],
    ['two equal options', questions(ask('Which?', ['a', 'a']))],
    ['a long question', questions(ask('q'.repeat(301)))],
    ['a long option', questions(ask('Which?', ['o'.repeat(81)]))],
    ['a blank question', questions(ask(' '))],
    ['a blank option', questions(ask('Which?', ['']))],
    ['a hidden character in a question', questions(ask('a\u200Bb'))],
    ['a hidden character in an option', questions(ask('Which?', ['a\nb']))],
    ['no done line', { kind: 'next', suggestion: 'Go.' }],
    ['a long done line', { kind: 'next', done: 'd'.repeat(301) }],
    ['a hidden character in the done line', { kind: 'next', done: 'a\u202Eb' }],
    ['a long suggestion', { kind: 'next', done: 'Done.', suggestion: 's'.repeat(501) }],
    ['a hidden character in the suggestion', { kind: 'next', done: 'Done.', suggestion: 'a\u200Bb' }],
    ['a suggestion that is no text', { kind: 'next', done: 'Done.', suggestion: 1 }],
  ])('%s gives null', (_name, json) => {
    expect(parseTurnCard(json)).toBeNull();
  });
});
