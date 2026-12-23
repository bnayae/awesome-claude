/** `unknown`: `code` gave no answer (it failed, or was still running at the limit). That is not `no`. */
export type Found = 'yes' | 'no' | 'unknown';
/** One run of `code`. `missing`: there is no such command. */
export type Run = { ok: boolean; missing: boolean; stdout: string };
export function contextLine(found: { code: Found; extension: Found }, open: () => boolean): string;
export function probe(run: (args: string[]) => Run, registry: () => string): { code: Found; extension: Found };
