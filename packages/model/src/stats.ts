import type { HerdState } from './herd.js';
import { PALETTE } from './design-tokens.js';
import { isRecord, num } from './guards.js';

/** One day's numbers, as kept in the stats file. */
export interface DayStats {
  readonly shipped: number;
  readonly failed: number;
  /** Shortest shipped run that day. */
  readonly fastestMs?: number;
  /** Sum of the run times of everything that ended that day. */
  readonly agentMs: number;
}

/** Local date, `YYYY-MM-DD`. */
export type DayKey = string;

export type StreakMode = 'calendar' | 'workdays';

/** The badge card's numbers (spec 6.5). */
export interface BadgeStats {
  readonly shipped: number;
  readonly successPercent: number | null;
  readonly streak: number;
  readonly fastestMs?: number;
  readonly agentMs: number;
  /** Only when a source gives token counts (spec 7). */
  readonly tokens?: number;
}

/** Parses one day entry from outside data; null when malformed. */
export function parseDayStats(value: unknown): DayStats | null {
  if (!isRecord(value)) return null;
  const shipped = num(value, 'shipped');
  const failed = num(value, 'failed');
  const agentMs = num(value, 'agentMs');
  const fastestMs = num(value, 'fastestMs');
  if (shipped === undefined || failed === undefined || agentMs === undefined) return null;
  return fastestMs === undefined ? { shipped, failed, agentMs } : { shipped, failed, agentMs, fastestMs };
}

/** Parses a `{ day: DayStats }` record, dropping malformed entries. */
export function parseDays(value: unknown): Record<DayKey, DayStats> {
  const days: Record<DayKey, DayStats> = {};
  if (!isRecord(value)) return days;
  for (const [key, entry] of Object.entries(value)) {
    const day = parseDayStats(entry);
    if (day !== null) days[key] = day;
  }
  return days;
}

export function dayKey(ms: number): DayKey {
  const d = new Date(ms);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function previousDay(key: DayKey): DayKey {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) - 1, 12).getTime());
}

function isWeekend(key: DayKey): boolean {
  const [y, m, d] = key.split('-').map(Number);
  const weekday = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12).getDay();
  return weekday === 0 || weekday === 6;
}

/**
 * Days in a row with at least one shipped agent, ending today. Today with nothing shipped yet does
 * not break it: the count runs through yesterday. With `workdays`, Saturdays and Sundays are
 * skipped: they neither break nor add (spec 13.2 is open; the owner picks the default).
 */
export function streak(days: Readonly<Record<DayKey, DayStats>>, today: DayKey, mode: StreakMode): number {
  const counts = (key: DayKey): boolean => !(mode === 'workdays' && isWeekend(key));
  const shipped = (key: DayKey): boolean => (days[key]?.shipped ?? 0) > 0;
  let key = today;
  if (!shipped(key) || !counts(key)) key = previousDay(key);
  let n = 0;
  // 4000 days is far beyond any stats file (the service keeps 400).
  for (let i = 0; i < 4000; i++) {
    if (counts(key)) {
      if (!shipped(key)) break;
      n += 1;
    }
    key = previousDay(key);
  }
  return n;
}

export function badgeStats(state: HerdState, days: Readonly<Record<DayKey, DayStats>>, nowMs: number, mode: StreakMode): BadgeStats {
  const todayKey = dayKey(nowMs);
  const isToday = state.today.day === todayKey;
  const live: DayStats = isToday ? state.today : { shipped: 0, failed: 0, agentMs: 0 };
  const merged: Record<DayKey, DayStats> = { ...days, [todayKey]: live };
  const ended = live.shipped + live.failed;
  return {
    shipped: live.shipped,
    successPercent: ended === 0 ? null : Math.round((live.shipped / ended) * 100),
    streak: streak(merged, todayKey, mode),
    ...(live.fastestMs === undefined ? {} : { fastestMs: live.fastestMs }),
    agentMs: live.agentMs,
  };
}

/** A shields.io badge as Markdown (spec 6.5). Nothing is fetched or sent unless the user pastes it. */
export function badgeMarkdown(stats: BadgeStats): string {
  const label = stats.successPercent === null ? `${String(stats.shipped)} shipped` : `${String(stats.shipped)} shipped · ${String(stats.successPercent)}%`;
  // The shipped colour: the ok tone, without its `#` (shields.io takes bare hex).
  return `![agents](https://img.shields.io/badge/agents-${encodeURIComponent(label)}-${PALETTE.dark.ok.slice(1)})`;
}
