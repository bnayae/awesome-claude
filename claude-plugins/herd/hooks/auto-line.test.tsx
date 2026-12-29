// The countdown line under a waiting row of the Herd pane: `Automation may answer` and `I'll answer`.
import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { proof } from './hmac'
import { AUTO_RING_GLYPHS, AUTO_WAIT_WORDS } from './lib/herd-view.js'

const INFO = { port: 4711, token: 't0k', answerKey: 'k3y', pid: 99 }
const PANE = {
  plugin: 'herd',
  component: 'Pane',
  requestId: 'herd',
  props: { title: 'Agents', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const agent = (id: string, over: Record<string, unknown> = {}) => ({
  id, kind: 'session', sessionId: id, name: id, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
  startedAt: 0, lastStepAt: Date.now(), toolCalls: 2, errors: 0, recentSteps: [], activity: [], ...over,
})
/** A session that asks in a dialog, with a wait of which this part of 90 s is over. */
const waiting = (id: string, gone: number, over: Record<string, unknown> = {}) => {
  const openedAt = Date.now() - gone * 90_000
  return agent(id, { question: `Which color for ${id}?`, dialogQuestion: true, waitingSince: openedAt, autoWait: { id: `wait-${id}`, openedAt, endsAt: openedAt + 90_000 }, ...over })
}
const snapshot = (...agents: ReturnType<typeof agent>[]) => JSON.stringify({
  protocol: 5, setup: null, days: {}, pages: {},
  state: { agents: Object.fromEntries(agents.map((a) => [a.id, a])), history: [], today: { day: '1970-01-01', shipped: 0, failed: 0, agentMs: 0 }, sources: {}, pids: {}, turnEnded: {}, kinds: {} },
})

/** The pane's state with this snapshot, and a service that proves who it is. The pane runs in the session `Ask`. */
function world(on: On, first: string) {
  const kept: Record<string, { value: unknown; version: number }> = { connection: { value: { status: 'ok' }, version: 1 }, snapshot: { value: first, version: 1 } }
  const requests: { path: string; body: unknown; token: string | undefined }[] = []
  const service = { isUp: true, next: first, sessionId: 'Ask' }
  on('state.get', (_, e) => ({ value: kept[e.key] ?? { value: undefined, version: 0 } }))
  on('state.set', (_, e) => {
    const version = (kept[e.key]?.version ?? 0) + 1
    kept[e.key] = { value: e.value, version }
    return { value: { isSet: true, version } }
  })
  mock.env(on, { HOME: '/home/test' })
  on('session.id', () => ({ value: service.sessionId }))
  on('fs.read', () => ({ value: JSON.stringify(INFO) }))
  on('http.fetch', async (_, e) => {
    if (!service.isUp) throw new Error('ECONNREFUSED')
    const path = e.url.replace(`http://127.0.0.1:${String(INFO.port)}`, '')
    const reply = (status: number, text: string) => ({ value: { status, ok: status < 300, headers: {}, text } })
    if (path === '/health') return reply(200, JSON.stringify({ protocol: 5, pid: INFO.pid, proof: await proof(INFO.answerKey, e.init?.headers?.['x-herd-challenge'] ?? '') }))
    if (path === '/snapshot') return reply(200, service.next)
    const body: unknown = typeof e.init?.body === 'string' ? JSON.parse(e.init.body) : undefined
    requests.push({ path, body, token: e.init?.headers?.['x-herd-token'] })
    return reply(204, '')
  })
  return { service, requests }
}

const LINE = new RegExp(AUTO_WAIT_WORDS.line)

for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
  test(`${surface}: the line shows only under a row that automation may answer, with no seconds`, async ($, on) => {
    world(on, snapshot(waiting('Ask', 0.1), agent('Prompt', { question: 'Allow Bash?', waitingSince: Date.now() })))
    const ui = await $.ui.mount({ ...PANE, surface })
    const lines = (await ui.findAll({ type: 'Text', text: LINE })).map((t) => t.text ?? '')
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toMatch(/\d/)
    await ui.unmount()
  })

  test(`${surface}: two sessions wait: both have the line, and only the pane's own session has the button`, async ($, on) => {
    world(on, snapshot(waiting('Other', 0.1), waiting('Ask', 0.1)))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.findAll({ type: 'Text', text: LINE })).toHaveLength(2)
    expect((await ui.findAll({ type: 'Button' })).flatMap((b) => (b.key?.startsWith('auto-hold:') === true ? [b.key] : []))).toEqual(['auto-hold:Ask'])
    expect((await ui.find({ key: 'auto-hold:Ask' }))?.text).toBe(AUTO_WAIT_WORDS.hold)
    await ui.unmount()
  })

  test(`${surface}: a button drawn before the session changed sends nothing`, async ($, on) => {
    const { service, requests } = world(on, snapshot(waiting('Ask', 0.1)))
    const ui = await $.ui.mount({ ...PANE, surface })
    service.sessionId = 'Next'
    await ui.press({ key: 'auto-hold:Ask' })
    expect(requests).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: I'll answer sends the hold with the token, and the line leaves an empty row`, async ($, on) => {
    const { service, requests } = world(on, snapshot(waiting('Ask', 0.1)))
    const ui = await $.ui.mount({ ...PANE, surface })
    service.next = snapshot(waiting('Ask', 0.1, { autoWait: undefined }))
    await ui.press({ key: 'auto-hold:Ask' })
    expect(requests).toEqual([{ path: '/auto-hold', body: { sessionId: 'Ask', waitId: 'wait-Ask' }, token: INFO.token }])
    await ui.unmount()
    // Drawn again from the snapshot that the press stored.
    const after = await $.ui.mount({ ...PANE, surface })
    expect(await after.findAll({ type: 'Text', text: LINE })).toHaveLength(0)
    expect(await after.findAll({ key: 'auto-hold:Ask' })).toHaveLength(0)
    expect(await after.find({ key: 'auto-gone:Ask' })).toBeTruthy()
    await after.unmount()
  })

  test(`${surface}: a press with no service changes nothing and does not fail`, async ($, on) => {
    const { service, requests } = world(on, snapshot(waiting('Ask', 0.1)))
    service.isUp = false
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'auto-hold:Ask' })
    expect(requests).toEqual([])
    expect(await ui.find({ key: 'auto-hold:Ask' })).toBeTruthy()
    await ui.unmount()
  })
}

test('terminal: the ring is one of four still steps, and empty once the time is over', async ($, on) => {
  const steps = [[0.1, 4], [0.4, 3], [0.6, 2], [0.9, 1], [1.2, 0]] as const
  world(on, snapshot(...steps.map(([gone]) => waiting(`at-${String(gone)}`, gone))))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text ?? '')
  // The strip draws each question with its line right under it.
  const glyphOf = (gone: number) => texts[texts.findIndex((t) => t.endsWith(`Which color for at-${String(gone)}?`)) + 1]
  expect(steps.map(([gone]) => glyphOf(gone))).toEqual(steps.map(([, step]) => `${AUTO_RING_GLYPHS[step]} ${AUTO_WAIT_WORDS.line}`))
  await ui.unmount()
})

for (const surface of ['desktop', 'vscode'] as const) {
  test(`${surface}: the ring is a drawing of 14 px in still steps`, async ($, on) => {
    world(on, snapshot(waiting('Ask', 0.6)))
    const ui = await $.ui.mount({ ...PANE, surface })
    const ring = (await ui.findAll({ type: 'Svg' })).find((s) => s.props.alt === AUTO_WAIT_WORDS.line)
    expect(ring?.props.width).toBe(14)
    expect(ring?.props.source).toContain('stroke-dasharray="50 100"')
    await ui.unmount()
  })
}
