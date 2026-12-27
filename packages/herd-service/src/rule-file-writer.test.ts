import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AutoScope } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { isSameFile, safeTarget, writeRuleFiles, type PlannedWrite } from './rule-file-writer.js';

let dir: string;
let root: string;
let folder: string;
let projectFile: string;
let localFile: string;

const undo = vi.fn();
const saveTrust = (): (() => void) => undo;
const plan = (scope: AutoScope, target: string, text: string): PlannedWrite => ({
  scope,
  target,
  bytes: Buffer.from(text),
  before: existsSync(target) ? readFileSync(target) : null,
});
const put = (file: string, text: string, mode = 0o644): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  chmodSync(file, mode);
};
const modeOf = (file: string): number => statSync(file).mode & 0o777;
const textOf = (file: string): string => readFileSync(file, 'utf8');
/** A rename that fails from call number `first` on, for `count` calls. */
const failing = (first: number, count = 1): ((from: string, to: string) => void) => {
  let calls = 0;
  return (from, to) => {
    calls += 1;
    if (calls >= first && calls < first + count) throw new Error('rename failed');
    renameSync(from, to);
  };
};

beforeEach(() => {
  // The real path: on macOS the temporary folder is behind a link.
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'herd-rule-writer-')));
  root = path.join(dir, 'r');
  folder = path.join(root, '.claude');
  mkdirSync(root);
  projectFile = path.join(folder, 'herd-auto.json');
  localFile = path.join(folder, 'herd-auto.local.json');
  undo.mockReset();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('writeRuleFiles', () => {
  test('creates missing folders and files: 0644 for project, 0600 for user and local', () => {
    const userFile = path.join(dir, 'u', 'deep', 'auto.json');
    const umask = process.umask(0o077);
    try {
      const result = writeRuleFiles([plan('user', userFile, 'u'), plan('project', projectFile, 'p'), plan('local', localFile, 'l')], saveTrust);
      expect(result).toEqual({ ok: true });
    } finally {
      process.umask(umask);
    }
    expect([userFile, projectFile, localFile].map(textOf)).toEqual(['u', 'p', 'l']);
    expect([userFile, projectFile, localFile].map(modeOf)).toEqual([0o600, 0o644, 0o600]);
    expect(readdirSync(folder)).toEqual(['herd-auto.json', 'herd-auto.local.json']);
    expect(undo).not.toHaveBeenCalled();
  });

  test('an existing file keeps its mode', () => {
    put(projectFile, 'old', 0o640);
    expect(writeRuleFiles([plan('project', projectFile, 'new')], saveTrust)).toEqual({ ok: true });
    expect(textOf(projectFile)).toBe('new');
    expect(modeOf(projectFile)).toBe(0o640);
  });

  test('trust is saved when the temporary file exists and the old bytes are still in place', () => {
    put(projectFile, 'old');
    const seen: string[][] = [];
    writeRuleFiles([plan('project', projectFile, 'new')], () => {
      seen.push(readdirSync(folder).map((name) => textOf(path.join(folder, name))).sort());
      return undo;
    });
    expect(seen).toEqual([['new', 'old']]);
  });

  test('trust that cannot be saved changes no file', () => {
    put(projectFile, 'old');
    const result = writeRuleFiles([plan('project', projectFile, 'new'), plan('local', localFile, 'new')], () => null);
    expect(result).toEqual({ ok: false, code: 'trust-not-saved' });
    expect(textOf(projectFile)).toBe('old');
    expect(readdirSync(folder)).toEqual(['herd-auto.json']);
  });

  test('a temporary file that cannot be made is write-failed, before trust is saved', () => {
    put(projectFile, 'old');
    const blocked = path.join(dir, 'file');
    writeFileSync(blocked, '');
    const save = vi.fn(saveTrust);
    const result = writeRuleFiles([plan('project', projectFile, 'new'), plan('user', path.join(blocked, 'auto.json'), 'new')], save);
    expect(result).toEqual({ ok: false, code: 'write-failed' });
    expect(save).not.toHaveBeenCalled();
    expect(textOf(projectFile)).toBe('old');
    expect(readdirSync(folder)).toEqual(['herd-auto.json']);
  });

  test.each([
    ['has its old bytes and mode', 'old'],
    ['is gone when it was missing', null],
  ])('a failed second rename: the first file %s', (_name, old) => {
    if (old !== null) put(projectFile, old, 0o640);
    put(localFile, 'old local');
    const result = writeRuleFiles([plan('project', projectFile, 'new'), plan('local', localFile, 'new')], saveTrust, failing(2));
    expect(result).toEqual({ ok: false, code: 'write-failed' });
    expect(existsSync(projectFile) ? [textOf(projectFile), modeOf(projectFile)] : null).toEqual(old === null ? null : [old, 0o640]);
    expect(textOf(localFile)).toBe('old local');
    expect(undo).toHaveBeenCalledTimes(1);
    expect(readdirSync(folder)).toEqual(old === null ? ['herd-auto.local.json'] : ['herd-auto.json', 'herd-auto.local.json']);
  });

  test('a failed rollback is partial-write, with the files that hold new bytes', () => {
    const userFile = path.join(dir, 'u', 'auto.json');
    for (const file of [userFile, projectFile, localFile]) put(file, 'old');
    // Renames 1 and 2 work, 3 fails, and so does 4: the first one put back.
    const result = writeRuleFiles(
      [plan('user', userFile, 'new'), plan('project', projectFile, 'new'), plan('local', localFile, 'new')],
      saveTrust,
      failing(3, 2),
    );
    expect(result).toMatchObject({ ok: false, code: 'partial-write' });
    const paths = result.ok || result.code !== 'partial-write' ? [] : result.paths;
    expect(paths).toHaveLength(1);
    expect([userFile, projectFile, localFile].filter((file) => textOf(file) === 'new')).toEqual(paths);
    // The old trust comes back only for the files that have their old bytes.
    expect(undo.mock.calls).toEqual([[[userFile, projectFile, localFile].filter((file) => textOf(file) === 'old')]]);
    expect(readdirSync(folder)).toEqual(['herd-auto.json', 'herd-auto.local.json']);
    expect(readdirSync(path.dirname(userFile))).toEqual(['auto.json']);
  });

  test('trust that cannot be put back is partial-write, and the files have their old bytes', () => {
    put(projectFile, 'old');
    undo.mockImplementation(() => {
      throw new Error('not saved');
    });
    const result = writeRuleFiles([plan('project', projectFile, 'new')], saveTrust, failing(1));
    expect(result).toEqual({ ok: false, code: 'partial-write', paths: [] });
    expect(textOf(projectFile)).toBe('old');
  });
});

describe('safeTarget', () => {
  test('a user file: itself, or the target of its link', () => {
    const userFile = path.join(dir, 'auto.json');
    expect(safeTarget('user', userFile, root)).toBe(userFile);
    const real = path.join(dir, 'dotfiles.json');
    writeFileSync(real, '');
    symlinkSync(real, userFile);
    expect(safeTarget('user', userFile, root)).toBe(real);
    rmSync(real);
    expect(safeTarget('user', userFile, root)).toBeNull();
  });

  test('a missing .claude, and a normal one', () => {
    expect(safeTarget('project', projectFile, root)).toBe(projectFile);
    put(localFile, '');
    expect(safeTarget('local', localFile, root)).toBe(localFile);
  });

  test.each(['project', 'local'] as const)('a linked %s file gives null, also when its target is inside or gone', (scope) => {
    const file = scope === 'project' ? projectFile : localFile;
    const real = path.join(root, 'real.json');
    put(real, '');
    mkdirSync(folder);
    symlinkSync(real, file);
    expect(safeTarget(scope, file, root)).toBeNull();
    rmSync(real);
    expect(safeTarget(scope, file, root)).toBeNull();
  });

  test('a .claude that leads out of the root, or nowhere, gives null', () => {
    // The name starts like the root, so a check of the text alone would let it pass.
    const outside = path.join(dir, 'r-outside');
    mkdirSync(outside);
    symlinkSync(outside, folder);
    expect(safeTarget('project', projectFile, root)).toBeNull();
    rmSync(outside, { recursive: true });
    expect(safeTarget('project', projectFile, root)).toBeNull();
  });

  test('a .claude linked to another folder inside the root is allowed, also when the root is a link', () => {
    mkdirSync(path.join(root, '..config'));
    symlinkSync(path.join(root, '..config'), folder);
    expect(safeTarget('project', projectFile, root)).toBe(projectFile);
    const linkedRoot = path.join(dir, 'link');
    symlinkSync(root, linkedRoot);
    const file = path.join(linkedRoot, '.claude', 'herd-auto.json');
    expect(safeTarget('project', file, linkedRoot)).toBe(file);
  });
});

describe('isSameFile', () => {
  test('follows links on both sides, also to a file that is not there yet', () => {
    const userFile = path.join(dir, 'u', 'auto.json');
    mkdirSync(path.dirname(userFile));
    symlinkSync(path.join('..', 'r', '.claude', 'herd-auto.json'), userFile);
    expect(isSameFile(userFile, projectFile)).toBe(true);
    put(projectFile, '');
    expect(isSameFile(userFile, projectFile)).toBe(true);
    expect(isSameFile(userFile, localFile)).toBe(false);
  });

  test('different, missing and looping files are not the same', () => {
    expect(isSameFile(path.join(dir, 'gone', 'a.json'), projectFile)).toBe(false);
    const loop = path.join(dir, 'loop.json');
    symlinkSync(loop, loop);
    expect(isSameFile(loop, projectFile)).toBe(false);
  });

  test('follows at most 40 links that only their text can follow', () => {
    // No folder `gone`, so the system cannot follow these links, and each one is followed by its text. `path.join` would drop `gone/..`.
    const chain = (name: string, count: number): string => {
      for (let i = 0; i < count; i += 1) symlinkSync(`gone/../${name}${String(i + 1)}`, path.join(dir, `${name}${String(i)}`));
      return path.join(dir, `${name}0`);
    };
    expect(isSameFile(chain('a', 40), path.join(dir, 'a40'))).toBe(true);
    expect(isSameFile(chain('b', 41), path.join(dir, 'b41'))).toBe(false);
    symlinkSync('gone/../self', path.join(dir, 'self'));
    expect(isSameFile(path.join(dir, 'self'), projectFile)).toBe(false);
  });
});
