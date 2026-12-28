// The loop that takes undos and chat answers from the service and gives them to Claude.
import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { hmacSha256 } from './hmac'

const INFO = { port: 4711, token: 't0k', answerKey: 'k3y', pid: 99 }
const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
interface Prompt { readonly kind: 'undo' | 'answer'; readonly answerId: string; readonly text: string }
interface Request { readonly path: string; readonly sessionId: unknown; readonly failed: unknown; readonly at: number }

const undo: Prompt = { kind: 'undo', answerId: 'a1', text: 'Stop. Ask me again.' }
const answer: Prompt = { kind: 'answer', answerId: 'c1', text: 'Answered by a rule.' }

/** A session with a service that hands out `service.next` once. `steps`: what the loop did to Claude. */
function world(on: On) {
  mock.env(on, { HOME: '/home/test' })
  const clock = mock.clock(on, { now: 1_000 })
  const requests: Request[] = []
  const steps: string[] = []
  const toasts: string[] = []
  const service = { isUp: true, isOld: false, undoable: false, next: undefined as Prompt | undefined, key: INFO.answerKey, sessionId: 's1', surfaces: ['terminal'] as ('terminal' | 'vscode')[], hangs: false, during: async (): Promise<void> => undefined }
  const claude: { abort: () => void; submit: () => Promise<void> | void } = { abort: () => undefined, submit: () => undefined }
  on('session.id', () => ({ value: service.sessionId }))
  on('session.surfaces', () => ({ value: service.surfaces }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('command.register', () => ({ value: { command: 'herd' } }))
  on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
  on('fs.read', () => ({ value: JSON.stringify(INFO) }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('turn.abort', (_, e) => { steps.push(`abort ${e.turnId}`); claude.abort(); return { value: undefined } })
  on('prompt.submit', async (_, e) => { steps.push(`submit ${e.text}`); await claude.submit(); return { text: e.text } })
  on('http.fetch', async (_, e) => {
    const path = e.url.replace(`http://127.0.0.1:${String(INFO.port)}`, '')
    const reply = (status: number, body: object) => ({ value: { status, ok: status < 300, headers: {}, text: JSON.stringify(body) } })
    if (path !== '/auto-undo/next') return reply(503, {})
    const body: { sessionId?: unknown; failed?: unknown } = JSON.parse(String(e.init?.body))
    requests.push({ path, sessionId: body.sessionId, failed: body.failed, at: clock.now() })
    if (service.hangs) return new Promise(() => undefined)
    if (!service.isUp) throw new Error('ECONNREFUSED')
    if (service.isOld) return reply(404, {})
    await service.during()
    const { next: given, undoable } = service
    service.next = undefined
    if (given === undefined) return reply(200, { undoable })
    const { kind, answerId, text } = given
    const nonce = e.init?.headers?.['x-herd-nonce'] ?? ''
    return reply(200, { undoable: true, [kind]: { answerId, text }, sig: await hmacSha256(service.key, `${nonce}:${kind}:${JSON.stringify([service.sessionId, answerId, text])}`) })
  })
  return { clock, requests, steps, toasts, service, claude }
}
type World = ReturnType<typeof world>

/** The signature is checked in real time, not in the time of the mocked clock. */
async function until({ clock }: World, check: () => boolean): Promise<void> {
  for (let i = 0; i < 5_000 && !check(); i += 1) {
    await hmacSha256('any', 'work that takes real time')
    await clock.settle()
  }
  expect(check()).toBe(true)
}
async function begin($: Engine, w: World): Promise<void> {
  await $.session.start(START)
  await until(w, () => w.requests.length > 0)
}
/** The next look of the loop. */
async function look(w: World, ms = 5_001): Promise<void> {
  const before = w.requests.length
  await w.clock.advance(ms)
  await until(w, () => w.requests.length > before)
}

test('it asks for its own session every 5 s, and every 1 s while there is something to undo', async ($, on) => {
  const w = world(on)
  await begin($, w)
  expect(w.requests[0]?.sessionId).toBe('s1')
  await w.clock.advance(4_900)
  expect(w.requests).toHaveLength(1)
  w.service.undoable = true
  await look(w, 200)
  await look(w, 1_001)
  await look(w, 1_001)
  expect(w.requests).toHaveLength(4)
  // After /clear the session has another id and no new start.
  w.service.sessionId = 's2'
  await look(w, 1_001)
  expect(w.requests.at(-1)?.sessionId).toBe('s2')
})

test('an undo stops the running turn of the main session, then goes in as a prompt', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.turn.start({ text: 'sub', turnId: 't2', agentId: 'a7' })
  w.service.next = undo
  await look(w)
  await until(w, () => w.steps.length === 2)
  expect(w.steps).toEqual(['abort t1', `submit ${undo.text}`])
  expect(w.toasts).toEqual([])
})

test('after the turn there is nothing to stop', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.turn.complete({ turnId: 't1', answer: '', reason: 'answer', durationMs: 1, isAborted: false })
  w.service.next = undo
  await look(w)
  await until(w, () => w.steps.length === 1)
  expect(w.steps).toEqual([`submit ${undo.text}`])
})

test('a refused stop is fine: the prompt goes in all the same', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.turn.start({ text: 'go', turnId: 't1' })
  w.claude.abort = () => { throw new Error('no turn is running') }
  w.service.next = undo
  await look(w)
  await until(w, () => w.steps.length === 2)
  expect(w.steps).toEqual(['abort t1', `submit ${undo.text}`])
  await look(w)
  expect(w.requests.at(-1)?.failed).toBeUndefined()
})

test('a submit that fails is told once; a wait for the turn does not stop the looks', async ($, on) => {
  const w = world(on)
  await begin($, w)
  let fail: (why: Error) => void = () => undefined
  w.claude.submit = () => new Promise((_, reject) => { fail = reject })
  w.service.next = undo
  w.service.undoable = true
  await look(w)
  await until(w, () => w.steps.length === 1)
  await look(w, 1_001)
  await look(w, 1_001)
  expect(w.requests.at(-1)?.failed).toBeUndefined()
  fail(new Error('refused'))
  await w.clock.settle()
  await look(w, 1_001)
  expect(w.requests.at(-1)?.failed).toBe('a1')
  await look(w, 1_001)
  expect(w.requests.at(-1)?.failed).toBeUndefined()
  expect(w.steps).toHaveLength(1)
})

test('a chat answer goes in without a stop', async ($, on) => {
  const w = world(on)
  await begin($, w)
  w.service.next = answer
  await look(w)
  await until(w, () => w.steps.length === 1)
  expect(w.steps).toEqual([`submit ${answer.text}`])
})

test('a chat answer never goes into a turn that runs', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.turn.start({ text: 'go', turnId: 't1' })
  w.service.next = answer
  await look(w)
  await look(w)
  expect(w.requests.at(-1)?.failed).toBe('c1')
  expect(w.steps).toEqual([])
})

test('a chat answer does not follow a prompt that the owner sent while the service was asked', async ($, on) => {
  const w = world(on)
  await begin($, w)
  w.service.next = answer
  w.service.during = async () => {
    w.service.during = () => Promise.resolve()
    await $.prompt.submit({ text: 'Blue.', wait: true, origin: { kind: 'composer' } })
  }
  await look(w)
  await until(w, () => w.steps.length === 1)
  await look(w)
  expect(w.steps).toEqual(['submit Blue.'])
  expect(w.requests.at(-1)?.failed).toBe('c1')
})

test('a text that the real service did not sign goes nowhere, and nothing is said about it', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.turn.start({ text: 'go', turnId: 't1' })
  w.service.key = 'other'
  w.service.next = undo
  await look(w)
  await look(w, 30_001)
  expect(w.requests.at(-1)?.failed).toBeUndefined()
  expect(w.steps).toEqual([])
  expect(w.toasts).toEqual([])
})

for (const [name, change] of [['away', { isUp: false }], ['too old', { isOld: true }]] as const) {
  test(`a service that is ${name} is asked less and less, at most every 30 s, and nothing is said`, async ($, on) => {
    const w = world(on)
    Object.assign(w.service, change)
    await begin($, w)
    for (let i = 0; i < 6; i += 1) await look(w, 30_001)
    const before = w.requests.length
    await w.clock.advance(29_000)
    expect(w.requests).toHaveLength(before)
    expect(w.steps).toEqual([])
    expect(w.toasts).toEqual([])
    Object.assign(w.service, { isUp: true, isOld: false })
    await look(w, 1_001)
    await look(w, 5_001)
  })
}

test('one request at a time: a service that does not answer gets no second one', async ($, on) => {
  const w = world(on)
  w.service.hangs = true
  await begin($, w)
  await w.clock.advance(60_000)
  expect(w.requests).toHaveLength(1)
})

test('a module reload leaves one loop, and it still knows the turn that runs', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.session.start(START)
  await until(w, () => w.requests.length === 2)
  await w.clock.advance(5_001)
  await until(w, () => w.requests.length > 2)
  expect(w.requests).toHaveLength(3)
  w.service.next = undo
  await look(w)
  await until(w, () => w.steps.length === 2)
  expect(w.steps[0]).toBe('abort t1')
})

test('a run that nobody sees, as `claude -p`, never asks: it would end before the answer comes', async ($, on) => {
  const w = world(on)
  w.service.surfaces = []
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await w.clock.advance(20_000)
  expect(w.requests).toEqual([])
  w.service.surfaces = ['vscode']
  await look(w)
})
