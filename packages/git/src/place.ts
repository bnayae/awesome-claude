import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { Place } from '@herd/model';

/** Runs `git <args>` in `cwd`, without the network; returns trimmed stdout, or null on any failure. */
export type GitRun = (args: readonly string[], cwd: string) => string | null;

/** A repository's own config can name a program as its fsmonitor, and git starts it when it reads the index. So it is off. */
const SAFE_CONFIG = ['-c', 'core.fsmonitor=false'] as const;

/**
 * Herd reads local data only. In a partial clone git fetches a missing object, and the repository's config can name the
 * program that does it (`core.sshCommand`, `uploadpack`, an `ext::` URL). An empty list of protocols allows none, also in
 * a git that does not know `GIT_NO_LAZY_FETCH`.
 */
const NO_NETWORK = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0' } as const;

export const gitRunner: GitRun = (args, cwd) => {
  try {
    return execFileSync('git', [...SAFE_CONFIG, ...args], { cwd, env: { ...process.env, ...NO_NETWORK }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000 }).trim();
  } catch {
    return null;
  }
};

function outsideGit(cwd: string): Place {
  return { repo: { name: path.basename(cwd), root: cwd }, place: { kind: 'branch', name: '', path: cwd } };
}

/** Repository and worktree or branch for a folder (spec 5.2: from `cwd` and `git`). */
export function resolvePlace(cwd: string, run: GitRun): Place {
  const top = run(['rev-parse', '--show-toplevel'], cwd);
  const common = run(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd);
  if (top === null || common === null || top === '') return outsideGit(cwd);
  const branch = run(['branch', '--show-current'], cwd) ?? '';
  // A linked worktree's common dir is the main repo's .git, not its own.
  const mainRoot = path.basename(common) === '.git' ? path.dirname(common) : top;
  const isWorktree = path.resolve(mainRoot) !== path.resolve(top);
  return {
    repo: { name: path.basename(mainRoot), root: mainRoot },
    place: { kind: isWorktree ? 'worktree' : 'branch', name: branch, path: top },
  };
}

/** Commits on HEAD that the default branch does not have, or null when git cannot tell. */
export function countBranchCommits(cwd: string, run: GitRun): number | null {
  const base = run(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], cwd);
  const count = run(['rev-list', '--count', `${base === null || base === '' ? 'main' : base}..HEAD`], cwd);
  return count !== null && /^\d+$/.test(count) ? Number(count) : null;
}
