import { accessSync, constants, existsSync } from 'node:fs';
import { pluginCommand, readScopeSettings, setDeniedAgent, setEntry, setSkillOverride, settingsPath, type Exec, type ScopeName } from '@herd/claude-cli';
import { describeOption, scopeOptions, type Target, type Unit } from '@herd/context-model';

export interface ToggleDeps {
  readonly exec: Exec;
  readonly home: string;
  readonly repo: string | null;
}

/** A done toggle: the state written, and how to put the scope back as it was. */
export interface Toggled {
  readonly on: boolean;
  readonly undo: () => Promise<Error | undefined>;
}

const SCOPES: readonly ScopeName[] = ['user', 'project', 'local'];
const PLUGIN_PREFIX = 'plugin:';

function refusal(unit: Unit): Error | undefined {
  if (unit.switchable === 'plugin-only') return new Error(`${unit.name} switches only with its plugin`);
  if (unit.switchable === 'read-only') return new Error(`${unit.name} is read-only${unit.readOnlyReason === undefined ? '' : `: ${unit.readOnlyReason}`}`);
  if (!unit.installed) return new Error(`${unit.name} is not installed`);
  if (unit.plugin !== undefined) return new Error(`${unit.name} switches only with its plugin`);
  return undefined;
}

/** A settings file `claude plugin` would write that does not parse, or that exists and is not writable. */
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

/** Why each scope in view cannot be changed: its settings file does not parse, or is not writable. */
export function scopeErrors(home: string, repo: string | null): Partial<Record<ScopeName, string>> {
  const out: Partial<Record<ScopeName, string>> = {};
  for (const scope of repo === null ? SCOPES.filter((s) => s === 'user') : SCOPES) {
    const refused = settingsRefusal(home, repo, scope, settingsPath(home, repo ?? '', scope));
    if (refused !== undefined) out[scope] = refused.message;
  }
  return out;
}

/**
 * Sets one scope of one unit to a value. Writes the settings file itself, with no `claude` call.
 * A value the item list refuses is an Error with the reason. A value the scope holds already writes nothing.
 */
export function setSegment(unit: Unit, scope: ScopeName, target: Target, deps: ToggleDeps): Error | undefined {
  const fileError = scopeErrors(deps.home, deps.repo)[scope];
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
      return setSkillOverride(file, unit.name, target === 'unset' ? undefined : target, root);
    case 'agent':
      return setDeniedAgent(file, unit.name, target === 'off', root);
    case 'mcp':
      return new Error(`${unit.name} is read-only`);
  }
}

/**
 * Flips one scope of one unit. A click on `on` writes off, on `off` writes on, and on `unset` writes the
 * opposite of the effective state (no state anywhere counts as on). Plugins go through `claude plugin`,
 * own skills through `skillOverrides`, own agents through `permissions.deny`. Undo restores the previous
 * segment; from `unset` it removes the key or the deny entry.
 */
export async function toggle(unit: Unit, scope: ScopeName, deps: ToggleDeps): Promise<Toggled | Error> {
  const refused = refusal(unit);
  if (refused !== undefined) return refused;
  if (scope !== 'user' && deps.repo === null) return new Error(`Choose a repository to change ${scope} settings`);
  const seg = unit.segments[scope];
  if (seg === undefined) return new Error(`${unit.name} has no ${scope} setting here`);
  if (seg === 'locked') return new Error(`${unit.name} has a ${scope} setting the catalog does not change`);
  const on = seg === 'on' ? false : seg === 'off' ? true : unit.effective === false;
  const file = settingsPath(deps.home, deps.repo ?? '', scope);
  // Project and local files may not lead outside the repository; user settings may be a dotfiles link.
  const root = scope === 'user' ? null : deps.repo;

  switch (unit.kind) {
    case 'plugin': {
      if (!unit.id.startsWith(PLUGIN_PREFIX)) return new Error(`Not a plugin: ${unit.id}`);
      const id = unit.id.slice(PLUGIN_PREFIX.length);
      const unsafe = settingsRefusal(deps.home, deps.repo, scope, file);
      if (unsafe !== undefined) return unsafe;
      const cwd = scope === 'user' ? deps.home : deps.repo;
      const done = await pluginCommand(deps.exec, on ? 'enable' : 'disable', id, scope, cwd);
      if (done instanceof Error) return done;
      const undo =
        seg === 'unset'
          ? (): Promise<Error | undefined> => Promise.resolve(setEntry(file, ['enabledPlugins', id], undefined, root))
          : (): Promise<Error | undefined> => pluginCommand(deps.exec, on ? 'disable' : 'enable', id, scope, cwd);
      return { on, undo };
    }
    case 'skill': {
      const done = setSkillOverride(file, unit.name, on ? 'on' : 'off', root);
      if (done instanceof Error) return done;
      return { on, undo: () => Promise.resolve(setSkillOverride(file, unit.name, seg === 'unset' ? undefined : seg, root)) };
    }
    case 'agent': {
      if (on && seg === 'unset') {
        const denying = SCOPES.filter((s) => unit.segments[s] === 'off');
        if (denying.length === 0) return new Error(`${unit.name} is turned off by settings outside the catalog`);
        return new Error(`${unit.name} is turned off in ${denying.join(' and ')} settings. Turn it on there.`);
      }
      const done = setDeniedAgent(file, unit.name, !on, root);
      if (done instanceof Error) return done;
      return { on, undo: () => Promise.resolve(setDeniedAgent(file, unit.name, on, root)) };
    }
    case 'mcp':
      return new Error(`${unit.name} is read-only`);
  }
}

/**
 * Writes in flight and the newest write per unit. A unit is busy from `begin` until the matching `end`;
 * an older write that ends does not clear a newer one, and its toast can tell it was replaced.
 */
export class WriteTracker {
  private readonly latest = new Map<string, number>();
  private readonly running = new Map<string, number>();
  private counter = 0;

  begin(unitId: string): number {
    const write = ++this.counter;
    this.latest.set(unitId, write);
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

  isLatest(unitId: string, write: number): boolean {
    return this.latest.get(unitId) === write;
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
export function pluginTarget(unit: Unit, needsInstalled: boolean): string | Error {
  if (unit.kind !== 'plugin' || !unit.id.startsWith(PLUGIN_PREFIX)) return new Error(`${unit.name} is not a plugin`);
  if (unit.switchable !== 'yes') return new Error(`${unit.name} is read-only${unit.readOnlyReason === undefined ? '' : `: ${unit.readOnlyReason}`}`);
  if (needsInstalled && !unit.installed) return new Error(`${unit.name} is not installed`);
  return unit.id.slice(PLUGIN_PREFIX.length);
}

/** Runs `claude plugin install <id> --scope <scope>` in the scope's folder. */
export function addPlugin(id: string, scope: ScopeName, deps: ToggleDeps): Promise<Error | undefined> {
  return pluginCommand(deps.exec, 'install', id, scope, cwdFor(scope, deps.home, deps.repo));
}

/** Refuses an Add confirm that was opened for another repository than the one shown now. */
export function sameDialogRepo(dialog: string | null, current: string | null): Error | undefined {
  return dialog === current ? undefined : new Error('The repository changed; open the dialog again');
}
