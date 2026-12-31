// The loop that takes undos and chat answers from the service and gives them to Claude.
import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On, PromptOrigin } from 'claude-code'

import { hmacSha256 } from './hmac'

const INFO = { port: 4711, token: 't0k', answerKey: 'k3y', pid: 99 }
const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
interface Prompt { readonly kind: 'undo' | 'answer' | 'owner'; readonly answerId: string; readonly text: string }
interface Request { readonly path: string; readonly sessionId: unknown; readonly failed: unknown; readonly pending: unknown; readonly done: unknown; readonly tells: unknown; readonly kinds: unknown; readonly at: number }

const undo: Prompt = { kind: 'undo', answerId: 'a1', text: 'Stop. Ask me again.' }
const answer: Prompt = { kind: 'answer', answerId: 'c1', text: 'Answered by a rule.' }
const owner: Prompt = { kind: 'owner', answerId: 'o1', text: 'Take the blue one.' }

/** A session with a service that hands out `service.next` once. `steps`: what the loop did to Claude. */
function world(on: On) {
  mock.env(on, { HOME: '/home/test' })
  /** How many requests there were when the loop last went to sleep. */
  let sleptAfter = -1
  // Before the clock of the mock, so that this hook sees the sleep. The matcher takes each one: the mock has the plain hook.
  on('clock.sleep', { ms: /^/ }, (_, e, next) => {
    const sleeping = next(e)
    sleptAfter = requests.length
    return sleeping
  })
  const clock = mock.clock(on, { now: 1_000 })
  const requests: Request[] = []
  /** The prompts of the owner that the service was told of. */
  const told: unknown[] = []
  const steps: string[] = []
  /** Who sent each submitted prompt, as the hooks see it. */
  const origins: PromptOrigin[] = []
  const toasts: string[] = []
  const service = { isUp: true, isOld: false, undoable: false, next: undefined as Prompt | undefined, key: INFO.answerKey, sessionId: 's1', surfaces: ['terminal'] as ('terminal' | 'vscode')[], hangs: false, during: async (): Promise<void> => undefined, telling: async (): Promise<void> => undefined }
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
  on('prompt.submit', async (_, e) => { steps.push(`submit ${e.text}`); origins.push(e.origin); await claude.submit(); return { text: e.text } })
  on('http.fetch', async (_, e) => {
    const path = e.url.replace(`http://127.0.0.1:${String(INFO.port)}`, '')
    const reply = (status: number, body: object) => ({ value: { status, ok: status < 300, headers: {}, text: JSON.stringify(body) } })
    // The loop of the pane gets no answer, so it never sleeps: each sleep is one of the loop under test.
    if (path !== '/auto-undo/next' && path !== '/auto-prompt') return new Promise(() => undefined)
    const body: { sessionId?: unknown; failed?: unknown; pending?: unknown; done?: unknown; tells?: unknown; kinds?: unknown } = JSON.parse(String(e.init?.body))
    if (path === '/auto-prompt') {
      told.push(body)
      await service.telling()
      return reply(service.isOld ? 404 : 204, {})
    }
    requests.push({ path, sessionId: body.sessionId, failed: body.failed, pending: body.pending, done: body.done, tells: body.tells, kinds: body.kinds, at: clock.now() })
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
  return { clock, isAsleep: (): boolean => sleptAfter === requests.length, requests, told, steps, origins, toasts, service, claude }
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
  // Until the first reply is through. A service that hangs gives none.
  await until(w, () => w.requests.length > 0 && (w.service.hangs || w.isAsleep()))
}
/** The next look of the loop. The clock moves only while the loop sleeps: a sleep that starts later would not end. */
async function look(w: World, ms = 5_001): Promise<void> {
  await until(w, w.isAsleep)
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
  expect(w.requests.at(-1)).toMatchObject({ failed: undefined, pending: 'a1' })
  fail(new Error('refused'))
  await w.clock.settle()
  await look(w, 1_001)
  expect(w.requests.at(-1)).toMatchObject({ failed: 'a1', pending: undefined })
  await look(w, 1_001)
  expect(w.requests.at(-1)).toMatchObject({ failed: undefined, pending: undefined })
  expect(w.steps).toHaveLength(1)
})

test('a submit that went in is told by its id until the service knows, once', async ($, on) => {
  const w = world(on)
  await begin($, w)
  w.service.undoable = true
  w.service.next = undo
  w.claude.submit = () => { w.service.isUp = false }
  await look(w)
  await until(w, () => w.steps.length === 1)
  await look(w, 1_001)
  expect(w.requests.at(-1)?.done).toBe('a1')
  w.service.isUp = true
  await look(w, 2_001)
  expect(w.requests.at(-1)).toMatchObject({ done: 'a1', failed: undefined, pending: undefined })
  await look(w, 1_001)
  expect(w.requests.at(-1)?.done).toBeUndefined()
})

test('an undo that comes while an older submit still runs: both are told', async ($, on) => {
  const w = world(on)
  await begin($, w)
  const fails: ((why: Error) => void)[] = []
  w.claude.submit = () => new Promise((_, reject) => { fails.push(reject) })
  w.service.undoable = true
  w.service.next = answer
  await look(w)
  await until(w, () => fails.length === 1)
  w.service.next = undo
  await look(w, 1_001)
  await until(w, () => fails.length === 2)
  await look(w, 1_001)
  expect(w.requests.at(-1)?.pending).toBe('a1')
  for (const fail of fails) fail(new Error('refused'))
  await w.clock.settle()
  await look(w, 1_001)
  // Without `pending` the service would take the undo for one that went in.
  expect(w.requests.at(-1)).toMatchObject({ failed: 'c1', pending: 'a1' })
  await look(w, 1_001)
  expect(w.requests.at(-1)).toMatchObject({ failed: 'a1', pending: undefined })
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

test('a chat answer does not follow a prompt of the owner whose hooks still run', async ($, on) => {
  const w = world(on)
  await begin($, w)
  let done: () => void = () => undefined
  w.claude.submit = () => new Promise((resolve) => { done = resolve })
  // Sent before the window ended. The service has not heard of it, as a hook beneath is slow.
  const sent = $.prompt.submit({ text: 'Blue.', wait: false, origin: { kind: 'composer' } })
  await until(w, () => w.steps.length === 1)
  w.service.next = answer
  const refused = (): number => w.requests.filter(({ failed }) => failed === 'c1').length
  // The refusal is known a little later: the look after it tells.
  const refusals = async (count: number): Promise<void> => {
    for (let i = 0; i < 4 && refused() < count; i += 1) await look(w)
    expect(refused()).toBe(count)
  }
  await refusals(1)
  // The hooks end while the service is asked.
  w.service.next = answer
  w.service.during = async () => {
    w.service.during = () => Promise.resolve()
    done()
    await sent
  }
  await look(w)
  await refusals(2)
  expect(w.steps).toEqual(['submit Blue.'])
})

test('each look says that the mod takes replies of the owner', async ($, on) => {
  const w = world(on)
  await begin($, w)
  let fail: (why: Error) => void = () => undefined
  w.claude.submit = () => new Promise((_, reject) => { fail = reject })
  w.service.undoable = true
  w.service.next = owner
  await look(w)
  await until(w, () => w.steps.length === 1)
  await look(w, 1_001)
  fail(new Error('refused'))
  await w.clock.settle()
  await look(w, 1_001)
  w.claude.submit = () => undefined
  w.service.next = owner
  await look(w, 1_001)
  await until(w, () => w.steps.length === 2)
  await look(w, 1_001)
  // One look without it and the service gives up a waiting reply.
  expect(w.requests.map(({ kinds }) => kinds)).toEqual(w.requests.map(() => ['owner']))
  expect(w.requests.some(({ pending }) => pending === 'o1')).toBe(true)
  expect(w.requests.some(({ failed }) => failed === 'o1')).toBe(true)
  expect(w.requests.some(({ done }) => done === 'o1')).toBe(true)
})

test('a reply of the owner goes in without a stop, and is told as done', async ($, on) => {
  const w = world(on)
  await begin($, w)
  w.service.next = owner
  await look(w)
  await until(w, () => w.steps.length === 1)
  await look(w)
  expect(w.steps).toEqual([`submit ${owner.text}`])
  expect(w.requests.at(-1)).toMatchObject({ done: 'o1', failed: undefined })
})

test('a reply of the owner never goes into a turn that runs, and does not stop it', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.turn.start({ text: 'go', turnId: 't1' })
  w.service.next = owner
  await look(w)
  await look(w)
  expect(w.requests.at(-1)?.failed).toBe('o1')
  expect(w.steps).toEqual([])
})

test('a reply of the owner does not follow a prompt that was sent while the service was asked', async ($, on) => {
  const w = world(on)
  await begin($, w)
  w.service.next = owner
  w.service.during = async () => {
    w.service.during = () => Promise.resolve()
    await $.prompt.submit({ text: 'Blue.', wait: true, origin: { kind: 'composer' } })
  }
  await look(w)
  await until(w, () => w.steps.length === 1)
  await look(w)
  expect(w.steps).toEqual(['submit Blue.'])
  expect(w.requests.at(-1)?.failed).toBe('o1')
})

test('a reply of the owner does not follow a prompt whose hooks still run', async ($, on) => {
  const w = world(on)
  await begin($, w)
  let done: () => void = () => undefined
  w.claude.submit = () => new Promise((resolve) => { done = resolve })
  const sent = $.prompt.submit({ text: 'Blue.', wait: false, origin: { kind: 'composer' } })
  await until(w, () => w.steps.length === 1)
  w.service.next = owner
  const refused = (): boolean => w.requests.some(({ failed }) => failed === 'o1')
  // The refusal is known a little later: the look after it tells.
  for (let i = 0; i < 4 && !refused(); i += 1) await look(w)
  expect(refused()).toBe(true)
  expect(w.steps).toEqual(['submit Blue.'])
  done()
  await sent
})

test('a reply of the owner that the real service did not sign goes nowhere; a signed one goes in', async ($, on) => {
  const w = world(on)
  await begin($, w)
  w.service.key = 'other'
  w.service.next = owner
  await look(w)
  await look(w, 30_001)
  expect(w.steps).toEqual([])
  expect(w.requests.at(-1)).toMatchObject({ failed: undefined, done: undefined, pending: undefined })
  w.service.key = INFO.answerKey
  w.service.next = owner
  await look(w, 30_001)
  await until(w, () => w.steps.length === 1)
  expect(w.steps).toEqual([`submit ${owner.text}`])
})

for (const [given, asUser] of [[owner, true], [undo, undefined], [answer, undefined]] as const) {
  test(`the submit of the kind ${given.kind} ${asUser === true ? 'is' : 'is not'} in the words of the owner`, async ($, on) => {
    const w = world(on)
    await begin($, w)
    w.service.next = given
    await look(w)
    await until(w, () => w.steps.length === 1)
    expect(w.origins.map((origin) => origin.kind === 'plugin' ? [origin.kind, origin.asUser] : [origin.kind])).toEqual([['plugin', asUser]])
  })
}

// The service knows its reply by the id. A word of it as a typed prompt would count it twice.
// The engine does not run the mod's own `prompt.submit` hook for this submit: this guards a `tell` from `submit`.
test('the service is not told of the submit of a reply as a prompt that the owner typed', async ($, on) => {
  const w = world(on)
  await begin($, w)
  w.service.next = owner
  await look(w)
  await until(w, () => w.steps.length === 1)
  await look(w)
  expect(w.steps).toEqual([`submit ${owner.text}`])
  expect(w.told).toEqual([])
})

const ORIGINS: readonly (readonly [PromptOrigin, boolean])[] = [
  [{ kind: 'composer' }, true],
  [{ kind: 'bridge' }, true],
  [{ kind: 'scheduled-trigger' }, false],
  [{ kind: 'sdk' }, false],
]
for (const [origin, isOwner] of ORIGINS) {
  test(`the service hears of a prompt of the owner only: ${origin.kind}`, async ($, on) => {
    const w = world(on)
    await begin($, w)
    await $.prompt.submit({ text: 'Go on.', wait: false, origin })
    await look(w)
    expect(w.told).toEqual(isOwner ? [{ sessionId: 's1', text: 'Go on.' }] : [])
  })
}

test('the service knows from the first look on that it hears of them', async ($, on) => {
  const w = world(on)
  await begin($, w)
  expect(w.requests[0]?.tells).toBe(true)
})

test('only the part of a long prompt that a hook reports is told', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.prompt.submit({ text: 'x'.repeat(5_000), wait: false, origin: { kind: 'composer' } })
  await until(w, () => w.told.length === 1)
  expect(w.told).toEqual([{ sessionId: 's1', text: 'x'.repeat(4_000) }])
})

test('a service that is slow, away or too old does not hold a prompt of the owner back', async ($, on) => {
  const w = world(on)
  await begin($, w)
  w.service.telling = () => new Promise(() => undefined)
  await $.prompt.submit({ text: 'One.', wait: false, origin: { kind: 'composer' } })
  w.service.telling = () => Promise.reject(new Error('ECONNREFUSED'))
  await $.prompt.submit({ text: 'Two.', wait: false, origin: { kind: 'composer' } })
  w.service.telling = async () => undefined
  w.service.isOld = true
  await $.prompt.submit({ text: 'Three.', wait: false, origin: { kind: 'composer' } })
  expect(w.steps).toEqual(['submit One.', 'submit Two.', 'submit Three.'])
  expect(w.toasts).toEqual([])
})

test('a run that nobody sees tells of no prompt', async ($, on) => {
  const w = world(on)
  w.service.surfaces = []
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await $.prompt.submit({ text: 'Go on.', wait: false, origin: { kind: 'composer' } })
  await w.clock.advance(5_000)
  expect(w.told).toEqual([])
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
  await until(w, () => w.requests.length === 2 && w.isAsleep())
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
