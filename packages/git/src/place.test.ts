import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { countBranchCommits, gitRunner, resolvePlace, type GitRun } from './index.js';

let root: string;
let repo: string;
let worktree: string;
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.invalid' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });

beforeAll(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'herd-git-')));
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

describe('countBranchCommits', () => {
  test('counts commits ahead of main when there is no origin/HEAD', () => {
    expect(countBranchCommits(worktree, gitRunner)).toBe(0);
    writeFileSync(path.join(worktree, 'b.txt'), 'b');
    git(worktree, 'add', '.');
    git(worktree, 'commit', '-m', 'second');
    expect(countBranchCommits(worktree, gitRunner)).toBe(1);
  });

  test('uses origin/HEAD as base when it exists', () => {
    const calls: string[][] = [];
    const run: GitRun = (args) => {
      calls.push([...args]);
      return args[0] === 'symbolic-ref' ? 'origin/trunk' : '4';
    };
    expect(countBranchCommits('/x', run)).toBe(4);
    expect(calls[1]).toEqual(['rev-list', '--count', 'origin/trunk..HEAD']);
  });

  test('git failure or a non-number is null', () => {
    expect(countBranchCommits('/x', () => null)).toBeNull();
    expect(countBranchCommits('/x', (args) => (args[0] === 'rev-list' ? 'abc' : null))).toBeNull();
  });
});

test('a program that the git config of a repository names as its fsmonitor is not started', () => {
  const watched = path.join(root, 'watched');
  const marker = path.join(root, 'fsmonitor-ran');
  const script = path.join(root, 'fsmonitor.sh');
  git(root, 'init', '--initial-branch=main', watched);
  writeFileSync(path.join(watched, 'a.txt'), 'a');
  git(watched, 'add', '.');
  writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  git(watched, 'config', 'core.fsmonitor', script);
  gitRunner(['check-ignore', '-q', '--', path.join(watched, 'a.txt')], watched);
  gitRunner(['status', '--short'], watched);
  resolvePlace(watched, gitRunner);
  expect(existsSync(marker)).toBe(false);
  // The script does run for a git call without the switch, so the check above means something.
  git(watched, 'status', '--short');
  expect(existsSync(marker)).toBe(true);
});

test('a partial clone with a missing commit: no fetch starts a program that its config names', () => {
  const partial = path.join(root, 'partial');
  const marker = path.join(root, 'fetch-ran');
  const script = path.join(root, 'fetch.sh');
  git(root, 'init', '--initial-branch=main', partial);
  git(partial, 'commit', '--allow-empty', '-m', 'one');
  git(partial, 'checkout', '-b', 'x');
  git(partial, 'commit', '--allow-empty', '-m', 'two');
  const missing = git(partial, 'rev-parse', 'HEAD').toString().trim();
  rmSync(path.join(partial, '.git', 'objects', missing.slice(0, 2), missing.slice(2)));
  writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, { mode: 0o755 });
  const config = {
    'core.repositoryformatversion': '1',
    'extensions.partialClone': 'origin',
    'remote.origin.promisor': 'true',
    'remote.origin.uploadpack': script,
    'core.sshCommand': script,
    'protocol.ext.allow': 'always',
  };
  for (const [key, value] of Object.entries(config)) git(partial, 'config', key, value);
  const urls = [partial, `file://${partial}`, 'ssh://host.invalid/r', `ext::${script}`];
  for (const url of urls) {
    git(partial, 'config', 'remote.origin.url', url);
    expect(countBranchCommits(partial, gitRunner)).toBeNull();
    resolvePlace(partial, gitRunner);
    gitRunner(['check-ignore', '-q', '--', 'a'], partial);
    expect(existsSync(marker)).toBe(false);
    // The script does run for the same call without the limits, so the check above means something.
    expect(() => git(partial, 'rev-list', '--count', 'main..HEAD')).toThrow();
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);
  }
});
