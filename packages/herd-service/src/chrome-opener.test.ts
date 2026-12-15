import { describe, expect, test } from 'vitest';
import { runDetached } from './chrome-opener.js';

describe('runDetached', () => {
  const node = process.execPath;
  test('a command that exits 0 resolves', async () => {
    await expect(runDetached([node, '-e', 'process.exit(0)'], 5_000)).resolves.toBeUndefined();
  });
  test('a non-zero exit rejects', async () => {
    await expect(runDetached([node, '-e', 'process.exit(3)'], 5_000)).rejects.toThrow(/exit/);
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
