// The calls of the automation rules pane to the Herd service: list, change and trust. Each call first proves
// who the service is (`verify`), so a stranger on its port gets no rule and shows none.
// Reasons hold codes only, never rule text.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { askToStop, readServiceInfo, startService, verify, type ServiceInfo } from './connection'
import { parseAutoChangeAnswer, parseAutoRulesView, type AutoChangeAnswer, type AutoChangeRequest, type AutoRulesView, type AutoTrustRequest } from './lib/herd-view.js'

/**
 * `old`: the service proved who it is, but it has no rule routes. `refused`: a 400, so the service works and did nothing.
 * A refused change is `ok`: its answer says `ok: false`.
 */
export type AutoCall<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'old'; readonly service: ServiceInfo }
  | { readonly kind: 'refused' }
  | { readonly kind: 'down'; readonly reason: string }

const LIMIT_MS = 10_000
const NO_SERVICE = 'no Herd service runs yet'
const NO_ANSWER = 'no service answers'
const UNREADABLE = 'the service sent an answer this plugin cannot read'

/** The proven service, or why there is none. */
async function connect($: EngineInterface): Promise<AutoCall<ServiceInfo>> {
  const info = await readServiceInfo($)
  if (info === null) return { kind: 'down', reason: NO_SERVICE }
  const verdict = await verify($, info)
  if (verdict.ok) return { kind: 'ok', value: info }
  return verdict.kind === 'old' ? { kind: 'old', service: info } : { kind: 'down', reason: verdict.reason }
}

function parseText<T>(text: string, parse: (json: unknown) => T | null): T | null {
  try {
    return parse(JSON.parse(text))
  } catch {
    return null
  }
}

function refusal(status: number): string {
  if (status === 401) return 'the service refused this plugin (401)'
  return `the service failed (${String(status)})`
}

/** One call of a rule route, for the folder the session is in. Never throws. */
async function post<T>($: EngineInterface, route: 'list' | 'change' | 'trust', request: object, parse: (json: unknown) => T | null): Promise<AutoCall<T>> {
  try {
    const cwd = await $.session.cwd()
    const service = await connect($)
    if (service.kind !== 'ok') return service
    const { port, token } = service.value
    const res = await $.http.fetch(`http://127.0.0.1:${String(port)}/auto-rules/${route}`, {
      method: 'POST',
      headers: { 'x-herd-token': token, 'content-type': 'application/json' },
      body: JSON.stringify({ ...request, cwd }),
      timeoutMs: LIMIT_MS,
    })
    if (res.status === 404) return { kind: 'old', service: service.value }
    if (res.status === 400) return { kind: 'refused' }
    if (!res.ok) return { kind: 'down', reason: refusal(res.status) }
    const value = parseText(res.text, parse)
    return value === null ? { kind: 'down', reason: UNREADABLE } : { kind: 'ok', value }
  } catch {
    return { kind: 'down', reason: NO_ANSWER }
  }
}

export function listRules($: EngineInterface): Promise<AutoCall<AutoRulesView>> {
  return post($, 'list', {}, parseAutoRulesView)
}

export function changeRules($: EngineInterface, request: Omit<AutoChangeRequest, 'cwd'>): Promise<AutoCall<AutoChangeAnswer>> {
  return post($, 'change', request, parseAutoChangeAnswer)
}

export function trustRules($: EngineInterface, request: Omit<AutoTrustRequest, 'cwd'>): Promise<AutoCall<AutoChangeAnswer>> {
  return post($, 'trust', request, parseAutoChangeAnswer)
}

/** The key of the poll loop in mod.tsx: it starts no service for a minute after this time. */
const lastStartAtom = atom({ plugin: 'herd', key: 'lastStart' } as const, 0)

const STEP_MS = 250
const STOP_LIMIT_MS = 10_000
const START_LIMIT_MS = 10_000

/** Looks until `isDone`, or until the time is over. Gives the last look. */
async function lookUntil<T>($: EngineInterface, limitMs: number, look: () => Promise<T>, isDone: (seen: T) => boolean): Promise<T> {
  const deadline = (await $.clock.now()) + limitMs
  for (;;) {
    const seen = await look()
    if (isDone(seen) || (await $.clock.now()) >= deadline) return seen
    await $.clock.sleep(STEP_MS)
  }
}

/**
 * Asks exactly this service to stop: one that came up in the meantime has another token. The time goes into `lastStart`
 * first, so the poll loop does not start a service while `replaceService` does. Gives that time.
 *
 * The token is in the `/health` request of `verify` already, before the service proves who it is. This request goes only
 * to a service that did.
 */
export async function stopService($: EngineInterface, service: ServiceInfo): Promise<number> {
  const at = await $.clock.now()
  await update($, lastStartAtom, () => at)
  await askToStop($, service)
  return at
}

/** `stuck`: the older service did not stop. `not-started`, `no-answer`: nothing took its place, and why. */
export type Restarted =
  | AutoCall<AutoRulesView>
  | { readonly kind: 'stuck' }
  | { readonly kind: 'not-started' | 'no-answer'; readonly reason: string }

const isRunning = (seen: AutoCall<ServiceInfo>): boolean => seen.kind === 'ok' || seen.kind === 'old'

/**
 * After `stopService`: waits until that service is gone, starts the bundled one, and lists again. It starts at most one,
 * and none when another service is there already, or when the poll loop started one after `stoppedAt`.
 */
export async function replaceService($: EngineInterface, stopped: ServiceInfo, stoppedAt: number): Promise<Restarted> {
  // `refused` counts as gone: another process has the port now.
  const last = await lookUntil($, STOP_LIMIT_MS, () => verify($, stopped), (seen) => !seen.ok && (seen.kind === 'none' || seen.kind === 'refused'))
  if (last.ok || last.kind === 'old' || last.kind === 'newer') return { kind: 'stuck' }
  if (!isRunning(await connect($)) && (await read($, lastStartAtom)) === stoppedAt) {
    const reason = await startService($)
    if (reason !== null) return { kind: 'not-started', reason }
  }
  const seen = await lookUntil($, START_LIMIT_MS, () => connect($), isRunning)
  return seen.kind === 'down' ? { kind: 'no-answer', reason: seen.reason } : listRules($)
}
