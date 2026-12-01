import { claudeText, type Exec } from './run.js';
import type { ScopeName } from './types.js';

export type PluginVerb = 'enable' | 'disable' | 'install' | 'uninstall';

const TIMEOUT_MS = 60_000;

function args(verb: PluginVerb, id: string, scope: ScopeName): string[] {
  return ['plugin', verb, id, '--scope', scope];
}

/** The exact command, for confirms. */
export function commandText(verb: PluginVerb, id: string, scope: ScopeName): string {
  return ['claude', ...args(verb, id, scope)].join(' ');
}

/**
 * Runs `claude plugin <verb> <id> --scope <scope>` in `cwd`. The caller passes the home folder for user scope
 * and the repository for project and local scope; project and local refuse a null `cwd`.
 */
export async function pluginCommand(exec: Exec, verb: PluginVerb, id: string, scope: ScopeName, cwd: string | null): Promise<Error | undefined> {
  if (id === '' || id.startsWith('-')) return new Error(`Not a plugin id: ${id}`);
  if (cwd === null && scope !== 'user') return new Error(`${scope} scope needs a repository`);
  const out = await claudeText(exec, args(verb, id, scope), cwd === null ? { timeoutMs: TIMEOUT_MS } : { cwd, timeoutMs: TIMEOUT_MS });
  return out instanceof Error ? out : undefined;
}
