import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Usage } from '@fleet/context-model';
import { fetchUsage, fleetHome, readServiceInfo, verifiedHealth } from '@fleet/fleet-service';
import { dayKey, isRecord, usageKeyOf, type ToolInput } from '@fleet/model';
import type { CatalogStore } from './store.js';

export const USAGE_DAYS = 30;
const DAY_MS = 86_400_000;
const HEALTH_TIMEOUT_MS = 500;
const USAGE_TIMEOUT_MS = 1_000;

/** Fleet's last 30 days (today is day 1), else the stored import, else null. Never starts Fleet, never throws. */
export async function readUsage(env: NodeJS.ProcessEnv, store: CatalogStore, now: number): Promise<Usage | null> {
  const fromFleet = await fleetUsage(env, now);
  if (fromFleet !== null) return { counts: fromFleet, partial: false };
  const imported = store.usageImport();
  return imported === undefined ? null : { counts: imported.counts, partial: true };
}

async function fleetUsage(env: NodeJS.ProcessEnv, now: number): Promise<Record<string, number> | null> {
  try {
    const info = readServiceInfo(fleetHome(env));
    if (info === null) return null;
    if ((await verifiedHealth(info, HEALTH_TIMEOUT_MS)) === null) return null;
    const days = await fetchUsage(info, USAGE_TIMEOUT_MS);
    if (days === null) return null;
    const counts: Record<string, number> = {};
    const date = new Date(now);
    for (let i = 0; i < USAGE_DAYS; i++) {
      const day = days[dayKey(date.getTime())];
      for (const [key, n] of Object.entries(day ?? {})) counts[key] = (counts[key] ?? 0) + n;
      date.setDate(date.getDate() - 1);
    }
    return counts;
  } catch {
    return null;
  }
}

/** Keeps the primitive values of a tool input. The rest cannot matter for a usage key. */
function primitiveInput(value: unknown): ToolInput {
  const out: Record<string, string | number | boolean | null> = {};
  if (!isRecord(value)) return out;
  for (const [key, v] of Object.entries(value)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) out[key] = v;
  }
  return out;
}

/** The usage keys of the tool uses on one transcript line. The format is undocumented, so every step is guarded. */
function keysOfLine(line: string, sinceMs: number): string[] {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return [];
  }
  if (!isRecord(json)) return [];
  const stamp = json['timestamp'];
  if (typeof stamp === 'string') {
    const at = Date.parse(stamp);
    if (!Number.isNaN(at) && at < sinceMs) return [];
  }
  const message = json['message'];
  const content = isRecord(message) ? message['content'] : undefined;
  if (!Array.isArray(content)) return [];
  const keys: string[] = [];
  for (const item of content) {
    if (!isRecord(item) || item['type'] !== 'tool_use') continue;
    const name = item['name'];
    if (typeof name !== 'string') continue;
    const key = usageKeyOf(name, primitiveInput(item['input']));
    if (key !== null) keys.push(key);
  }
  return keys;
}

async function countFile(file: string, sinceMs: number, counts: Record<string, number>): Promise<void> {
  const stream = createReadStream(file, { encoding: 'utf8' });
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      for (const key of keysOfLine(line, sinceMs)) counts[key] = (counts[key] ?? 0) + 1;
    }
  } catch {
    // A file that fails to read is skipped.
  } finally {
    stream.destroy();
  }
}

/** Counts skill, agent and MCP uses in `projectsDir/<project>/*.jsonl` since `sinceMs`. Never throws. */
export async function importTranscripts(projectsDir: string, sinceMs: number): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  try {
    for (const project of await readdir(projectsDir, { withFileTypes: true })) {
      if (!project.isDirectory()) continue;
      const dir = join(projectsDir, project.name);
      let files: string[];
      try {
        files = (await readdir(dir, { withFileTypes: true })).filter((f) => f.isFile() && f.name.endsWith('.jsonl')).map((f) => join(dir, f.name));
      } catch {
        continue;
      }
      for (const file of files) await countFile(file, sinceMs, counts);
    }
  } catch {
    // No projects folder: nothing to count.
  }
  return counts;
}

export function importSince(now: number): number {
  return now - USAGE_DAYS * DAY_MS;
}
