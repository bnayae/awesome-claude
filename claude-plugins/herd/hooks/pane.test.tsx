import { expect, test } from 'claude-code/testing'

import { AGENT_STATE_GLYPH, AGENT_STATE_TONE, GLYPH, PALETTE, TASK_STATE_TONE } from './lib/herd-view.js'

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
    // Each state glyph takes its session state's tone from the dark palette.
    const glyphColour = async (glyph: string) => (await ui.findAll({ type: 'Text', text: glyph })).map((t) => t.props.color)
    expect(await glyphColour(AGENT_STATE_GLYPH['needs-you'])).toContain(PALETTE.dark[AGENT_STATE_TONE['needs-you']])
    expect(await glyphColour(AGENT_STATE_GLYPH.running)).toContain(PALETTE.dark[AGENT_STATE_TONE.running])
    // The badge: shipped and failed take their state tones.
    const fill = async (part: string) => (await ui.findAll({ type: 'Text', text: part })).map((t) => t.props.backgroundColor)
    expect(await fill(' 1 shipped ')).toEqual([PALETTE.dark[AGENT_STATE_TONE.shipped]])
    expect(await fill(' 2 ✕ ')).toEqual([PALETTE.dark[AGENT_STATE_TONE.failed]])
    await ui.unmount()
  })

  test(`${surface}: a waiting row shows its wait in whole minutes, never seconds`, async ($, on) => {
    on('state.get', stateFrom({
      connection: { status: 'ok' },
      snapshot: snapshot([agent('Fix login', { question: 'Allow Bash?', waitingSince: Date.now() - 65_000 })]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const waits = (await ui.findAll({ type: 'Text', text: /Waiting / })).map((t) => t.text ?? '')
    expect(waits.length).toBeGreaterThan(0)
    for (const w of waits) {
      expect(w).toMatch(/Waiting 1m · Allow Bash\?/)
      expect(w).not.toMatch(/\d+s\b/)
    }
  })

  test(`${surface}: the agent detail shows "Monitor: <page url>" for every session, "Task page: <url>" only when set`, async ($, on) => {
    const url = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17'
    const page = (id: string) => `http://localhost:4821/m/${id}?t=${'a'.repeat(64)}`
    const base = JSON.parse(snapshot([agent('Docs', { monitorUrl: url }), agent('Plain'), agent('Odd')])) as Record<string, unknown>
    on('state.get', stateFrom({
      ui: { shape: 'ui-1', value: { order: 'needs', expanded: ['Docs', 'Plain', 'Odd'] } },
      connection: { status: 'ok' },
      // "Odd" has a page for a different session: no link for it.
      snapshot: JSON.stringify({ ...base, pages: { Docs: page('Docs'), Plain: page('Plain'), Odd: page('x') } }),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const monitors = (await ui.findAll({ type: 'Text', text: /^Monitor: / })).map((t) => t.text).sort()
    expect(monitors).toEqual([`Monitor: ${page('Docs')}`, `Monitor: ${page('Plain')}`])
    expect((await ui.find({ type: 'Text', text: /^Task page: / }))?.text).toBe(`Task page: ${url}`)
    expect(await ui.findAll({ type: 'Text', text: /^Task page: / })).toHaveLength(1)
    await ui.unmount()
  })

  test(`${surface}: an expanded session shows the big-picture row and the KPI line, not health or steps`, async ($, on) => {
    const MIN = 60_000
    const now = Date.now()
    const tasks = [
      ...Array.from({ length: 5 }, (_, i) => ({ id: `d${String(i)}`, state: 'done', since: now - 30 * MIN, reviewRounds: 0, doneAt: now - 26 * MIN })),
      ...Array.from({ length: 5 }, (_, i) => ({ id: `p${String(i)}`, state: 'pending', since: now - 30 * MIN, reviewRounds: 0 })),
    ]
    const startedAt = (ago: number) => now - ago * MIN
    const withSummary = (id: string, ago: number) => agent(id, { startedAt: startedAt(ago), taskList: tasks, tokens: 4_100_000, commits: 12, timeline: { working: [], waiting: [] } })
    const idle = (text: string | undefined) => (text ?? '').split('  ')[1]?.length ?? 0
    on('state.get', stateFrom({
      ui: { shape: 'ui-1', value: { order: 'needs', expanded: ['Big', 'Old', 'Plain'] } },
      connection: { status: 'ok' },
      snapshot: snapshot([withSummary('Big', 5), withSummary('Old', 15), agent('Plain'), agent('Big-sub', { kind: 'subagent', sessionId: 'Big' })]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    // One ■ per task, coloured by state, as the band draws it: 5 done then 5 pending, for each of the two sessions.
    const cells = (await ui.findAll({ type: 'Text', text: GLYPH.cell })).map((t) => t.props.color)
    const one = [...Array<string>(5).fill(PALETTE.dark[TASK_STATE_TONE.done]), ...Array<string>(5).fill(PALETTE.dark[TASK_STATE_TONE.pending])]
    expect(cells).toEqual([...one, ...one])
    const tails = (await ui.findAll({ type: 'Text', text: /^ 5\/10  ▁+$/ })).map((t) => t.text)
    expect(tails.map(idle).sort((x, y) => x - y)).toEqual([6, 16])
    const kpis = (await ui.findAll({ type: 'Text', text: /^waited / })).map((t) => t.text)
    expect(kpis).toHaveLength(2)
    expect(kpis).toContain('waited 0m · 1 subagent · 4.1M tok · 12 commits · last done 26m ago')
    expect(await ui.find({ type: 'Text', text: /tool calls/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /^Steps/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /^Progress/ })).toBeFalsy()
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

  test(`${surface}: the grouping switch sets grouping, and a heading folds its repository`, async ($, on) => {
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
    await ui.press({ key: 'group:flat' })
    expect(writes['ui']).toMatchObject({ value: { grouping: 'flat' } })
    await ui.press({ key: 'group:repo' })
    await ui.press({ key: 'grp:api' })
    expect(writes['ui']).toMatchObject({ value: { collapsed: ['api'] } })
    await ui.unmount()
  })
}
