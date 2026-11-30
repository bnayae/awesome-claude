// Finding, starting, and polling the fleet service from inside Claude (M4). A mod has no Node and no
// WebSocket: it reads the service file with $.fs and pulls GET /snapshot with $.http.fetch.
import type { EngineInterface } from 'claude-code'

import { hex, proof } from './hmac'

export interface ServiceInfo {
  readonly port: number
  readonly token: string
  readonly answerKey: string
  readonly pid: number
}

const MIN_PROTOCOL = 2

export async function fleetHome($: EngineInterface): Promise<string> {
  const fromEnv = await $.env.get('FLEET_HOME')
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  return `${(await $.env.get('HOME')) ?? ''}/.claude-fleet`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function readServiceInfo($: EngineInterface): Promise<ServiceInfo | null> {
  try {
    const json: unknown = JSON.parse(await $.fs.read(`${await fleetHome($)}/service.json`))
    if (!isRecord(json)) return null
    const { port, token, answerKey, pid } = json
    if (typeof port !== 'number' || typeof token !== 'string' || typeof answerKey !== 'string' || typeof pid !== 'number') return null
    return { port, token, answerKey, pid }
  } catch {
    return null
  }
}

/**
 * Health with a challenge: only the real service knows the answer key from the 0600 file, so a
 * process that took over a dead service's port is treated as down (M3 security fix).
 */
export async function verify($: EngineInterface, info: ServiceInfo): Promise<string | null> {
  const challenge = hex(crypto.getRandomValues(new Uint8Array(16)))
  try {
    const res = await $.http.fetch(`http://127.0.0.1:${String(info.port)}/health`, { headers: { 'x-fleet-token': info.token, 'x-fleet-challenge': challenge } })
    if (!res.ok) return `the service answered ${String(res.status)}`
    const body: unknown = JSON.parse(res.text)
    if (!isRecord(body)) return 'the service sent no health data'
    if (typeof body.protocol !== 'number' || body.protocol < MIN_PROTOCOL) return 'the running Fleet service is too old'
    if (body.pid !== info.pid || body.proof !== (await proof(info.answerKey, challenge))) return 'the service could not prove who it is'
    return null
  } catch {
    return 'no service answers'
  }
}

export async function fetchSnapshot($: EngineInterface, info: ServiceInfo): Promise<string | null> {
  try {
    const res = await $.http.fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-fleet-token': info.token } })
    return res.ok ? res.text : null
  } catch {
    return null
  }
}

/** Starts the bundled service detached, so it outlives this session (spike S6). */
export async function startService($: EngineInterface): Promise<string | null> {
  const script = `${$.plugin.root}/bin/fleet-service.cjs`
  const result = await $.process.run(['sh', '-c', `nohup node "$0" >/dev/null 2>&1 &`, script], { timeoutMs: 3_000 }).catch(() => null)
  if (result === null) return 'could not run sh'
  return result.exitCode === 0 ? null : `starting the service failed (${result.stderr.trim() || String(result.exitCode)})`
}
