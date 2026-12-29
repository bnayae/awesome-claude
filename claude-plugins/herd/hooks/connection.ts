// Finding, starting, and polling the herd service from inside Claude (M4). A mod has no Node and no
// WebSocket: it reads the service file with $.fs and pulls GET /snapshot with $.http.fetch.
import type { EngineInterface } from 'claude-code'

import { hex, proof } from './hmac'

export interface ServiceInfo {
  readonly port: number
  readonly token: string
  readonly answerKey: string
  readonly pid: number
}

/** The only service protocol this mod speaks. */
const PROTOCOL = 5
/** A service that hangs must not hold the poll loop or a button. */
const LIMIT_MS = 5_000

export async function herdHome($: EngineInterface): Promise<string> {
  const fromEnv = await $.env.get('HERD_HOME')
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  return `${(await $.env.get('HOME')) ?? ''}/.claude-herd`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function readServiceInfo($: EngineInterface): Promise<ServiceInfo | null> {
  try {
    const json: unknown = JSON.parse(await $.fs.read(`${await herdHome($)}/service.json`))
    if (!isRecord(json)) return null
    const { port, token, answerKey, pid } = json
    if (typeof port !== 'number' || typeof token !== 'string' || typeof answerKey !== 'string' || typeof pid !== 'number') return null
    return { port, token, answerKey, pid }
  } catch {
    return null
  }
}

export type Verdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly kind: 'none' | 'old' | 'newer' | 'refused'; readonly reason: string }

/**
 * Health with a challenge: only the real service knows the answer key from the 0600 file, so a
 * process that took over a dead service's port is treated as down (M3 security fix). The mod speaks
 * exactly protocol 5: an older service is asked to stop (spec 5.1), a newer one means "update the plugin".
 */
export async function verify($: EngineInterface, info: ServiceInfo): Promise<Verdict> {
  const challenge = hex(crypto.getRandomValues(new Uint8Array(16)))
  try {
    const res = await $.http.fetch(`http://127.0.0.1:${String(info.port)}/health`, { headers: { 'x-herd-token': info.token, 'x-herd-challenge': challenge }, timeoutMs: LIMIT_MS })
    if (!res.ok) return { ok: false, kind: 'refused', reason: `the service refused this plugin (${String(res.status)})` }
    const body: unknown = JSON.parse(res.text)
    if (!isRecord(body) || typeof body.protocol !== 'number') return { ok: false, kind: 'refused', reason: 'the service sent no health data' }
    if (body.pid !== info.pid || body.proof !== (await proof(info.answerKey, challenge))) return { ok: false, kind: 'refused', reason: 'the service could not prove who it is' }
    if (body.protocol < PROTOCOL) return { ok: false, kind: 'old', reason: 'the running Herd service is too old' }
    if (body.protocol > PROTOCOL) return { ok: false, kind: 'newer', reason: 'the running Herd service is newer than this plugin: update the plugin' }
    return { ok: true }
  } catch {
    return { ok: false, kind: 'none', reason: 'no service answers' }
  }
}

/** Asks an older service to stop, so this plugin's bundled one can start (spec 5.1). */
export async function askToStop($: EngineInterface, info: ServiceInfo): Promise<void> {
  await $.http.fetch(`http://127.0.0.1:${String(info.port)}/shutdown`, { method: 'POST', headers: { 'x-herd-token': info.token }, timeoutMs: LIMIT_MS }).catch(() => undefined)
}

export async function fetchSnapshot($: EngineInterface, info: ServiceInfo): Promise<string | null> {
  try {
    const res = await $.http.fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-herd-token': info.token } })
    return res.ok ? res.text : null
  } catch {
    return null
  }
}

const sending = new Set<string>()

/**
 * Sends one act of the owner. Returns the snapshot after it, or null when the service did not take it: then nothing
 * changes and the button still works. The same act is not sent twice at a time. Never throws.
 */
export async function sendAct($: EngineInterface, path: string, body: Readonly<Record<string, string>>): Promise<string | null> {
  const act = `${path} ${JSON.stringify(body)}`
  if (sending.has(act)) return null
  sending.add(act)
  try {
    const info = await readServiceInfo($)
    if (info === null || !(await verify($, info)).ok) return null
    const res = await $.http.fetch(`http://127.0.0.1:${String(info.port)}${path}`, {
      method: 'POST',
      headers: { 'x-herd-token': info.token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: 5_000,
    })
    return res.ok ? await fetchSnapshot($, info) : null
  } catch {
    return null
  } finally {
    sending.delete(act)
  }
}

// Checks first, so the reason reaches the pane: `nohup … &` itself always exits 0.
// The path is passed as $0, never spliced into the script, so no path can inject shell code.
const START_SCRIPT = 'command -v node >/dev/null 2>&1 || exit 127; [ -f "$0" ] || exit 2; nohup node "$0" >/dev/null 2>&1 &'

/** Starts the bundled service detached, so it outlives this session (spike S6). Null when started. */
export async function startService($: EngineInterface): Promise<string | null> {
  const script = `${$.plugin.root}/bin/herd-service.cjs`
  const result = await $.process.run(['sh', '-c', START_SCRIPT, script], { timeoutMs: 3_000 }).catch(() => null)
  if (result === null) return 'could not run sh'
  if (result.exitCode === 127) return 'node is not on the PATH Claude Code sees'
  if (result.exitCode === 2) return 'the bundled Herd service is missing from the plugin'
  return result.exitCode === 0 ? null : `starting the service failed (${result.stderr.trim() || String(result.exitCode)})`
}
