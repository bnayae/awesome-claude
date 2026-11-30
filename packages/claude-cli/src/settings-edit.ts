import { accessSync, constants, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isRecord, type JsonRecord } from '@fleet/model';

const toError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));
const isMissing = (e: unknown): boolean => e instanceof Error && 'code' in e && e.code === 'ENOENT';
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/** The file to write: the target of a symlink, so the link stays. A missing file is itself. */
function target(file: string): string | Error {
  try {
    return realpathSync(file);
  } catch (e) {
    return isMissing(e) ? file : toError(e);
  }
}

/** The file's text, or undefined when it does not exist. */
function readText(file: string): string | undefined | Error {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    return isMissing(e) ? undefined : toError(e);
  }
}

/** Sets or removes one key and keeps the other keys in their order. */
function withKey(obj: JsonRecord, key: string, value: unknown): JsonRecord {
  const entries = Object.entries(obj);
  if (value === undefined) return Object.fromEntries(entries.filter(([k]) => k !== key));
  if (!Object.hasOwn(obj, key)) return Object.fromEntries([...entries, [key, value]]);
  return Object.fromEntries(entries.map(([k, v]) => [k, k === key ? value : v]));
}

function own(obj: JsonRecord, key: string): unknown {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

/** A copy of `obj` with the path set (or removed for undefined). Missing objects on the way are created. */
function withPath(obj: JsonRecord, path: readonly string[], value: unknown, done: readonly string[] = []): JsonRecord | Error {
  const [key, ...rest] = path;
  if (key === undefined) return new Error('empty settings path');
  if (rest.length === 0) return withKey(obj, key, value);
  const child = own(obj, key);
  if (child === undefined && value === undefined) return obj;
  if (child !== undefined && !isRecord(child)) return new Error(`${[...done, key].join('.')} is not an object`);
  const next = withPath(child ?? {}, rest, value, [...done, key]);
  return next instanceof Error ? next : withKey(obj, key, next);
}

/** Writes `<file>.tmp-<pid>` with the old file's mode, then renames it over the file. Nothing is left behind on failure. */
function writeAtomic(file: string, text: string, existed: boolean): Error | undefined {
  const tmp = `${file}.tmp-${String(process.pid)}`;
  try {
    if (existed) accessSync(file, constants.W_OK);
    else mkdirSync(dirname(file), { recursive: true });
    writeFileSync(tmp, text, existed ? { mode: statSync(file).mode & 0o777 } : {});
    renameSync(tmp, file);
    return undefined;
  } catch (e) {
    rmSync(tmp, { force: true });
    return toError(e);
  }
}

/**
 * Reads a settings file (missing is `{}`), applies `change` and writes the result atomically as 2-space JSON.
 * A file that does not parse to an object is refused and left as it is. No change means no write.
 */
function edit(file: string, change: (root: JsonRecord) => JsonRecord | Error): Error | undefined {
  const path = target(file);
  if (path instanceof Error) return new Error(`${file}: ${path.message}`);
  const text = readText(path);
  if (text instanceof Error) return new Error(`${file}: ${text.message}`);
  let root: JsonRecord = {};
  if (text !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return new Error(`${file} does not parse, so it was not changed: ${toError(e).message}`);
    }
    if (!isRecord(parsed)) return new Error(`${file} is not a JSON object, so it was not changed`);
    root = parsed;
  }
  const next = change(root);
  if (next instanceof Error) return new Error(`${file}: ${next.message}`);
  const out = `${JSON.stringify(next, null, 2)}\n`;
  if (out === `${JSON.stringify(root, null, 2)}\n`) return undefined;
  const written = writeAtomic(path, out, text !== undefined);
  return written instanceof Error ? new Error(`${file}: ${written.message}`) : undefined;
}

/** Sets `path` in a settings file, or removes it for `undefined`. Keeps every other key. */
export function setEntry(file: string, path: readonly string[], value: string | boolean | undefined): Error | undefined {
  return edit(file, (root) => withPath(root, path, value));
}

/** Adds or removes `Agent(<name>)` in `permissions.deny`. Keeps the other entries and the other `permissions` keys. */
export function setDeniedAgent(file: string, name: string, denied: boolean): Error | undefined {
  const entry = `Agent(${name})`;
  return edit(file, (root) => {
    const permissions = own(root, 'permissions');
    if (permissions !== undefined && !isRecord(permissions)) return new Error('permissions is not an object');
    const deny = permissions === undefined ? undefined : own(permissions, 'deny');
    if (deny !== undefined && !isList(deny)) return new Error('permissions.deny is not a list');
    const list = deny ?? [];
    if (denied === list.includes(entry)) return root;
    const next = denied ? [...list, entry] : list.filter((e) => e !== entry);
    return withKey(root, 'permissions', withKey(permissions ?? {}, 'deny', next));
  });
}
