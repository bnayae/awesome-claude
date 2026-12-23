import { expect, test } from 'claude-code/testing'

import { browserCommand } from './browser'
import {
  activityChartSvg, AGENT_KIND_BADGE, AGENT_STATE_GLYPH, agentSpan, barSizeText, CHIP_GLYPH, doneFoldLine, formatClock, GLYPH, GUESSED_WORD, kpiCells, milestoneCount, modView, moreTasksLine,
  needsYouLine, noTaskLine, parseAgent, PALETTE, ROW_WORDS, sessionActivity, sessionMarks, sessionSummary, stateIconSvg, TASK_STATE_GLYPH, TASK_STATE_TONE,
} from './lib/herd-view.js'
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
/** A task row as the service sends it. */
const task = (id: string, state: string, over: Record<string, unknown> = {}) => ({ id, state, since: Date.now() - 5 * MIN - 1_000, reviewRounds: 0, ...over })
/** A session with this task list. */
const withTasks = (id: string, rows: ReturnType<typeof task>[], over: Record<string, unknown> = {}) => agent(id, { taskList: rows, tasks: { done: rows.filter((t) => t.state === 'done').length, total: rows.length }, ...over })
/** A state store that keeps what the pane writes, so a press draws again with the new ui. */
function store(values: Record<string, unknown>) {
  const kept: Record<string, { value: unknown; version: number }> = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: v, version: 1 }]))
  return {
    get: (_: unknown, e: { key: string }) => ({ value: kept[e.key] ?? { value: undefined, version: 0 } }),
    set: (_: unknown, e: { key: string; value: unknown }) => {
      const version = (kept[e.key]?.version ?? 0) + 1
      kept[e.key] = { value: e.value, version }
      return { value: { isSet: true, version } }
    },
    value: (key: string) => kept[key]?.value,
  }
}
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
    // The kit lists the tree parent first, so the node before a lone child is its box. The chart's box never
    // shrinks; the "now" text's box takes the room left and may shrink to nothing, so the text is cut, not the chart.
    const nodes = await ui.findAll({})
    const at = nodes.findIndex((n) => n.type === 'Text' && n.text === 'Edit: a.ts')
    expect(nodes[at - 1]?.type).toBe('Box')
    expect(nodes[at - 1]?.props).toMatchObject({ flexGrow: 1, flexShrink: 1, minWidth: 0 })
    const chartAt = nodes.flatMap((n, i) => (n.type === 'Svg' ? [i] : []))[1] ?? -1
    expect(chartAt).toBeGreaterThan(at)
    expect(nodes[chartAt - 1]?.type).toBe('Box')
    expect(nodes[chartAt - 1]?.props).toMatchObject({ flexShrink: 0 })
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
    // One in the needs-you strip, one on the waiting row; the row that does not wait has none.
    const pills = await ui.findAll({ type: 'Text', text: ROW_WORDS.needsYou })
    expect(pills.map((t) => t.props.color)).toEqual([PALETTE.dark.review, PALETTE.dark.review])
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
    // The number's form is the machine's locale, as the model writes it.
    for (const chip of ['⑂ main', '⚠ 2', `${CHIP_GLYPH.tokens} ${(182_400).toLocaleString()}`]) expect(await ui.find({ type: 'Text', text: chip })).toBeTruthy()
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

  test(`${surface}: the card's links row draws Monitor ↗ first, then the task page link`, async ($, on) => {
    on('state.get', stateFrom({ ui: opened('Docs'), connection: { status: 'ok' }, snapshot: snapshot([agent('Docs', { monitorUrl: 'https://claude.ai/artifact/example' })], 0, { Docs: page('Docs') }) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const nodes = await ui.findAll({})
    const monitor = nodes.findIndex((n) => n.type === 'Button' && n.key === 'monitor:Docs')
    const link = nodes.findIndex((n) => n.type === 'Link')
    expect(monitor).toBeGreaterThan(-1)
    expect(link).toBeGreaterThan(monitor)
    await ui.unmount()
  })

  test(`${surface}: a subagent row's name sits in a box that may shrink, so a long name leaves room for the step and the time`, async ($, on) => {
    const long = 'A subagent with a very long name that does not fit'
    on('state.get', stateFrom({ ui: opened('Fix'), connection: { status: 'ok' }, snapshot: snapshot([agent('Fix'), agent('Fix-a', { kind: 'subagent', sessionId: 'Fix', name: long })]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const nodes = await ui.findAll({})
    const at = nodes.findIndex((n) => n.type === 'Text' && n.text === long)
    expect(at).toBeGreaterThan(0)
    expect(nodes[at]?.props.wrap).toBe('truncate-end')
    expect(nodes[at - 1]?.type).toBe('Box')
    expect(nodes[at - 1]?.props).toMatchObject({ flexShrink: 1, minWidth: 0 })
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

  test(`${surface}: a task row shows its state glyph in its tone, its title and "running · 5m"`, async ($, on) => {
    on('state.get', stateFrom({ ui: opened('S'), connection: { status: 'ok' }, snapshot: snapshot([withTasks('S', [task('1', 'running', { subject: 'Write the parser' })])]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const glyphs = await ui.findAll({ type: 'Text', text: TASK_STATE_GLYPH.running })
    expect(glyphs.some((t) => t.props.color === PALETTE.dark[TASK_STATE_TONE.running])).toBe(true)
    expect(await ui.find({ type: 'Text', text: 'Write the parser' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'running · 5m' })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: a waiting task carries the wait mark`, async ($, on) => {
    const rows = [task('1', 'blocked', { subject: 'Ask' }), task('2', 'pending', { subject: 'Later' })]
    on('state.get', stateFrom({ ui: opened('S', 'T'), connection: { status: 'ok' }, snapshot: snapshot([withTasks('S', rows, { question: 'Go on?', waitingSince: Date.now() }), withTasks('T', rows)]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    // One on the waiting session's icon in the strip, one on its row's icon, one on its blocked task; the session
    // that does not wait has none.
    expect(await ui.findAll({ type: 'Text', text: GLYPH.waitMark })).toHaveLength(3)
    await ui.unmount()
  })

  test(`${surface}: an agent under its task shows the kind badge, its label, "guessed" and its span`, async ($, on) => {
    const startedAt = Date.now() - 2 * MIN
    const sub = agent('S-a', { kind: 'subagent', sessionId: 'S', name: 'Explore', startedAt, description: 'Look around', link: { taskId: '1', by: 'guess' } })
    on('state.get', stateFrom({ ui: opened('S'), connection: { status: 'ok' }, snapshot: snapshot([withTasks('S', [task('1', 'running', { subject: 'Parse' })]), sub]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const span = agentSpan({ id: 'S-a', kind: 'agent', label: 'Look around', state: 'running', guessed: true, startedAt }, Date.now())
    // The agent's row in order, by whole texts: a string `text` would also match a part (the footer's " agents "), and
    // the card's subagent row shows the same span.
    const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
    const at = texts.indexOf('Look around')
    expect(texts.slice(at - 2, at + 3)).toEqual([TASK_STATE_GLYPH.running, AGENT_KIND_BADGE.agent, 'Look around', GUESSED_WORD, span])
    expect(await ui.find({ type: 'Text', text: noTaskLine(1) })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: more than 20 open tasks end with "+ N more"`, async ($, on) => {
    const rows = Array.from({ length: 22 }, (_, i) => task(String(i + 1), 'pending', { subject: `Step ${String(i + 1)}` }))
    on('state.get', stateFrom({ ui: opened('S'), connection: { status: 'ok' }, snapshot: snapshot([withTasks('S', rows)]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: moreTasksLine(2) })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'Step 20' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'Step 21' })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: agents with no task show "N working with no task"`, async ($, on) => {
    const sub = agent('S-a', { kind: 'subagent', sessionId: 'S', name: 'Explore', description: 'Look around' })
    on('state.get', stateFrom({ ui: opened('S'), connection: { status: 'ok' }, snapshot: snapshot([withTasks('S', [task('1', 'pending')]), sub]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: noTaskLine(1) })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: the milestone header shows only with named milestones`, async ($, on) => {
    on('state.get', stateFrom({
      ui: opened('S', 'T'),
      connection: { status: 'ok' },
      snapshot: snapshot([withTasks('S', [task('1', 'done', { subject: 'Parser · Read' }), task('2', 'running', { subject: 'Parser · Write' })]), withTasks('T', [task('1', 'running'), task('2', 'pending')])]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    // `text` as a string matches a part of the text: the header is the one Text that is the name alone.
    expect(await ui.findAll({ type: 'Text', text: /^Parser$/ })).toHaveLength(1)
    expect(await ui.findAll({ type: 'Text', text: milestoneCount(1, 2) })).toHaveLength(1)
    expect(await ui.find({ type: 'Text', text: milestoneCount(0, 2) })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: done tasks fold into "✓ 2 done tasks"; a press shows them and "Hide done tasks"`, async ($, on) => {
    const rows = [task('1', 'done', { subject: 'Read' }), task('2', 'done', { subject: 'Write' }), task('3', 'running', { subject: 'Test' })]
    const kept = store({ ui: opened('S', 'T'), connection: { status: 'ok' }, snapshot: snapshot([withTasks('S', rows), withTasks('T', rows)]) })
    on('state.get', kept.get)
    on('state.set', kept.set)
    const closed = await $.ui.mount({ ...PANE, surface })
    expect(await closed.findAll({ type: 'Text', text: doneFoldLine(2, false) })).toHaveLength(2)
    expect(await closed.find({ type: 'Text', text: /^Read$/ })).toBeFalsy()
    await closed.press({ key: 'done:S' })
    expect(kept.value('ui')).toMatchObject({ value: { doneOpen: ['S'] } })
    await closed.unmount()
    // Drawn again from what the press stored: only S opens its fold, T keeps its own.
    const shown = await $.ui.mount({ ...PANE, surface })
    expect(await shown.findAll({ type: 'Text', text: doneFoldLine(2, true) })).toHaveLength(1)
    expect(await shown.findAll({ type: 'Text', text: doneFoldLine(2, false) })).toHaveLength(1)
    expect(await shown.findAll({ type: 'Text', text: /^Read$/ })).toHaveLength(1)
    expect(await shown.findAll({ type: 'Text', text: /^Write$/ })).toHaveLength(1)
    await shown.press({ key: 'done:S' })
    expect(kept.value('ui')).toMatchObject({ value: { doneOpen: [] } })
    await shown.unmount()
  })

  test(`${surface}: a stored ui with no doneOpen draws the fold closed`, async ($, on) => {
    on('state.get', stateFrom({
      // As an older mod stored it: no doneOpen.
      ui: { shape: 'ui-1', value: { order: 'needs', expanded: ['S'] } },
      connection: { status: 'ok' },
      snapshot: snapshot([withTasks('S', [task('1', 'done', { subject: 'Read' }), task('2', 'done', { subject: 'Write' })])]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: doneFoldLine(2, false) })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^Read$/ })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: a strip row reads "needs you", then "name · repo: question", and ends with Monitor ↗`, async ($, on) => {
    const ask = agent('Ask', { question: 'Allow Bash?', waitingSince: Date.now(), tasks: { done: 1, total: 2 } })
    on('state.get', stateFrom({ connection: { status: 'ok' }, snapshot: snapshot([ask, agent('Docs')], 0, { Ask: page('Ask') }) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    // The strip comes before the rows: its icon is the pane's first drawing, as the model draws the state.
    const icon = stateIconSvg('needs-you', { done: 1, total: 2 }, PALETTE.dark, false)
    expect((await ui.findAll({ type: 'Svg' }))[0]?.props).toMatchObject({ source: icon.source, alt: icon.alt })
    const line = needsYouLine({ name: 'Ask', repo: { name: 'api' }, question: 'Allow Bash?' })
    const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
    const at = texts.indexOf(line)
    expect(at).toBeGreaterThan(-1)
    expect(texts.slice(at - 3, at + 2)).toEqual([AGENT_STATE_GLYPH['needs-you'], GLYPH.waitMark, ROW_WORDS.needsYou, line, ROW_WORDS.monitor])
    // A long question stays readable: the line wraps, at most two lines, as the summary does. The kit leaves out the default `wrap`.
    const shown = await ui.find({ type: 'Text', text: line })
    expect(shown?.props.maxLines).toBe(2)
    expect(shown?.props.wrap).not.toBe('truncate-end')
    // The strip's words take the review tone, as the row's pill does.
    expect((await ui.findAll({ type: 'Text', text: ROW_WORDS.needsYou })).map((t) => t.props.color)).toEqual([PALETTE.dark.review, PALETTE.dark.review])
    await ui.unmount()
  })

  test(`${surface}: the strip's Monitor ↗ opens that session's page`, async ($, on) => {
    const runs: (readonly string[])[] = []
    on('process.run', (_, e) => {
      if (e.argv[0] === 'uname') return { value: { ...OKRUN, stdout: 'Darwin\n' } }
      runs.push(e.argv)
      return { value: OKRUN }
    })
    const waits = { question: 'Go on?', waitingSince: Date.now() }
    on('state.get', stateFrom({ connection: { status: 'ok' }, snapshot: snapshot([agent('Ask', waits), agent('Bare', waits)], 0, { Ask: page('Ask') }) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    // Only the session with a page has the button; the other waits with no Monitor ↗.
    expect((await ui.findAll({ type: 'Button' })).flatMap((b) => (b.key?.startsWith('strip-monitor:') === true ? [b.key] : []))).toEqual(['strip-monitor:Ask'])
    await ui.press({ key: 'strip-monitor:Ask' })
    expect(runs).toEqual([browserCommand('darwin', page('Ask'))])
    await ui.unmount()
  })

  test(`${surface}: a subagent's strip row ends with Monitor ↗, which opens its session's page`, async ($, on) => {
    const runs: (readonly string[])[] = []
    on('process.run', (_, e) => {
      if (e.argv[0] === 'uname') return { value: { ...OKRUN, stdout: 'Darwin\n' } }
      runs.push(e.argv)
      return { value: OKRUN }
    })
    const sub = agent('Fix-a', { kind: 'subagent', sessionId: 'Fix', name: 'Explore', question: 'Go on?', waitingSince: Date.now() })
    on('state.get', stateFrom({ connection: { status: 'ok' }, snapshot: snapshot([agent('Fix'), sub], 0, { Fix: page('Fix') }) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const line = needsYouLine({ name: 'Explore', repo: { name: 'api' }, question: 'Go on?' })
    const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
    expect(texts.slice(texts.indexOf(line), texts.indexOf(line) + 2)).toEqual([line, ROW_WORDS.monitor])
    await ui.press({ key: 'strip-monitor:Fix-a' })
    expect(runs).toEqual([browserCommand('darwin', page('Fix'))])
    await ui.unmount()
  })

  for (const [where, key, ui] of [['card', 'monitor:Ask', opened('Ask')], ['strip', 'strip-monitor:Ask', opened()]] as const) {
    test(`${surface}: a failed open from the ${where}'s Monitor ↗ toasts the reason without the address`, async ($, on) => {
      const href = page('Ask')
      const toasts: string[] = []
      on('process.run', (_, e) => ({ value: e.argv[0] === 'uname' ? { ...OKRUN, stdout: 'Darwin\n' } : { ...OKRUN, exitCode: 1, stderr: `LSOpenURLsWithRole() failed for ${href}\n` } }))
      on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
      on('state.get', stateFrom({ ui, connection: { status: 'ok' }, snapshot: snapshot([agent('Ask', { question: 'Go on?', waitingSince: Date.now() })], 0, { Ask: href }) }))
      const mounted = await $.ui.mount({ ...PANE, surface })
      await mounted.press({ key })
      expect(toasts).toHaveLength(1)
      const text = toasts[0] ?? ''
      expect(text.startsWith('Could not open the browser')).toBe(true)
      for (const part of ['localhost:4821', 'f'.repeat(16)]) expect(text.includes(part)).toBe(false)
      await mounted.unmount()
    })
  }

  test(`${surface}: no text in the whole pane holds a monitor address`, async ($, on) => {
    const monitorUrl = 'https://claude.ai/artifact/example'
    const sub = agent('Ask-a', { kind: 'subagent', sessionId: 'Ask', name: 'Explore' })
    const all = [
      withTasks('Ask', [task('1', 'blocked', { subject: 'Ask' })], { question: 'Go on?', waitingSince: Date.now() }),
      busy('Local', twoTasks),
      agent('Task', { monitorUrl }),
      sub,
    ]
    on('state.get', stateFrom({
      ui: opened(...all.map((a) => a.id)),
      connection: { status: 'ok' },
      snapshot: snapshot(all, 0, { Ask: page('Ask'), Local: page('Local') }),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    // The spec's pattern: no drawn text holds `t=` or `http://`.
    const address = /t=|http:\/\//
    // The pane is drawn whole: the strip, the open cards and their Monitor ↗ buttons, the task page link.
    expect(await ui.find({ type: 'Button', key: 'strip-monitor:Ask' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'monitor:Local' })).toBeTruthy()
    const elements = await ui.findAll({})
    expect(elements.filter((el) => el.type === 'Text' && address.test(el.text)).map((el) => el.text)).toEqual([])
    // No address goes into a key or a drawing's alt text either.
    expect(elements.flatMap((el) => [el.key ?? '', typeof el.props['alt'] === 'string' ? el.props['alt'] : '']).filter((s) => address.test(s))).toEqual([])
    // A drawing's source is markup: its SVG namespace holds `http://` and its `height=` holds `t=`, so the source is
    // read for the local pages' host and token instead.
    const svgs = await ui.findAll({ type: 'Svg' })
    expect(svgs.length).toBeGreaterThan(0)
    for (const svg of svgs) {
      const source = typeof svg.props['source'] === 'string' ? svg.props['source'] : ''
      const alt = typeof svg.props['alt'] === 'string' ? svg.props['alt'] : ''
      expect(address.test(alt)).toBe(false)
      for (const part of ['localhost', '127.0.0.1', 'f'.repeat(16)]) expect(source.includes(part)).toBe(false)
    }
    const links = (await ui.findAll({ type: 'Link' })).map((l) => (typeof l.props['href'] === 'string' ? l.props['href'] : ''))
    expect(links).toEqual([monitorUrl])
    for (const href of links) expect(href.startsWith('https://')).toBe(true)
    await ui.unmount()
  })
}

test('terminal: a snapshot that gives the app surfaces drawings, a link and Monitor ↗ draws none of them in the terminal', async ($, on) => {
  const all = [
    busy('Ask', { ...twoTasks, question: 'Go on?', waitingSince: Date.now() }),
    busy('Local', twoTasks),
    agent('Task', { monitorUrl: 'https://claude.ai/artifact/example' }),
  ]
  const snap = snapshot(all, 0, { Ask: page('Ask'), Local: page('Local') })
  const ids = all.map((a) => a.id)
  on('state.get', stateFrom({ ui: opened(...ids), connection: { status: 'ok' }, snapshot: snap }))
  // The same snapshot on an app surface draws all three.
  const app = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await app.findAll({ type: 'Svg' })).length).toBeGreaterThan(0)
  expect(await app.findAll({ type: 'Link' })).toHaveLength(1)
  expect(await app.find({ type: 'Button', key: 'monitor:Local' })).toBeTruthy()
  expect(await app.find({ type: 'Button', key: 'strip-monitor:Ask' })).toBeTruthy()
  await app.unmount()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.findAll({ type: 'Svg' })).toEqual([])
  expect(await ui.findAll({ type: 'Link' })).toEqual([])
  const monitors = (await ui.findAll({ type: 'Button' })).flatMap((b) => {
    const key = b.key ?? ''
    return key.startsWith('monitor:') || key.startsWith('strip-monitor:') ? [key] : []
  })
  expect(monitors).toEqual([])
  await ui.unmount()
})
