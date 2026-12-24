import { expect, mock, test } from 'claude-code/testing'

import { browserCommand, openFailureText, webHref } from './browser'
import { AGENT_STATE_GLYPH, AGENT_STATE_TONE, GLYPH, PALETTE, TASK_STATE_TONE, TASK_STATES, type TaskState } from './lib/herd-view.js'

/** Any text that holds the wait hand, and the marker line: spaces and hands only. */
const HAND = new RegExp(GLYPH.waitMark, 'u')
const HAND_LINE = new RegExp(`^[ ${GLYPH.waitMark}]*${GLYPH.waitMark}[ ${GLYPH.waitMark}]*$`, 'u')
/** The columns the hands sit at, counting each space or hand as one cell. */
const columnsOf = (line: string) => [...line].flatMap((ch, i) => (ch === GLYPH.waitMark ? [i] : []))
/** Outside the terminal each cell is a `cell-<i>` column: the indexes of the columns that hold a hand. */
type Found = { readonly key: string | undefined; readonly text: string }
const handColumns = async (ui: { findAll: (q: { type: string }) => Promise<Found[]> }): Promise<number[]> =>
  (await ui.findAll({ type: 'Box' })).filter((c) => c.key?.startsWith('cell-') === true).flatMap((c, i) => (HAND.test(c.text) ? [i] : []))
import { bandCells, bandText, monitorOf } from './monitor-band'
import { proof } from './hmac'
import { TASKS_MJS_SNAPSHOTS } from './tasks-mjs-snapshots.fixture'

const BAND = {
  plugin: 'herd',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, bodyColumns: 80, maxRows: 10, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

const URL_ = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17'
const PAGE = 'http://localhost:4821/m/me?t=' + 'a'.repeat(64)
const me = (agent: Record<string, unknown>) => ({ id: 'me', kind: 'session', sessionId: 'me', name: 'me', ...agent })
const snapshot = (agent: Record<string, unknown> | null, pages: Record<string, string> = {}, history: readonly Record<string, unknown>[] = []) => JSON.stringify({
  protocol: 4, pages, setup: null, days: {},
  state: { agents: agent === null ? {} : { me: me(agent) }, history, today: { day: '1970-01-01', shipped: 0, failed: 0, agentMs: 0 }, sources: {}, pids: {}, turnEnded: {}, kinds: {} },
})
function stateFrom(values: Record<string, unknown>) {
  return (_: unknown, e: { key: string }) => ({ value: { value: values[e.key], version: e.key in values ? 1 : 0 } })
}

/** The service file of the recorded service (its token and key are the test's own). */
const SERVICE = { port: 4711, token: 't0k', answerKey: 'k3y', pid: 99 }
const OKRUN = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
type Mounted = {
  findAll(q: { type: string; text?: string | RegExp }): Promise<readonly { text: string; props: { color?: unknown } }[]>
  find(q: { type: string; key?: string }): Promise<unknown>; press(q: { key: string }): Promise<unknown> }
type OnFn = (name: 'process.run', handler: (_: unknown, e: { argv: readonly string[] }) => { value: typeof OKRUN }) => void

const UNAME = { ...OKRUN, stdout: 'Darwin\n' }

/** Records every command the band runs, except the `uname` that finds the platform. Register before mounting. */
function recordRuns(on: OnFn): (readonly string[])[] {
  const runs: (readonly string[])[] = []
  on('process.run', (_, e) => {
    if (e.argv[0] === 'uname') return { value: UNAME }
    runs.push(e.argv)
    return { value: OKRUN }
  })
  return runs
}

/** The terminal has no theme signal: the band uses the dark palette. */
const tone = (state: TaskState) => PALETTE.dark[TASK_STATE_TONE[state]]
const colorsOf = async (ui: Mounted, glyph: string) => (await ui.findAll({ type: 'Text', text: glyph })).map((t) => t.props.color)

/** The band's button opens `url` in the system browser, not as an in-panel link. */
async function expectOpens(ui: Mounted, runs: (readonly string[])[], url: string) {
  expect(await ui.find({ type: 'Link' })).toBeFalsy()
  await ui.press({ key: 'open-monitor' })
  expect(runs).toEqual([browserCommand('darwin', url)])
}

test('the 127.0.0.1 fallback page still gets a band button', async ($, on) => {
  const fallback = 'http://127.0.0.1:4821/m/me?t=' + 'a'.repeat(64)
  const runs = recordRuns(on)
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: snapshot({}, { me: fallback }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await expectOpens(ui, runs, fallback)
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
  test(`${surface}: the band shows the monitor's progress and its link`, async ($, on) => {
    const runs = recordRuns(on)
    on('session.id', () => ({ value: 'me' }))
    on('state.get', stateFrom({ snapshot: snapshot({ monitorUrl: URL_, tasks: { done: 3, total: 5 } }, { me: PAGE }) }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: 'Task monitor' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: '3/5 tasks' })).toBeTruthy()
    await expectOpens(ui, runs, PAGE)
    // Nothing waits, so no "waiting for you".
    expect(await ui.find({ type: 'Text', text: /waiting for you/ })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: no task page and no tasks: session monitor with the step`, async ($, on) => {
    const runs = recordRuns(on)
    on('session.id', () => ({ value: 'me' }))
    on('state.get', stateFrom({ snapshot: snapshot({ currentStep: 'Edit: a.ts' }, { me: PAGE }) }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: 'Session monitor' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'Edit: a.ts' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /tasks/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: 'Open monitor ↗' })).toBeTruthy()
    await expectOpens(ui, runs, PAGE)
    await ui.unmount()
  })

  test(`${surface}: an open question shows "waiting for you"`, async ($, on) => {
    on('session.id', () => ({ value: 'me' }))
    on('state.get', stateFrom({ snapshot: snapshot({ monitorUrl: URL_, question: 'Ship it?' }, { me: PAGE }) }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /waiting for you/ }))?.text).toBe(`${AGENT_STATE_GLYPH['needs-you']} waiting for you · Ship it?`)
    await ui.unmount()
  })
}

test('the band stays after the turn ends: the newest history entry, no stale question', async ($, on) => {
  const runs = recordRuns(on)
  on('session.id', () => ({ value: 'me' }))
  const history = [
    me({ recentSteps: ['Read: a.ts', 'Edit: b.ts'], question: 'Ship it?', endedAt: 2 }),
    { id: 'other', kind: 'session', sessionId: 'other', name: 'other', currentStep: 'Bash: ls' },
    me({ currentStep: 'Old step', endedAt: 1 }),
  ]
  on('state.get', stateFrom({ snapshot: snapshot(null, { me: PAGE }, history) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'Session monitor' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: 'Edit: b.ts' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /waiting for you/ })).toBeFalsy()
  await expectOpens(ui, runs, PAGE)
  await ui.unmount()
})

const OTHER = 'http://localhost:4821/m/other?t=' + 'a'.repeat(64)
const NO_ROW = [
  ['no agent', null, {}],
  ['no page entry', {}, {}],
  ['page of another session', {}, { other: OTHER }],
  ['page entry holding another session path', {}, { me: OTHER }],
  ['remote host', {}, { me: 'http://example.com/m/me?t=x' }],
  ['other loopback host', {}, { me: 'http://[::1]:4821/m/me?t=x' }],
  ['evil host', {}, { me: 'http://evil.test:4821/m/me?t=x' }],
  ['credentials', {}, { me: 'http://user:pw@localhost:4821/m/me?t=x' }],
  ['https page', {}, { me: 'https://localhost:4821/m/me?t=x' }],
  ['script page', {}, { me: 'javascript:alert(1)' }],
  ['not a url', {}, { me: 'nope' }],
] as const
for (const [label, agent, pages] of NO_ROW) {
  test(`no row: ${label}`, async ($, on) => {
    on('session.id', () => ({ value: 'me' }))
    on('state.get', stateFrom({ snapshot: snapshot(agent, pages) }))
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /monitor$/ })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'open-monitor' })).toBeFalsy()
    await ui.unmount()
  })
}

const row = (state: string, i: number) => ({ id: String(i), state, since: 1, reviewRounds: 0 })
const SIX: readonly TaskState[] = ['done', 'done', 'running', 'blocked', 'failed', 'pending']

test('browserCommand: the opener of each platform', () => {
  expect(browserCommand('darwin', 'http://x')).toEqual(['open', 'http://x'])
  expect(browserCommand('win32', 'http://x')).toEqual(['rundll32', 'url.dll,FileProtocolHandler', 'http://x'])
  expect(browserCommand('linux', 'http://x')).toEqual(['xdg-open', 'http://x'])
})

test('band renders a button that runs the opener with the page URL', async ($, on) => {
  const runs: (readonly string[])[] = []
  const limits: (number | undefined)[] = []
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: snapshot({ tasks: { done: 1, total: 2 } }, { me: PAGE }) }))
  on('process.run', (_, e) => {
    if (e.argv[0] === 'uname') return { value: UNAME }
    runs.push(e.argv)
    limits.push(e.init?.timeoutMs)
    return { value: OKRUN }
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  await expectOpens(ui, runs, PAGE)
  expect(limits).toEqual([3_000])
  await ui.unmount()
})

test('the opener failing shows a toast with the reason', async ($, on) => {
  const toasts: string[] = []
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: snapshot({}, { me: PAGE }) }))
  on('process.run', (_, e) => ({ value: e.argv[0] === 'uname' ? UNAME : { ...OKRUN, exitCode: 1, stderr: 'no browser\n' } }))
  on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  await ui.press({ key: 'open-monitor' })
  expect(toasts).toEqual(['Could not open the browser: no browser'])
  await ui.unmount()
})

const cell = (state: TaskState, waiting = false) => ({ state, waiting })

test('bandCells: one cell per task, each in its own state; nothing waits without an open question or ask', () => {
  expect(bandCells(SIX.map((state) => ({ state })), false)).toEqual(SIX.map((state) => cell(state)))
  expect(bandCells([{ state: 'review' }, { state: 'fixing' }, { state: 'skipped' }], false)).toEqual([cell('review'), cell('fixing'), cell('skipped')])
})

test('bandCells: an open question or ask makes only a blocked task wait; running, review and fixing do not; the cell keeps its state', () => {
  const states: TaskState[] = ['done', 'running', 'review', 'fixing', 'blocked', 'failed', 'pending', 'skipped']
  expect(bandCells(states.map((state) => ({ state })), true)).toEqual([
    cell('done'), cell('running'), cell('review'), cell('fixing'), cell('blocked', true), cell('failed'), cell('pending'), cell('skipped'),
  ])
})

test('bandCells: 20 tasks fold to 10 cells, worst state wins', () => {
  const tasks: { state: TaskState }[] = Array.from({ length: 20 }, () => ({ state: 'done' }))
  tasks[0] = { state: 'pending' }
  tasks[2] = { state: 'running' }
  tasks[5] = { state: 'failed' }
  tasks[6] = { state: 'blocked' }
  tasks[19] = { state: 'skipped' }
  const cells = bandCells(tasks, false)
  expect(cells).toHaveLength(10)
  expect(cells.map((c) => c.state)).toEqual(['done', 'running', 'failed', 'blocked', 'done', 'done', 'done', 'done', 'done', 'done'])
})

test('bandCells: a folded cell waits when any of its tasks waits', () => {
  expect(bandCells([{ state: 'blocked' }, { state: 'running' }], true, 1)).toEqual([cell('blocked', true)])
  expect(bandCells([{ state: 'failed' }, { state: 'blocked' }], true, 1)).toEqual([cell('blocked', true)])
  expect(bandCells([{ state: 'failed' }, { state: 'review' }], true, 1)).toEqual([cell('failed')])
})

test('bandCells: a folded cell of done and skipped is done', () => {
  expect(bandCells([{ state: 'skipped' }, { state: 'done' }], false, 1)).toEqual([cell('done')])
  expect(bandCells([{ state: 'skipped' }, { state: 'pending' }], false, 1)).toEqual([cell('skipped')])
})

for (const surface of ['terminal', 'vscode'] as const) {
  test(`${surface}: the band draws a colored cell per task and counts done and skipped`, async ($, on) => {
    on('session.id', () => ({ value: 'me' }))
    const states = TASK_STATES
    on('state.get', stateFrom({ snapshot: snapshot({ taskList: states.map(row), tasks: { done: 0, total: states.length } }, { me: PAGE }) }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: `2/${String(states.length)} tasks` })).toBeTruthy()
    // Each cell is its task state's tone, as on the page and the sidebar: review amber, fixing orange, blocked red.
    expect(await colorsOf(ui, '■')).toEqual(states.map(tone))
    expect(await ui.find({ type: 'Text', text: HAND })).toBeFalsy()
    await ui.unmount()
  })
}

test('without task states the band draws ten ■ cells: the done share in the done colour, the rest in the pending colour', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: snapshot({ tasks: { done: 5, total: 10 } }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  const parts = await ui.findAll({ type: 'Text', text: /^■+$/ })
  expect(parts.map((t) => [t.text, t.props.color])).toEqual([['■■■■■', tone('done')], ['■■■■■', tone('pending')]])
  await ui.unmount()
})

test('a blocked task with an open question: a red cell with the ✋ over it', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  const taskList = ['done', 'blocked', 'pending'].map(row)
  on('state.get', stateFrom({ snapshot: snapshot({ taskList, question: 'Ship it?' }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await ui.find({ type: 'Text', text: HAND })).toBeTruthy()
  expect(await colorsOf(ui, '■')).toEqual([tone('done'), tone('blocked'), tone('pending')])
  await ui.unmount()
})

test('a blocked task with no open question or ask: a red cell and no ✋', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: snapshot({ taskList: ['done', 'blocked'].map(row) }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await ui.findAll({ type: 'Text', text: HAND })).toHaveLength(0)
  expect(await colorsOf(ui, '■')).toEqual([tone('done'), tone('blocked')])
  await ui.unmount()
})

test('the band mark ◉ takes the session state tone: amber while it waits for you', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: snapshot({ taskList: ['running'].map(row), question: 'Ship it?' }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await colorsOf(ui, '◉')).toEqual([PALETTE.dark[AGENT_STATE_TONE['needs-you']]])
  await ui.unmount()
})

test('the done count is plain text, as the pane and the sidebar draw it', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: snapshot({ taskList: ['done', 'running'].map(row) }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  const count = await ui.findAll({ type: 'Text', text: '1/2 tasks' })
  expect(count.map((t) => [t.props.color, t.props.dimColor])).toEqual([[undefined, undefined]])
  await ui.unmount()
})

test('a task added mid-session (tasks.mjs) grows the real band: snapshots recorded from a real service, polled by the mod', async ($, on) => {
  // TASKS_MJS_SNAPSHOTS are the /snapshot bodies of a real Herd service after the plugin's own tasks.mjs reported one
  // task, then two (recorded by herd-service's server.test.ts, which fails when they go stale). Here the mod's own poll
  // loop fetches them and the band draws what it stored. Only the HTTP transport and the clock are simulated.
  const [one, two] = TASKS_MJS_SNAPSHOTS
  let body: string = one
  mock.env(on, { HOME: '/home/test' })
  const clock = mock.clock(on, { now: 1_000 })
  on('fs.read', () => ({ value: JSON.stringify(SERVICE) }))
  on('http.fetch', async (_, e) => {
    if (e.url.endsWith('/snapshot')) return { value: { status: 200, ok: true, headers: {}, text: body } }
    const challenge = e.init?.headers?.['x-herd-challenge'] ?? ''
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ protocol: 4, pid: SERVICE.pid, proof: await proof(SERVICE.answerKey, challenge) }) } }
  })
  on('process.run', () => ({ value: OKRUN }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }))
  on('ui.status', () => ({ value: undefined }))
  // Resolves the waiter once the poll stores a snapshot it has not stored before.
  let stored = ''
  let landed: () => void = () => undefined
  on('state.set', async (_, e, next) => {
    const result = await next(e)
    if (e.key === 'snapshot' && typeof e.value === 'string' && e.value !== stored) { stored = e.value; landed() }
    return result
  })
  const polled = (): Promise<void> => new Promise((resolve) => { landed = resolve })
  const render = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
    const seen = { one: Boolean(await ui.find({ type: 'Text', text: '0/1 tasks' })), two: Boolean(await ui.find({ type: 'Text', text: '0/2 tasks' })), cells: await colorsOf(ui, GLYPH.cell) }
    await ui.unmount()
    return seen
  }
  const first = polled()
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await clock.advance(1)
  await first
  expect(await render()).toEqual({ one: true, two: false, cells: [tone('running')] })
  body = two
  const second = polled()
  await clock.advance(10_000)
  await second
  expect(await render()).toEqual({ one: false, two: true, cells: [tone('running'), tone('pending')] })
})

test('an open question puts the ✋ over the blocked cell only, not over running, review or fixing', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  const taskList = ['running', 'review', 'fixing', 'blocked'].map(row)
  on('state.get', stateFrom({ snapshot: snapshot({ taskList, question: 'Ship it?' }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await handColumns(ui)).toEqual([3])
  await ui.unmount()
})

test('an open ask puts no ✋ over a running cell', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  const taskList = ['running'].map(row)
  on('state.get', stateFrom({ snapshot: snapshot({ taskList, ask: { id: 'a' } }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await ui.findAll({ type: 'Text', text: HAND })).toHaveLength(0)
  await ui.unmount()
})

test('an open ask puts the ✋ over a blocked cell', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  const taskList = ['running', 'blocked'].map(row)
  on('state.get', stateFrom({ snapshot: snapshot({ taskList, ask: { id: 'a' } }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await handColumns(ui)).toEqual([1])
  await ui.unmount()
})

test('a session with nothing open puts no ✋ over running, review, fixing or blocked cells', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  const taskList = ['running', 'review', 'fixing', 'blocked'].map(row)
  on('state.get', stateFrom({ snapshot: snapshot({ taskList }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await ui.findAll({ type: 'Text', text: HAND })).toHaveLength(0)
  await ui.unmount()
})

test('vscode: a small ✋ sits over every waiting cell, in the cell\'s own column', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  const taskList = ['done', 'blocked', 'pending', 'blocked'].map(row)
  on('state.get', stateFrom({ snapshot: snapshot({ taskList, question: 'Ship it?' }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  // Each hand is its own caption-size Text in the amber tone, stacked in its cell's column.
  const hands = (await ui.findAll({ type: 'Text', text: GLYPH.waitMark })).filter((t) => t.text === GLYPH.waitMark)
  expect(hands.map((t) => [t.props.size, t.props.color])).toEqual([['caption', PALETTE.dark.review], ['caption', PALETTE.dark.review]])
  expect(await handColumns(ui)).toEqual([1, 3])
  await ui.unmount()
})

test('terminal: one ✋ only, over the first waiting cell', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  const taskList = ['done', 'blocked', 'pending', 'blocked'].map(row)
  on('state.get', stateFrom({ snapshot: snapshot({ taskList, question: 'Ship it?' }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.findAll({ type: 'Text', text: GLYPH.waitMark })).filter((t) => t.text === GLYPH.waitMark)).toHaveLength(1)
  const line = (await ui.findAll({ type: 'Text', text: HAND_LINE })).filter((t) => t.props.size !== 'caption')
  expect(line.map((t) => t.text)).toEqual([` ${GLYPH.waitMark}`])
  expect(columnsOf(line[0]?.text ?? '')).toEqual([1])
  await ui.unmount()
})

test('the cells are monospace; the terminal marker line is too, so a space and a ■ are one column there', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: snapshot({ taskList: ['done', 'blocked'].map(row), question: 'Ship it?' }, { me: PAGE }) }))
  const term = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const line = (await term.findAll({ type: 'Text', text: HAND_LINE })).filter((t) => t.props.size !== 'caption')
  expect(line.map((t) => t.props.mono)).toEqual([true])
  await term.unmount()
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  const cells = await ui.findAll({ type: 'Text', text: GLYPH.cell })
  expect(cells.map((t) => t.props.mono)).toEqual([true, true])
  await ui.unmount()
})

test('a hand goes away once its task stops waiting; the last one takes the line with it', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  let states = ['blocked', 'pending', 'blocked']
  let question: string | undefined = 'Ship it?'
  on('state.get', (...args: Parameters<ReturnType<typeof stateFrom>>) => stateFrom({ snapshot: snapshot({ taskList: states.map(row), ...(question === undefined ? {} : { question }) }, { me: PAGE }) })(...args))
  const render = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
    const columns = await handColumns(ui)
    await ui.unmount()
    return columns
  }
  expect(await render()).toEqual([0, 2])
  states = ['done', 'pending', 'blocked']
  expect(await render()).toEqual([2])
  states = ['done', 'pending', 'done']
  expect(await render()).toEqual([])
  // The question closes: a blocked task stays red, its hand goes.
  states = ['blocked', 'pending']
  question = undefined
  expect(await render()).toEqual([])
})

test('nothing waits: the band has no marker line', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: snapshot({ taskList: ['done', 'running', 'pending'].map(row) }, { me: PAGE }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await ui.findAll({ type: 'Text', text: HAND })).toHaveLength(0)
  await ui.unmount()
})

test('win32: an address with & is one argument of rundll32, never a cmd line', () => {
  const url = 'http://localhost:4821/m/me?t=1&calc'
  expect(browserCommand('win32', url)).toEqual(['rundll32', 'url.dll,FileProtocolHandler', url])
})

for (const [label, value] of [['javascript:', 'javascript:alert(1)'], ['file:', 'file:///etc/passwd'], ['a leading dash', '-a http://x'], ['text that is no address', 'not a url']] as const) {
  test(`the opener refuses ${label}: openInBrowser toasts and runs nothing`, () => {
    expect(webHref(value)).toBeNull()
  })
}

const TOKEN = 'b'.repeat(16)
const HREF = `http://localhost:4821/m/me?t=${TOKEN}`
/** Holds no part of HREF: no scheme mark, no host, no token. */
const hidesHref = (text: string) => {
  expect(text.startsWith('Could not open the browser: ')).toBe(true)
  for (const part of ['://', 'localhost', TOKEN]) expect(text.includes(part)).toBe(false)
}

test('openFailureText without hideAddress: today\'s text, the address kept', () => {
  expect(openFailureText(`cannot open ${HREF}\n`, HREF, false)).toBe(`Could not open the browser: cannot open ${HREF}`)
})

test('openFailureText with hideAddress: a stderr that repeats the whole href shows none of it', () => {
  const text = openFailureText(`LSOpenURLsWithRole() failed for ${HREF} with error -10814.\n`, HREF, true)
  hidesHref(text)
  expect(text).toBe('Could not open the browser: LSOpenURLsWithRole() failed for the address with error -10814.')
})

test('openFailureText with hideAddress: a stderr that repeats the address without its scheme shows none of it', () => {
  hidesHref(openFailureText(`no handler for localhost:4821/m/me?t=${TOKEN}`, HREF, true))
  hidesHref(openFailureText(`bad token ${TOKEN}`, HREF, true))
})

test('openFailureText with hideAddress: a reason with no address is unchanged', () => {
  expect(openFailureText('  no browser\n', HREF, true)).toBe('Could not open the browser: no browser')
})

test('openFailureText: an empty stderr reads "the opener gave no reason"', () => {
  for (const hide of [false, true]) expect(openFailureText(' \n', HREF, hide)).toBe('Could not open the browser: the opener gave no reason')
})

test('webHref gives the canonical href of a web link', () => {
  expect(webHref('HTTP://LOCALHOST:4821/m/me?t=1&x=2')).toBe('http://localhost:4821/m/me?t=1&x=2')
  expect(webHref('https://claude.ai/artifact/x')).toBe('https://claude.ai/artifact/x')
})

for (const surface of ['desktop', 'vscode'] as const) {
  test(`${surface}: the ✋ sits in its own cell's column, not after spaces whose width differs from a ■ (15 tasks fold to 10 cells, the last blocked)`, async ($, on) => {
    on('session.id', () => ({ value: 'me' }))
    const taskList = [...Array.from({ length: 14 }, () => 'done'), 'blocked'].map(row)
    on('state.get', stateFrom({ snapshot: snapshot({ taskList, question: 'Merge or PR?' }, { me: PAGE }) }))
    const ui = await $.ui.mount({ ...BAND, surface })
    const cells = (await ui.findAll({ type: 'Box' })).filter((c) => c.key?.startsWith('cell-') === true)
    expect(cells.map((c) => c.key)).toEqual(Array.from({ length: 10 }, (_, i) => `cell-${String(i)}`))
    expect(cells.map((c) => HAND.test(c.text))).toEqual([...Array.from({ length: 9 }, () => false), true])
    for (const c of cells) expect(c.text).toContain(GLYPH.cell)
    // No space-padded marker line outside the terminal.
    expect(await ui.findAll({ type: 'Text', text: new RegExp(` +${GLYPH.waitMark}`, 'u') })).toHaveLength(0)
    await ui.unmount()
  })
}

/** A task of the band tests: id, "<group> · <title>" subject, state and the time it started. */
const task = (id: string, group: string, state: string, startedAt: number) => ({ id, subject: `${group} · title ${id}`, state, since: startedAt, startedAt, reviewRounds: 0 })
const sub = (id: string, extra: Record<string, unknown> = {}) => ({ id, kind: 'subagent', sessionId: 'me', name: id, ...extra })
const withAgents = (session: Record<string, unknown>, others: readonly Record<string, unknown>[]) => {
  const parsed: { state: { agents: Record<string, unknown> } } = JSON.parse(snapshot(session, { me: PAGE }))
  for (const o of others) parsed.state.agents[String(o['id'])] = o
  return JSON.stringify(parsed)
}
const M6 = [
  task('T1', 'M5', 'done', 1), task('T2', 'M6', 'done', 2), task('T3', 'M6', 'done', 3), task('T4', 'M6', 'skipped', 4),
  task('T5', 'M6', 'blocked', 5), task('T6', 'M6', 'running', 6), task('T7', 'M6', 'pending', 7), task('T8', 'M6', 'done', 8),
]

test('band line: milestone, working task, wait, working count', () => {
  const snap = withAgents({ taskList: M6, question: 'Which one?', shellJobs: [{ toolUseId: 'u', label: 'x', startedAt: 1, state: 'running' }, { toolUseId: 'v', label: 'y', startedAt: 1, state: 'done' }] }, [sub('a1'), sub('a2', { endedAt: 9 }), { ...sub('other'), sessionId: 'else' }])
  expect(bandText(monitorOf(snap, 'me', true)!)).toBe('M6 4/7 · T6 running · ⛔ T5 waits on you · 2 working')
})

test('an ended session (in history) with a still-running shell job counts 1 working', () => {
  const entry = me({ taskList: M6, endedAt: 9, shellJobs: [{ toolUseId: 'u', label: 'x', startedAt: 1, state: 'running' }, { toolUseId: 'v', label: 'y', startedAt: 1, state: 'done' }] })
  const snap = snapshot(null, { me: PAGE }, [entry])
  expect(bandText(monitorOf(snap, 'me', true)!)).toBe('M6 4/7 · T6 running · 1 working')
})

test('nothing running says so, and a blocked task with no open question does not wait', () => {
  const snap = withAgents({ taskList: [task('T1', 'M1', 'done', 1), task('T2', 'M1', 'blocked', 2)] }, [])
  expect(bandText(monitorOf(snap, 'me', true)!)).toBe('M1 1/2 · nothing running')
})

test('tasks without a group have no milestone', () => {
  const snap = withAgents({ taskList: [{ id: 'T1', subject: 'plain', state: 'review', since: 1, reviewRounds: 0 }] }, [])
  expect(bandText(monitorOf(snap, 'me', true)!)).toBe('T1 in review · nothing running')
})

test('the band draws the line', async ($, on) => {
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: withAgents({ taskList: M6, question: 'Which one?' }, [sub('a1')]) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await ui.find({ type: 'Text', text: 'M6 4/7 · T6 running · ⛔ T5 waits on you · 1 working' })).toBeTruthy()
  await ui.unmount()
})
