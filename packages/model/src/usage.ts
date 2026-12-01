import type { DayKey } from './stats.js';
import { isRecord } from './guards.js';
import type { ToolInput } from './hook-event.js';

/** Per day, how often each skill, subagent or MCP server was used. Keys come from `usageKeyOf`. */
export type UsageDays = Readonly<Record<DayKey, Readonly<Record<string, number>>>>;

/** Days kept: the catalog shows the last 30. */
export const USAGE_KEEP_DAYS = 35;

const MCP_PREFIX = 'mcp__';

function text(input: ToolInput, key: string): string | null {
  const value = input[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * What a tool call counts as: `skill:<name>`, `agent:<type>` or `mcp:<server>` (server part kept raw).
 * Null for any other tool or an empty name.
 */
export function usageKeyOf(toolName: string, input: ToolInput): string | null {
  if (toolName === 'Skill') {
    const skill = text(input, 'skill');
    return skill === null ? null : `skill:${skill}`;
  }
  if (toolName === 'Agent' || toolName === 'Task') {
    const type = text(input, 'subagent_type');
    return type === null ? null : `agent:${type}`;
  }
  if (toolName.startsWith(MCP_PREFIX)) {
    const rest = toolName.slice(MCP_PREFIX.length);
    const end = rest.indexOf('__');
    return end > 0 ? `mcp:${rest.slice(0, end)}` : null;
  }
  return null;
}

/** Adds one use of `key` on `day`; keeps the newest 35 days. */
export function addUsage(days: UsageDays, day: DayKey, key: string): UsageDays {
  const today = days[day] ?? {};
  const merged: UsageDays = { ...days, [day]: { ...today, [key]: (today[key] ?? 0) + 1 } };
  const keep = new Set(Object.keys(merged).sort().slice(-USAGE_KEEP_DAYS));
  return Object.fromEntries(Object.entries(merged).filter(([k]) => keep.has(k)));
}

/** Parses `{ day: { key: count } }` from outside data, dropping malformed days and counts. */
export function parseUsageDays(value: unknown): UsageDays {
  const days: Record<DayKey, Record<string, number>> = {};
  if (!isRecord(value)) return days;
  for (const [day, entry] of Object.entries(value)) {
    if (!isRecord(entry)) continue;
    const counts: Record<string, number> = {};
    for (const [key, count] of Object.entries(entry)) {
      if (typeof count === 'number' && Number.isInteger(count) && count >= 0) counts[key] = count;
    }
    days[day] = counts;
  }
  return days;
}
