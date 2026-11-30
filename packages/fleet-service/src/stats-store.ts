import { parseDays, type DayKey, type DayStats, type JsonRecord } from '@fleet/model';
import { loadVersioned, migrate as migrateData, saveVersioned, type VersionedFile } from './versioned-file.js';

/** Raised with a new entry in MIGRATIONS whenever the file shape changes. */
export const STATS_VERSION = 1;
/** Entry i turns a version-i file into version i+1. Version 0 was never written. */
export const MIGRATIONS: readonly ((data: JsonRecord) => JsonRecord)[] = [(data) => data];

const SPEC: VersionedFile = { name: 'stats.json', version: STATS_VERSION, migrations: MIGRATIONS };

export function migrate(data: JsonRecord, migrations: readonly ((data: JsonRecord) => JsonRecord)[] = MIGRATIONS): JsonRecord {
  return migrateData(data, migrations);
}

/** Per-day numbers for the streak (spec 6.5), with the rules in versioned-file.ts. */
export function loadStats(home: string, log: (line: string) => void): { days: Record<DayKey, DayStats>; writable: boolean } {
  const { data, writable } = loadVersioned(home, SPEC, log);
  return { days: data === null ? {} : parseDays(data['days']), writable };
}

export function saveStats(home: string, days: Readonly<Record<DayKey, DayStats>>): void {
  saveVersioned(home, SPEC, { days });
}
