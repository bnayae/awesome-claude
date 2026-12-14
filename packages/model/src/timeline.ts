/** Epoch minutes, inclusive: `[first, last]`. */
export type MinuteRun = readonly [first: number, last: number];

/** Minutes a session worked or waited, as runs of whole minutes. */
export interface Timeline {
  readonly working: readonly MinuteRun[];
  readonly waiting: readonly MinuteRun[];
}

export const MAX_RUNS = 2000;
export const MS_PER_MINUTE = 60_000;
const MAX_BARS = 48;
const BAR_SIZES = [1, 2, 5, 10, 15, 30] as const;

export const minuteOf = (ms: number): number => Math.floor(ms / MS_PER_MINUTE);

const EMPTY: Timeline = { working: [], waiting: [] };

function capRuns(runs: readonly MinuteRun[]): readonly MinuteRun[] {
  return runs.length > MAX_RUNS ? runs.slice(runs.length - MAX_RUNS) : runs;
}

/** Marks the minute of `now` (epoch ms) as worked. Keeps at most 2000 runs. */
export function markWorking(t: Timeline | undefined, now: number): Timeline {
  const base = t ?? EMPTY;
  const minute = minuteOf(now);
  const last = base.working[base.working.length - 1];
  if (last === undefined) return { ...base, working: [[minute, minute]] };
  if (minute <= last[1]) return base;
  if (minute === last[1] + 1) return { ...base, working: [...base.working.slice(0, -1), [last[0], minute]] };
  return { ...base, working: capRuns([...base.working, [minute, minute]]) };
}

/** Marks the minutes from `from` to `to` (epoch ms) as waiting. Merges with the last run when they touch. */
export function addWaiting(t: Timeline | undefined, from: number, to: number): Timeline {
  const base = t ?? EMPTY;
  const first = minuteOf(from);
  const lastMinute = minuteOf(to);
  if (lastMinute < first) return base;
  const last = base.waiting[base.waiting.length - 1];
  if (last !== undefined && first <= last[1] + 1) {
    return { ...base, waiting: [...base.waiting.slice(0, -1), [Math.min(last[0], first), Math.max(last[1], lastMinute)]] };
  }
  return { ...base, waiting: capRuns([...base.waiting, [first, lastMinute]]) };
}

/** Smallest bar size (minutes) that fits the session in 48 bars. */
export function barMinutesFor(durationMs: number): 1 | 2 | 5 | 10 | 15 | 30 {
  const minutes = Math.ceil(durationMs / MS_PER_MINUTE);
  return BAR_SIZES.find((size) => Math.ceil(minutes / size) <= MAX_BARS) ?? 30;
}
