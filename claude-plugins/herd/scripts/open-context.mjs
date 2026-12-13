// /herd:context: opens the Herd Context view in VS Code. Node built-ins only, and it always exits 0:
// the command prints one plain line either way.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EXTENSION_ID = 'BnayaEshet.herd';
const CONTEXT_URL = 'vscode://BnayaEshet.herd/context';
const LIMIT_MS = 3_000;

/**
 * The line to print for what the probe found. `open` runs only when VS Code and Herd are there,
 * and says whether `code --open-url` worked.
 * @param {{ code: boolean, extension: boolean }} probe
 * @param {() => boolean} open
 * @returns {string}
 */
export function contextLine(probe, open) {
  if (!probe.code) return 'The Context view needs VS Code.';
  if (!probe.extension) return `Context needs Herd for VS Code. Install it with: code --install-extension ${EXTENSION_ID}`;
  return open() ? 'Opened Context in VS Code.' : `Could not open VS Code. Run: code --open-url ${CONTEXT_URL}`;
}

/** @param {string[]} args */
function code(args) {
  const r = spawnSync('code', args, { encoding: 'utf8', timeout: LIMIT_MS });
  return { ok: r.status === 0, stdout: r.stdout ?? '' };
}

function probe() {
  if (!code(['--version']).ok) return { code: false, extension: false };
  const list = code(['--list-extensions']);
  return { code: true, extension: list.ok && list.stdout.split(/\r?\n/).some((l) => l.trim().toLowerCase() === EXTENSION_ID.toLowerCase()) };
}

function main() {
  console.log(contextLine(probe(), () => code(['--open-url', CONTEXT_URL]).ok));
}

// Importing this file (the tests do) must not probe or open anything.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
