import { expect, it } from 'vitest';
import { autoEnabled, summaryEnabled } from './kill-switch.js';

it('summary is on unless HERD_SUMMARY=off', () => {
  expect(summaryEnabled({})).toBe(true);
  expect(summaryEnabled({ HERD_SUMMARY: 'on' })).toBe(true);
  expect(summaryEnabled({ HERD_SUMMARY: 'off' })).toBe(false);
});

it('automatic answers are off with HERD_AUTO=off or HERD_SUMMARY=off', () => {
  expect(autoEnabled({})).toBe(true);
  expect(autoEnabled({ HERD_AUTO: 'off' })).toBe(false);
  expect(autoEnabled({ HERD_SUMMARY: 'off' })).toBe(false);
  expect(autoEnabled({ HERD_AUTO: 'on', HERD_SUMMARY: 'on' })).toBe(true);
});
