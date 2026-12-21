import { defineConfig } from '@vscode/test-cli';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// macOS limits Unix socket paths to 104 bytes. VS Code puts its main socket in the
// user-data dir, which is too deep under this repo, so use a short temp folder.
const userDataDir = mkdtempSync(join(tmpdir(), 'herd-vt-'));
// The extension starts a real herd service; keep its files out of the user's home,
// and use `false` as the claude command so tests never run the real CLI.
const herdHome = mkdtempSync(join(tmpdir(), 'herd-vt-home-'));
// Context reads skills from this folder instead of the real home.
const contextHome = mkdtempSync(join(tmpdir(), 'herd-vt-ctx-'));
mkdirSync(join(contextHome, '.claude', 'skills', 'vt-skill'), { recursive: true });
writeFileSync(join(contextHome, '.claude', 'skills', 'vt-skill', 'SKILL.md'), '---\nname: vt-skill\ndescription: A skill for the extension test\n---\nBody\n');

export default defineConfig({
  files: 'out/test/**/*.test.js',
  version: '1.148.0',
  launchArgs: ['--disable-extensions', `--user-data-dir=${userDataDir}`],
  // CLAUDE_CONFIG_DIR points at the test home, so a value set on this machine cannot move User scope out of it.
  env: { HERD_HOME: herdHome, HERD_CLAUDE: 'false', HERD_IDLE_STOP_MS: '5000', HERD_CONTEXT_HOME: contextHome, CLAUDE_CONFIG_DIR: join(contextHome, '.claude') },
});
