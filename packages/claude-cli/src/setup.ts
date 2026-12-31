import type { InstalledPlugin } from './types.js';

export type PartState = 'missing' | 'disabled' | 'outdated' | 'ready' | 'unknown';

/** The three parts of spec 5.5. */
export interface SetupState {
  readonly extension: PartState;
  readonly reporter: PartState;
  readonly mod: PartState;
  /** True while the old Fleet plugin is installed (spec 6.5). */
  readonly legacy: boolean;
}

export const HERD_MARKETPLACE = 'awesome-claude';
export const HERD_PLUGIN_ID = 'herd@awesome-claude';
/** The version in claude-plugins/herd/.claude-plugin/plugin.json; a test keeps the two equal. Older installs need an update. */
export const HERD_PLUGIN_VERSION = '1.11.0';
/** The plugin and marketplace Herd replaces. Named here only so they can be removed. */
export const LEGACY_MARKETPLACE = 'fleet-local';
export const LEGACY_PLUGIN_ID = 'fleet@fleet-local';

/** Compares dotted numeric versions. Non-numeric parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const pb = b.split('.').map((p) => Number.parseInt(p, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

/**
 * Setup as seen from the extension. Reporter and mod ship in one plugin (spec 5.3), and the
 * mod pane option arrives in M4, so the mod mirrors the reporter for now.
 */
export function computeSetup(plugins: readonly InstalledPlugin[] | Error, expectedVersion: string = HERD_PLUGIN_VERSION): SetupState {
  const reporter = pluginState(plugins, expectedVersion);
  const legacy = !(plugins instanceof Error) && plugins.some((p) => p.id === LEGACY_PLUGIN_ID);
  return { extension: 'ready', reporter, mod: reporter, legacy };
}

function pluginState(plugins: readonly InstalledPlugin[] | Error, expectedVersion: string): PartState {
  if (plugins instanceof Error) return 'unknown';
  const plugin = plugins.find((p) => p.id === HERD_PLUGIN_ID);
  if (plugin === undefined) return 'missing';
  if (!plugin.enabled) return 'disabled';
  if (compareVersions(plugin.version, expectedVersion) < 0) return 'outdated';
  return 'ready';
}

/** Commands that install the plugin from this repository's marketplace. Run only after a user click. */
export function installCommands(marketplaceSource: string): readonly (readonly string[])[] {
  return [
    ['claude', 'plugin', 'marketplace', 'add', marketplaceSource],
    ['claude', 'plugin', 'install', HERD_PLUGIN_ID],
  ];
}

/** Commands that remove the old Fleet plugin and its marketplace. Run only after a user click. */
export function legacyRemoveCommands(): readonly (readonly string[])[] {
  return [
    ['claude', 'plugin', 'uninstall', LEGACY_PLUGIN_ID],
    ['claude', 'plugin', 'marketplace', 'remove', LEGACY_MARKETPLACE],
  ];
}

/** What to run for the plugin's current state (spec 5.5 step 4: Install, Enable, or Update). Removal of the old plugin comes first. */
export function setupCommands(state: PartState, marketplaceSource: string, legacy: boolean): readonly (readonly string[])[] {
  return [...(legacy ? legacyRemoveCommands() : []), ...stateCommands(state, marketplaceSource)];
}

function stateCommands(state: PartState, marketplaceSource: string): readonly (readonly string[])[] {
  switch (state) {
    case 'missing':
      return installCommands(marketplaceSource);
    case 'disabled':
      return [['claude', 'plugin', 'enable', HERD_PLUGIN_ID]];
    case 'outdated':
      return [
        ['claude', 'plugin', 'marketplace', 'update', HERD_MARKETPLACE],
        ['claude', 'plugin', 'update', HERD_PLUGIN_ID],
      ];
    case 'ready':
    case 'unknown':
      return [];
  }
}
