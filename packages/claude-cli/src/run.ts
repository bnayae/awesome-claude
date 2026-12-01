import { execFile } from 'node:child_process';

export interface ExecOptions {
  readonly cwd?: string;
  readonly timeoutMs?: number;
}

/** Runs a program with an argument array. Injected so callers and tests control the process. */
export type Exec = (file: string, args: readonly string[], options?: ExecOptions) => Promise<{ stdout: string }>;

/** The real runner: `execFile`, no shell, 10 s limit unless `timeoutMs` is given, 10 MB output. */
export const execFileRunner: Exec = (file, args, options) =>
  new Promise((resolve, reject) => {
    const limits = { timeout: options?.timeoutMs ?? 10_000, maxBuffer: 10 * 1024 * 1024 };
    const run = options?.cwd === undefined ? limits : { ...limits, cwd: options.cwd };
    execFile(file, [...args], run, (error, stdout) => {
      if (error !== null) reject(new Error(error.message, { cause: error }));
      else resolve({ stdout });
    });
  });

/** Runs `claude <args>` and returns stdout. Returns an Error instead of throwing. */
export async function claudeText(exec: Exec, args: readonly string[], options?: ExecOptions): Promise<string | Error> {
  try {
    const { stdout } = await exec('claude', args, options);
    return stdout;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/** Runs `claude <args>` and parses stdout as JSON. Returns an Error instead of throwing. */
export async function claudeJson<T>(exec: Exec, args: readonly string[], parse: (json: unknown) => T, options?: ExecOptions): Promise<T | Error> {
  try {
    const { stdout } = await exec('claude', args, options);
    const json: unknown = JSON.parse(stdout);
    return parse(json);
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}
