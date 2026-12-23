import { describe, expect, test } from 'vitest';
import { ANSWER_MAX, parseAskAnswer, parseAskSpec, type AskSpec } from './ask.js';

const choice: AskSpec = { kind: 'choice', question: 'Which?', options: ['a', 'b'] };
const approval: AskSpec = { kind: 'approval', question: 'Ship it?' };
const text: AskSpec = { kind: 'text', question: 'Name?' };

describe('parseAskSpec', () => {
  test('accepts one of each kind', () => {
    expect(parseAskSpec({ kind: 'choice', question: 'Which?', detail: 'why', options: ['a', 'b'] })).toEqual({ kind: 'choice', question: 'Which?', detail: 'why', options: ['a', 'b'] });
    expect(parseAskSpec({ kind: 'approval', question: 'Ship it?', link: 'https://example.com/pr/1' })).toEqual({ kind: 'approval', question: 'Ship it?', link: 'https://example.com/pr/1' });
    expect(parseAskSpec({ kind: 'text', question: 'Name?' })).toEqual(text);
  });
  test('rejects bad shapes and limits', () => {
    expect(parseAskSpec({ kind: 'poll', question: 'q' })).toBeNull();
    expect(parseAskSpec({ kind: 'choice', question: 'q', options: ['a'] })).toBeNull();
    expect(parseAskSpec({ kind: 'choice', question: 'q', options: ['1', '2', '3', '4', '5', '6', '7'] })).toBeNull();
    expect(parseAskSpec({ kind: 'choice', question: 'q', options: ['a', 5] })).toBeNull();
    expect(parseAskSpec({ kind: 'choice', question: 'q', options: ['a', ''] })).toBeNull();
    expect(parseAskSpec({ kind: 'choice', question: 'q', options: ['a', 'x'.repeat(81)] })).toBeNull();
    expect(parseAskSpec({ kind: 'text', question: 'x'.repeat(501) })).toBeNull();
    expect(parseAskSpec({ kind: 'text', question: '' })).toBeNull();
    expect(parseAskSpec({ kind: 'text', question: 'q', detail: 'x'.repeat(2001) })).toBeNull();
    expect(parseAskSpec({ kind: 'text', question: 'q', detail: 5 })).toBeNull();
    expect(parseAskSpec({ kind: 'approval', question: 'q', link: 'x'.repeat(513) })).toBeNull();
    expect(parseAskSpec('nope')).toBeNull();
  });
});

describe('parseAskAnswer', () => {
  test('choice must be a listed label', () => {
    expect(parseAskAnswer({ kind: 'choice', choice: 'a' }, choice)).toEqual({ kind: 'choice', choice: 'a' });
    expect(parseAskAnswer({ kind: 'choice', choice: 'z' }, choice)).toBeNull();
  });
  test('choice: the user\'s own answer comes back as other', () => {
    expect(parseAskAnswer({ kind: 'choice', other: 'commit and merge' }, choice)).toEqual({ kind: 'choice', other: 'commit and merge' });
    expect(parseAskAnswer({ kind: 'choice', other: 'x'.repeat(ANSWER_MAX) }, choice)).toEqual({ kind: 'choice', other: 'x'.repeat(ANSWER_MAX) });
  });
  test('choice: a bad other is refused', () => {
    expect(parseAskAnswer({ kind: 'choice', other: '' }, choice)).toBeNull();
    expect(parseAskAnswer({ kind: 'choice', other: 'x'.repeat(ANSWER_MAX + 1) }, choice)).toBeNull();
    expect(parseAskAnswer({ kind: 'choice', other: 5 }, choice)).toBeNull();
    expect(parseAskAnswer({ kind: 'choice' }, choice)).toBeNull();
  });
  test('choice: when a choice key is present, only it counts', () => {
    expect(parseAskAnswer({ kind: 'choice', choice: 'a', other: 'more' }, choice)).toEqual({ kind: 'choice', choice: 'a' });
    expect(parseAskAnswer({ kind: 'choice', choice: 'z', other: 'more' }, choice)).toBeNull();
    expect(parseAskAnswer({ kind: 'choice', choice: 5, other: 'more' }, choice)).toBeNull();
    expect(parseAskAnswer({ kind: 'choice', choice: undefined, other: 'more' }, choice)).toBeNull();
  });
  test('other answers only a choice', () => {
    expect(parseAskAnswer({ kind: 'text', other: 'x' }, { kind: 'text', question: 'Name?' })).toBeNull();
    expect(parseAskAnswer({ kind: 'approval', other: 'x' }, { kind: 'approval', question: 'Ship it?' })).toBeNull();
  });
  test('approval: approve, reject with an empty reason, and limits', () => {
    expect(parseAskAnswer({ kind: 'approval', decision: 'approve' }, approval)).toEqual({ kind: 'approval', decision: 'approve' });
    expect(parseAskAnswer({ kind: 'approval', decision: 'reject', reason: '' }, approval)).toEqual({ kind: 'approval', decision: 'reject', reason: '' });
    expect(parseAskAnswer({ kind: 'approval', decision: 'reject', reason: 'x'.repeat(4001) }, approval)).toBeNull();
    expect(parseAskAnswer({ kind: 'approval', decision: 'reject' }, approval)).toBeNull();
    expect(parseAskAnswer({ kind: 'approval', decision: 'maybe' }, approval)).toBeNull();
  });
  test('text may not be empty or too long', () => {
    expect(parseAskAnswer({ kind: 'text', text: 'hi' }, text)).toEqual({ kind: 'text', text: 'hi' });
    expect(parseAskAnswer({ kind: 'text', text: '' }, text)).toBeNull();
    expect(parseAskAnswer({ kind: 'text', text: 'x'.repeat(4001) }, text)).toBeNull();
  });
  test('the answer kind must match the spec kind', () => {
    expect(parseAskAnswer({ kind: 'choice', choice: 'a' }, approval)).toBeNull();
    expect(parseAskAnswer(null, text)).toBeNull();
  });
});
