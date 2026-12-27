// The calls of the automation rules pane to the Herd service: list, change and trust. Each call first proves
// who the service is (`verify`), so a stranger on its port gets no rule and shows none.
// Reasons hold codes only, never rule text.
import type { EngineInterface } from 'claude-code'

import { askToStop, readServiceInfo, verify, type ServiceInfo } from './connection'
import { parseAutoChangeAnswer, parseAutoRulesView, type AutoChangeAnswer, type AutoChangeRequest, type AutoRulesView, type AutoTrustRequest } from './lib/herd-view.js'

/** `old`: the service runs, but it has no rule routes. A refused change is `ok`: its answer says `ok: false`. */
export type AutoCall<T> = { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'old' } | { readonly kind: 'down'; readonly reason: string }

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
  return verdict.kind === 'old' ? { kind: 'old' } : { kind: 'down', reason: verdict.reason }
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
  if (status === 400) return 'the service refused the request (400)'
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
    if (res.status === 404) return { kind: 'old' }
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

/**
 * Asks the service to stop, so the poll loop starts the bundled one. The token goes only to a service that proved
 * who it is, also when that service is too old. Null when asked, else the reason.
 */
export async function stopService($: EngineInterface): Promise<string | null> {
  const info = await readServiceInfo($)
  if (info === null) return NO_SERVICE
  const verdict = await verify($, info)
  if (!verdict.ok && verdict.kind !== 'old') return verdict.reason
  await askToStop($, info)
  return null
}
