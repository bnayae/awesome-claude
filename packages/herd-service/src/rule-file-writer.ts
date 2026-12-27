/** Replaces rule files: all of them, or none. The temporary files come first, then the trust, then the renames. */
import { randomBytes } from 'node:crypto';
import { closeSync, fchmodSync, lstatSync, mkdirSync, openSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AutoScope } from '@herd/model';

export interface PlannedWrite {
  readonly scope: AutoScope;
  readonly target: string;
  readonly bytes: Buffer;
  /** The bytes that `bytes` replaces; null when the file is missing. */
  readonly before: Buffer | null;
}

export type WriteResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: 'trust-not-saved' | 'write-failed' }
  /** `paths` hold new bytes. Empty when only the old trust could not be put back. */
  | { readonly ok: false; readonly code: 'partial-write'; readonly paths: readonly string[] };

type Rename = (from: string, to: string) => void;

const NEW_FILE_MODE: Readonly<Record<AutoScope, number>> = { user: 0o600, project: 0o644, local: 0o600 };

/** What is at the path itself, without following a link. Throws when that cannot be known. */
function kindAt(file: string): 'missing' | 'link' | 'other' {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat === undefined) return 'missing';
  return stat.isSymbolicLink() ? 'link' : 'other';
}

function isInside(target: string, folder: string): boolean {
  const relative = path.relative(folder, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * The file to write: a user file's link target; null when a project or local path is not safe (spec, section 4).
 * Also null for a link that leads nowhere, and for a path that cannot be checked.
 */
export function safeTarget(scope: AutoScope, file: string, root: string): string | null {
  try {
    const isLink = kindAt(file) === 'link';
    if (scope === 'user') return isLink ? realpathSync(file) : file;
    if (isLink) return null;
    const folder = path.dirname(file);
    if (kindAt(folder) === 'missing') return file;
    return isInside(realpathSync(folder), realpathSync(root)) ? file : null;
  } catch {
    return null;
  }
}

/** The path with all links followed, also when the file at its end is missing. Throws when it cannot be followed. */
function realFile(file: string): string {
  try {
    // The native form also gives the case on disk, where names match without case.
    return realpathSync.native(file);
  } catch (error) {
    // A loop is another error, so the calls below end.
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  const folder = path.dirname(file);
  if (kindAt(file) === 'link') return realFile(path.resolve(realpathSync.native(folder), readlinkSync(file)));
  return folder === file ? file : path.join(realFile(folder), path.basename(file));
}

/** Whether a write to one path changes what is read at the other. False when a path cannot be followed: nothing is read there. */
export function isSameFile(first: string, second: string): boolean {
  try {
    return realFile(first) === realFile(second);
  } catch {
    return false;
  }
}

/** Writes a new file next to `target` and gives its path. Leaves nothing behind when it fails. */
function writeTemp(target: string, bytes: Buffer, mode: number): string {
  const temp = `${target}.tmp-${randomBytes(6).toString('hex')}`;
  // `wx` never follows or replaces what is already there.
  const fd = openSync(temp, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, bytes);
      // The umask can cut the mode given to `open`.
      fchmodSync(fd, mode);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    removeTemp(temp);
    throw error;
  }
  return temp;
}

function removeTemp(temp: string): void {
  try {
    rmSync(temp, { force: true });
  } catch {
    // A leftover temporary file is never read, and must not hide the result.
  }
}

interface StagedWrite extends PlannedWrite {
  readonly temp: string;
  readonly mode: number;
}

function stage(write: PlannedWrite): StagedWrite {
  mkdirSync(path.dirname(write.target), { recursive: true });
  const mode = write.before === null ? NEW_FILE_MODE[write.scope] : statSync(write.target).mode & 0o777;
  return { ...write, mode, temp: writeTemp(write.target, write.bytes, mode) };
}

/** Returns whether the old state is back. */
function putBack({ target, before, mode }: StagedWrite, rename: Rename): boolean {
  let temp: string | undefined;
  try {
    if (before === null) {
      rmSync(target, { force: true });
    } else {
      temp = writeTemp(target, before, mode);
      rename(temp, target);
    }
    return true;
  } catch {
    if (temp !== undefined) removeTemp(temp);
    return false;
  }
}

function succeeds(action: () => void): boolean {
  try {
    action();
    return true;
  } catch {
    return false;
  }
}

/**
 * `saveTrust` runs before the first rename: with the other order, a crash could leave a new file untrusted, and a
 * broader rule with the same id would take over. It returns null, or the function that puts the old trust back for the
 * targets it is given: those with their old bytes. A file that keeps its new bytes keeps the trust of those bytes.
 */
export function writeRuleFiles(
  writes: readonly PlannedWrite[],
  saveTrust: () => ((targets: readonly string[]) => void) | null,
  rename: Rename = renameSync,
): WriteResult {
  const staged: StagedWrite[] = [];
  try {
    if (!succeeds(() => { for (const write of writes) staged.push(stage(write)); })) return { ok: false, code: 'write-failed' };
    const undoTrust = saveTrust();
    if (undoTrust === null) return { ok: false, code: 'trust-not-saved' };
    const replaced: StagedWrite[] = [];
    const renamed = succeeds(() => {
      for (const item of staged) {
        rename(item.temp, item.target);
        replaced.push(item);
      }
    });
    if (renamed) return { ok: true };
    const paths = replaced.filter((item) => !putBack(item, rename)).map((item) => item.target);
    const restored = staged.map((item) => item.target).filter((target) => !paths.includes(target));
    const trustIsBack = succeeds(() => { undoTrust(restored); });
    return paths.length === 0 && trustIsBack ? { ok: false, code: 'write-failed' } : { ok: false, code: 'partial-write', paths };
  } finally {
    for (const { temp } of staged) removeTemp(temp);
  }
}
