// /herd:context: opens the Herd Context view in VS Code. Node built-ins only, and it always exits 0:
// the command prints one plain line either way.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EXTENSION_ID = 'BnayaEshet.herd';
const CONTEXT_URL = 'vscode://BnayaEshet.herd/context';
const LIMIT_MS = 3_000;

/**
 * The line to print, and whether to open the view, for what the probe found.
 * @param {{ code: boolean, extension: boolean }} probe
 * @returns {{ open: boolean, line: string }}
 */
export function contextLine(probe) {
  if (!probe.code) return { open: false, line: 'The Context view needs VS Code.' };
  if (!probe.extension) return { open: false, line: `Context needs Herd for VS Code. Install it with: code --install-extension ${EXTENSION_ID}` };
  return { open: true, line: 'Opened Context in VS Code.' };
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
  const { open, line } = contextLine(probe());
  if (open) code(['--open-url', CONTEXT_URL]);
  console.log(line);
}

// Importing this file (the tests do) must not probe or open anything.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
