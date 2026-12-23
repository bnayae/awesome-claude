import { expect, test } from 'claude-code/testing'

import { browserCommand } from './browser'
import { activityChartSvg, barSizeText, doneFoldLine, formatClock, kpiCells, modView, noTaskLine, parseAgent, PALETTE, ROW_WORDS, sessionActivity, sessionMarks, sessionSummary, TASK_STATE_TONE } from './lib/herd-view.js'
import { usesAppRibbon } from './pane'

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
const snapshot = (agents: ReturnType<typeof agent>[], failed = 0, pages: Record<string, string> = {}) => JSON.stringify({
  protocol: 4, setup: null, days: {}, pages,
  state: { agents: Object.fromEntries(agents.map((a) => [a.id, a])), history: [], today: { day: '1970-01-01', shipped: 1, failed, agentMs: 0 }, sources: {}, pids: {}, turnEnded: {}, kinds: {} },
})

// Unset keys read as `undefined` at version 0, so the pane falls back to its defaults.
function stateFrom(values: Record<string, unknown>) {
  return (_: unknown, e: { key: string }) => ({ value: { value: values[e.key], version: e.key in values ? 1 : 0 } })
}

const MIN = 60_000
/** A session that worked: one idle minute, then 6 calls in one minute and 1 in the next. */
const busy = (id: string, over: Record<string, unknown> = {}) => {
  const m0 = Math.floor(Date.now() / MIN) - 1
  const detail = [{ minute: m0, kinds: { editing: 6 }, agents: 0 }, { minute: m0 + 1, kinds: { editing: 1 }, agents: 0 }]
  return agent(id, { startedAt: (m0 - 1) * MIN, timeline: { working: [[m0, m0 + 1]], waiting: [], detail }, ...over })
}
/** One task done, one running. */
const twoTasks = {
  tasks: { done: 1, total: 2 },
  taskList: [{ id: '1', state: 'done', since: 1, reviewRounds: 0, doneAt: 2 }, { id: '2', state: 'running', since: 1, reviewRounds: 0 }],
}

/** The ui state with these rows open. */
const opened = (...ids: string[]) => ({ shape: 'ui-1', value: { order: 'needs', expanded: ids } })
/** A made-up local page, with a made-up token, as the service lists one. */
const page = (id: string) => `http://localhost:4821/m/${id}?t=${'f'.repeat(16)}`
const OKRUN = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }

test('usesAppRibbon: not the terminal, and only with Svg in the table', () => {
  expect(usesAppRibbon('desktop', { Box: 1, Svg: 1 })).toBe(true)
  expect(usesAppRibbon('terminal', { Box: 1, Svg: 1 })).toBe(false)
  expect(usesAppRibbon('kiosk', { Box: 1, Text: 1 })).toBe(false)
})

for (const surface of ['desktop', 'vscode'] as const) {
  test(`${surface}: the head line has the state icon and the mini chart as drawings`, async ($, on) => {
    const fixture = busy('Work', twoTasks)
    on('state.get', stateFrom({ connection: { status: 'ok' }, snapshot: snapshot([fixture]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const svgs = await ui.findAll({ type: 'Svg' })
    expect(svgs).toHaveLength(2)
    const icon = svgs[0]
    expect(icon?.props.alt).toBe('Running, 1 of 2 tasks done')
    expect(icon?.props.width).toBe(20)
    // The chart is the model's mini drawing of the session's activity, with its label as the alt text.
    const session = parseAgent(fixture)
    const now = Date.now()
    const chart = session === null ? undefined : sessionActivity(session, now)
    const drawing = session === null || chart === undefined ? null : activityChartSvg(chart, 'mini', sessionMarks(session, chart, now), now, PALETTE.dark)
    expect(drawing).not.toBeNull()
    expect(svgs[1]?.props.alt).toBe(drawing?.alt)
    expect(svgs[1]?.props.width).toBe(drawing?.width)
    await ui.unmount()
  })

  test(`${surface}: what the agent does now is not in the code font, and is not cut by the chart`, async ($, on) => {
    on('state.get', stateFrom({ connection: { status: 'ok' }, snapshot: snapshot([busy('Work')]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const now = await ui.find({ type: 'Text', text: 'Edit: a.ts' })
    expect(now).toBeTruthy()
    expect(now?.props.mono).toBeUndefined()
    await ui.unmount()
  })

  test(`${surface}: a session that waits shows the "needs you" pill`, async ($, on) => {
    on('state.get', stateFrom({
      connection: { status: 'ok' },
      snapshot: snapshot([
        agent('Fix login', { question: 'Allow Bash?', waitingSince: Date.now() }),
        agent('Docs'),
      ]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const pills = await ui.findAll({ type: 'Text', text: ROW_WORDS.needsYou })
    expect(pills.map((t) => t.props.color)).toEqual([PALETTE.dark.review])
    await ui.unmount()
  })

  test(`${surface}: a session with tasks shows "api · main · 50% done" and the state bar with 1/2`, async ($, on) => {
    on('state.get', stateFrom({ connection: { status: 'ok' }, snapshot: snapshot([agent('Work', twoTasks)]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'api · main · 50% done' })).toBeTruthy()
    const parts = (await ui.findAll({ type: 'Box' })).filter((b) => b.props.width === '50%')
    expect(parts.map((b) => b.props.backgroundColor)).toEqual([PALETTE.dark[TASK_STATE_TONE.done], PALETTE.dark[TASK_STATE_TONE.running]])
    // A thin level bar, as the engine draws one on a graphical surface.
    expect(parts.map((b) => b.props.height)).toEqual([0.3, 0.3])
    expect(await ui.find({ type: 'Text', text: '1/2' })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: a session with no tasks has no ring, no sub line and no state bar`, async ($, on) => {
    on('state.get', stateFrom({ connection: { status: 'ok' }, snapshot: snapshot([busy('Work')]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const icon = (await ui.findAll({ type: 'Svg' }))[0]
    expect(icon?.props.alt).toBe('Running')
    expect(icon?.props.source).not.toMatch(/stroke-dasharray/)
    expect(await ui.find({ type: 'Text', text: /% done/ })).toBeFalsy()
    expect((await ui.findAll({ type: 'Box' })).filter((b) => typeof b.props.width === 'string' && b.props.width.endsWith('%'))).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: a session with no activity draws no chart`, async ($, on) => {
    on('state.get', stateFrom({ connection: { status: 'ok' }, snapshot: snapshot([agent('Work')]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const svgs = await ui.findAll({ type: 'Svg' })
    expect(svgs).toHaveLength(1)
    expect(svgs[0]?.props.alt).toBe('Running')
    await ui.unmount()
  })

  test(`${surface}: the summary shows under the head line, two lines at most`, async ($, on) => {
    on('state.get', stateFrom({
      connection: { status: 'ok' },
      snapshot: snapshot([
        agent('Fix', { task: 'Fix the login bug\nand add a test' }),
        agent('Fix-sub', { kind: 'subagent', sessionId: 'Fix', task: 'Not a summary' }),
      ]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    // One Text: the surface wraps it, at most two lines, as the sidebar clamps it. The kit leaves out `wrap: 'wrap'`, the default.
    const rows = await ui.findAll({ type: 'Text', text: /Fix the login bug/ })
    expect(rows.map((t) => [t.text, t.props.wrap ?? 'wrap', t.props.maxLines, t.props.dimColor])).toEqual([['Fix the login bug\nand add a test', 'wrap', 2, true]])
    expect(await ui.find({ type: 'Text', text: 'Not a summary' })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: a quiet row shows its step and the chart, not its quiet age`, async ($, on) => {
    const now = Date.now()
    on('state.get', stateFrom({
      connection: { status: 'ok' },
      snapshot: snapshot([agent('Calm', {
        startedAt: now - 2 * 3_600_000, lastStepAt: now - 65_000, currentStep: 'Edit: a.ts',
        timeline: { working: [], waiting: [], detail: [{ minute: Math.floor((now - 65_000) / 60_000), kinds: { editing: 2 }, agents: 0 }] },
      })]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'Edit: a.ts' })).toBeTruthy()
    expect(await ui.findAll({ type: 'Svg' })).toHaveLength(2)
    expect(await ui.find({ type: 'Text', text: /Edit: a\.ts · / })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /\d+s\b/ })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: an expanded row draws no monitor or task page address`, async ($, on) => {
    on('state.get', stateFrom({
      ui: { shape: 'ui-1', value: { order: 'needs', expanded: ['Docs'] } },
      connection: { status: 'ok' },
      snapshot: snapshot([agent('Docs', { monitorUrl: 'https://claude.ai/artifact/example' })], 0, { Docs: 'http://localhost:4821/m/Docs' }),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Monitor: |Task page: |localhost|claude\.ai/ })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: the open card shows the chips`, async ($, on) => {
    on('state.get', stateFrom({ ui: opened('Work'), connection: { status: 'ok' }, snapshot: snapshot([agent('Work', { errors: 2, tokens: 182_400 })]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    for (const chip of ['⑂ main', '⚠ 2', '◔ 182,400']) expect(await ui.find({ type: 'Text', text: chip })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: in Flat the place chip names the repo, and tasks without a card body are a progress chip`, async ($, on) => {
    on('state.get', stateFrom({
      ui: { shape: 'ui-1', value: { order: 'needs', expanded: ['Work'], grouping: 'flat' } },
      connection: { status: 'ok' },
      snapshot: snapshot([agent('Work', { tasks: { done: 1, total: 4 } })]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.findAll({ type: 'Text', text: 'api' })).some((t) => t.props.bold === true)).toBe(true)
    expect(await ui.find({ type: 'Text', text: '⑂ main' })).toBeTruthy()
    // The surface draws a Progress as Box and Text: its label and its figure.
    expect(await ui.find({ type: 'Text', text: /Tasks: 1 of 4 done/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /1\/4/ })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: a card with only recent activity says "Nothing reported yet.", not a blank card`, async ($, on) => {
    on('state.get', stateFrom({ ui: opened('Docs'), connection: { status: 'ok' }, snapshot: snapshot([agent('Docs', { place: { kind: 'branch', name: '', path: '/r/api' }, activity: [0, 3] })]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: ROW_WORDS.nothing })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: the open card shows the full chart with its start, bar size and end`, async ($, on) => {
    const fixture = busy('Work')
    on('state.get', stateFrom({ ui: opened('Work'), connection: { status: 'ok' }, snapshot: snapshot([fixture]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const now = Date.now()
    const session = parseAgent(fixture)
    const chart = session === null ? undefined : sessionActivity(session, now)
    const full = session === null || chart === undefined ? null : activityChartSvg(chart, 'full', sessionMarks(session, chart, now), now, PALETTE.dark)
    expect(full).not.toBeNull()
    const svgs = await ui.findAll({ type: 'Svg' })
    expect(svgs).toHaveLength(3)
    expect(svgs[2]?.props.alt).toBe(full?.alt)
    expect(svgs[2]?.props.width).toBe(full?.width)
    expect(await ui.find({ type: 'Text', text: formatClock(chart?.fromMs ?? 0, now) })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: barSizeText(chart?.barMinutes ?? 0) })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'now' })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: the open card shows the four KPI cells`, async ($, on) => {
    const fixture = busy('Work', twoTasks)
    on('state.get', stateFrom({ ui: opened('Work'), connection: { status: 'ok' }, snapshot: snapshot([fixture]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const now = Date.now()
    const session = parseAgent(fixture)
    const summary = session === null ? null : sessionSummary(session, [], now)
    const cells = summary === null ? [] : kpiCells(summary.kpis, now)
    expect(cells.map(([label]) => label)).toEqual(['Waited on you', 'Tokens · cost', 'Commits', 'Last done'])
    for (const [label, value] of cells) {
      expect(await ui.find({ type: 'Text', text: label })).toBeTruthy()
      expect(await ui.find({ type: 'Text', text: value })).toBeTruthy()
    }
    await ui.unmount()
  })

  test(`${surface}: Monitor ↗ opens the session's page and draws no address`, async ($, on) => {
    const runs: (readonly string[])[] = []
    on('process.run', (_, e) => {
      if (e.argv[0] === 'uname') return { value: { ...OKRUN, stdout: 'Darwin\n' } }
      runs.push(e.argv)
      return { value: OKRUN }
    })
    on('state.get', stateFrom({ ui: opened('Docs'), connection: { status: 'ok' }, snapshot: snapshot([agent('Docs')], 0, { Docs: page('Docs') }) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: ROW_WORDS.monitor })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /t=|localhost/ })).toBeFalsy()
    expect(await ui.find({ type: 'Link' })).toBeFalsy()
    await ui.press({ key: 'monitor:Docs' })
    expect(runs).toEqual([browserCommand('darwin', page('Docs'))])
    await ui.unmount()
  })

  test(`${surface}: no Monitor ↗ without a page`, async ($, on) => {
    on('state.get', stateFrom({ ui: opened('Docs'), connection: { status: 'ok' }, snapshot: snapshot([agent('Docs')]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: ROW_WORDS.monitor })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: the task page is a link to claude.ai`, async ($, on) => {
    const monitorUrl = 'https://claude.ai/artifact/example'
    on('state.get', stateFrom({
      ui: opened('Docs', 'Plain', 'Odd'),
      connection: { status: 'ok' },
      snapshot: snapshot([agent('Docs', { monitorUrl }), agent('Plain'), agent('Odd', { monitorUrl: 'https://example.com/artifact/x' })]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const links = await ui.findAll({ type: 'Link' })
    expect(links.map((l) => l.props)).toEqual([{ href: monitorUrl, label: ROW_WORDS.taskPage }])
    await ui.unmount()
  })

  test(`${surface}: subagent rows show their icon and avatar`, async ($, on) => {
    const text = snapshot([agent('Fix'), agent('Fix-a', { kind: 'subagent', sessionId: 'Fix', agentType: 'Explore' }), agent('Fix-b', { kind: 'subagent', sessionId: 'Fix' })])
    on('state.get', stateFrom({ ui: opened('Fix'), connection: { status: 'ok' }, snapshot: text }))
    const ui = await $.ui.mount({ ...PANE, surface })
    // The session's icon, then one icon for each subagent row: no chart without activity.
    const svgs = await ui.findAll({ type: 'Svg' })
    expect(svgs.map((s) => s.props.width)).toEqual([20, 20, 20])
    for (const name of ['Fix-a', 'Fix-b']) expect(await ui.find({ type: 'Text', text: name })).toBeTruthy()
    // Each subagent row carries its avatar, the agent type's emoji, as the model gives it.
    const view = modView(JSON.parse(text), { order: 'needs', expanded: ['Fix'] }, Date.now())
    const avatars = 'error' in view ? [] : (view.ribbons[0]?.subagents ?? []).map((sub) => sub.avatar)
    expect(avatars).toHaveLength(2)
    for (const avatar of avatars) {
      expect(avatar.kind).toBe('emoji')
      if (avatar.kind === 'emoji') expect(await ui.find({ type: 'Text', text: avatar.emoji })).toBeTruthy()
    }
    await ui.unmount()
  })

  test(`${surface}: an open card with nothing says "Nothing reported yet."`, async ($, on) => {
    on('state.get', stateFrom({ ui: opened('Docs'), connection: { status: 'ok' }, snapshot: snapshot([agent('Docs', { place: { kind: 'branch', name: '', path: '/r/api' } })]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: ROW_WORDS.nothing })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: a session with no tasks still shows the chart and the KPI cells, and no task list`, async ($, on) => {
    on('state.get', stateFrom({ ui: opened('Work'), connection: { status: 'ok' }, snapshot: snapshot([busy('Work')]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.findAll({ type: 'Svg' })).toHaveLength(3)
    for (const label of ['Waited on you', 'Tokens · cost', 'Commits', 'Last done']) expect(await ui.find({ type: 'Text', text: label })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: ROW_WORDS.nothing })).toBeFalsy()
    for (const line of [doneFoldLine(0, false), doneFoldLine(0, true), noTaskLine(0)]) expect(await ui.find({ type: 'Text', text: line })).toBeFalsy()
    await ui.unmount()
  })
}
