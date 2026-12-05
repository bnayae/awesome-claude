import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { readServiceInfo, type ServiceInfo } from './discovery.js';

/**
 * - moved: the legacy folder is the home now.
 * - no-legacy / exists: nothing to move, or a home without the marker already wins.
 * - legacy-busy: the legacy service still runs. home-busy: a herd service owns a marked home.
 * - failed: a rename failed; both folders are as they were (or the set-aside one is logged).
 */
export type LegacyHomeResult = 'moved' | 'no-legacy' | 'exists' | 'legacy-busy' | 'home-busy' | 'failed';

/** Left in a home that was started while the legacy folder could not move yet. */
export const LEGACY_MARKER = 'legacy-pending';

/** The data folder of the product's former name. */
export function legacyHome(): string {
  return path.join(homedir(), '.claude-fleet');
}

export function defaultHerdHome(): string {
  return path.join(homedir(), '.claude-herd');
}

const MOVED = 'data folder: moved from ~/.claude-fleet';

export interface MigrateOptions {
  /** Names the set-aside folder. */
  readonly now?: () => number;
  readonly rename?: (from: string, to: string) => void;
  readonly log?: (line: string) => void;
}

/**
 * Moves the legacy data folder to the new home by rename. Never merges and never deletes:
 * a home without the marker wins, and a busy legacy folder waits for a later start. A home
 * with the marker (made while the legacy folder was busy) is renamed aside first and put back
 * when the move fails.
 */
export function migrateLegacyHome(home: string, legacy: string, alive: (pid: number) => boolean, options: MigrateOptions = {}): LegacyHomeResult {
  const rename = options.rename ?? renameSync;
  const log = options.log ?? (() => undefined);
  if (!existsSync(legacy)) return 'no-legacy';
  const pending = existsSync(home);
  if (pending && !existsSync(path.join(home, LEGACY_MARKER))) return 'exists';
  if (pending) {
    const owner = readServiceInfo(home)?.pid;
    if (owner !== undefined && alive(owner)) return 'home-busy';
  }
  const pid = readServiceInfo(legacy)?.pid;
  if (pid !== undefined && alive(pid)) return 'legacy-busy';
  if (!pending) {
    try {
      rename(legacy, home);
      log(MOVED);
      return 'moved';
    } catch {
      return 'failed';
    }
  }
  const aside = `${home}.pending-${String((options.now ?? Date.now)())}`;
  try {
    rename(home, aside);
  } catch {
    return 'failed';
  }
  try {
    rename(legacy, home);
  } catch {
    try {
      rename(aside, home);
    } catch {
      log(`data folder: earlier data kept in ${aside}`);
    }
    return 'failed';
  }
  log(MOVED);
  log(`data folder: earlier data kept in ${aside}`);
  return 'moved';
}

/** Asks a legacy service to stop, the way its own clients did. Only 127.0.0.1; errors are ignored. */
export async function askLegacyToStop(info: ServiceInfo): Promise<void> {
  await fetch(`http://127.0.0.1:${String(info.port)}/shutdown`, { method: 'POST', headers: { 'x-fleet-token': info.token }, signal: AbortSignal.timeout(1_000) }).catch(() => undefined);
}

export interface PrepareHomeOptions {
  readonly home: string;
  /** Only this home takes the legacy folder: tests and dev point HERD_HOME elsewhere. */
  readonly defaultHome?: string;
  readonly legacy?: string;
  readonly alive: (pid: number) => boolean;
  readonly stopLegacy?: (info: ServiceInfo) => Promise<void>;
  /** How long to wait for a legacy service that was asked to stop (default 3 s). */
  readonly waitMs?: number;
  readonly pollMs?: number;
  readonly now?: () => number;
  readonly log: (line: string) => void;
}

/**
 * Runs before the service starts (spec 6.5). Moves ~/.claude-fleet to the default home, asking a
 * running legacy service to stop first. When it still cannot move, the service starts anyway and
 * the marker lets a later start move it.
 */
export async function prepareHome(options: PrepareHomeOptions): Promise<LegacyHomeResult | 'skipped'> {
  const { home, alive, log } = options;
  if (path.resolve(home) !== path.resolve(options.defaultHome ?? defaultHerdHome())) return 'skipped';
  const legacy = options.legacy ?? legacyHome();
  const migrate = (): LegacyHomeResult => migrateLegacyHome(home, legacy, alive, { now: options.now ?? Date.now, log });
  let result = migrate();
  if (result === 'legacy-busy') {
    const info = readServiceInfo(legacy);
    if (info !== null) {
      await (options.stopLegacy ?? askLegacyToStop)(info);
      const deadline = Date.now() + (options.waitMs ?? 3_000);
      while (alive(info.pid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, options.pollMs ?? 100));
    }
    result = migrate();
  }
  if (result === 'no-legacy') rmSync(path.join(home, LEGACY_MARKER), { force: true });
  if (result === 'legacy-busy' || result === 'failed') {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(home, LEGACY_MARKER), `${legacy}\n`);
    log('data folder: not moved yet from ~/.claude-fleet');
  }
  return result;
}
