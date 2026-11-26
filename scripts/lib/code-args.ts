import path from 'node:path';

export interface CodeLaunch {
  readonly codeCli: string;
  readonly repoRoot: string;
  readonly extensionDirs: readonly string[];
  readonly workspaceFile: string;
}

/**
 * Arguments for an isolated dev host. Own user-data and extensions dirs make VS Code start a
 * new instance even when the developer's normal window is open; otherwise it would reuse that
 * instance and drop --extensionDevelopmentPath.
 */
export function buildCodeArgs(launch: CodeLaunch): string[] {
  const devDir = path.join(launch.repoRoot, '.dev');
  return [
    '--new-window',
    `--user-data-dir=${path.join(devDir, 'user-data')}`,
    `--extensions-dir=${path.join(devDir, 'extensions')}`,
    ...launch.extensionDirs.map((dir) => `--extensionDevelopmentPath=${dir}`),
    launch.workspaceFile,
  ];
}
