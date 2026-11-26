import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

const REPOS = ['api', 'web', 'infra'] as const;

// Fixed identity and no global or system git config, so the machine's signing keys and hooks
// cannot make the sandbox hang or fail.
function gitEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Fleet Sandbox',
    GIT_AUTHOR_EMAIL: 'sandbox@fleet.invalid',
    GIT_COMMITTER_NAME: 'Fleet Sandbox',
    GIT_COMMITTER_EMAIL: 'sandbox@fleet.invalid',
  };
}

async function hasCommit(dir: string): Promise<boolean> {
  try {
    await run('git', ['-C', dir, 'rev-parse', '--verify', 'HEAD'], { env: gitEnv() });
    return true;
  } catch {
    return false;
  }
}

// Checks for a commit, not for .git: a run that failed after `git init` must be repaired.
async function ensureRepo(dir: string, name: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  if (await hasCommit(dir)) return;
  await writeFile(path.join(dir, 'README.md'), `# ${name}\n\nSandbox repository for Fleet development.\n`);
  const git = (...args: string[]) => run('git', ['-C', dir, ...args], { env: gitEnv() });
  await git('init', '--initial-branch=main');
  await git('add', 'README.md');
  await git('commit', '-m', 'Initial commit');
}

/** Creates (once) three small git repos and a multi-root workspace file under `root`. */
export async function ensureSandbox(root: string): Promise<{ workspaceFile: string; repos: readonly string[] }> {
  const repos = REPOS.map((name) => path.join(root, name));
  for (const [i, name] of REPOS.entries()) {
    const dir = repos[i];
    if (dir !== undefined) await ensureRepo(dir, name);
  }
  const workspaceFile = path.join(root, 'fleet-sandbox.code-workspace');
  const workspace = { folders: REPOS.map((name) => ({ path: name })) };
  await writeFile(workspaceFile, `${JSON.stringify(workspace, null, 2)}\n`);
  return { workspaceFile, repos };
}
