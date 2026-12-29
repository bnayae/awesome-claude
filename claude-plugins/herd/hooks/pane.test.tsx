import { expect, test } from 'claude-code/testing'

import { browserCommand } from './browser'
import { AGENT_STATE_GLYPH, AGENT_STATE_TONE, DOCS_WORDS, GLYPH, HERD_DOCS, PALETTE, TASK_STATE_TONE, type TaskState } from './lib/herd-view.js'
import { summaryRows } from './pane'
import { textWidth } from './text-width'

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
  protocol: 5, setup: null, days: {},
  state: { agents: Object.fromEntries(agents.map((a) => [a.id, a])), history: [], today: { day: '1970-01-01', shipped: 1, failed, agentMs: 0 }, sources: {}, pids: {}, turnEnded: {}, kinds: {} },
})

// Unset keys read as `undefined` at version 0, so the pane falls back to its defaults.
function stateFrom(values: Record<string, unknown>) {
  return (_: unknown, e: { key: string }) => ({ value: { value: values[e.key], version: e.key in values ? 1 : 0 } })
}

test('summaryRows: wraps at words to the width, keeps at most 2 rows, and ends cut text with …', () => {
  expect(summaryRows('Fix the login bug', 56)).toEqual(['Fix the login bug'])
  expect(summaryRows('one two three four', 9)).toEqual(['one two', 'three…'])
  expect(summaryRows('one two\nthree', 20)).toEqual(['one two', 'three'])
  expect(summaryRows('aaaaaaaaaaaa', 5)).toEqual(['aaaaa', 'aaaa…'])
  expect(summaryRows('  \n ', 20)).toEqual([])
  for (const row of summaryRows('word '.repeat(40), 30)) expect(row.length).toBeLessThanOrEqual(30)
})

test('textWidth: terminal columns: emoji and East Asian wide glyphs take 2, marks and variation selectors 0', () => {
  expect(textWidth('abc')).toBe(3)
  expect(textWidth('🐞')).toBe(2)
  expect(textWidth('✋🏽')).toBe(2)
  expect(textWidth('⛔')).toBe(2)
  expect(textWidth('👩‍💻')).toBe(2)
  expect(textWidth('漢字')).toBe(4)
  expect(textWidth('é')).toBe(1)
  expect(textWidth('✓ ▶ ○')).toBe(5)
  expect(textWidth('')).toBe(0)
})

test('summaryRows: an emoji summary wraps by display width, never one column over, and never splits an emoji', () => {
  // ⛔ is one UTF-16 unit but two terminal columns: counted by length, `stop ⛔⛔⛔` (8) fits 9 columns but draws 11.
  expect(summaryRows('stop ⛔⛔⛔ now', 9)).toEqual(['stop', '⛔⛔⛔…'])
  expect(summaryRows('⛔⛔⛔⛔⛔', 5)).toEqual(['⛔⛔', '⛔⛔…'])
  // A full last row is cut by columns to make room for the …
  expect(summaryRows('⛔⛔ ⛔⛔ x', 4)).toEqual(['⛔⛔', '⛔…'])
  for (const text of ['Fix 🐞 the 🐞 login 🐞 bug 🐞 now', '漢字漢字漢字 漢字 漢字', '✋🏽✋🏽✋🏽 wait']) {
    for (const row of summaryRows(text, 7)) expect(textWidth(row)).toBeLessThanOrEqual(7)
  }
})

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
}

// On the terminal only: the head line's block chart, the summary rows wrapped by hand, and the details. App surfaces
// draw the drawings, one summary Text and the card instead (pane-app.test.tsx).
const TERMINAL_ONLY: readonly ('terminal' | 'desktop' | 'vscode')[] = ['terminal']
for (const surface of TERMINAL_ONLY) {
  test(`${surface}: a session row shows its activity chart from tool calls, in the token tones`, async ($, on) => {
    const MIN = 60_000
    const m0 = Math.floor(Date.now() / MIN) - 1
    // One idle minute, then 6 calls in one minute and 1 call in the next.
    const detail = [{ minute: m0, kinds: { editing: 6 }, agents: 0 }, { minute: m0 + 1, kinds: { editing: 1 }, agents: 0 }]
    on('state.get', stateFrom({
      connection: { status: 'ok' },
      snapshot: snapshot([agent('Busy', { startedAt: (m0 - 1) * MIN, timeline: { working: [[m0, m0 + 1]], waiting: [], detail } })]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const runs = await ui.findAll({ type: 'Text', text: /^[▁▂▃▄▅▆▇█]+$/ })
    const glyphs = runs.map((t) => t.text ?? '').join('')
    const height = (i: number) => '▁▂▃▄▅▆▇█'.indexOf(glyphs.charAt(i))
    // The idle minute is the lowest block; the minute with 6 calls stands taller than the minute with 1.
    expect(height(0)).toBe(0)
    expect(height(1)).toBe(7)
    expect(height(2)).toBeGreaterThan(0)
    expect(height(1)).toBeGreaterThan(height(2))
    // Worked bars take the run tone (the page's accent), the idle tick the wait tone: both from the tokens.
    expect(runs[0]?.text).toBe('▁')
    expect(runs[0]?.props.color).toBe(PALETTE.dark.wait)
    expect(runs[1]?.text?.startsWith('█')).toBe(true)
    expect(runs[1]?.props.color).toBe(PALETTE.dark.run)
    await ui.unmount()
  })

  test(`${surface}: on a narrow pane the chart gives way first: the name and the step keep their room`, async ($, on) => {
    const MIN = 60_000
    const m0 = Math.floor(Date.now() / MIN) - 40
    const detail = Array.from({ length: 40 }, (_, i) => ({ minute: m0 + i, kinds: { editing: 1 + (i % 3) }, agents: 0 }))
    const name = 'Refactor the session card layout'
    on('state.get', stateFrom({
      connection: { status: 'ok' },
      snapshot: snapshot([agent(name, { startedAt: m0 * MIN, timeline: { working: [[m0, m0 + 39]], waiting: [], detail } })]),
    }))
    const columns = 60
    const ui = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, bodyColumns: columns } })
    const bars = (await ui.findAll({ type: 'Text', text: /^[▁▂▃▄▅▆▇█]+$/ })).map((t) => t.text ?? '').join('').length
    const elapsed = (await ui.findAll({ type: 'Text', text: /^(<1m|\d+m|\d+h \d\dm)$/ })).map((t) => t.text ?? '')[0] ?? ''
    expect(bars).toBeGreaterThan(0)
    // Glyph, badge, the name (up to 20 columns), the step (at least 12), the bars and the elapsed time, with their gaps.
    expect(2 + 4 + 20 + 1 + 12 + 1 + bars + 1 + elapsed.length).toBeLessThanOrEqual(columns)
    await ui.unmount()
  })

  test(`${surface}: a quiet row shows its step and the chart, not its quiet age`, async ($, on) => {
    const now = Date.now()
    on('state.get', stateFrom({
      connection: { status: 'ok' },
      // Started 2 h ago, so the elapsed time reads `2h 00m`; quiet for 65 s after a minute of work.
      snapshot: snapshot([agent('Calm', {
        startedAt: now - 2 * 3_600_000, lastStepAt: now - 65_000, currentStep: 'Edit: a.ts',
        timeline: { working: [], waiting: [], detail: [{ minute: Math.floor((now - 65_000) / 60_000), kinds: { editing: 2 }, agents: 0 }] },
      })]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'Edit: a.ts' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^[▁▂▃▄▅▆▇█]+$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /Edit: a\.ts · / })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /\d+s\b/ })).toBeFalsy()
    await ui.unmount()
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
    // The details row ends at the count: the activity chart is on the head line, not in the details.
    expect((await ui.findAll({ type: 'Text', text: ' 5/10' })).map((t) => t.text)).toEqual([' 5/10', ' 5/10'])
    const kpis = (await ui.findAll({ type: 'Text', text: /^waited / })).map((t) => t.text)
    expect(kpis).toHaveLength(2)
    expect(kpis).toContain('waited 0m · 1 subagent · 4.1M tok · 12 commits · last done 26m ago')
    expect(await ui.find({ type: 'Text', text: /tool calls/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /^Steps/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /^Progress/ })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: an expanded waiting session draws the band's cells: state tones, mono, and the ✋ over the blocked task only`, async ($, on) => {
    const taskList = ['done', 'running', 'blocked', 'pending'].map((state, i) => ({ id: String(i), state, since: 1, reviewRounds: 0 }))
    on('state.get', stateFrom({
      ui: { shape: 'ui-1', value: { order: 'needs', expanded: ['Wait'] } },
      connection: { status: 'ok' },
      snapshot: snapshot([agent('Wait', { question: 'Ship it?', waitingSince: Date.now(), taskList, timeline: { working: [], waiting: [] } })]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const cells = await ui.findAll({ type: 'Text', text: GLYPH.cell })
    const states: readonly TaskState[] = ['done', 'running', 'blocked', 'pending']
    expect(cells.map((t) => t.props.color)).toEqual(states.map((st) => PALETTE.dark[TASK_STATE_TONE[st]]))
    expect(cells.map((t) => t.props.mono)).toEqual([true, true, true, true])
    // Only the blocked task waits, so every surface draws one hand, over the blocked cell; the running task gets none.
    const hands = (await ui.findAll({ type: 'Text', text: GLYPH.waitMark })).filter((t) => t.text === GLYPH.waitMark)
    expect(hands).toHaveLength(1)
    if (surface === 'terminal') {
      // The terminal's marker line: a space and a ■ are one column each, so the hand sits over cell 2.
      const handLine = new RegExp(`^[ ${GLYPH.waitMark}]*${GLYPH.waitMark}[ ${GLYPH.waitMark}]*$`, 'u')
      const line = (await ui.findAll({ type: 'Text', text: handLine })).filter((t) => t.props.size !== 'caption').map((t) => t.text)
      expect(line).toEqual([`  ${GLYPH.waitMark}`])
    } else {
      // Elsewhere each cell is its own `cell-<i>` column; the hand is in the blocked task's column.
      const columns = (await ui.findAll({ type: 'Box' })).filter((c) => c.key?.startsWith('cell-') === true)
      expect(columns.flatMap((c, i) => (c.text.includes(GLYPH.waitMark) ? [i] : []))).toEqual([2])
    }
    // The done count is plain text, as on the band and the sidebar.
    expect((await ui.findAll({ type: 'Text', text: ' 1/4' })).map((t) => [t.props.color, t.props.dimColor])).toEqual([[undefined, undefined]])
    // The needs-you strip starts with the session state glyph.
    expect(await ui.find({ type: 'Text', text: `${AGENT_STATE_GLYPH['needs-you']} Wait · api: Ship it?` })).toBeTruthy()
    await ui.unmount()
  })

  test(`${surface}: a session row shows its 2-line summary under the head line, closed or open; a subagent row has none`, async ($, on) => {
    on('state.get', stateFrom({
      ui: { shape: 'ui-1', value: { order: 'needs', expanded: ['Open'] } },
      connection: { status: 'ok' },
      snapshot: snapshot([
        agent('Fix', { task: 'Fix the login bug\nand add a test' }),
        agent('Open', { task: 'Write the docs' }),
        agent('Long', { task: 'One\nTwo\nThree' }),
        agent('Plain'),
        agent('Fix-sub', { kind: 'subagent', sessionId: 'Fix', task: 'Not a summary' }),
      ]),
    }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const line = async (text: string) => (await ui.findAll({ type: 'Text', text })).map((t) => t.props.dimColor)
    // The closed row shows both lines; the open row shows its line too, above its details.
    expect(await line('Fix the login bug')).toEqual([true])
    expect(await line('and add a test')).toEqual([true])
    expect(await line('Write the docs')).toEqual([true])
    // At most 2 lines; a longer text ends with an ellipsis.
    expect(await line('One')).toEqual([true])
    expect(await line('Two…')).toEqual([true])
    expect(await ui.find({ type: 'Text', text: 'Three' })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: 'Not a summary' })).toBeFalsy()
    await ui.unmount()
  })

  test(`${surface}: a one-line summary longer than the pane wraps to a second row, as the sidebar wraps it`, async ($, on) => {
    const words = Array.from({ length: 28 }, (_, i) => `word${String(i)}`).join(' ')
    on('state.get', stateFrom({ connection: { status: 'ok' }, snapshot: snapshot([agent('Long', { task: words })]) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    const rows = (await ui.findAll({ type: 'Text', text: /^word0 / })).map((t) => t.text ?? '')
    expect(rows).toHaveLength(1)
    const second = (await ui.findAll({ type: 'Text', text: /…$/ })).map((t) => t.text ?? '')
    expect(second).toHaveLength(1)
    // 60 columns less the indent of 4.
    for (const row of [...rows, ...second]) expect(row.length).toBeLessThanOrEqual(56)
    expect(`${rows[0] ?? ''} ${second[0] ?? ''}`.startsWith(words.slice(0, 80).replace(/ \S*$/, ''))).toBe(true)
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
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

for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
  for (const status of ['ok', 'down'] as const) {
    test(`${surface}: Docs opens the guide in the browser, only when pressed (service ${status})`, async ($, on) => {
      const runs: (readonly string[])[] = []
      on('process.run', (_, e) => {
        const isAsk = e.argv[0] === 'uname'
        if (!isAsk) runs.push(e.argv)
        return { value: { exitCode: 0, stdout: isAsk ? 'Darwin\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      })
      on('state.get', stateFrom({ connection: { status }, snapshot: status === 'ok' ? snapshot([agent('a')]) : '' }))
      const ui = await $.ui.mount({ ...PANE, surface })
      const link = await ui.find({ key: 'docs' })
      expect([link?.text, link?.props['label'], link?.props['autoFocus']]).toEqual([DOCS_WORDS.label, DOCS_WORDS.name, undefined])
      expect(runs).toEqual([])
      await ui.press({ key: 'docs' })
      expect(runs).toEqual([browserCommand('darwin', HERD_DOCS.pane)])
      await ui.unmount()
    })
  }
}
