// VS Code from inside Claude (spec 5.3, 5.5 second entry point): ⧉ opens the editor tab when the
// extension is there; when VS Code is there without it, the pane offers it. Nothing runs without a press.
import type { EngineInterface } from 'claude-code'

import type { FleetVsCode } from '../types'

export const EXTENSION_ID = 'fleet-placeholder.claude-fleet'
export const AGENTS_URL = 'vscode://fleet-placeholder.claude-fleet/agents'
const LIMIT_MS = 3_000

async function code($: EngineInterface, args: readonly string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const result = await $.process.run(['code', ...args], { timeoutMs: LIMIT_MS }).catch(() => null)
  return result === null ? { ok: false, stdout: '', stderr: '`code` could not run' } : { ok: result.exitCode === 0, stdout: result.stdout, stderr: result.stderr }
}

/** Once per session: is the `code` command there, and is the Fleet extension installed? 3 s limit each. */
export async function detectVsCode($: EngineInterface): Promise<FleetVsCode> {
  const version = await code($, ['--version'])
  if (!version.ok) return { checked: true, code: false, extension: false }
  const list = await code($, ['--list-extensions'])
  return { checked: true, code: true, extension: list.ok && list.stdout.split(/\r?\n/).some((l) => l.trim().toLowerCase() === EXTENSION_ID) }
}

/** ⧉: the agent view in a VS Code editor tab (spike S5). Never an anthropic.claude-code URI with prompt=. */
export async function openEditorTab($: EngineInterface): Promise<void> {
  const r = await code($, ['--open-url', AGENTS_URL])
  if (!r.ok) $.ui.toast(`Could not open VS Code: ${r.stderr.trim() || 'no answer'}`)
}

/**
 * Until Fleet is published under a publisher it owns, installing by id could fetch someone else's
 * extension (the placeholder name is not claimed). So the chip installs nothing: it shows the VSIX
 * route. Set this true only together with a real, owned publisher id in EXTENSION_ID.
 */
const PUBLISHED = false

export async function installExtension($: EngineInterface): Promise<void> {
  if (!PUBLISHED) {
    $.ui.toast('Fleet for VS Code is not on a marketplace yet. Build it with `pnpm package` in the Fleet repository, then run: code --install-extension dist/claude-fleet-<version>.vsix')
    return
  }
  const r = await code($, ['--install-extension', EXTENSION_ID])
  $.ui.toast(r.ok ? 'Fleet for VS Code is installed. Open it with ⧉.' : `Install failed: ${r.stderr.trim() || 'no answer'}`)
}
