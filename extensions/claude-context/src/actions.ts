import { accessSync, constants, existsSync } from 'node:fs';
import { commandText, listPlugins, pluginCommand, readScopeSettings, setDeniedAgent, setEntry, setSkillOverride, settingsPath, type Exec, type InstalledPlugin, type ScopeName, type ScopeSettings } from '@fleet/claude-cli';
import type { Unit } from '@fleet/context-model';
import type { Place, PlaceRef } from '@fleet/webview-context';
import { rowAppliesTo } from './loader.js';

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

// ---- Add, Move and Clear (plugins only) ----

const REPOS_AT_ONCE = 4;
const firstLine = (e: Error): string => e.message.split('\n')[0] ?? e.message;

/** The folder `claude plugin` runs in for a scope: home for user, the repository for project and local. */
function cwdFor(scope: ScopeName, home: string, repo: string | null): string | null {
  return scope === 'user' ? home : repo;
}

/**
 * The plugin id (`name@marketplace`) of a unit that Add, Move and Clear may change: a plugin that is not
 * managed or synced. Move and Clear also need it installed.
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

/** True when `claude plugin list`, run in the scope's folder, shows the plugin installed at that scope here. */
async function installedAt(id: string, scope: ScopeName, deps: ToggleDeps): Promise<boolean | Error> {
  const cwd = cwdFor(scope, deps.home, deps.repo);
  if (cwd === null) return new Error(`${scope} scope needs a repository`);
  const rows = await listPlugins(deps.exec, cwd);
  if (rows instanceof Error) return rows;
  return rows.some((r) => r.id === id && r.scope === scope && rowAppliesTo(r, deps.repo));
}

/**
 * Checks the plugin is installed at `from`, installs at `to`, then uninstalls at `from`. A failed check or
 * install stops before anything is removed. A failed uninstall says the plugin is now at `to` and still at `from`.
 */
export async function movePlugin(id: string, from: ScopeName, to: ScopeName, deps: ToggleDeps): Promise<Error | undefined> {
  if (from === to) return new Error(`${id} is already at ${to}`);
  const there = await installedAt(id, from, deps);
  if (there instanceof Error) return there;
  if (!there) return new Error(`Not installed at ${from}; nothing changed`);
  const installed = await addPlugin(id, to, deps);
  if (installed instanceof Error) return installed;
  const removed = await pluginCommand(deps.exec, 'uninstall', id, from, cwdFor(from, deps.home, deps.repo));
  return removed instanceof Error ? new Error(`installed at ${to}, but could not remove from ${from}: ${firstLine(removed)}`) : undefined;
}

export interface PlacesDeps {
  readonly exec: Exec;
  readonly home: string;
  /** Every known repository: workspace folders, repositories added by hand, Fleet repositories. */
  readonly repos: readonly string[];
}

export interface PlacesFound {
  readonly places: Place[];
  /** Repositories and settings files that could not be read. */
  readonly notes: string[];
}

/** A place for `scope` when the plugin is installed there or its settings file names it. */
function placeAt(scope: ScopeName, repo: string | null, installed: boolean, settings: ScopeSettings | null, id: string): Place | undefined {
  const named = settings !== null && Object.hasOwn(settings.enabledPlugins, id);
  const enabled = named ? (settings.enabledPlugins[id] ?? null) : null;
  return installed || named ? { scope, repo, installed, enabled } : undefined;
}

function settingsNote(file: string, settings: ScopeSettings | null): string[] {
  return settings?.error === undefined ? [] : [`${file}: ${settings.error}`];
}

/** Project or local rows that belong to `repo`. A row with a `projectPath` elsewhere is another repository's. */
function installedIn(rows: readonly InstalledPlugin[], id: string, scope: 'project' | 'local', repo: string): boolean {
  return rows.some((r) => r.id === id && r.scope === scope && rowAppliesTo(r, repo));
}

/**
 * Every place the plugin is installed or named in `enabledPlugins`: user scope (listed once, in home), then
 * project and local of each known repository (at most 4 listed at once). Managed and synced rows are not
 * places. A repository that fails to list is a note and has no places.
 */
export async function places(id: string, deps: PlacesDeps): Promise<PlacesFound> {
  const notes: string[] = [];
  const found: Place[] = [];
  const userRows = await listPlugins(deps.exec, deps.home);
  const userSettings = readScopeSettings(deps.home, null).user;
  notes.push(...settingsNote(settingsPath(deps.home, '', 'user'), userSettings));
  if (userRows instanceof Error) notes.push(`user: ${firstLine(userRows)}`);
  else {
    const user = placeAt('user', null, userRows.some((r) => r.id === id && r.scope === 'user'), userSettings, id);
    if (user !== undefined) found.push(user);
  }
  const repos = [...new Set(deps.repos)];
  const perRepo: { places: Place[]; notes: string[] }[] = repos.map(() => ({ places: [], notes: [] }));
  let next = 0;
  const lane = async (): Promise<void> => {
    for (let i = next++; i < repos.length; i = next++) {
      const repo = repos[i];
      const out = perRepo[i];
      if (repo === undefined || out === undefined) continue;
      const rows = await listPlugins(deps.exec, repo);
      if (rows instanceof Error) {
        out.notes.push(`${repo}: ${firstLine(rows)}`);
        continue;
      }
      const settings = readScopeSettings(deps.home, repo);
      for (const scope of ['project', 'local'] as const) {
        out.notes.push(...settingsNote(settingsPath(deps.home, repo, scope), settings[scope]));
        const place = placeAt(scope, repo, installedIn(rows, id, scope, repo), settings[scope], id);
        if (place !== undefined) out.places.push(place);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(REPOS_AT_ONCE, repos.length) }, lane));
  for (const r of perRepo) {
    found.push(...r.places);
    notes.push(...r.notes);
  }
  return { places: found, notes };
}

/** What Clear does at a place: the exact command where installed, else the settings edit. */
export function clearAction(id: string, place: Place, home: string): string {
  if (place.installed) return `${commandText('uninstall', id, place.scope)} (in ${cwdFor(place.scope, home, place.repo) ?? 'no folder'})`;
  return `remove enabledPlugins.${id} from ${settingsPath(home, place.repo ?? '', place.scope)}`;
}

/** The host's own places that the webview chose. A place the host did not compute is dropped. */
export function chosenPlaces(computed: readonly Place[], chosen: readonly PlaceRef[]): Place[] {
  return computed.filter((p) => chosen.some((c) => c.scope === p.scope && c.repo === p.repo));
}

/** Refuses an Add or Move confirm that was opened for another repository than the one shown now. */
export function sameDialogRepo(dialog: string | null, current: string | null): Error | undefined {
  return dialog === current ? undefined : new Error('The repository changed; open the dialog again');
}

/**
 * The places the host computed per unit for the open Clear lists. Reset on every reload and write, so a
 * clear from an older list is refused. A list is used once.
 */
export class ClearablePlaces {
  private readonly byUnit = new Map<string, readonly Place[]>();
  /** Rises on each reset, so a fetch that started before a reset is not stored. */
  private generation = 0;

  set(unitId: string, found: readonly Place[]): void {
    this.byUnit.set(unitId, found);
  }

  reset(): void {
    this.generation++;
    this.byUnit.clear();
  }

  /** Runs `find` and stores its places. A reset while it runs drops the result: undefined. */
  async fetch(unitId: string, find: () => Promise<PlacesFound>): Promise<PlacesFound | undefined> {
    const started = this.generation;
    const found = await find();
    if (started !== this.generation) return undefined;
    this.set(unitId, found.places);
    return found;
  }

  /** The checked places the host computed, or why the clear is refused. With no match the list stays. */
  take(unitId: string, checked: readonly PlaceRef[]): Place[] | Error {
    const computed = this.byUnit.get(unitId);
    if (computed === undefined) return new Error('The list of places is out of date; open Clear again');
    const chosen = chosenPlaces(computed, checked);
    if (chosen.length === 0) return new Error('Choose at least one place');
    this.byUnit.delete(unitId);
    return chosen;
  }
}

export interface PlaceResult {
  readonly place: Place;
  readonly error?: Error;
}

async function clearOne(id: string, place: Place, deps: Pick<ToggleDeps, 'exec' | 'home'>): Promise<Error | undefined> {
  if (place.scope !== 'user' && place.repo === null) return new Error(`${place.scope} scope needs a repository`);
  if (place.installed) return pluginCommand(deps.exec, 'uninstall', id, place.scope, cwdFor(place.scope, deps.home, place.repo));
  const file = settingsPath(deps.home, place.repo ?? '', place.scope);
  return setEntry(file, ['enabledPlugins', id], undefined, place.scope === 'user' ? null : place.repo);
}

/**
 * Clears the plugin from each place, one after another (the CLI writes shared files): uninstall where it
 * is installed, in that place's folder; else remove `enabledPlugins.<id>` from that scope's file.
 * One failure does not stop the others. One result per place, in order.
 */
export async function clearPlaces(id: string, chosen: readonly Place[], deps: Pick<ToggleDeps, 'exec' | 'home'>): Promise<PlaceResult[]> {
  const results: PlaceResult[] = [];
  for (const place of chosen) {
    let error: Error | undefined;
    try {
      error = await clearOne(id, place, deps);
    } catch (e) {
      error = e instanceof Error ? e : new Error(String(e));
    }
    results.push(error === undefined ? { place } : { place, error });
  }
  return results;
}

/** One line per place: `scope · repository: done` or the error. */
export function resultLines(results: readonly PlaceResult[]): string[] {
  return results.map(({ place, error }) => `${place.scope}${place.repo === null ? '' : ` · ${place.repo}`}: ${error === undefined ? 'done' : firstLine(error)}`);
}
