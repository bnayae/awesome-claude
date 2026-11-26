import { createHash } from 'node:crypto';
import path from 'node:path';

export interface CodeLaunch {
  readonly codeCli: string;
  readonly repoRoot: string;
  readonly extensionDirs: readonly string[];
  readonly workspaceFile: string;
  /** os.tmpdir(); passed in so tests are stable. */
  readonly tempRoot: string;
}

/**
 * Arguments for an isolated dev host. Own user-data and extensions dirs make VS Code start a
 * new instance even when the developer's normal window is open; otherwise it would reuse that
 * instance and drop --extensionDevelopmentPath.
 *
 * User data lives in a short temp dir keyed by the repo root: VS Code puts its IPC socket there,
 * and macOS limits socket paths to 104 bytes, which a deep repo or worktree path would exceed.
 */
export function buildCodeArgs(launch: CodeLaunch): string[] {
  const devDir = path.join(launch.repoRoot, '.dev');
  const key = createHash('sha1').update(launch.repoRoot).digest('hex').slice(0, 8);
  return [
    '--new-window',
    `--user-data-dir=${path.join(launch.tempRoot, `fleet-dev-${key}`)}`,
    `--extensions-dir=${path.join(devDir, 'extensions')}`,
    ...launch.extensionDirs.map((dir) => `--extensionDevelopmentPath=${dir}`),
    launch.workspaceFile,
  ];
}
