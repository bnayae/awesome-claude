import { defineConfig } from '@vscode/test-cli';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// macOS limits Unix socket paths to 104 bytes. VS Code puts its main socket in the
// user-data dir, which is too deep under this repo, so use a short temp folder.
const userDataDir = mkdtempSync(join(tmpdir(), 'fleet-vt-'));
// The extension starts a real fleet service; keep its files out of the user's home,
// and use `false` as the claude command so tests never run the real CLI.
const fleetHome = mkdtempSync(join(tmpdir(), 'fleet-vt-home-'));

export default defineConfig({
  files: 'out/test/**/*.test.js',
  version: '1.148.0',
  launchArgs: ['--disable-extensions', `--user-data-dir=${userDataDir}`],
  env: { FLEET_HOME: fleetHome, FLEET_CLAUDE: 'false', FLEET_IDLE_STOP_MS: '5000' },
});
