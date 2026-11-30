import { defineConfig } from '@vscode/test-cli';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// macOS limits Unix socket paths to 104 bytes. VS Code puts its main socket in the
// user-data dir, which is too deep under this repo, so use a short temp folder.
const userDataDir = mkdtempSync(join(tmpdir(), 'ctx-vt-'));
// The catalog reads skills from this folder instead of the real home, and never starts Fleet.
const contextHome = mkdtempSync(join(tmpdir(), 'ctx-vt-home-'));
const fleetHome = mkdtempSync(join(tmpdir(), 'ctx-vt-fleet-'));
mkdirSync(join(contextHome, '.claude', 'skills', 'vt-skill'), { recursive: true });
writeFileSync(join(contextHome, '.claude', 'skills', 'vt-skill', 'SKILL.md'), '---\nname: vt-skill\ndescription: A skill for the extension test\n---\nBody\n');

export default defineConfig({
  files: 'out/test/**/*.test.js',
  version: '1.148.0',
  launchArgs: ['--disable-extensions', `--user-data-dir=${userDataDir}`],
  // `false` as the claude command makes every CLI call fail, so tests never run the real CLI.
  env: { CLAUDE_CONTEXT_HOME: contextHome, FLEET_HOME: fleetHome, FLEET_CLAUDE: 'false' },
});
