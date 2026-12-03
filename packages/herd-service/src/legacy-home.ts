import { existsSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { readServiceInfo } from './discovery.js';

export type LegacyHomeResult = 'moved' | 'no-legacy' | 'exists' | 'busy';

/** The data folder of the product's former name. */
export function legacyHome(): string {
  return path.join(homedir(), '.claude-fleet');
}

/**
 * Moves the legacy data folder to the new home by one rename. Never merges and never deletes:
 * a new folder that exists wins, a legacy folder whose service still runs waits for a later
 * start, and a rename that fails leaves both folders as they were.
 */
export function migrateLegacyHome(home: string, legacy: string, alive: (pid: number) => boolean): LegacyHomeResult {
  if (!existsSync(legacy)) return 'no-legacy';
  if (existsSync(home)) return 'exists';
  const pid = readServiceInfo(legacy)?.pid;
  if (pid !== undefined && alive(pid)) return 'busy';
  try {
    renameSync(legacy, home);
    return 'moved';
  } catch {
    return 'busy';
  }
}
