import type { ToolKind } from './activity.js';
import { CHART, type BarMinutes } from './design-tokens.js';

/** Epoch minutes, inclusive: `[first, last]`. */
export type MinuteRun = readonly [first: number, last: number];

/** What a session did in one minute: tool calls per kind, and the most subagents running at once. */
export interface MinuteDetail {
  readonly minute: number;
  readonly kinds: Partial<Record<ToolKind, number>>;
  readonly agents: number;
}

/** Minutes a session worked or waited, as runs of whole minutes. */
export interface Timeline {
  readonly working: readonly MinuteRun[];
  readonly waiting: readonly MinuteRun[];
  /** Per-minute detail of real work, sorted by minute. */
  readonly detail?: readonly MinuteDetail[];
}

export const MAX_RUNS = 2000;
export const MS_PER_MINUTE = 60_000;
const MAX_BARS = 48;
const BAR_SIZES = CHART.sizeStepsMin;

export const minuteOf = (ms: number): number => Math.floor(ms / MS_PER_MINUTE);

const EMPTY: Timeline = { working: [], waiting: [] };

function capRuns(runs: readonly MinuteRun[]): readonly MinuteRun[] {
  return runs.length > MAX_RUNS ? runs.slice(runs.length - MAX_RUNS) : runs;
}

/** Adds `minute` to the runs. Merges with the last run when they touch. Keeps at most 2000 runs. */
export function addMinute(runs: readonly MinuteRun[], minute: number): readonly MinuteRun[] {
  const last = runs[runs.length - 1];
  if (last === undefined) return [[minute, minute]];
  if (minute <= last[1]) return runs;
  if (minute === last[1] + 1) return [...runs.slice(0, -1), [last[0], minute]];
  return capRuns([...runs, [minute, minute]]);
}

/** Marks the minute of `now` (epoch ms) as worked. Keeps at most 2000 runs. */
export function markWorking(t: Timeline | undefined, now: number): Timeline {
  const base = t ?? EMPTY;
  const working = addMinute(base.working, minuteOf(now));
  return working === base.working ? base : { ...base, working };
}

/** Marks the minute as worked and records the tool kind and subagent count in the minute's detail. Keeps at most 2000 minutes. */
export function markWork(t: Timeline | undefined, now: number, work: { kind?: ToolKind; agents: number }): Timeline {
  const marked = markWorking(t, now);
  const minute = minuteOf(now);
  const detail = marked.detail ?? [];
  const found = detail.find((d) => d.minute === minute);
  const before: MinuteDetail = found ?? { minute, kinds: {}, agents: 0 };
  const { kind } = work;
  const after: MinuteDetail = {
    minute,
    kinds: kind === undefined ? before.kinds : { ...before.kinds, [kind]: (before.kinds[kind] ?? 0) + 1 },
    agents: Math.max(before.agents, work.agents),
  };
  const next = found === undefined ? [...detail, after].sort((a, b) => a.minute - b.minute) : detail.map((d) => (d === found ? after : d));
  return { ...marked, detail: next.length > MAX_RUNS ? next.slice(next.length - MAX_RUNS) : next };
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

/** Smallest bar size (minutes) that fits the span in `maxBars` bars (default 48, the session chart). */
export function barMinutesFor(durationMs: number, maxBars: number = MAX_BARS): BarMinutes {
  const minutes = Math.ceil(durationMs / MS_PER_MINUTE);
  return BAR_SIZES.find((size) => Math.ceil(minutes / size) <= maxBars) ?? 30;
}
