import { execFile } from 'node:child_process';

/** Runs a program with an argument array. Injected so callers and tests control the process. */
export type Exec = (file: string, args: readonly string[]) => Promise<{ stdout: string }>;

/** The real runner: `execFile`, no shell, 10 s limit, 10 MB output. */
export const execFileRunner: Exec = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], { timeout: 10_000, maxBuffer: 10 * 1024 * 1024 }, (error, stdout) => {
      if (error !== null) reject(new Error(error.message, { cause: error }));
      else resolve({ stdout });
    });
  });

/** Runs `claude <args>` and parses stdout as JSON. Returns an Error instead of throwing. */
export async function claudeJson<T>(exec: Exec, args: readonly string[], parse: (json: unknown) => T): Promise<T | Error> {
  try {
    const { stdout } = await exec('claude', args);
    const json: unknown = JSON.parse(stdout);
    return parse(json);
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}
