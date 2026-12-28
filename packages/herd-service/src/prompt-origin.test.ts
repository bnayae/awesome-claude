import { PROMPT_MAX } from '@herd/model';
import { beforeEach, expect, test } from 'vitest';
import { createPromptOrigins, type PromptOrigins } from './prompt-origin.js';

let now: number;
let origins: PromptOrigins;
beforeEach(() => {
  now = 1_000;
  origins = createPromptOrigins(() => now);
});

test('with no mod in the session no origin is known, so a prompt counts as the owner\'s', () => {
  origins.heard('s2');
  expect(origins.isOwner('s1', 'go')).toBe(true);
});

test('with the mod only a prompt that it told of is the owner\'s, once', () => {
  origins.heard('s1');
  expect(origins.isOwner('s1', 'go')).toBe(false);
  origins.typed('s1', ' go\n');
  expect(origins.isOwner('s1', 'go on')).toBe(false);
  expect(origins.isOwner('s1', 'go')).toBe(true);
  expect(origins.isOwner('s1', 'go')).toBe(false);
});

test('the first prompt that the mod tells of also says that it is there', () => {
  origins.typed('s1', 'go');
  expect(origins.isOwner('s1', 'other')).toBe(false);
  expect(origins.isOwner('s1', 'go')).toBe(true);
});

test('a long prompt is known by the part that the hook reports', () => {
  origins.typed('s1', 'x'.repeat(PROMPT_MAX + 1));
  expect(origins.isOwner('s1', 'x'.repeat(PROMPT_MAX))).toBe(true);
});

test('a long prompt that is cut in the middle of a character is known too', () => {
  const text = `${'x'.repeat(PROMPT_MAX - 1)}\u{1F600}`;
  origins.typed('s1', text.slice(0, PROMPT_MAX));
  expect(origins.isOwner('s1', `${'x'.repeat(PROMPT_MAX - 1)}\uFFFD`)).toBe(true);
});

test('a prompt that never came is forgotten after 30 s', () => {
  origins.typed('s1', 'go');
  now += 30_001;
  expect(origins.isOwner('s1', 'go')).toBe(false);
});

test('only the newest ten are kept', () => {
  for (let i = 0; i < 11; i += 1) origins.typed('s1', `p${String(i)}`);
  expect([origins.isOwner('s1', 'p0'), origins.isOwner('s1', 'p1')]).toEqual([false, true]);
});

test('a mod that was not heard for a minute does not run any more', () => {
  origins.heard('s1');
  now += 60_000;
  expect(origins.isOwner('s1', 'go')).toBe(false);
  now += 1;
  expect(origins.isOwner('s1', 'go')).toBe(true);
});

test('the end of the session forgets it', () => {
  origins.heard('s1');
  origins.ended('s1');
  expect(origins.isOwner('s1', 'go')).toBe(true);
});
