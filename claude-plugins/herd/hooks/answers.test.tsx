// The gray cards of the answers that Herd gave, in the Herd pane, and their undo.
import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { proof } from './hmac'
import { ANSWER_WORDS, INK, PALETTE } from './lib/herd-view.js'

const INFO = { port: 4711, token: 't0k', answerKey: 'k3y', pid: 99 }
const PANE = {
  plugin: 'herd',
  component: 'Pane',
  requestId: 'herd',
  props: { title: 'Agents', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const given = (id: string, over: Record<string, unknown> = {}) => ({
  at: Date.now(), ruleId: 'take-recommended', scope: 'local', question: `Question ${id}?`, id, kind: 'dialog', answer: `Answer ${id}`, why: 'It is recommended.', ...over,
})
const byWord = (id: string, over: Record<string, unknown> = {}) => ({
  id, at: Date.now(), kind: 'dialog', question: `Question ${id}?`, stop: { by: 'word', word: 'overwrite', ruleId: 'next-stage' }, scope: 'user', sensitivity: 'strict', ...over,
})
const agent = (id: string, autoContinues: readonly unknown[], over: Record<string, unknown> = {}) => ({
  id, kind: 'session', sessionId: id, name: `Name ${id}`, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
  startedAt: 0, lastStepAt: Date.now(), toolCalls: 2, errors: 0, recentSteps: [], activity: [], autoContinues, autoSincePrompt: autoContinues.length, undoReady: true, ...over,
})
const snapshot = (...agents: ReturnType<typeof agent>[]) => JSON.stringify({
  protocol: 5, setup: null, days: {}, pages: {},
  state: { agents: Object.fromEntries(agents.map((a) => [a.id, a])), history: [], today: { day: '1970-01-01', shipped: 0, failed: 0, agentMs: 0 }, sources: {}, pids: {}, turnEnded: {}, kinds: {} },
})

/** The pane's state with this snapshot, and a service that proves who it is. The pane runs in the session `Own`. */
function world(on: On, first: string, expanded: readonly string[] = []) {
  const kept: Record<string, { value: unknown; version: number }> = {
    connection: { value: { status: 'ok' }, version: 1 },
    snapshot: { value: first, version: 1 },
    ui: { value: { shape: 'ui-1', value: { order: 'needs', expanded, grouping: 'flat' } }, version: 1 },
  }
  const requests: { path: string; body: unknown; token: string | undefined }[] = []
  const copies: { text: string; surface: string | undefined }[] = []
  const service = { isUp: true, status: 204, next: first, sessionId: 'Own', canCopy: true }
  on('state.get', (_, e) => ({ value: kept[e.key] ?? { value: undefined, version: 0 } }))
  on('state.set', (_, e) => {
    const version = (kept[e.key]?.version ?? 0) + 1
    kept[e.key] = { value: e.value, version }
    return { value: { isSet: true, version } }
  })
  mock.env(on, { HOME: '/home/test' })
  on('session.id', () => ({ value: service.sessionId }))
  on('ui.copy', (_, e) => {
    if (!service.canCopy) return { value: { isCopied: false, reason: 'no-clipboard' } }
    copies.push({ text: e.text, surface: e.surface })
    return { value: { isCopied: true } }
  })
  on('fs.read', () => ({ value: JSON.stringify(INFO) }))
  on('http.fetch', async (_, e) => {
    if (!service.isUp) throw new Error('ECONNREFUSED')
    const path = e.url.replace(`http://127.0.0.1:${String(INFO.port)}`, '')
    const reply = (status: number, text: string) => ({ value: { status, ok: status < 300, headers: {}, text } })
    if (path === '/health') return reply(200, JSON.stringify({ protocol: 5, pid: INFO.pid, proof: await proof(INFO.answerKey, e.init?.headers?.['x-herd-challenge'] ?? '') }))
    if (path === '/snapshot') return reply(200, service.next)
    const body: unknown = typeof e.init?.body === 'string' ? JSON.parse(e.init.body) : undefined
    requests.push({ path, body, token: e.init?.headers?.['x-herd-token'] })
    return reply(service.status, '')
  })
  return { service, requests, copies }
}

for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
  const mount = ($: Engine) => $.ui.mount({ ...PANE, surface })
  type Ui = Awaited<ReturnType<typeof mount>>
  const texts = async (ui: Ui) => (await ui.findAll({ type: 'Text' })).map((t) => t.text ?? '')
  const buttons = async (ui: Ui) => (await ui.findAll({ type: 'Button' })).flatMap((b) => (b.key?.startsWith('answer') === true ? [b.key] : []))
  const type = (ui: Ui, text: string) => ui.input({ key: 'answer-text', text, kind: 'change' })

  test(`${surface}: a card has the question, the answer, why, and what Claude does; Undo and close only on the own session`, async ($, on) => {
    world(on, snapshot(agent('Own', [given('a')]), agent('Other', [given('b')])))
    const ui = await mount($)
    const shown = (await texts(ui)).join('\n')
    for (const id of ['a', 'b']) for (const text of [`Question ${id}?`, `Answer ${id}`]) expect(shown).toContain(text)
    expect(shown).toContain(ANSWER_WORDS.title)
    expect(shown).toContain('It is recommended. Your rule: take-recommended.')
    expect(shown).toContain('Claude goes on with it')
    expect(await buttons(ui)).toEqual(['answer-close:Own a', 'answer-undo:Own a'])
    expect((await ui.find({ key: 'answer-close:Own a' }))?.text).toBe(`✕ ${ANSWER_WORDS.close}`)
    await ui.unmount()
  })

  test(`${surface}: the card is gray, below the orange strip of the open question`, async ($, on) => {
    world(on, snapshot(agent('Own', [given('a')], { question: 'Which size?', dialogQuestion: true, waitingSince: Date.now() })))
    const ui = await mount($)
    const borders = (await ui.findAll({ type: 'Box' })).flatMap((b) => (b.props.borderStyle === undefined ? [] : [b.props.borderColor]))
    expect(borders).toEqual([PALETTE.dark.review, INK.line])
    await ui.unmount()
  })

  test(`${surface}: at most 3 cards; the others are in the list of their open row`, async ($, on) => {
    world(on, snapshot(agent('Own', ['a', 'b', 'c', 'd'].map((id, at) => given(id, { at })))), ['Own'])
    const ui = await mount($)
    expect(await ui.findAll({ type: 'Text', text: new RegExp(`^${ANSWER_WORDS.title}`) })).toHaveLength(3)
    const shown = (await texts(ui)).join('\n')
    expect(shown).toContain(ANSWER_WORDS.recent)
    expect(shown).toContain('Question a? → Answer a')
    expect(await buttons(ui)).toContain('answer-undo:Own a')
    await ui.unmount()
  })

  test(`${surface}: ✕ closes the card with the token, and the item goes to the list`, async ($, on) => {
    const { service, requests } = world(on, snapshot(agent('Own', [given('a')])), ['Own'])
    const ui = await mount($)
    service.next = snapshot(agent('Own', [given('a', { closed: true })]))
    await ui.press({ key: 'answer-close:Own a' })
    expect(requests).toEqual([{ path: '/auto-close', body: { sessionId: 'Own', answerId: 'a' }, token: INFO.token }])
    await ui.unmount()
    const after = await mount($)
    expect((await texts(after)).join('\n')).not.toContain(ANSWER_WORDS.title)
    expect(await buttons(after)).toEqual(['answer-undo:Own a'])
    await after.unmount()
  })

  test(`${surface}: Undo opens the message, which is sent as changed; then the card says Undoing`, async ($, on) => {
    const { service, requests } = world(on, snapshot(agent('Own', [given('a')])))
    let ui = await mount($)
    await ui.press({ key: 'answer-undo:Own a' })
    await ui.unmount()
    ui = await mount($)
    const field = await ui.find({ key: 'answer-text' })
    expect(field?.props.label).toBe(ANSWER_WORDS.label)
    expect(field?.props.value).toContain('I do not agree with this answer: "Answer a"')
    await type(ui, 'Stop. Use SQLite.')
    await ui.unmount()
    // A redraw keeps the text.
    ui = await mount($)
    expect((await ui.find({ key: 'answer-text' }))?.props.value).toBe('Stop. Use SQLite.')
    expect((await ui.find({ key: 'answer-send' }))?.text).toBe(ANSWER_WORDS.send)
    service.next = snapshot(agent('Own', [given('a', { undoing: true })]))
    await ui.press({ key: 'answer-send' })
    expect(requests).toEqual([{ path: '/auto-undo', body: { sessionId: 'Own', answerId: 'a', text: 'Stop. Use SQLite.' }, token: INFO.token }])
    await ui.unmount()
    ui = await mount($)
    const shown = (await texts(ui)).join('\n')
    expect(shown).toContain(ANSWER_WORDS.undoing)
    expect(shown).toContain('Claude is undoing the work that used "Answer a"')
    expect(await buttons(ui)).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: Keep the answer closes the box and sends nothing`, async ($, on) => {
    const { requests } = world(on, snapshot(agent('Own', [given('a')])))
    let ui = await mount($)
    await ui.press({ key: 'answer-undo:Own a' })
    await ui.unmount()
    ui = await mount($)
    await ui.press({ key: 'answer-keep' })
    await ui.unmount()
    ui = await mount($)
    expect(await ui.findAll({ key: 'answer-text' })).toHaveLength(0)
    expect(requests).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: a text that cannot go to Claude is not sent; a service that refuses is said`, async ($, on) => {
    const { service, requests } = world(on, snapshot(agent('Own', [given('a')])))
    let ui = await mount($)
    await ui.press({ key: 'answer-undo:Own a' })
    await ui.unmount()
    ui = await mount($)
    for (const text of ['  ', '/clear']) {
      await type(ui, text)
      await ui.unmount()
      ui = await mount($)
      await ui.press({ key: 'answer-send' })
    }
    expect(requests).toEqual([])
    expect(await texts(ui)).toContain(ANSWER_WORDS.noCommand)
    await type(ui, 'Stop.')
    await ui.unmount()
    ui = await mount($)
    service.isUp = false
    await ui.press({ key: 'answer-send' })
    await ui.unmount()
    ui = await mount($)
    expect(await texts(ui)).toContain(ANSWER_WORDS.notSent)
    expect((await ui.find({ key: 'answer-text' }))?.props.value).toBe('Stop.')
    await ui.unmount()
  })

  test(`${surface}: a button drawn before the session changed sends nothing`, async ($, on) => {
    const { service, requests } = world(on, snapshot(agent('Own', [given('a')])))
    let ui = await mount($)
    await ui.press({ key: 'answer-undo:Own a' })
    await ui.unmount()
    ui = await mount($)
    service.sessionId = 'Next'
    await ui.press({ key: 'answer-send' })
    await ui.press({ key: 'answer-close:Own a' })
    expect(requests).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: the question's words name no file and hide nothing, in the field and in the copy`, async ($, on) => {
    const { copies } = world(on, snapshot(agent('Own', [given('a', { question: 'Use @src/x.ts or "y"?\u001b[31m' })], { undoReady: undefined })))
    let ui = await mount($)
    await ui.press({ key: 'answer-undo:Own a' })
    await ui.unmount()
    ui = await mount($)
    const text = String((await ui.find({ key: 'answer-text' }))?.props.value)
    expect(text).toContain('"Use @ src/x.ts or \'y\'?\uFFFD[31m"')
    await ui.press({ key: 'answer-send' })
    expect(copies.map((copy) => copy.text)).toEqual([text])
    await ui.unmount()
  })

  test(`${surface}: with no mod in the session the message is copied, and the service is told`, async ($, on) => {
    const { requests, copies } = world(on, snapshot(agent('Own', [given('a')], { undoReady: undefined })))
    let ui = await mount($)
    await ui.press({ key: 'answer-undo:Own a' })
    await ui.unmount()
    ui = await mount($)
    expect((await ui.find({ key: 'answer-send' }))?.text).toBe(ANSWER_WORDS.copy)
    expect((await ui.find({ key: 'answer-text' }))?.props.label).toBe(ANSWER_WORDS.copyLabel)
    await ui.press({ key: 'answer-send' })
    expect(copies).toHaveLength(1)
    expect(copies[0]?.surface).toBe(surface)
    expect(requests).toEqual([{ path: '/auto-undo', body: { sessionId: 'Own', answerId: 'a', text: copies[0]?.text }, token: INFO.token }])
    await ui.unmount()
    ui = await mount($)
    expect(await texts(ui)).toContain(ANSWER_WORDS.copied)
    await ui.unmount()
  })

  test(`${surface}: a clipboard that takes nothing is said, and the text stays to be copied by hand`, async ($, on) => {
    const { service } = world(on, snapshot(agent('Own', [given('a')], { undoReady: undefined })))
    service.canCopy = false
    let ui = await mount($)
    await ui.press({ key: 'answer-undo:Own a' })
    await ui.unmount()
    ui = await mount($)
    await ui.press({ key: 'answer-send' })
    await ui.unmount()
    ui = await mount($)
    expect(await texts(ui)).toContain(ANSWER_WORDS.notCopied)
    expect((await ui.find({ key: 'answer-text' }))?.props.value).toContain('Answer a')
    await ui.unmount()
  })

  test(`${surface}: Enter sends the text of the field; a control character in it does not blank the pane`, async ($, on) => {
    const { requests } = world(on, snapshot(agent('Own', [given('a')])))
    let ui = await mount($)
    await ui.press({ key: 'answer-undo:Own a' })
    await ui.unmount()
    ui = await mount($)
    await type(ui, 'My\u0007 words')
    await ui.unmount()
    ui = await mount($)
    expect((await ui.find({ key: 'answer-text' }))?.props.value).toBe('My\uFFFD words')
    await ui.input({ key: 'answer-text', text: 'Stop now.' })
    expect(requests).toEqual([{ path: '/auto-undo', body: { sessionId: 'Own', answerId: 'a', text: 'Stop now.' }, token: INFO.token }])
    await ui.unmount()
  })

  test(`${surface}: a hidden character is drawn as a mark, and a bad snapshot draws no card`, async ($, on) => {
    world(on, snapshot(agent('Own', [given('a', { question: 'Which\u202e one?', answer: 'line 1\nline\u0007 2' }), { id: 'b', at: 'x' }, null])))
    let ui = await mount($)
    const shown = await texts(ui)
    expect(shown).toContain('Which\uFFFD one?')
    expect(shown).toContain('line 1\nline\uFFFD 2')
    await ui.press({ key: 'answer-undo:Own a' })
    await ui.unmount()
    ui = await mount($)
    expect((await ui.find({ key: 'answer-text' }))?.props.value).toContain('line 1\nline\uFFFD 2')
    await ui.unmount()
  })

  test(`${surface}: a stopped card says Left for you, the word, the rule and its level; no answer, no Undo, no picker`, async ($, on) => {
    const { service, requests } = world(on, snapshot(agent('Own', [], { autoStops: [byWord('x')] }), agent('Other', [], { autoStops: [byWord('y')] })))
    const ui = await mount($)
    const shown = await texts(ui)
    for (const text of ['Left for you · Name Own', 'Question x?', 'Stopped by the word "overwrite".', 'Your rule: next-stage · Sensitivity: Strict']) expect(shown).toContain(text)
    expect(shown.join('\n')).not.toContain(ANSWER_WORDS.title)
    expect(shown).not.toContain('')
    expect(await buttons(ui)).toEqual(['answer-close:Own x'])
    expect(await ui.findAll({ type: 'Select' })).toHaveLength(0)
    service.next = snapshot(agent('Own', [], { autoStops: [byWord('x', { closed: true })] }))
    await ui.press({ key: 'answer-close:Own x' })
    expect(requests).toEqual([{ path: '/auto-close', body: { sessionId: 'Own', answerId: 'x' }, token: INFO.token }])
    await ui.unmount()
  })

  test(`${surface}: an answered card shows the level, and why it did not change`, async ($, on) => {
    world(on, snapshot(agent('Own', [given('a', { sensitivity: 'balanced', levelRefused: 'untrusted' })])))
    const ui = await mount($)
    const shown = await texts(ui)
    expect(shown).toContain('Sensitivity: Balanced')
    expect(shown).toContain('The level did not change: the rule file is not trusted.')
    await ui.unmount()
  })

  test(`${surface}: a card says that its rule is not in use`, async ($, on) => {
    world(on, snapshot(agent('Own', [given('a', { sensitivity: 'balanced', levelRefused: 'inactive' })])))
    const ui = await mount($)
    expect(await texts(ui)).toContain('The level did not change: this rule is off, or another rule with its id is in use.')
    await ui.unmount()
  })

  test(`${surface}: an answer with no level shows none`, async ($, on) => {
    world(on, snapshot(agent('Own', [given('a')])))
    const ui = await mount($)
    expect((await texts(ui)).join('\n')).not.toContain('Sensitivity')
    await ui.unmount()
  })

  test(`${surface}: the list names what was left for the owner and why, with hidden characters as marks`, async ($, on) => {
    const byAgent = { id: 'g', at: Date.now(), kind: 'chat', question: 'Question g?', stop: { by: 'agent', why: 'It deletes\u202e a table.' } }
    world(on, snapshot(agent('Own', [], { autoStops: [byAgent, byWord('x', { closed: true, stop: { by: 'word', word: 'overwrite', ruleId: 'next\u202e' } })] })), ['Own'])
    const ui = await mount($)
    const shown = await texts(ui)
    for (const text of ['Left for you: Question g?', 'It deletes\uFFFD a table.', 'Sensitivity does not change this.', 'Left for you: Question x?', 'Stopped by the word "overwrite".', 'Your rule: next\uFFFD · Sensitivity: Strict']) expect(shown).toContain(text)
    expect(await buttons(ui)).toEqual([])
    await ui.unmount()
  })
}
