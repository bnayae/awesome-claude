import { defineConfig } from '@vscode/test-cli';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Short temp dirs: macOS socket path limit (see the claude-fleet extension's config).
const userDataDir = mkdtempSync(join(tmpdir(), 'fleet-vt-'));
const fleetHome = mkdtempSync(join(tmpdir(), 'fleet-vt-home-'));

export default defineConfig({
  files: 'out/test/**/*.test.js',
  version: '1.148.0',
  // Fleet itself is loaded too: the add-on depends on it (spike S4).
  extensionDevelopmentPath: [resolve('.'), resolve('../claude-fleet')],
  // Fleet comes from its development path above, not the Marketplace.
  skipExtensionDependencies: true,
  launchArgs: ['--disable-extensions', `--user-data-dir=${userDataDir}`],
  env: { FLEET_HOME: fleetHome, FLEET_CLAUDE: 'false', FLEET_IDLE_STOP_MS: '5000' },
});
