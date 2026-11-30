import type { InstalledPlugin } from './plugins.js';

export type PartState = 'missing' | 'disabled' | 'outdated' | 'ready' | 'unknown';

/** The three parts of spec 5.5. */
export interface SetupState {
  readonly extension: PartState;
  readonly reporter: PartState;
  readonly mod: PartState;
}

export const FLEET_MARKETPLACE = 'fleet-local';
export const FLEET_PLUGIN_ID = `fleet@${FLEET_MARKETPLACE}`;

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
export function computeSetup(plugins: readonly InstalledPlugin[] | Error, expectedVersion: string): SetupState {
  const reporter = pluginState(plugins, expectedVersion);
  return { extension: 'ready', reporter, mod: reporter };
}

function pluginState(plugins: readonly InstalledPlugin[] | Error, expectedVersion: string): PartState {
  if (plugins instanceof Error) return 'unknown';
  const plugin = plugins.find((p) => p.id === FLEET_PLUGIN_ID);
  if (plugin === undefined) return 'missing';
  if (!plugin.enabled) return 'disabled';
  if (compareVersions(plugin.version, expectedVersion) < 0) return 'outdated';
  return 'ready';
}

/** Commands that install the plugin from this repository's marketplace. Run only after a user click. */
export function installCommands(marketplaceSource: string): readonly (readonly string[])[] {
  return [
    ['claude', 'plugin', 'marketplace', 'add', marketplaceSource],
    ['claude', 'plugin', 'install', FLEET_PLUGIN_ID],
  ];
}

/** What to run for the plugin's current state (spec 5.5 step 4: Install, Enable, or Update). */
export function setupCommands(state: PartState, marketplaceSource: string): readonly (readonly string[])[] {
  switch (state) {
    case 'missing':
      return installCommands(marketplaceSource);
    case 'disabled':
      return [['claude', 'plugin', 'enable', FLEET_PLUGIN_ID]];
    case 'outdated':
      return [
        ['claude', 'plugin', 'marketplace', 'update', FLEET_MARKETPLACE],
        ['claude', 'plugin', 'update', FLEET_PLUGIN_ID],
      ];
    case 'ready':
    case 'unknown':
      return [];
  }
}
