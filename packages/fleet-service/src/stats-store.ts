import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord, num, parseDays, type DayKey, type DayStats, type JsonRecord } from '@fleet/model';

/** Raised with a new entry in MIGRATIONS whenever the file shape changes. */
export const STATS_VERSION = 1;
/** Entry i turns a version-i file into version i+1 (research principle 11). Version 0 was never written. */
export const MIGRATIONS: readonly ((data: JsonRecord) => JsonRecord)[] = [(data) => data];

const FILE = 'stats.json';

type Read = { readonly kind: 'missing' } | { readonly kind: 'error' } | { readonly kind: 'text'; readonly text: string };

function readText(file: string): Read {
  try {
    return { kind: 'text', text: readFileSync(file, 'utf8') };
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? { kind: 'missing' } : { kind: 'error' };
  }
}

/** Keeps a copy of a file Fleet cannot use. If even the copy fails, the file must not be overwritten. */
function keepBad(file: string, log: (line: string) => void, why: string): boolean {
  try {
    copyFileSync(file, `${file}.bad`);
    log(`stats file ${why}; kept a copy as ${FILE}.bad and started empty`);
    return true;
  } catch {
    log(`stats file ${why}, and no copy could be made; it will not be overwritten`);
    return false;
  }
}

/** Runs the migrations from the file's version up to the newest, in order. */
export function migrate(data: JsonRecord, migrations: readonly ((data: JsonRecord) => JsonRecord)[] = MIGRATIONS): JsonRecord {
  let current = data;
  let version = num(data, 'version') ?? 0;
  while (version < migrations.length) {
    const step = migrations[version];
    if (step === undefined) break;
    current = step(current);
    version += 1;
  }
  return { ...current, version };
}

/**
 * Reads the per-day stats. A missing or empty file is empty stats. A corrupt file is kept as
 * `stats.json.bad` and replaced by empty stats. A file from a newer Fleet is never overwritten.
 */
export function loadStats(home: string, log: (line: string) => void): { days: Record<DayKey, DayStats>; writable: boolean } {
  const file = path.join(home, FILE);
  const read = readText(file);
  if (read.kind === 'missing') return { days: {}, writable: true };
  if (read.kind === 'error') {
    log('stats file could not be read; it will not be overwritten');
    return { days: {}, writable: false };
  }
  if (read.text.trim() === '') return { days: {}, writable: true };
  let json: unknown;
  try {
    json = JSON.parse(read.text);
  } catch {
    return { days: {}, writable: keepBad(file, log, 'was not valid JSON') };
  }
  if (!isRecord(json)) return { days: {}, writable: keepBad(file, log, 'had an unknown shape') };
  if ((num(json, 'version') ?? 0) > STATS_VERSION) {
    log('stats file is from a newer Fleet; reading nothing and not writing it');
    return { days: {}, writable: false };
  }
  const data = migrate(json);
  return { days: parseDays(data['days']), writable: true };
}

/** Writes the stats with mode 0600, by rename so a crash never leaves half a file. */
export function saveStats(home: string, days: Readonly<Record<DayKey, DayStats>>): void {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = path.join(home, FILE);
  const tmp = `${file}.${String(process.pid)}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: STATS_VERSION, days }), { mode: 0o600 });
  renameSync(tmp, file);
}
