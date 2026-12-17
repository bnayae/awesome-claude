import { describe, expect, test } from 'vitest';
import { EMPTY_HERD, type HerdState } from './herd.js';
import { PALETTE } from './design-tokens.js';
import { badgeMarkdown, badgeStats, dayKey, streak, type DayStats } from './stats.js';

const day = (shipped: number, failed = 0): DayStats => ({ shipped, failed, agentMs: 0 });
const at = (y: number, m: number, d: number, h = 12): number => new Date(y, m - 1, d, h).getTime();

test('dayKey is the zero-padded local date', () => {
  expect(dayKey(at(2026, 3, 5))).toBe('2026-03-05');
});

describe('streak, calendar days', () => {
  test('three days in a row', () => {
    expect(streak({ '2026-11-28': day(1), '2026-11-29': day(2), '2026-11-30': day(1) }, '2026-11-30', 'calendar')).toBe(3);
  });
  test('a gap yesterday: 1 when today shipped, 0 when not', () => {
    expect(streak({ '2026-11-28': day(1), '2026-11-30': day(1) }, '2026-11-30', 'calendar')).toBe(1);
    expect(streak({ '2026-11-28': day(1) }, '2026-11-30', 'calendar')).toBe(0);
  });
  test('nothing shipped yet today counts through yesterday', () => {
    expect(streak({ '2026-11-28': day(1), '2026-11-29': day(1), '2026-11-30': day(0, 2) }, '2026-11-30', 'calendar')).toBe(2);
  });
  test('a failed-only day breaks it', () => {
    expect(streak({ '2026-11-28': day(1), '2026-11-29': day(0, 1), '2026-11-30': day(1) }, '2026-11-30', 'calendar')).toBe(1);
  });
  test('across a month end', () => {
    expect(streak({ '2026-10-31': day(1), '2026-11-01': day(1) }, '2026-11-01', 'calendar')).toBe(2);
  });
});

describe('streak, working days', () => {
  // 2026-11-27 is a Friday, 2026-11-30 a Monday.
  test('a weekend neither breaks nor adds', () => {
    expect(streak({ '2026-11-27': day(1), '2026-11-28': day(0), '2026-11-30': day(1) }, '2026-11-30', 'workdays')).toBe(2);
  });
  test('weekend work does not add', () => {
    expect(streak({ '2026-11-27': day(1), '2026-11-29': day(3), '2026-11-30': day(1) }, '2026-11-30', 'workdays')).toBe(2);
  });
  test('an empty Wednesday breaks it', () => {
    expect(streak({ '2026-11-24': day(1), '2026-11-26': day(1), '2026-11-27': day(1) }, '2026-11-27', 'workdays')).toBe(2);
  });
});

describe('badgeStats', () => {
  const now = at(2026, 11, 30, 15);
  const state: HerdState = { ...EMPTY_HERD, today: { day: '2026-11-30', shipped: 3, failed: 1, agentMs: 600_000, fastestMs: 72_000 } };
  test('today from the state, the streak from earlier days', () => {
    expect(badgeStats(state, { '2026-11-29': day(4) }, now, 'calendar')).toEqual({ shipped: 3, successPercent: 75, streak: 2, fastestMs: 72_000, agentMs: 600_000 });
  });
  test('the stored entry for today is replaced by the live state', () => {
    expect(badgeStats(state, { '2026-11-30': day(0) }, now, 'calendar').streak).toBe(1);
  });
  test('a state from yesterday counts as an empty today', () => {
    const old: HerdState = { ...state, today: { ...state.today, day: '2026-11-29' } };
    expect(badgeStats(old, {}, now, 'calendar')).toMatchObject({ shipped: 0, successPercent: null, agentMs: 0 });
  });
});

describe('herd today', () => {
  test('shipped runs set fastest and add agent time; failed runs add time only', async () => {
    const { applyHookEvent } = await import('./herd.js');
    const resolve = (cwd: string) => ({ repo: { name: 'r', root: cwd }, place: { kind: 'branch' as const, name: 'm', path: cwd } });
    const t0 = at(2026, 11, 30, 10);
    let s = applyHookEvent(EMPTY_HERD, { event: 'SessionStart', sessionId: 'a', cwd: '/r' }, t0, resolve);
    s = applyHookEvent(s, { event: 'Stop', sessionId: 'a', cwd: '/r' }, t0 + 90_000, resolve);
    s = applyHookEvent(s, { event: 'SessionStart', sessionId: 'b', cwd: '/r' }, t0, resolve);
    s = applyHookEvent(s, { event: 'Stop', sessionId: 'b', cwd: '/r' }, t0 + 30_000, resolve);
    s = applyHookEvent(s, { event: 'SessionStart', sessionId: 'c', cwd: '/r' }, t0, resolve);
    s = applyHookEvent(s, { event: 'StopFailure', sessionId: 'c', cwd: '/r', error: 'x' }, t0 + 10_000, resolve);
    expect(s.today).toMatchObject({ day: '2026-11-30', shipped: 2, failed: 1, fastestMs: 30_000, agentMs: 130_000 });
  });
  test('a revived turn is timed from its new prompt', async () => {
    const { applyHookEvent } = await import('./herd.js');
    const resolve = (cwd: string) => ({ repo: { name: 'r', root: cwd }, place: { kind: 'branch' as const, name: 'm', path: cwd } });
    const t0 = at(2026, 11, 30, 10);
    let s = applyHookEvent(EMPTY_HERD, { event: 'SessionStart', sessionId: 'a', cwd: '/r' }, t0, resolve);
    s = applyHookEvent(s, { event: 'Stop', sessionId: 'a', cwd: '/r' }, t0 + 60_000, resolve);
    s = applyHookEvent(s, { event: 'UserPromptSubmit', sessionId: 'a', cwd: '/r' }, t0 + 600_000, resolve);
    s = applyHookEvent(s, { event: 'Stop', sessionId: 'a', cwd: '/r' }, t0 + 605_000, resolve);
    expect(s.today).toMatchObject({ shipped: 2, fastestMs: 5_000, agentMs: 65_000 });
  });
});

describe('badgeMarkdown', () => {
  test('with a success rate', () => {
    expect(badgeMarkdown({ shipped: 12, successPercent: 92, streak: 4, agentMs: 0 })).toBe(`![agents](https://img.shields.io/badge/agents-12%20shipped%20%C2%B7%2092%25-${PALETTE.dark.ok.slice(1)})`);
  });
  test('without one', () => {
    expect(badgeMarkdown({ shipped: 0, successPercent: null, streak: 0, agentMs: 0 })).toBe(`![agents](https://img.shields.io/badge/agents-0%20shipped-${PALETTE.dark.ok.slice(1)})`);
  });
});
