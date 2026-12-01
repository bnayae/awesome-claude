import { parseUsageDays, type JsonRecord, type UsageDays } from '@fleet/model';
import { loadVersioned, saveVersioned, type VersionedFile } from './versioned-file.js';

/** Raised with a new entry in USAGE_MIGRATIONS whenever the file shape changes. */
export const USAGE_VERSION = 1;
/** Entry i turns a version-i file into version i+1. Version 0 was never written. */
const USAGE_MIGRATIONS: readonly ((data: JsonRecord) => JsonRecord)[] = [(data) => data];

const SPEC: VersionedFile = { name: 'usage.json', version: USAGE_VERSION, migrations: USAGE_MIGRATIONS };

/** Per-day use counts for the context catalog, with the rules in versioned-file.ts. */
export function loadUsage(home: string, log: (line: string) => void): { days: UsageDays; writable: boolean } {
  const { data, writable } = loadVersioned(home, SPEC, log);
  return { days: data === null ? {} : parseUsageDays(data['days']), writable };
}

export function saveUsage(home: string, days: UsageDays): void {
  saveVersioned(home, SPEC, { days });
}
