import { expect, test } from 'vitest';
import { waitForFile } from './wait-for-file.ts';

test('resolves once the file exists', async () => {
  let calls = 0;
  await expect(
    waitForFile('/x/dist/extension.js', { timeoutMs: 1_000, intervalMs: 1, exists: () => ++calls > 2, watcherAlive: () => true }),
  ).resolves.toBeUndefined();
});

test('rejects with a one-line reason when the watcher exits first', async () => {
  await expect(
    waitForFile('/x/dist/extension.js', { timeoutMs: 1_000, intervalMs: 1, exists: () => false, watcherAlive: () => false }),
  ).rejects.toThrow('Build watcher exited before /x/dist/extension.js was built. See the build output above.');
});

test('rejects on timeout', async () => {
  await expect(
    waitForFile('/x/dist/extension.js', { timeoutMs: 5, intervalMs: 1, exists: () => false, watcherAlive: () => true }),
  ).rejects.toThrow('Timed out waiting for /x/dist/extension.js. See the build output above.');
});
