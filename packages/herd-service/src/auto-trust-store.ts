import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isRecord, type JsonRecord } from '@herd/model';
import { errorCode } from './error-code.js';
import { loadVersioned, saveVersioned, type VersionedFile } from './versioned-file.js';

/** Raised with a new entry in MIGRATIONS whenever the file shape changes. */
export const AUTO_TRUST_VERSION = 2;
const MIGRATIONS: readonly ((data: JsonRecord) => JsonRecord)[] = [
  (data) => data,
  // The trust box before version 2 showed no `decide` rule, `how` or wait, so its yes does not count any more.
  (data) => ({ ...data, files: {} }),
];

const SPEC: VersionedFile = { name: 'auto-trust.json', version: AUTO_TRUST_VERSION, migrations: MIGRATIONS };

/** One-time trust for rule files: the owner trusts the exact bytes they read (spec 1b). */
export interface TrustStore {
  isTrusted(path: string, hash: string): boolean;
  /** Saves only when the file's current hash equals `hash`. Returns whether it saved. */
  trust(path: string, hash: string): boolean;
  /**
   * Trusts bytes that are about to be written, in one save. Only the change route calls it, and only for a file that was
   * trusted or missing. Returns null when the save failed, or a function that puts the old trust back for the paths it is
   * given, and leaves the others. That function throws when it cannot save.
   */
  trustAhead(files: readonly { readonly path: string; readonly hash: string }[]): ((paths: readonly string[]) => void) | null;
}

interface TrustEntry {
  readonly path: string;
  /** undefined: no trust for this path. */
  readonly hash: string | undefined;
}

/** SHA-256 hex of the file bytes. */
export function hashFile(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function loadFiles(home: string, log: (line: string) => void): { data: JsonRecord; files: Record<string, string>; writable: boolean } {
  const { data, writable } = loadVersioned(home, SPEC, log);
  const raw = data === null ? undefined : data['files'];
  const files: Record<string, string> = {};
  if (isRecord(raw)) {
    for (const [file, hash] of Object.entries(raw)) {
      if (typeof hash === 'string') files[file] = hash;
    }
  }
  return { data: data ?? {}, files, writable };
}

export function createTrustStore(home: string, log: (line: string) => void): TrustStore {
  /** Puts all entries in the record, in one save. Returns what they replaced, or null when the save failed. */
  function save(entries: readonly TrustEntry[]): readonly TrustEntry[] | null {
    const { data, files, writable } = loadFiles(home, log);
    if (!writable) return null;
    // An undefined hash is not written, so its path is gone from the file.
    const changed = Object.fromEntries(entries.map(({ path, hash }) => [path, hash]));
    try {
      saveVersioned(home, SPEC, { ...data, files: { ...files, ...changed } });
    } catch (error) {
      log('auto-trust.json could not be saved');
      log(`the save of auto-trust.json failed with ${errorCode(error)}`);
      return null;
    }
    return entries.map(({ path }) => ({ path, hash: files[path] }));
  }

  return {
    isTrusted: (path, hash) => loadFiles(home, log).files[path] === hash,
    trust: (path, hash) => {
      let current: string;
      try {
        current = hashFile(readFileSync(path));
      } catch {
        return false;
      }
      return current === hash && save([{ path, hash }]) !== null;
    },
    trustAhead: (files) => {
      // A change of the user file alone needs no trust, so it must not fail on the record.
      if (files.length === 0) return () => undefined;
      const replaced = save(files);
      if (replaced === null) return null;
      return (paths) => {
        if (save(replaced.filter(({ path }) => paths.includes(path))) === null) throw new Error('the old trust could not be put back in auto-trust.json');
      };
    },
  };
}
