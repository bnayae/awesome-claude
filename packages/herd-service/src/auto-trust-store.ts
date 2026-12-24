import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isRecord, type JsonRecord } from '@herd/model';
import { loadVersioned, saveVersioned, type VersionedFile } from './versioned-file.js';

/** Raised with a new entry in MIGRATIONS whenever the file shape changes. */
export const AUTO_TRUST_VERSION = 1;
const MIGRATIONS: readonly ((data: JsonRecord) => JsonRecord)[] = [(data) => data];

const SPEC: VersionedFile = { name: 'auto-trust.json', version: AUTO_TRUST_VERSION, migrations: MIGRATIONS };

/** One-time trust for rule files: the owner trusts the exact bytes they read (spec 1b). */
export interface TrustStore {
  isTrusted(path: string, hash: string): boolean;
  /** Saves only when the file's current hash equals `hash`. Returns whether it saved. */
  trust(path: string, hash: string): boolean;
}

/** SHA-256 hex of the file bytes. */
export function hashFile(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function loadFiles(home: string, log: (line: string) => void): { files: Record<string, string>; writable: boolean } {
  const { data, writable } = loadVersioned(home, SPEC, log);
  const raw = data === null ? undefined : data['files'];
  const files: Record<string, string> = {};
  if (isRecord(raw)) {
    for (const [file, hash] of Object.entries(raw)) {
      if (typeof hash === 'string') files[file] = hash;
    }
  }
  return { files, writable };
}

export function createTrustStore(home: string, log: (line: string) => void): TrustStore {
  return {
    isTrusted: (path, hash) => loadFiles(home, log).files[path] === hash,
    trust: (path, hash) => {
      let current: string;
      try {
        current = hashFile(readFileSync(path));
      } catch {
        return false;
      }
      if (current !== hash) return false;
      const { files, writable } = loadFiles(home, log);
      if (!writable) return false;
      try {
        saveVersioned(home, SPEC, { files: { ...files, [path]: hash } });
      } catch {
        log('auto-trust.json could not be saved');
        return false;
      }
      return true;
    },
  };
}
