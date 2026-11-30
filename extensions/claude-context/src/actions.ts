import { pluginCommand, setDeniedAgent, setEntry, settingsPath, type Exec, type ScopeName } from '@fleet/claude-cli';
import type { Unit } from '@fleet/context-model';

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

  switch (unit.kind) {
    case 'plugin': {
      if (!unit.id.startsWith(PLUGIN_PREFIX)) return new Error(`Not a plugin: ${unit.id}`);
      const id = unit.id.slice(PLUGIN_PREFIX.length);
      const cwd = scope === 'user' ? deps.home : deps.repo;
      const done = await pluginCommand(deps.exec, on ? 'enable' : 'disable', id, scope, cwd);
      if (done instanceof Error) return done;
      const undo =
        seg === 'unset'
          ? (): Promise<Error | undefined> => Promise.resolve(setEntry(file, ['enabledPlugins', id], undefined))
          : (): Promise<Error | undefined> => pluginCommand(deps.exec, on ? 'disable' : 'enable', id, scope, cwd);
      return { on, undo };
    }
    case 'skill': {
      const path = ['skillOverrides', unit.name];
      const done = setEntry(file, path, on ? 'on' : 'off');
      if (done instanceof Error) return done;
      return { on, undo: () => Promise.resolve(setEntry(file, path, seg === 'unset' ? undefined : seg)) };
    }
    case 'agent': {
      if (on && seg === 'unset') {
        const denying = SCOPES.filter((s) => unit.segments[s] === 'off');
        return new Error(`${unit.name} is turned off in ${denying.join(' and ')} settings. Turn it on there.`);
      }
      const done = setDeniedAgent(file, unit.name, !on);
      if (done instanceof Error) return done;
      return { on, undo: () => Promise.resolve(setDeniedAgent(file, unit.name, on)) };
    }
    case 'mcp':
      return new Error(`${unit.name} is read-only`);
  }
}
