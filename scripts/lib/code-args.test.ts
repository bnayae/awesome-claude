import { expect, test } from 'vitest';
import { buildCodeArgs, type CodeLaunch } from './code-args.ts';

const launch: CodeLaunch = {
  codeCli: '/usr/local/bin/code',
  repoRoot: '/Users/me/My Repos/fleet',
  extensionDirs: ['/Users/me/My Repos/fleet/extensions/claude-fleet'],
  workspaceFile: '/Users/me/My Repos/fleet/.dev/sandbox/fleet-sandbox.code-workspace',
};

test('isolates user data and extensions under .dev', () => {
  const args = buildCodeArgs(launch);
  expect(args).toContain('--new-window');
  expect(args).toContain('--user-data-dir=/Users/me/My Repos/fleet/.dev/user-data');
  expect(args).toContain('--extensions-dir=/Users/me/My Repos/fleet/.dev/extensions');
});

test('one --extensionDevelopmentPath per extension, path with spaces kept whole', () => {
  const args = buildCodeArgs({ ...launch, extensionDirs: ['/a b/ext1', '/a b/ext2'] });
  expect(args.filter((a) => a.startsWith('--extensionDevelopmentPath='))).toEqual([
    '--extensionDevelopmentPath=/a b/ext1',
    '--extensionDevelopmentPath=/a b/ext2',
  ]);
});

test('workspace file is the last argument', () => {
  expect(buildCodeArgs(launch).at(-1)).toBe(launch.workspaceFile);
});
