import { PROMPT_MAX } from '@herd/model';
import { beforeEach, describe, expect, test } from 'vitest';
import { createPromptOrigins, SESSIONS_MAX, type PromptOrigins } from './prompt-origin.js';

let now: number;
let origins: PromptOrigins;
let timers: Map<() => void, number>;
beforeEach(() => {
  now = 1_000;
  timers = new Map();
  origins = createPromptOrigins(() => now, (ms, run) => {
    timers.set(run, now + ms);
    return () => { timers.delete(run); };
  });
});

test('with no mod in the session no origin is known, so a prompt counts as the owner\'s', () => {
  origins.heard('s2');
  expect(origins.isOwner('s1', 'go')).toBe(true);
});

test('with the mod only a prompt that it told of is the owner\'s, once', () => {
  origins.heard('s1');
  expect(origins.isOwner('s1', 'stop')).toBe(false);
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
  // A timer drops it, not the next call: nothing else may ever come from this session.
  expect([...timers.values()]).toEqual([now + 30_000]);
  now += 30_000;
  for (const run of timers.keys()) run();
  expect(origins.isOwner('s1', 'go')).toBe(false);
});

test('no timer is left of a prompt that came, that was pushed out, of a session that ended, and after stop', () => {
  origins.typed('s1', 'go');
  origins.isOwner('s1', 'go');
  expect(timers.size).toBe(0);
  for (let i = 0; i < 12; i += 1) origins.typed('s1', 'go');
  expect(timers.size).toBe(10);
  origins.ended('s1');
  expect(timers.size).toBe(0);
  origins.typed('s1', 'go');
  origins.stop();
  expect(timers.size).toBe(0);
});

test('the session that was not heard for the longest time goes when there are too many', () => {
  origins.typed('s1', 'go');
  origins.heard('s2');
  origins.heard('s1');
  for (let i = 0; i < SESSIONS_MAX - 1; i += 1) origins.heard(`p${String(i)}`);
  expect([origins.isOwner('s2', 'x'), origins.isOwner('s1', 'x')]).toEqual([true, false]);
  origins.heard('new');
  expect(timers.size).toBe(0);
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

describe('the owner\'s prompt that the mod tells of after its hook', () => {
  beforeEach(() => {
    origins.heard('s1');
    expect(origins.isOwner('s1', 'go', true, 3)).toBe(false);
  });

  test('is found once, with what was known at its hook, and does not stand for a later one', () => {
    expect(origins.typed('s1', ' go')).toEqual({ count: 3 });
    expect(origins.typed('s1', 'go')).toBeUndefined();
  });
  test('its text is forgotten after 30 s', () => {
    expect([...timers.values()]).toEqual([31_000]);
    for (const run of [...timers.keys()]) run();
    expect(origins.typed('s1', 'go')).toBeUndefined();
  });
  test.each([['another prompt', 'stop'], ['the owner\'s next prompt', 'typed']])('not when %s came after it', (_name, prompt) => {
    origins.typed('s1', 'typed');
    origins.isOwner('s1', prompt, true, 4);
    expect(origins.typed('s1', 'go')).toBeUndefined();
  });
  test('no timer is left after the end of the session', () => {
    origins.ended('s1');
    expect(timers.size).toBe(0);
  });
});

test('a text that the owner sent is known until its hook comes', () => {
  expect(origins.isTyped('s1', 'go')).toBe(false);
  origins.typed('s1', ' go\n');
  expect(origins.isTyped('s1', 'go')).toBe(true);
  expect(origins.isTyped('s2', 'go')).toBe(false);
  origins.isOwner('s1', 'go');
  expect(origins.isTyped('s1', 'go')).toBe(false);
});

test('the last prompt, when it holds a text that was the owner\'s, gives its count once', () => {
  origins.heard('s1');
  expect(origins.holds('s1', 'Red')).toBeUndefined();
  origins.isOwner('s1', 'Red Be brief.', true, 3);
  expect(origins.holds('s1', 'Blue')).toBeUndefined();
  expect(origins.holds('s1', 'Red')).toEqual({ count: 3 });
  expect(origins.holds('s1', 'Red')).toBeUndefined();
});
