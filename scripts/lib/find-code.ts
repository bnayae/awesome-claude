import path from 'node:path';

/** Returns the first `code` executable on PATH, or null. `exists` is injected for tests. */
export function findCodeCli(pathEnv: string | undefined, exists: (p: string) => boolean): string | null {
  if (pathEnv === undefined) return null;
  for (const dir of pathEnv.split(path.delimiter)) {
    if (dir === '') continue;
    const candidate = path.join(dir, 'code');
    if (exists(candidate)) return candidate;
  }
  return null;
}
