import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'herd',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, bodyColumns: 80, maxRows: 10, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

const URL_ = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17'
const PAGE = 'http://localhost:4821/m/me?t=' + 'a'.repeat(64)
const me = (agent: Record<string, unknown>) => ({ id: 'me', kind: 'session', sessionId: 'me', name: 'me', ...agent })
const snapshot = (agent: Record<string, unknown> | null, pages: Record<string, string> = {}, history: readonly Record<string, unknown>[] = []) => JSON.stringify({
  protocol: 3, pages, setup: null, days: {},
  state: { agents: agent === null ? {} : { me: me(agent) }, history, today: { day: '1970-01-01', shipped: 0, failed: 0, agentMs: 0 }, sources: {}, pids: {}, turnEnded: {}, kinds: {} },
})
function stateFrom(values: Record<string, unknown>) {
  return (_: unknown, e: { key: string }) => ({ value: { value: values[e.key], version: e.key in values ? 1 : 0 } })
}

// Every surface makes a link of it: Desktop and VS Code draw http://localhost as a link.
function expectPageLink(link: { props: { href?: unknown } } | undefined | null) {
  expect(link?.props.href).toBe(PAGE)
}

test('the 127.0.0.1 fallback page still gets a band link', async ($, on) => {
  const fallback = 'http://127.0.0.1:4821/m/me?t=' + 'a'.repeat(64)
  on('session.id', () => ({ value: 'me' }))
  on('state.get', stateFrom({ snapshot: snapshot({}, { me: fallback }) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Link' }))?.props.href).toBe(fallback)
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
  test(`${surface}: the band shows the monitor's progress and its link`, async ($, on) => {
    on('session.id', () => ({ value: 'me' }))
    on('state.get', stateFrom({ snapshot: snapshot({ monitorUrl: URL_, tasks: { done: 3, total: 5 } }, { me: PAGE }) }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: 'Task monitor' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: '3/5 tasks' })).toBeTruthy()
    expectPageLink(await ui.find({ type: 'Link' }))
    // Nothing waits, so no "waiting for you".
    expect(await ui.find({ type: 'Text', text: /waiting for you/ })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: no task page and no tasks: session monitor with the step`, async ($, on) => {
    on('session.id', () => ({ value: 'me' }))
    on('state.get', stateFrom({ snapshot: snapshot({ currentStep: 'Edit: a.ts' }, { me: PAGE }) }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: 'Session monitor' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'Edit: a.ts' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /tasks/ })).toBeFalsy()
    const link = await ui.find({ type: 'Link' })
    expectPageLink(link)
    expect(link?.props.label).toBe('Open monitor ↗')
    await ui.unmount()
  })

  test(`${surface}: an open question shows "waiting for you"`, async ($, on) => {
    on('session.id', () => ({ value: 'me' }))
    on('state.get', stateFrom({ snapshot: snapshot({ monitorUrl: URL_, question: 'Ship it?' }, { me: PAGE }) }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /waiting for you/ }))?.text).toBe('? waiting for you · Ship it?')
    await ui.unmount()
  })
}

test('the band stays after the turn ends: the newest history entry, no stale question', async ($, on) => {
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
  expectPageLink(await ui.find({ type: 'Link' }))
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
    expect(await ui.find({ type: 'Link' })).toBeFalsy()
    await ui.unmount()
  })
}
