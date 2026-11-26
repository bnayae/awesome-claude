import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ensureSandbox } from './sandbox.ts';

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'fleet-sandbox-test-'));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

test('creates three git repos and a workspace file', async () => {
  const { workspaceFile, repos } = await ensureSandbox(tmp);
  expect(repos.map((r) => path.basename(r))).toEqual(['api', 'web', 'infra']);
  for (const r of repos) {
    expect(execFileSync('git', ['-C', r, 'branch', '--show-current']).toString().trim()).toBe('main');
  }
  const workspace = JSON.parse(readFileSync(workspaceFile, 'utf8')) as { folders: unknown[] };
  expect(workspace.folders).toHaveLength(3);
});

test('is idempotent', async () => {
  await ensureSandbox(tmp);
  await expect(ensureSandbox(tmp)).resolves.toBeDefined();
});
