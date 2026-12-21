import { accessSync, constants, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pluginCommand, readScopeSettings, setDeniedAgent, setDeniedSkill, setEntry, setSkillOverride, settingsPath, type Exec, type ScopeName } from '@herd/claude-cli';
import { describeOption, scopeOptions, type Target, type Unit } from '@herd/context-model';

export interface WriteDeps {
  readonly exec: Exec;
  readonly home: string;
  readonly repo: string | null;
  /** The value of `CLAUDE_CONFIG_DIR`, read at the composition root. */
  readonly configDir: string | undefined;
}

const SCOPES: readonly ScopeName[] = ['user', 'project', 'local'];
const PLUGIN_PREFIX = 'plugin:';

const CONFIG_DIR_REFUSAL = 'CLAUDE_CONFIG_DIR is set. Claude Code reads its user settings from that folder, and Herd cannot write there yet.';

/** A scope's settings file that does not parse, or that exists and is not writable. */
function settingsRefusal(home: string, repo: string | null, scope: ScopeName, file: string): Error | undefined {
  const error = readScopeSettings(home, repo)[scope]?.error;
  if (error !== undefined) return new Error(`Cannot change ${scope} settings: ${error}`);
  if (!existsSync(file)) return undefined;
  try {
    accessSync(file, constants.W_OK);
    return undefined;
  } catch {
    return new Error(`Cannot change ${scope} settings: ${file} is not writable`);
  }
}

/**
 * Why each scope in view cannot be changed: its settings file does not parse, or is not writable.
 * When `configDir` (the value of `CLAUDE_CONFIG_DIR`) names another folder than `<home>/.claude`, Claude Code does not
 * read the user file Herd writes, so User scope is refused. That reason wins over a user file error.
 */
export function scopeErrors(home: string, repo: string | null, configDir: string | undefined): Partial<Record<ScopeName, string>> {
  const out: Partial<Record<ScopeName, string>> = {};
  for (const scope of repo === null ? SCOPES.filter((s) => s === 'user') : SCOPES) {
    if (scope === 'user' && configDir !== undefined && configDir !== '' && resolve(configDir) !== resolve(home, '.claude')) {
      out.user = CONFIG_DIR_REFUSAL;
      continue;
    }
    const refused = settingsRefusal(home, repo, scope, settingsPath(home, repo ?? '', scope));
    if (refused !== undefined) out[scope] = refused.message;
  }
  return out;
}

/**
 * Sets one scope of one unit to On, Off or Not set. Writes the scope's settings file itself, with no `claude` call.
 * A value the item list refuses (see `scopeOptions`) is an Error with the reason. A value the scope holds already writes nothing.
 */
export function setSegment(unit: Unit, scope: ScopeName, target: Target, deps: WriteDeps): Error | undefined {
  const fileError = scopeErrors(deps.home, deps.repo, deps.configDir)[scope];
  const ctx = { hasRepo: deps.repo !== null, busy: false, ...(fileError === undefined ? {} : { fileError }) };
  const option = scopeOptions(unit, scope, ctx).find((o) => o.target === target);
  if (option === undefined) return new Error(`Unknown value: ${target}`);
  if (option.refusal !== undefined) return new Error(describeOption(unit, scope, option, ctx).why ?? `${unit.name} cannot be changed here`);
  if (option.current) return undefined;
  const file = settingsPath(deps.home, deps.repo ?? '', scope);
  const root = scope === 'user' ? null : deps.repo;
  switch (unit.kind) {
    case 'plugin': {
      if (!unit.id.startsWith(PLUGIN_PREFIX)) return new Error(`Not a plugin: ${unit.id}`);
      return setEntry(file, ['enabledPlugins', unit.id.slice(PLUGIN_PREFIX.length)], target === 'unset' ? undefined : target === 'on', root);
    }
    case 'skill':
      if (unit.block !== undefined) return setDeniedSkill(file, `${unit.plugin ?? ''}:${unit.name}`, target === 'off', root);
      return setSkillOverride(file, unit.name, target === 'unset' ? undefined : target, root);
    case 'agent':
      return setDeniedAgent(file, unit.name, target === 'off', root);
    case 'mcp':
      return new Error(`${unit.name} is read-only`);
  }
}

/** Writes in flight. A unit is busy from `begin` until the matching `end`; an older write that ends does not clear a newer one. */
export class WriteTracker {
  private readonly running = new Map<string, number>();
  private counter = 0;

  begin(unitId: string): number {
    const write = ++this.counter;
    this.running.set(unitId, write);
    return write;
  }

  /** True when this was the newest write, so the caller may post busy:false. */
  end(unitId: string, write: number): boolean {
    if (this.running.get(unitId) !== write) return false;
    this.running.delete(unitId);
    return true;
  }

  isBusy(unitId: string): boolean {
    return this.running.has(unitId);
  }
}

// ---- Add (plugins only) ----

/** The folder `claude plugin` runs in for a scope: home for user, the repository for project and local. */
function cwdFor(scope: ScopeName, home: string, repo: string | null): string | null {
  return scope === 'user' ? home : repo;
}

/**
 * The plugin id (`name@marketplace`) of a unit that Add may change: a plugin that is not
 * managed or synced.
 */
export function pluginTarget(unit: Unit): string | Error {
  if (unit.kind !== 'plugin' || !unit.id.startsWith(PLUGIN_PREFIX)) return new Error(`${unit.name} is not a plugin`);
  if (unit.switchable !== 'yes') return new Error(`${unit.name} is read-only${unit.readOnlyReason === undefined ? '' : `: ${unit.readOnlyReason}`}`);
  return unit.id.slice(PLUGIN_PREFIX.length);
}

/** Runs `claude plugin install <id> --scope <scope>` in the scope's folder. */
export function addPlugin(id: string, scope: ScopeName, deps: WriteDeps): Promise<Error | undefined> {
  return pluginCommand(deps.exec, 'install', id, scope, cwdFor(scope, deps.home, deps.repo));
}

/** Refuses an Add confirm that was opened for another repository than the one shown now. */
export function sameDialogRepo(dialog: string | null, current: string | null): Error | undefined {
  return dialog === current ? undefined : new Error('The repository changed; open the dialog again');
}
