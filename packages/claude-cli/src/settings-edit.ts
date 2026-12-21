import { randomBytes } from 'node:crypto';
import { accessSync, closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { isRecord, type JsonRecord } from '@herd/model';
import { isExactRuleName } from './rule-name.js';

const toError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));
const isMissing = (e: unknown): boolean => e instanceof Error && 'code' in e && e.code === 'ENOENT';
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The real path of `file`, with symlinks resolved, also when the file or its folders do not exist yet.
 * A symlink that points at nothing is an Error.
 */
function realTarget(file: string): string | Error {
  const rest: string[] = [];
  let at = resolve(file);
  for (;;) {
    try {
      return join(realpathSync(at), ...rest);
    } catch (e) {
      if (!isMissing(e)) return toError(e);
      if (present(at)) return new Error(`${at} is a symlink to nothing`);
      const parent = dirname(at);
      if (parent === at) return toError(e);
      rest.unshift(basename(at));
      at = parent;
    }
  }
}

function isInside(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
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

/** A temp path next to `file` with a random suffix. */
export function tmpPathFor(file: string): string {
  return `${file}.tmp-${randomBytes(6).toString('hex')}`;
}

/**
 * Writes `text` to `tmp` (created with `wx`, so an existing file or symlink there is never followed), with the
 * old file's mode, then renames it over `file`. A temp file this call created is removed on failure.
 */
export function writeFileAtomic(file: string, text: string, tmp: string = tmpPathFor(file)): Error | undefined {
  let mode = 0o666;
  let existed = false;
  try {
    mode = statSync(file).mode & 0o777;
    existed = true;
  } catch (e) {
    if (!isMissing(e)) return toError(e);
  }
  let fd: number | undefined;
  let created = false;
  try {
    if (existed) accessSync(file, constants.W_OK);
    else mkdirSync(dirname(file), { recursive: true });
    fd = openSync(tmp, 'wx', mode);
    created = true;
    writeFileSync(fd, text);
    // Clear fd before closing, so a close that throws is never retried in the catch.
    const open = fd;
    fd = undefined;
    closeSync(open);
    renameSync(tmp, file);
    return undefined;
  } catch (e) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // The write already failed; that error is the one to report.
      }
    }
    if (created) rmSync(tmp, { force: true });
    return toError(e);
  }
}

/**
 * Reads a settings file (missing is `{}`), applies `change` and writes the result atomically as 2-space JSON.
 * A file that does not parse to an object is refused and left as it is. No change means no write.
 * With a `root`, the real path of the file must be inside the real `root` (symlinks may not lead out).
 */
function edit(file: string, root: string | null, change: (json: JsonRecord) => JsonRecord | Error): Error | undefined {
  const path = realTarget(file);
  if (path instanceof Error) return new Error(`${file}: ${path.message}`);
  if (root !== null) {
    const realRoot = realTarget(root);
    if (realRoot instanceof Error) return new Error(`${root}: ${realRoot.message}`);
    if (!isInside(path, realRoot)) return new Error(`${file}: settings file points outside the repository`);
  }
  const text = readText(path);
  if (text instanceof Error) return new Error(`${file}: ${text.message}`);
  let json: JsonRecord = {};
  if (text !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return new Error(`${file} does not parse, so it was not changed: ${toError(e).message}`);
    }
    if (!isRecord(parsed)) return new Error(`${file} is not a JSON object, so it was not changed`);
    json = parsed;
  }
  const next = change(json);
  if (next instanceof Error) return new Error(`${file}: ${next.message}`);
  const out = `${JSON.stringify(next, null, 2)}\n`;
  if (out === `${JSON.stringify(json, null, 2)}\n`) return undefined;
  const written = writeFileAtomic(path, out);
  return written instanceof Error ? new Error(`${file}: ${written.message}`) : undefined;
}

/**
 * Sets `path` in a settings file, or removes it for `undefined`. Keeps every other key.
 * `root`: the repository for project and local scope (the file may not lead outside it); null for user scope.
 */
export function setEntry(file: string, path: readonly string[], value: string | boolean | undefined, root: string | null): Error | undefined {
  return edit(file, root, (json) => withPath(json, path, value));
}

/** Sets `skillOverrides.<name>` to on or off, or removes it. Refuses when the file holds any other value now. */
export function setSkillOverride(file: string, name: string, value: 'on' | 'off' | undefined, root: string | null): Error | undefined {
  return edit(file, root, (json) => {
    const overrides = own(json, 'skillOverrides');
    const current = isRecord(overrides) ? own(overrides, name) : undefined;
    if (current !== undefined && current !== 'on' && current !== 'off') return new Error(`skillOverrides.${name} is ${JSON.stringify(current)}, which the catalog does not change`);
    return withPath(json, ['skillOverrides', name], value);
  });
}

/** Adds or removes one exact rule in `permissions.deny`. Keeps the other entries and the other `permissions` keys. */
function setDenyRule(file: string, entry: string, denied: boolean, root: string | null): Error | undefined {
  return edit(file, root, (json) => {
    const permissions = own(json, 'permissions');
    if (permissions !== undefined && !isRecord(permissions)) return new Error('permissions is not an object');
    const deny = permissions === undefined ? undefined : own(permissions, 'deny');
    if (deny !== undefined && !isList(deny)) return new Error('permissions.deny is not a list');
    const list = deny ?? [];
    if (denied === list.includes(entry)) return json;
    const next = denied ? [...list, entry] : list.filter((e) => e !== entry);
    return withKey(json, 'permissions', withKey(permissions ?? {}, 'deny', next));
  });
}

/** Adds or removes `Agent(<name>)` in `permissions.deny`. */
export function setDeniedAgent(file: string, name: string, denied: boolean, root: string | null): Error | undefined {
  return setDenyRule(file, `Agent(${name})`, denied, root);
}

/** Adds or removes `Skill(<name>)` in `permissions.deny`. `name` is `<plugin>:<skill>` for a plugin skill. */
export function setDeniedSkill(file: string, name: string, denied: boolean, root: string | null): Error | undefined {
  if (!isExactRuleName(name)) return new Error(`Cannot write a rule for "${name}": the name holds a character a rule cannot hold.`);
  return setDenyRule(file, `Skill(${name})`, denied, root);
}
