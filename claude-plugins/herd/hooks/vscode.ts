// VS Code from inside Claude (spec 5.3, 5.5 second entry point): ⧉ opens the agent view when the
// extension is there; when VS Code is there without it, the pane offers it. Nothing runs without a press.
import type { EngineInterface } from 'claude-code'

import type { HerdVsCode } from '../types'

export const EXTENSION_ID = 'BnayaEshet.herd'
export const AGENTS_URL = 'vscode://BnayaEshet.herd/agents'
const LIMIT_MS = 3_000
/** An install downloads from the Marketplace; 3 s would report most installs as failed. */
const INSTALL_LIMIT_MS = 120_000

/** `ran` is false when the engine refused the run: the command is not there, or it was still running at the limit. */
async function code($: EngineInterface, args: readonly string[], timeoutMs = LIMIT_MS): Promise<{ ok: boolean; ran: boolean; stdout: string; stderr: string }> {
  const result = await $.process.run(['code', ...args], { timeoutMs }).catch(() => null)
  return result === null ? { ok: false, ran: false, stdout: '', stderr: '`code` could not run' } : { ok: result.exitCode === 0, ran: true, stdout: result.stdout, stderr: result.stderr }
}

/** Herd's entry in VS Code's own list of installed extensions, which writes every id in lower case. */
const IN_REGISTRY = /"id"\s*:\s*"bnayaeshet\.herd"/i

/**
 * VS Code's list of installed extensions, for its default install. Reading it starts no process, so
 * a busy machine cannot slow it. Another build of VS Code keeps its own list: `false` here is not
 * "not installed", and the caller then asks `code`.
 */
async function inRegistry($: EngineInterface): Promise<boolean> {
  // A shortcut only: when the home folder or the file cannot be read, `code` still gets asked.
  const home = await $.env.get('HOME').catch(() => undefined)
  if (home === undefined) return false
  const text = await $.fs.read(`${home}/.vscode/extensions/extensions.json`).catch(() => null)
  return text !== null && IN_REGISTRY.test(text)
}

/**
 * Is the `code` command there, and is the Herd extension installed? 3 s limit for each run of `code`.
 *
 * `null` is "no answer": `code` failed, or was still running at the limit. That is not "not
 * installed". On a busy machine `code --list-extensions` can outlast the limit, and the pane must
 * not offer an install for an extension that is there.
 */
export async function detectVsCode($: EngineInterface): Promise<HerdVsCode | null> {
  const began = await $.clock.now()
  const version = await code($, ['--version'])
  if (!version.ok) {
    // The engine refuses a run at once when the command is not there, and only at the limit when it
    // is slow. Under half the limit is "not there"; a wrong guess can only land on "no answer".
    const refusedAtOnce = !version.ran && (await $.clock.now()) - began < LIMIT_MS / 2
    return refusedAtOnce ? { checked: true, code: false, extension: false } : null
  }
  if (await inRegistry($)) return { checked: true, code: true, extension: true }
  const list = await code($, ['--list-extensions'])
  if (!list.ok) return null
  return { checked: true, code: true, extension: list.stdout.split(/\r?\n/).some((l) => l.trim().toLowerCase() === EXTENSION_ID.toLowerCase()) }
}

/** ⧉: the agent view in VS Code (spike S5): its sidebar from Herd 1.1, an editor tab before. Never an anthropic.claude-code URI with prompt=. */
export async function openEditorTab($: EngineInterface): Promise<void> {
  const r = await code($, ['--open-url', AGENTS_URL])
  if (!r.ok) $.ui.toast(`Could not open VS Code: ${r.stderr.trim() || 'no answer'}`)
}

/**
 * Installs Herd by id from the Marketplace. BnayaEshet is a publisher we own, so the id cannot fetch
 * someone else's extension. Herd ships on the release channel, so no --pre-release: that flag would
 * move the user onto pre-release updates.
 */
export async function installExtension($: EngineInterface): Promise<void> {
  const r = await code($, ['--install-extension', EXTENSION_ID], INSTALL_LIMIT_MS)
  $.ui.toast(r.ok ? 'Herd for VS Code is installed. Open it with ⧉.' : `Install failed: ${r.stderr.trim() || 'no answer'}`)
}
