// /herd:context: opens the Herd Context view in VS Code. Node built-ins only, and it always exits 0:
// the command prints one plain line either way.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXTENSION_ID = 'BnayaEshet.herd';
const CONTEXT_URL = 'vscode://BnayaEshet.herd/context';
const LIMIT_MS = 3_000;
/** Herd's entry in VS Code's own list of installed extensions, which writes every id in lower case. */
const IN_REGISTRY = /"id"\s*:\s*"bnayaeshet\.herd"/i;

/**
 * `unknown`: `code` gave no answer (it failed, or was still running at the limit). That is not `no`.
 * @typedef {'yes' | 'no' | 'unknown'} Found
 */
/**
 * One run of `code`. `missing`: there is no such command.
 * @typedef {{ ok: boolean, missing: boolean, stdout: string }} Run
 */

/**
 * The line to print for what the probe found. `open` runs unless VS Code or Herd is known to be
 * missing, and says whether `code --open-url` worked. With no answer from the probe it still tries:
 * telling the owner to install an extension that is there is worse than a failed open.
 * @param {{ code: Found, extension: Found }} found
 * @param {() => boolean} open
 * @returns {string}
 */
export function contextLine(found, open) {
  if (found.code === 'no') return 'The Context view needs VS Code.';
  if (found.extension === 'no') return `Context needs Herd for VS Code. Install it with: code --install-extension ${EXTENSION_ID}`;
  return open() ? 'Opened Context in VS Code.' : `Could not open VS Code. Run: code --open-url ${CONTEXT_URL}`;
}

/**
 * What is known about VS Code and the Herd extension. On a busy machine `code --list-extensions`
 * can outlast its limit, so VS Code's own list of installed extensions is read first: that starts
 * no process. The list is the default install's. Another build of VS Code keeps its own, so a list
 * without Herd is not proof, and `code` is asked.
 * @param {(args: string[]) => Run} run
 * @param {() => string} registry the text of VS Code's list, '' when it cannot be read
 * @returns {{ code: Found, extension: Found }}
 */
export function probe(run, registry) {
  const version = run(['--version']);
  if (version.missing) return { code: 'no', extension: 'unknown' };
  const listed = IN_REGISTRY.test(registry());
  if (!version.ok) return { code: 'unknown', extension: listed ? 'yes' : 'unknown' };
  if (listed) return { code: 'yes', extension: 'yes' };
  const list = run(['--list-extensions']);
  if (!list.ok) return { code: 'yes', extension: 'unknown' };
  const installed = list.stdout.split(/\r?\n/).some((l) => l.trim().toLowerCase() === EXTENSION_ID.toLowerCase());
  return { code: 'yes', extension: installed ? 'yes' : 'no' };
}

/**
 * @param {string[]} args
 * @returns {Run}
 */
function code(args) {
  const r = spawnSync('code', args, { encoding: 'utf8', timeout: LIMIT_MS });
  /** @type {NodeJS.ErrnoException | undefined} */
  const error = r.error;
  return { ok: r.status === 0, missing: error?.code === 'ENOENT', stdout: r.stdout ?? '' };
}

function registry() {
  try {
    return readFileSync(join(homedir(), '.vscode', 'extensions', 'extensions.json'), 'utf8');
  } catch {
    return '';
  }
}

function main() {
  console.log(contextLine(probe(code, registry), () => code(['--open-url', CONTEXT_URL]).ok));
}

// Importing this file (the tests do) must not probe or open anything.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
