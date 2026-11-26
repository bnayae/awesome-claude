export interface WaitOptions {
  readonly timeoutMs: number;
  readonly intervalMs: number;
  readonly exists: (file: string) => boolean;
  /** False once the build watcher has exited: a dead watcher will never write the file. */
  readonly watcherAlive: () => boolean;
}

/** Waits for a build output. Rejects with a one-line message meant to be shown as is. */
export async function waitForFile(file: string, options: WaitOptions): Promise<void> {
  const start = Date.now();
  while (!options.exists(file)) {
    if (!options.watcherAlive()) {
      throw new Error(`Build watcher exited before ${file} was built. See the build output above.`);
    }
    if (Date.now() - start > options.timeoutMs) {
      throw new Error(`Timed out waiting for ${file}. See the build output above.`);
    }
    await new Promise((resolve) => setTimeout(resolve, options.intervalMs));
  }
}
