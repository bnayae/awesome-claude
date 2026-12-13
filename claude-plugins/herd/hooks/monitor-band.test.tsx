import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'herd',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, bodyColumns: 80, maxRows: 10, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

const URL_ = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17'
const snapshot = (agent: Record<string, unknown> | null) => JSON.stringify({
  protocol: 3, setup: null, days: {},
  state: { agents: agent === null ? {} : { me: { id: 'me', kind: 'session', sessionId: 'me', name: 'me', ...agent } }, history: [], today: { day: '1970-01-01', shipped: 0, failed: 0, agentMs: 0 }, sources: {}, pids: {}, turnEnded: {}, kinds: {} },
})
function stateFrom(values: Record<string, unknown>) {
  return (_: unknown, e: { key: string }) => ({ value: { value: values[e.key], version: e.key in values ? 1 : 0 } })
}

for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
  test(`${surface}: the band shows the monitor's progress and its link`, async ($, on) => {
    on('session.id', () => ({ value: 'me' }))
    on('state.get', stateFrom({ snapshot: snapshot({ monitorUrl: URL_, tasks: { done: 3, total: 5 } }) }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: 'Task monitor' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: '3/5 tasks' })).toBeTruthy()
    expect((await ui.find({ type: 'Link' }))?.props.href).toBe(URL_)
    // Nothing waits, so no "waiting for you".
    expect(await ui.find({ type: 'Text', text: /waiting for you/ })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: an open question shows "waiting for you"`, async ($, on) => {
    on('session.id', () => ({ value: 'me' }))
    on('state.get', stateFrom({ snapshot: snapshot({ monitorUrl: URL_, question: 'Ship it?' }) }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /waiting for you/ }))?.text).toBe('? waiting for you · Ship it?')
    await ui.unmount()
  })
}

for (const [label, agent] of [['no agent', null], ['no page', {}], ['http', { monitorUrl: 'http://claude.ai/x' }], ['script', { monitorUrl: 'javascript:alert(1)' }]] as const) {
  test(`no row: ${label}`, async ($, on) => {
    on('session.id', () => ({ value: 'me' }))
    on('state.get', stateFrom({ snapshot: snapshot(agent) }))
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: 'Task monitor' })).toBeFalsy()
    await ui.unmount()
  })
}
