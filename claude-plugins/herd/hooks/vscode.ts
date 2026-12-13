// VS Code from inside Claude (spec 5.3, 5.5 second entry point): ⧉ opens the agent view when the
// extension is there; when VS Code is there without it, the pane offers it. Nothing runs without a press.
import type { EngineInterface } from 'claude-code'

import type { HerdVsCode } from '../types'

export const EXTENSION_ID = 'BnayaEshet.herd'
export const AGENTS_URL = 'vscode://BnayaEshet.herd/agents'
const LIMIT_MS = 3_000
/** An install downloads from the Marketplace; 3 s would report most installs as failed. */
const INSTALL_LIMIT_MS = 120_000

async function code($: EngineInterface, args: readonly string[], timeoutMs = LIMIT_MS): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const result = await $.process.run(['code', ...args], { timeoutMs }).catch(() => null)
  return result === null ? { ok: false, stdout: '', stderr: '`code` could not run' } : { ok: result.exitCode === 0, stdout: result.stdout, stderr: result.stderr }
}

/** Once per session: is the `code` command there, and is the Herd extension installed? 3 s limit each. */
export async function detectVsCode($: EngineInterface): Promise<HerdVsCode> {
  const version = await code($, ['--version'])
  if (!version.ok) return { checked: true, code: false, extension: false }
  const list = await code($, ['--list-extensions'])
  return { checked: true, code: true, extension: list.ok && list.stdout.split(/\r?\n/).some((l) => l.trim().toLowerCase() === EXTENSION_ID.toLowerCase()) }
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
