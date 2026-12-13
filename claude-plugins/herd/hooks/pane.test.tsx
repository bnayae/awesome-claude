import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'herd',
  component: 'Pane',
  requestId: 'herd',
  props: { title: 'Agents', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const agent = (id: string, over: Record<string, unknown> = {}) => ({
  id, kind: 'session', sessionId: id, name: id, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
  startedAt: 0, lastStepAt: Date.now(), toolCalls: 2, errors: 0, recentSteps: ['Read: a.ts', 'Edit: a.ts'], activity: [], currentStep: 'Edit: a.ts', ...over,
})
const snapshot = (agents: ReturnType<typeof agent>[], failed = 0) => JSON.stringify({
  protocol: 3, setup: null, days: {},
  state: { agents: Object.fromEntries(agents.map((a) => [a.id, a])), history: [], today: { day: '1970-01-01', shipped: 1, failed, agentMs: 0 }, sources: {}, pids: {}, turnEnded: {}, kinds: {} },
})

// Unset keys read as `undefined` at version 0, so the pane falls back to its defaults.
function stateFrom(values: Record<string, unknown>) {
  return (_: unknown, e: { key: string }) => ({ value: { value: values[e.key], version: e.key in values ? 1 : 0 } })
}

for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
  test(`${surface}: the strip shows the waiting agent and the badge line`, async ($, on) => {
    on('state.get', stateFrom({
      connection: { status: 'ok' },
      snapshot: snapshot([agent('Fix login', { question: 'Allow Bash: rm -rf dist?', waitingSince: Date.now() }), agent('Docs')], 2),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Allow Bash: rm -rf dist\?/ }))?.text).toMatch(/Fix login · api/)
    // The footer is the tab's badge: one coloured segment per figure.
    for (const part of [' agents ', ' 2 running ', ' 1 shipped ', ' 2 ✕ ']) expect(await ui.find({ type: 'Text', text: part })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: the agent detail shows "Monitor: <url>" when the agent has a monitor link`, async ($, on) => {
    const url = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17'
    on('state.get', stateFrom({
      ui: { shape: 'ui-1', value: { order: 'needs', expanded: ['Docs', 'Plain'] } },
      connection: { status: 'ok' },
      snapshot: snapshot([agent('Docs', { monitorUrl: url }), agent('Plain')]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Monitor: / }))?.text).toBe(`Monitor: ${url}`)
    expect(await ui.findAll({ type: 'Text', text: /^Monitor: / })).toHaveLength(1)
    await ui.unmount()
  })

  test(`${surface}: not connected shows the reason`, async ($, on) => {
    on('state.get', stateFrom({ connection: { status: 'down', reason: 'no service answers' } }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /not connected/ }))?.text).toBe('Herd service not connected: no service answers')
    await ui.unmount()
  })

  test(`${surface}: the order button cycles and pressing a ribbon expands it`, async ($, on) => {
    const writes: Record<string, unknown> = {}
    const store: Record<string, { value: unknown; version: number }> = {
      // `ui` is a Shaped value: stored with its shape tag.
      ui: { value: { shape: 'ui-1', value: { order: 'needs', expanded: [] } }, version: 1 },
      connection: { value: { status: 'ok' }, version: 1 },
      snapshot: { value: snapshot([agent('Docs')]), version: 1 },
    }
    on('state.get', (_, e) => ({ value: store[e.key] ?? { value: undefined, version: 0 } }))
    on('state.set', (_, e) => {
      const version = (store[e.key]?.version ?? 0) + 1
      store[e.key] = { value: e.value, version }
      writes[e.key] = e.value
      return { value: { isSet: true, version } }
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'order' })
    expect(writes['ui']).toMatchObject({ value: { order: 'near' } })
    await ui.press({ key: 'rib:Docs' })
    expect(writes['ui']).toMatchObject({ value: { expanded: ['Docs'] } })
    await ui.unmount()
  })

  test(`${surface}: ribbons sit under a heading per repository, with its letter badge and counts`, async ($, on) => {
    on('state.get', stateFrom({
      connection: { status: 'ok' },
      snapshot: snapshot([agent('Docs'), agent('Site', { repo: { name: 'web', root: '/r/web' }, place: { kind: 'branch', name: 'main', path: '/r/web' } })]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: ' api ' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: ' web ' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: ' W ' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'Edit: a.ts' })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: the switches set mode and grouping, and a heading folds its repository`, async ($, on) => {
    const writes: Record<string, unknown> = {}
    const store: Record<string, { value: unknown; version: number }> = {
      ui: { value: { shape: 'ui-1', value: { order: 'needs', expanded: [] } }, version: 1 },
      connection: { value: { status: 'ok' }, version: 1 },
      snapshot: { value: snapshot([agent('Docs')]), version: 1 },
    }
    on('state.get', (_, e) => ({ value: store[e.key] ?? { value: undefined, version: 0 } }))
    on('state.set', (_, e) => {
      const version = (store[e.key]?.version ?? 0) + 1
      store[e.key] = { value: e.value, version }
      writes[e.key] = e.value
      return { value: { isSet: true, version } }
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'mode:agents' })
    expect(writes['ui']).toMatchObject({ value: { mode: 'agents' } })
    await ui.press({ key: 'group:flat' })
    expect(writes['ui']).toMatchObject({ value: { mode: 'agents', grouping: 'flat' } })
    await ui.press({ key: 'group:repo' })
    await ui.press({ key: 'grp:api' })
    expect(writes['ui']).toMatchObject({ value: { collapsed: ['api'] } })
    await ui.unmount()
  })
}
