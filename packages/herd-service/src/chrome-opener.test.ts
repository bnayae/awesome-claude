import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHROME_NOT_FOUND, EMPTY_HERD, type Agent, type HerdState } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createChromeOpener, ExitError, runDetached, type ChromeEnv } from './chrome-opener.js';

describe('runDetached', () => {
  const node = process.execPath;
  test('a command that exits 0 resolves', async () => {
    await expect(runDetached([node, '-e', 'process.exit(0)'], 5_000)).resolves.toBeUndefined();
  });
  test('a non-zero exit rejects', async () => {
    await expect(runDetached([node, '-e', 'process.exit(3)'], 5_000)).rejects.toThrow(/exit/);
  });
  test('a non-zero exit rejects with an ExitError; a missing program with ENOENT', async () => {
    await expect(runDetached([node, '-e', 'process.exit(3)'], 5_000)).rejects.toBeInstanceOf(ExitError);
    await expect(runDetached(['/no/such/program-herd'], 5_000)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  test('a missing program rejects', async () => {
    await expect(runDetached(['/no/such/program-herd'], 5_000)).rejects.toThrow();
  });
  test('a command still running at the limit counts as started and is left running', async () => {
    const started = Date.now();
    await expect(runDetached([node, '-e', 'setTimeout(() => {}, 1500)'], 100)).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1_000);
  });
  test('an empty argv rejects', async () => {
    await expect(runDetached([], 5_000)).rejects.toThrow();
  });
});

describe('a failed run that means Chrome is missing', () => {
  const URL_OK = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17';
  const session: Agent = {
    id: 's1', kind: 'session', sessionId: 's1', name: 'x', repo: { name: 'api', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
    startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [], activity: [], monitorUrl: URL_OK,
  };
  const state: HerdState = { ...EMPTY_HERD, agents: { s1: session } };
  let root: string;
  beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'herd-chrome-')); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  /** A fake machine with one Chrome profile, whose runner fails with `error`. */
  function opener(platform: 'darwin' | 'linux', error: Error) {
    const userHome = path.join(root, 'os');
    const localState = platform === 'darwin' ? path.join(userHome, 'Library', 'Application Support', 'Google', 'Chrome', 'Local State') : path.join(userHome, '.config', 'google-chrome', 'Local State');
    mkdirSync(path.dirname(localState), { recursive: true });
    writeFileSync(localState, JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }));
    const env: ChromeEnv = { platform, env: {}, userHome, exists: () => false, run: () => Promise.reject(error) };
    return createChromeOpener(env, path.join(root, 'herd'), () => undefined);
  }
  const enoent = (): Error => Object.assign(new Error('spawn google-chrome ENOENT'), { code: 'ENOENT' });

  test('macOS: open exiting non-zero reads as Chrome not found', async () => {
    const { outcome } = await opener('darwin', new ExitError('open', '1')).open(state, 's1', {});
    expect(outcome).toEqual({ ok: false, message: CHROME_NOT_FOUND });
  });

  test('a program not found (ENOENT) reads as Chrome not found on any platform', async () => {
    expect((await opener('linux', enoent()).open(state, 's1', {})).outcome).toEqual({ ok: false, message: CHROME_NOT_FOUND });
    expect((await opener('darwin', enoent()).open(state, 's1', {})).outcome).toEqual({ ok: false, message: CHROME_NOT_FOUND });
  });

  test('other failures keep their message', async () => {
    expect((await opener('linux', new ExitError('google-chrome', '1')).open(state, 's1', {})).outcome).toEqual({ ok: false, message: 'google-chrome exited with 1' });
    expect((await opener('darwin', new Error('boom')).open(state, 's1', {})).outcome).toEqual({ ok: false, message: 'boom' });
  });
});
