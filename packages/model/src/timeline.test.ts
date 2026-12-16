import { describe, expect, it } from 'vitest';
import { addWaiting, barMinutesFor, markWorking, type Timeline } from './timeline.js';

const MIN = 60_000;

describe('barMinutesFor', () => {
  // The caller names the bar limit: there is no default chart size.
  it.each([
    [47 * MIN, 48, 1],
    [49 * MIN, 48, 2],
    [(3 * 60 + 23) * MIN, 48, 5],
    [24 * 60 * MIN, 48, 30],
    [48 * 60 * MIN, 48, 30],
    [24 * MIN, 24, 1],
    [25 * MIN, 24, 2],
  ])('%i ms in %i bars -> %i', (ms, maxBars, expected) => {
    expect(barMinutesFor(ms, maxBars)).toBe(expected);
  });
});

describe('markWorking', () => {
  it('keeps one run inside the same minute', () => {
    const t = markWorking(markWorking(undefined, 5 * MIN + 1), 5 * MIN + 50_000);
    expect(t.working).toEqual([[5, 5]]);
  });
  it('extends on the next minute', () => {
    expect(markWorking(markWorking(undefined, 5 * MIN), 6 * MIN).working).toEqual([[5, 6]]);
  });
  it('opens a new run after a gap of 2 minutes', () => {
    expect(markWorking(markWorking(undefined, 5 * MIN), 8 * MIN).working).toEqual([[5, 5], [8, 8]]);
  });
  it('keeps at most 2000 runs and drops the oldest', () => {
    let t: Timeline | undefined;
    for (let i = 0; i < 2001; i += 1) t = markWorking(t, i * 3 * MIN);
    expect(t?.working).toHaveLength(2000);
    expect(t?.working[0]).toEqual([3, 3]);
  });
  it('keeps waiting runs', () => {
    const t = addWaiting(undefined, 2 * MIN, 4 * MIN);
    expect(markWorking(t, 9 * MIN).waiting).toEqual([[2, 4]]);
  });
});

describe('addWaiting', () => {
  it('adds a run from ms to ms', () => {
    expect(addWaiting(undefined, 2 * MIN, 4 * MIN + 5).waiting).toEqual([[2, 4]]);
  });
  it('merges with an overlapping last run', () => {
    expect(addWaiting(addWaiting(undefined, 2 * MIN, 4 * MIN), 4 * MIN, 6 * MIN).waiting).toEqual([[2, 6]]);
  });
});
