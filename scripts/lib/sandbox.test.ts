import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  expect(readFileSync(workspaceFile, 'utf8')).toBe(
    `${JSON.stringify({ folders: [{ path: 'api' }, { path: 'web' }, { path: 'infra' }] }, null, 2)}\n`,
  );
});

test('is idempotent', async () => {
  await ensureSandbox(tmp);
  await expect(ensureSandbox(tmp)).resolves.toBeDefined();
});

test('ignores the machine git config (signing, hooks)', async () => {
  const hooks = path.join(tmp, 'hooks');
  mkdirSync(hooks);
  writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n');
  chmodSync(path.join(hooks, 'pre-commit'), 0o755);
  const config = path.join(tmp, 'gitconfig');
  writeFileSync(config, `[core]\n\thooksPath = ${hooks}\n[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n`);
  const saved = process.env['GIT_CONFIG_GLOBAL'];
  process.env['GIT_CONFIG_GLOBAL'] = config;
  try {
    const { repos } = await ensureSandbox(path.join(tmp, 'sandbox'));
    for (const r of repos) {
      expect(execFileSync('git', ['-C', r, 'rev-parse', '--verify', 'HEAD']).toString().trim()).toMatch(/^[0-9a-f]{40}$/);
    }
  } finally {
    if (saved === undefined) delete process.env['GIT_CONFIG_GLOBAL'];
    else process.env['GIT_CONFIG_GLOBAL'] = saved;
  }
});

test('repairs a repo left without a commit', async () => {
  const api = path.join(tmp, 'api');
  mkdirSync(api);
  execFileSync('git', ['-C', api, 'init', '--initial-branch=main']);
  await ensureSandbox(tmp);
  expect(execFileSync('git', ['-C', api, 'rev-parse', '--verify', 'HEAD']).toString().trim()).toMatch(/^[0-9a-f]{40}$/);
});
