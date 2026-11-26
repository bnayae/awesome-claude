import { expect, test } from 'vitest';
import { buildCodeArgs, type CodeLaunch } from './code-args.ts';

const launch: CodeLaunch = {
  codeCli: '/usr/local/bin/code',
  repoRoot: '/Users/me/My Repos/fleet',
  extensionDirs: ['/Users/me/My Repos/fleet/extensions/claude-fleet'],
  workspaceFile: '/Users/me/My Repos/fleet/.dev/sandbox/fleet-sandbox.code-workspace',
  tempRoot: '/var/folders/xy/T',
};

function userDataDir(args: readonly string[]): string {
  const arg = args.find((a) => a.startsWith('--user-data-dir='));
  if (arg === undefined) throw new Error('no --user-data-dir');
  return arg.slice('--user-data-dir='.length);
}

test('isolates user data and extensions', () => {
  const args = buildCodeArgs(launch);
  expect(args).toContain('--new-window');
  expect(userDataDir(args).startsWith('/var/folders/xy/T/fleet-dev-')).toBe(true);
  expect(args).toContain('--extensions-dir=/Users/me/My Repos/fleet/.dev/extensions');
});

test('user-data dir stays short for a long repo root (macOS 104-byte socket limit)', () => {
  const longRoot = `/Users/me/${'deep/'.repeat(20)}fleet/.claude/worktrees/m1-agent-view`;
  const socket = `${userDataDir(buildCodeArgs({ ...launch, repoRoot: longRoot }))}/1.148.0-main.sock`;
  expect(socket.length).toBeLessThan(104);
});

test('different repo roots get different user-data dirs, same root the same', () => {
  const a = userDataDir(buildCodeArgs(launch));
  expect(userDataDir(buildCodeArgs(launch))).toBe(a);
  expect(userDataDir(buildCodeArgs({ ...launch, repoRoot: '/other/fleet' }))).not.toBe(a);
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
