// Gives Claude the prompts that the service has for this session: the owner's undo of an automatic answer, the answer of a
// rule to a question in the chat, and the reply that the owner gave on the page. Also tells the service which prompts the
// owner sent, as no hook says that.
// Runs also when the Agent pane is off, and never writes to the chat itself.
import { atom, update } from 'claude-code'
import type { EngineInterface, On, PromptOrigin } from 'claude-code'

import { readServiceInfo, type ServiceInfo } from './connection'
import { hex, hmacSha256 } from './hmac'

const undoLoopAtom = atom({ plugin: 'herd', key: 'undoLoop' } as const, '')
const mainTurnAtom = atom({ plugin: 'herd', key: 'mainTurn' } as const, '')

/** Under the 10 s after which the service takes the mod for gone. */
const IDLE_MS = 5_000
const UNDOABLE_MS = 1_000
const MAX_BACKOFF_MS = 30_000
const TIMEOUT_MS = 3_000
/** `PROMPT_MAX` of the model: a hook reports no more of a prompt. */
const PROMPT_MAX = 4_000

/** A person sent the prompt: in the session, through Remote Control, or as the owner of the session in Slack. */
const OWNER_ORIGINS: ReadonlySet<PromptOrigin['kind']> = new Set(['composer', 'bridge', 'slack-ping'])

interface Prompt {
  /** An undo stops the turn that runs. An answer and a reply of the owner go in only while none does. */
  readonly kind: 'undo' | 'answer' | 'owner'
  readonly answerId: string
  readonly text: string
}
interface Reply {
  readonly undoable: boolean
  readonly prompt: Prompt | null
}

/** Changes when a prompt is sent, and again when its hooks are over. The service may not know it before that. */
let entered = 0
/** The prompts whose hooks still run. */
let entering = 0
/** What the last look found in the service file. */
let service: ServiceInfo | null = null

interface Report {
  /** The answer that Claude did not take. */
  readonly failed: string | undefined
  /** The answer that Claude has. The text in the hook may be another one, as a plugin can change it. */
  readonly done: string | undefined
  /** The answer whose submit still runs: its prompt may wait for the running turn, or for a slow hook. */
  readonly pending: string | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The prompt of a reply. Null when there is none. An Error when the real service did not sign it. */
async function promptOf(reply: Record<string, unknown>, sessionId: string, nonce: string, answerKey: string): Promise<Prompt | null | Error> {
  for (const kind of ['undo', 'answer', 'owner'] as const) {
    const given = reply[kind]
    if (!isRecord(given)) continue
    const { answerId, text } = given
    if (typeof answerId !== 'string' || typeof text !== 'string') return new Error('a prompt without its text')
    const sig = await hmacSha256(answerKey, `${nonce}:${kind}:${JSON.stringify([sessionId, answerId, text])}`)
    return reply.sig === sig ? { kind, answerId, text } : new Error('a prompt without its signature')
  }
  return null
}

/** Asks once. Null when the service is away, is an older one, or could not prove who it is. */
async function askNext($: EngineInterface, info: ServiceInfo, report: Report): Promise<Reply | null> {
  const sessionId = await $.session.id()
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)))
  const res = await $.http.fetch(`http://127.0.0.1:${String(info.port)}/auto-undo/next`, {
    method: 'POST',
    headers: { 'x-herd-token': info.token, 'x-herd-nonce': nonce, 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, tells: true, kinds: ['owner'], ...report }),
    timeoutMs: TIMEOUT_MS,
  })
  const json: unknown = res.ok ? JSON.parse(res.text) : null
  if (!isRecord(json)) return null
  const prompt = await promptOf(json, sessionId, nonce, info.answerKey)
  return prompt instanceof Error ? null : { undoable: json.undoable === true, prompt }
}

/** True when Claude has the prompt. `seen`: the count of prompts when the service gave it. */
async function submit($: EngineInterface, { kind, text }: Prompt, seen: number): Promise<boolean> {
  try {
    const turnId = (await $.state.get({ plugin: 'herd', key: 'mainTurn' } as const)).value ?? ''
    if (kind !== 'undo' && (turnId !== '' || entering > 0 || entered !== seen)) return false
    // The turn may have ended just now: then the stop is refused, and there is nothing to stop.
    if (kind === 'undo' && turnId !== '') await $.turn.abort({ turnId }).catch(() => undefined)
    // The reply is what the owner wrote: Claude reads it bare, not as a message of the mod.
    return (await $.prompt.submit(kind === 'owner' ? { text, asUser: true } : { text })).drop === undefined
  } catch {
    return false
  }
}

/** Tells the service that the owner sent this prompt. An older service does not know the route, and needs no word. */
async function tell($: EngineInterface, text: string): Promise<void> {
  // Without the loop the service does not expect it.
  if ((await $.session.surfaces()).length === 0) return
  const body = JSON.stringify({ sessionId: await $.session.id(), text: text.slice(0, PROMPT_MAX) })
  // A second try: another service may have taken the file.
  for (const known of [service, null]) {
    const info = known ?? await readServiceInfo($)
    if (info === null) return
    service = info
    const res = await $.http.fetch(`http://127.0.0.1:${String(info.port)}/auto-prompt`, {
      method: 'POST',
      headers: { 'x-herd-token': info.token, 'content-type': 'application/json' },
      body,
      timeoutMs: TIMEOUT_MS,
    }).catch(() => null)
    if (res !== null && res.status !== 401) return
  }
}

/** Runs until a newer loop (after a module reload) takes over. */
async function loop($: EngineInterface, id: string): Promise<void> {
  let backoff = UNDOABLE_MS
  /** How the submits ended, until the service knows. */
  const ended: { readonly answerId: string; readonly isIn: boolean }[] = []
  let pending: string | undefined
  for (;;) {
    let wait = IDLE_MS
    try {
      if ((await $.state.get({ plugin: 'herd', key: 'undoLoop' } as const)).value !== id) return
      // With no surface, as in `claude -p`, the run ends with its turn: a mod that asks would promise an answer that never comes.
      if ((await $.session.surfaces()).length > 0) {
        const seen = entered
        const [first, second] = ended
        // One at a time. The next one is still pending for the service.
        const report = { failed: first?.isIn === false ? first.answerId : undefined, done: first?.isIn === true ? first.answerId : undefined, pending: pending ?? second?.answerId }
        service ??= await readServiceInfo($)
        const reply = service === null ? null : await askNext($, service, report)
        if (reply === null) throw new Error('no service')
        if (first !== undefined) ended.shift()
        backoff = UNDOABLE_MS
        if (reply.undoable) wait = UNDOABLE_MS
        const { prompt } = reply
        // Not awaited: it can take until the running turn ends, and the service must see that the mod is there.
        if (prompt !== null) {
          const { answerId } = prompt
          pending = answerId
          // At once, so that no look says neither: the service would take the prompt for one that went in.
          void submit($, prompt, seen).then((isIn) => {
            if (pending === answerId) pending = undefined
            ended.push({ answerId, isIn })
          })
        }
      }
    } catch {
      // Another service may have taken the file.
      service = null
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS)
      wait = backoff
    }
    await $.clock.sleep(wait)
  }
}

/** Call it at each `session.start`, also the one of a module reload. */
export async function startUndo($: EngineInterface): Promise<void> {
  const id = `${String(await $.clock.now())}-${String(Math.random())}`
  await update($, undoLoopAtom, () => id)
  // An unload ends the loop by rejecting its sleep.
  void loop($, id).catch(() => undefined)
}

export function registerUndo(on: On): void {
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await update($, mainTurnAtom, () => e.turnId)
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) await update($, mainTurnAtom, (turnId) => (turnId === e.turnId ? '' : turnId))
    return next(e)
  })
  on('prompt.submit', async ($, e, next) => {
    // Not awaited: the prompt must go in also when the service is slow or away.
    if (OWNER_ORIGINS.has(e.origin.kind)) void tell($, e.text).catch(() => undefined)
    entered += 1
    entering += 1
    try {
      // The hooks of the settings run in here.
      return await next(e)
    } finally {
      entered += 1
      entering -= 1
    }
  })
}
