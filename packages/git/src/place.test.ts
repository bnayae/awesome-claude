import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { gitRunner, resolvePlace } from './index.js';

let root: string;
let repo: string;
let worktree: string;
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.invalid' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env });

beforeAll(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'fleet-git-')));
  repo = path.join(root, 'api');
  git(root, 'init', '--initial-branch=main', repo);
  writeFileSync(path.join(repo, 'a.txt'), 'a');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'init');
  worktree = path.join(root, 'api-feature');
  git(repo, 'worktree', 'add', '-b', 'feature/x', worktree);
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

test('main checkout is a branch place', () => {
  expect(resolvePlace(repo, gitRunner)).toEqual({ repo: { name: 'api', root: repo }, place: { kind: 'branch', name: 'main', path: repo } });
});

test('a subfolder resolves to its repository', () => {
  const sub = path.join(repo, 'src');
  execFileSync('mkdir', ['-p', sub]);
  expect(resolvePlace(sub, gitRunner).place).toEqual({ kind: 'branch', name: 'main', path: repo });
});

test('a linked worktree names the main repository', () => {
  expect(resolvePlace(worktree, gitRunner)).toEqual({ repo: { name: 'api', root: repo }, place: { kind: 'worktree', name: 'feature/x', path: worktree } });
});

test('outside git uses the folder name', () => {
  expect(resolvePlace(root, gitRunner)).toEqual({ repo: { name: path.basename(root), root }, place: { kind: 'branch', name: '', path: root } });
});

test('a failing runner falls back the same way', () => {
  expect(resolvePlace('/x/y', () => null)).toEqual({ repo: { name: 'y', root: '/x/y' }, place: { kind: 'branch', name: '', path: '/x/y' } });
});
