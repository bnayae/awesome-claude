import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord, num, type JsonRecord } from '@fleet/model';

/**
 * Small JSON files the service keeps in FLEET_HOME (spec 5.1). Rules for every file:
 * missing or empty is empty; corrupt or wrong-shaped is kept as `<file>.bad`; unreadable or from a
 * newer Fleet is never overwritten; older versions go through ordered migrations; writes are
 * 0600 and atomic (by rename).
 */
export interface VersionedFile {
  readonly name: string;
  readonly version: number;
  /** Entry i turns a version-i file into version i+1 (research principle 11). */
  readonly migrations: readonly ((data: JsonRecord) => JsonRecord)[];
}

type Read = { readonly kind: 'missing' } | { readonly kind: 'error' } | { readonly kind: 'text'; readonly text: string };

function readText(file: string): Read {
  try {
    return { kind: 'text', text: readFileSync(file, 'utf8') };
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? { kind: 'missing' } : { kind: 'error' };
  }
}

function keepBad(file: string, name: string, log: (line: string) => void, why: string): boolean {
  try {
    copyFileSync(file, `${file}.bad`);
    log(`${name} ${why}; kept a copy as ${name}.bad and started empty`);
    return true;
  } catch {
    log(`${name} ${why}, and no copy could be made; it will not be overwritten`);
    return false;
  }
}

/** Runs the migrations from the data's version up to the newest, in order. */
export function migrate(data: JsonRecord, migrations: readonly ((data: JsonRecord) => JsonRecord)[]): JsonRecord {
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

/** The file's data after migrations (null when there is none to use), and whether it may be written. */
export function loadVersioned(home: string, spec: VersionedFile, log: (line: string) => void): { data: JsonRecord | null; writable: boolean } {
  const file = path.join(home, spec.name);
  const read = readText(file);
  if (read.kind === 'missing') return { data: null, writable: true };
  if (read.kind === 'error') {
    log(`${spec.name} could not be read; it will not be overwritten`);
    return { data: null, writable: false };
  }
  if (read.text.trim() === '') return { data: null, writable: true };
  let json: unknown;
  try {
    json = JSON.parse(read.text);
  } catch {
    return { data: null, writable: keepBad(file, spec.name, log, 'was not valid JSON') };
  }
  if (!isRecord(json)) return { data: null, writable: keepBad(file, spec.name, log, 'had an unknown shape') };
  if ((num(json, 'version') ?? 0) > spec.version) {
    log(`${spec.name} is from a newer Fleet; reading nothing and not writing it`);
    return { data: null, writable: false };
  }
  return { data: migrate(json, spec.migrations), writable: true };
}

export function saveVersioned(home: string, spec: VersionedFile, data: JsonRecord): void {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = path.join(home, spec.name);
  const tmp = `${file}.${String(process.pid)}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...data, version: spec.version }), { mode: 0o600 });
  renameSync(tmp, file);
}
