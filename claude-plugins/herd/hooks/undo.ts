// Gives Claude the prompts that the service has for this session: the owner's undo of an automatic answer, and the answer
// of a rule to a question in the chat. Runs also when the Agent pane is off, and never writes to the chat itself.
import { atom, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import { readServiceInfo, type ServiceInfo } from './connection'
import { hex, hmacSha256 } from './hmac'

const undoLoopAtom = atom({ plugin: 'herd', key: 'undoLoop' } as const, '')
const mainTurnAtom = atom({ plugin: 'herd', key: 'mainTurn' } as const, '')

/** Under the 10 s after which the service takes the mod for gone. */
const IDLE_MS = 5_000
const UNDOABLE_MS = 1_000
const MAX_BACKOFF_MS = 30_000
const TIMEOUT_MS = 3_000

interface Prompt {
  /** An undo stops the turn that runs. An answer goes in only while none does. */
  readonly kind: 'undo' | 'answer'
  readonly answerId: string
  readonly text: string
}
interface Reply {
  readonly undoable: boolean
  readonly prompt: Prompt | null
}

/** Counts the prompts that went into the session. One that the owner just sent is not known to the service yet. */
let entered = 0

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The prompt of a reply. Null when there is none. An Error when the real service did not sign it. */
async function promptOf(reply: Record<string, unknown>, sessionId: string, nonce: string, answerKey: string): Promise<Prompt | null | Error> {
  for (const kind of ['undo', 'answer'] as const) {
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
async function askNext($: EngineInterface, info: ServiceInfo, failed: string | undefined): Promise<Reply | null> {
  const sessionId = await $.session.id()
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)))
  const res = await $.http.fetch(`http://127.0.0.1:${String(info.port)}/auto-undo/next`, {
    method: 'POST',
    headers: { 'x-herd-token': info.token, 'x-herd-nonce': nonce, 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, ...(failed === undefined ? {} : { failed }) }),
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
    if (kind === 'answer' && (turnId !== '' || entered !== seen)) return false
    // The turn may have ended just now: then the stop is refused, and there is nothing to stop.
    if (kind === 'undo' && turnId !== '') await $.turn.abort({ turnId }).catch(() => undefined)
    return (await $.prompt.submit({ text })).drop === undefined
  } catch {
    return false
  }
}

/** Runs until a newer loop (after a module reload) takes over. */
async function loop($: EngineInterface, id: string): Promise<void> {
  let backoff = UNDOABLE_MS
  let info: ServiceInfo | null = null
  /** A prompt that Claude did not take, until the service knows. */
  let failed: string | undefined
  for (;;) {
    let wait = IDLE_MS
    try {
      if ((await $.state.get({ plugin: 'herd', key: 'undoLoop' } as const)).value !== id) return
      // With no surface, as in `claude -p`, the run ends with its turn: a mod that asks would promise an answer that never comes.
      if ((await $.session.surfaces()).length > 0) {
        const seen = entered
        const told = failed
        info ??= await readServiceInfo($)
        const reply = info === null ? null : await askNext($, info, told)
        if (reply === null) throw new Error('no service')
        if (failed === told) failed = undefined
        backoff = UNDOABLE_MS
        if (reply.undoable) wait = UNDOABLE_MS
        const { prompt } = reply
        // Not awaited: it can take until the running turn ends, and the service must see that the mod is there.
        if (prompt !== null) void submit($, prompt, seen).then((done) => { if (!done) failed = prompt.answerId })
      }
    } catch {
      // Another service may have taken the file.
      info = null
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
  on('prompt.submit', ($, e, next) => {
    entered += 1
    return next(e)
  })
}
