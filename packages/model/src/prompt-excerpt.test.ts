import { describe, expect, test } from 'vitest';
import { promptExcerpt } from './prompt-excerpt.js';

describe('promptExcerpt', () => {
  test('keeps a short prompt', () => {
    expect(promptExcerpt('fix the bug')).toEqual({ text: 'fix the bug', cut: false });
  });
  test('keeps 3 lines and marks the cut', () => {
    expect(promptExcerpt('a\nb\nc\nd\ne')).toEqual({ text: 'a\nb\nc\n...', cut: true });
  });
  test('skips blank lines and trims', () => {
    expect(promptExcerpt('  a  \n\n   \nb')).toEqual({ text: 'a\nb', cut: false });
  });
  test('cuts a long line at 120 characters', () => {
    expect(promptExcerpt('x'.repeat(50_000))).toEqual({ text: `${'x'.repeat(120)}\n...`, cut: true });
  });
  test('gives nothing for white space', () => {
    expect(promptExcerpt('   \n\n')).toEqual({ text: '', cut: false });
  });
  test('returns a prompt that starts with a flag as text', () => {
    expect(promptExcerpt('--model x')).toEqual({ text: '--model x', cut: false });
  });
});
