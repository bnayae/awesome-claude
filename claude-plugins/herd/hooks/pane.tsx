// The Herd pane inside Claude (spec 6.9), drawn like the agent tab in VS Code: the header with the
// AGENTS label, the By repo/Flat switch and the order button, the needs-you strip, ribbons grouped by
// repository with letter badges, and the badge footer. The frame (header, headings, footer) is drawn
// with the elements every surface has (Box, Text, Button). The strip and the agent rows have two looks:
// the terminal's text here, and on app surfaces (any surface but the terminal whose table has `Svg`:
// Claude Desktop, the VS Code chat panel) the sidebar's strip and ribbon from pane-app.tsx, with its drawings.
// A Button holds only strings and Text: a Button around a Box is a card, which VS Code draws as its
// label alone. It never opens by itself: /herd opens it.
import { atom, read, update } from 'claude-code'
import type { ElementTable, EngineInterface, On, PluginOptions } from 'claude-code'

import type { HerdAnswerForm, HerdModUi } from '../types'
import { appRibbon, appStrip, type AppPane } from './pane-app'
import { AGENT_STATE_GLYPH, AGENT_STATE_TONE, answerBoard, AUTO_RING_GLYPHS, AUTO_WAIT_WORDS, autoLineStep, DOCS_WORDS, headLineNow, HERD_DOCS, INK, isUndoText, kpiLine, modView, needsYouLine, ON_TONE, ORDERS, PALETTE, parseAgent, parseAnswerSession, parseSnapshotAgent, sessionActivity, sessionSummary, terminalBars, type Agent, type AutoLine, type BoardAnswer, type ModGroup, type ModRibbon, type TerminalBar } from './lib/herd-view.js'
import { answerCards, fieldText, recentAnswers, startText, type AnswersPane } from './answers'
import { autoLines } from './auto-line'
import { openInBrowser } from './browser'
import { sendAct } from './connection'
import { bandCells, pageUrlOf, taskCells } from './monitor-band'
import { DEFAULT_UI, STARTING, UNCHECKED } from './defaults'
import { splitAtWidth, textWidth } from './text-width'
import { installExtension, openEditorTab } from './vscode'

const snapshotAtom = atom({ plugin: 'herd', key: 'snapshot' } as const, '')
const connectionAtom = atom({ plugin: 'herd', key: 'connection' } as const, STARTING)
const uiAtom = atom({ plugin: 'herd', key: 'ui' } as const, DEFAULT_UI, { shape: 'ui-1' })
const paneOpenedAtom = atom({ plugin: 'herd', key: 'paneOpened' } as const, false)
const answerFormAtom = atom({ plugin: 'herd', key: 'answerForm' } as const, { text: '' })
const vscodeAtom = atom({ plugin: 'herd', key: 'vscode' } as const, UNCHECKED)

const PANE = 'herd'
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
// State colours come from the design tokens. The terminal has no theme signal, so the pane uses the dark palette.
const stateColour = (state: ModRibbon['state']): string => PALETTE.dark[AGENT_STATE_TONE[state]]
const REVIEW = PALETTE.dark.review
const SEG_ON = '#3c3c3c'

function parse(text: string): unknown {
  try {
    const json: unknown = JSON.parse(text)
    return json
  } catch {
    return null
  }
}

/**
 * Every agent in the snapshot's state, as `read` takes them: `parseAgent` for the terminal, `parseSnapshotAgent` (which
 * also keeps an agent's task link) for app surfaces.
 */
function snapshotAgents(text: string, read: (value: unknown) => Agent | null): readonly Agent[] {
  const json = parse(text)
  if (!isRecord(json) || !isRecord(json['state']) || !isRecord(json['state']['agents'])) return []
  return Object.values(json['state']['agents']).flatMap((v) => {
    const a = read(v)
    return a === null ? [] : [a]
  })
}

/** A session ribbon's agent in the snapshot, as the model reads it; none for a subagent. */
export function sessionOf(agents: readonly Agent[], r: ModRibbon): Agent | undefined {
  return r.agent.kind === 'session' ? agents.find((a) => a.id === r.agent.sessionId && a.kind === 'session') : undefined
}

/** A session's subagents in the snapshot. */
export function subagentsOf(agents: readonly Agent[], session: Agent): readonly Agent[] {
  return agents.filter((a) => a.kind === 'subagent' && a.sessionId === session.sessionId)
}

/** The tab's square letter badge: the repo's letter on its colour, or the agent type's emoji. */
export function badge(Text: ElementTable['Text'], r: ModRibbon | undefined, repo: string, heading = false) {
  const a = r?.avatar
  // A heading always shows the repo's letter, as the tab does; a ribbon may show its agent type's emoji.
  if (!heading && a !== undefined && a.kind === 'emoji') return <Text>{a.emoji}</Text>
  const letter = a?.kind === 'letter' ? a.letter : (repo.at(0)?.toUpperCase() ?? '?')
  return <Text backgroundColor={a?.kind === 'letter' ? a.colour : '#aaaaaa'} color="#111111" bold>{` ${letter} `}</Text>
}

const DETAILS_INDENT = 4
/** The summary line sits under the head line, at most this many lines, as the sidebar card clamps it. */
export const SUMMARY_LINES = 2
const STATE_CELLS = 10
/** A head line keeps the name up to this many columns, and at least this many for the step, before the chart. */
const NAME_ROOM = 20
const STEP_ROOM = 12
/**
 * Columns the chart may take on a head line: what is left after the state glyph, the badge, the name, the step's least
 * room, the elapsed time and the gaps. On a narrow pane the chart gives way first, as in the sidebar.
 */
const chartRoom = (columns: number, r: ModRibbon): number =>
  columns - (2 + 4 + Math.min(r.agent.name.length, NAME_ROOM) + 1 + STEP_ROOM + 1 + 1 + r.elapsed.length)

/** Neighbouring bars of one tone, drawn as one Text. */
function toneRuns(bars: readonly TerminalBar[]): readonly TerminalBar[] {
  return bars.reduce<TerminalBar[]>((runs, b) => {
    const last = runs.at(-1)
    if (last !== undefined && last.tone === b.tone) return [...runs.slice(0, -1), { glyph: `${last.glyph}${b.glyph}`, tone: b.tone }]
    return [...runs, b]
  }, [])
}

/**
 * One logical line wrapped at spaces to rows of at most `width` terminal columns (`textWidth`: an emoji or a wide
 * character takes two); a word longer than a row is split between characters, never inside one.
 */
function wrapWords(line: string, width: number): string[] {
  const rows: string[] = []
  let row = ''
  for (const word of line.split(' ').filter((w) => w !== '')) {
    const next = row === '' ? word : `${row} ${word}`
    if (textWidth(next) <= width) {
      row = next
      continue
    }
    if (row !== '') rows.push(row)
    let rest = word
    while (textWidth(rest) > width) {
      const { head, rest: tail } = splitAtWidth(rest, width)
      // A row narrower than one wide character still takes it, so the loop always moves on.
      const taken = head === '' ? splitAtWidth(rest, 2) : { head, rest: tail }
      rows.push(taken.head)
      rest = taken.rest
    }
    row = rest
  }
  if (row !== '') rows.push(row)
  return rows
}

/**
 * The summary as at most `SUMMARY_LINES` rows of at most `width` terminal columns: each line of the text wrapped at
 * words, as the sidebar wraps it. When text is left over, the last row ends with `…`.
 */
export function summaryRows(text: string, width: number): readonly string[] {
  const room = Math.max(2, width)
  const all = text.split('\n').map((l) => l.trim()).filter((l) => l !== '').flatMap((l) => wrapWords(l, room))
  if (all.length <= SUMMARY_LINES) return all
  const shown = all.slice(0, SUMMARY_LINES)
  const last = shown[SUMMARY_LINES - 1] ?? ''
  return [...shown.slice(0, -1), `${textWidth(last) < room ? last : splitAtWidth(last, room - 1).head.trimEnd()}…`]
}

type Ui = HerdModUi
const cur = (u: Ui | undefined): Ui => u ?? DEFAULT_UI
export const toggle = (list: readonly string[] | undefined, id: string): string[] => ((list ?? []).includes(id) ? (list ?? []).filter((x) => x !== id) : [...(list ?? []), id])

function nextOrder(order: HerdModUi['order']): HerdModUi['order'] {
  const i = ORDERS.findIndex((o) => o.id === order)
  return ORDERS[(i + 1) % ORDERS.length]?.id ?? 'needs'
}

/**
 * The new ribbon is for a surface that is not the terminal and whose table has `Svg`. At run time the engine fills
 * every surface's table with every element, so the surface name decides. The `Svg` check holds for a table built by
 * hand, and it narrows the type.
 */
export function usesAppRibbon(surface: string, table: object): boolean {
  return surface !== 'terminal' && 'Svg' in table
}

/** The plugin option `pane` turns the pane and its command off (spec 5.3). */
export function paneEnabled(options: PluginOptions): boolean {
  return options['pane'] !== false
}

/** Called from the module's one `session.start` hook. */
export async function startPane($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'herd', description: 'Show your Claude agents (Herd)' })
}

export function registerPane(on: On, options: PluginOptions): void {
  if (!paneEnabled(options)) return

  on('command.run', { command: 'herd' }, async ($) => {
    await update($, paneOpenedAtom, () => true)
    await $.ui.open({ id: PANE, title: 'Agents' })
    return { text: 'Herd agents pane opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const table = $.ui.resolve(e)
    const { Box, Text, Button } = table
    const connection = await read($, connectionAtom)
    const ui = await read($, uiAtom)
    const snapshot = await read($, snapshotAtom)
    const order = ORDERS.find((o) => o.id === ui.order)?.label ?? ''
    const vscode = await read($, vscodeAtom)
    const grouping = ui.grouping ?? 'repo'

    /** One half of a segmented switch, as the tab's `.seg` buttons: the chosen one filled. */
    const seg = (key: string, label: string, chosen: boolean, pick: (u: Ui) => Ui) => (
      <Button key={key} plain onPress={() => update($, uiAtom, (u) => pick(cur(u)))}>
        {chosen ? <Text backgroundColor={SEG_ON} color="#ffffff">{` ${label} `}</Text> : <Text dimColor>{` ${label} `}</Text>}
      </Button>
    )

    const header = (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
          <Text dimColor bold>AGENTS</Text>
          <Box flexDirection="row">
            {seg('group:repo', 'By repo', grouping === 'repo', (u) => ({ ...u, grouping: 'repo' }))}
            {seg('group:flat', 'Flat', grouping === 'flat', (u) => ({ ...u, grouping: 'flat' }))}
          </Box>
          <Button key="order" plain onPress={() => update($, uiAtom, (u) => ({ ...cur(u), order: nextOrder(cur(u).order) }))}>
            <Text dimColor>{`⇅ ${order}`}</Text>
          </Button>
          <Box flexGrow={1} />
          {vscode.code && vscode.extension && (
            <Button key="open-tab" plain onPress={() => openEditorTab($)}>
              <Text dimColor>⧉</Text>
            </Button>
          )}
          <Button key="docs" plain label={DOCS_WORDS.name} onPress={() => openInBrowser($, HERD_DOCS.pane)}>
            <Text dimColor underline>{DOCS_WORDS.label}</Text>
          </Button>
        </Box>
        {vscode.checked && vscode.code && !vscode.extension && (
          <Button key="get-extension" plain onPress={() => installExtension($)}>
            <Text dimColor>◐ See every agent in a VS Code sidebar: get Herd for VS Code</Text>
          </Button>
        )}
      </Box>
    )

    if (connection.status !== 'ok' || snapshot === '') {
      const why = connection.status === 'down' ? `Herd service not connected: ${connection.reason ?? 'unknown reason'}` : 'Starting the Herd service…'
      return (
        <Box flexDirection="column">
          {header}
          <Text dimColor>{why}</Text>
        </Box>
      )
    }

    const now = Date.now()
    const view = modView(parse(snapshot), ui, now)
    if ('error' in view) {
      return (
        <Box flexDirection="column">
          {header}
          <Text dimColor>{`Herd service not connected: ${view.error}`}</Text>
        </Box>
      )
    }

    // The snapshot's agents, read once per render: the details and the chart take the session from here.
    const agents = snapshotAgents(snapshot, parseAgent)

    const lines = autoLines(view.needsYou, now)
    const board = answerBoard(view.ribbons.flatMap(({ agent }) => parseAnswerSession(agent) ?? []))
    const hasAnswers = view.ribbons.some(({ agent }) => board.recentOf(agent.id).length > 0) || board.cards.length > 0
    // Read only when a row can have a button.
    const ownSession = hasAnswers || [...lines.values()].some((l) => !l.over) ? await $.session.id() : null
    const hold = async (r: ModRibbon, line: AutoLine) => {
      // The session can change while the drawn button waits for a press.
      if (r.agent.sessionId !== await $.session.id()) return
      const text = await sendAct($, '/auto-hold', { sessionId: r.agent.sessionId, waitId: line.waitId })
      if (text !== null) await update($, snapshotAtom, () => text)
    }

    /** An act on an answer of the pane's own session. False: the service did not take it. */
    const act = async ({ sessionId, view: { id } }: BoardAnswer, path: string, body: { readonly text?: string }): Promise<boolean> => {
      if (id === undefined || sessionId !== await $.session.id()) return false
      const text = await sendAct($, path, { sessionId, answerId: id, ...body })
      if (text !== null) await update($, snapshotAtom, () => text)
      return text !== null
    }
    const answers: AnswersPane = {
      table: { Box, Text, Button, Input: table.Input }, board, ownSession, form: await read($, answerFormAtom),
      open: async ({ key, view: answer }) => { await update($, answerFormAtom, () => ({ key, text: startText(answer) })) },
      type: async (text) => { await update($, answerFormAtom, ({ key }) => ({ ...(key === undefined ? {} : { key }), text: fieldText(text) })) },
      keep: async () => { await update($, answerFormAtom, () => ({ text: '' })) },
      close: async (answer) => { await act(answer, '/auto-close', {}) },
      send: async (answer, surface, typed) => {
        // Not the text of the drawing: the owner can type while the button is drawn.
        const text = typed ?? (await read($, answerFormAtom)).text
        if (answer.sessionId !== await $.session.id() || !isUndoText(text)) return
        let note: HerdAnswerForm['note']
        if (answer.view.undo === 'copy') {
          note = (await $.ui.copy({ text, surface })).isCopied ? 'copied' : 'notCopied'
          // The service then knows the message when it arrives. It can be copied without that.
          await act(answer, '/auto-undo', { text })
        } else if (!(await act(answer, '/auto-undo', { text }))) note = 'notSent'
        // The box stays open under `Undoing`: an undo that did not reach Claude is then back with its text.
        await update($, answerFormAtom, () => ({ key: answer.key, text, ...(note === undefined ? {} : { note }) }))
      },
    }

    // App surfaces draw the sidebar's ribbon. An open row there shows the sidebar's card (pane-app.tsx), never
    // these details, whose monitor address carries the page's token: there Monitor opens it, unshown.
    const appTable = usesAppRibbon(e.surface, table) && 'Svg' in table ? table : null
    const app: AppPane | null = appTable === null ? null : {
      // App surfaces read the task links too, for the agents under each task; the terminal's tree keeps parseAgent.
      table: appTable, ui, snapshot, agents: snapshotAgents(snapshot, parseSnapshotAgent), now,
      setUi: async (change) => { await update($, uiAtom, (u) => change(cur(u))) },
      // The pane opens only monitor pages, whose address holds the token: a failed open never repeats it.
      open: (url) => openInBrowser($, url, true),
      lines, ownSession, hold,
      recent: (id) => recentAnswers(answers, id),
    }

    const details = (r: ModRibbon) => {
      const session = sessionOf(agents, r)
      const subagents = session === undefined ? [] : subagentsOf(agents, session)
      const summary = session === undefined ? null : sessionSummary(session, subagents, now)
      const room = Math.max(0, e.props.bodyColumns - DETAILS_INDENT)
      // The band's cells: one per task in its state tone, with the ✋ over each task that waits for you.
      const cells = summary === null || summary.total === 0 ? null : bandCells(session?.taskList ?? summary.tasks, r.state === 'needs-you', Math.min(STATE_CELLS, room))
      const page = r.agent.kind === 'session' ? pageUrlOf(snapshot, r.agent.sessionId) : null
      return (
        <Box flexDirection="column" marginLeft={DETAILS_INDENT}>
          <Text dimColor>{`Where     ${r.agent.repo.name} ${r.agent.place.kind === 'worktree' ? '⎇ worktree' : '⑂ branch'} ${r.agent.place.name}`}</Text>
          {summary !== null && cells !== null && (
            <Box flexDirection="row" alignItems="flex-end">
              {taskCells({ Box, Text }, cells, e.surface)}
              <Text>{` ${String(summary.done)}/${String(summary.total)}`}</Text>
            </Box>
          )}
          {summary !== null && <Text dimColor>{kpiLine(summary, now)}</Text>}
          {page !== null && <Text dimColor>{`Monitor: ${page}`}</Text>}
          {r.agent.monitorUrl !== undefined && <Text dimColor>{`Task page: ${r.agent.monitorUrl}`}</Text>}
          {recentAnswers(answers, r.agent.id)}
        </Box>
      )
    }

    /**
     * A session's activity chart from its tool calls (`sessionActivity`), the newest bars that fit, as the sidebar's head
     * line. One block glyph per bar, one column each: the terminal has one text size. Tones come from the tokens.
     */
    const chart = (r: ModRibbon) => {
      const session = sessionOf(agents, r)
      const bars = session === undefined ? [] : terminalBars(sessionActivity(session, now), chartRoom(e.props.bodyColumns, r))
      if (bars.length === 0) return null
      return (
        <Box flexDirection="row" flexShrink={0}>
          {toneRuns(bars).map((b, i) => <Text key={String(i)} color={PALETTE.dark[b.tone]}>{b.glyph}</Text>)}
        </Box>
      )
    }

    /**
     * A session's summary of its current work (`Agent.task`), the same text the sidebar shows under its head line.
     * Wrapped at words to the pane's width, at most 2 rows as the sidebar clamps it; cut text ends with `…`.
     * Nothing for a subagent or without one.
     */
    const summaryLine = (r: ModRibbon) => {
      if (r.agent.kind !== 'session' || r.agent.task === undefined) return null
      const rows = summaryRows(r.agent.task, e.props.bodyColumns - DETAILS_INDENT)
      if (rows.length === 0) return null
      return (
        <Box flexDirection="column" marginLeft={DETAILS_INDENT}>
          {rows.map((l, i) => <Text key={String(i)} dimColor wrap="truncate-end">{l}</Text>)}
        </Box>
      )
    }

    /** One ribbon line: state glyph, badge, name (press to expand), what it does now, its chart, elapsed on the right. */
    const ribbon = (r: ModRibbon) => {
      const open = ui.expanded.includes(r.agent.id)
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" gap={1}>
            <Text color={stateColour(r.state)}>{AGENT_STATE_GLYPH[r.state]}</Text>
            {badge(Text, r, r.agent.repo.name)}
            <Box flexShrink={1} minWidth={0}>
              <Button key={`rib:${r.agent.id}`} plain onPress={() => update($, uiAtom, (u) => ({ ...cur(u), expanded: toggle(cur(u).expanded, r.agent.id) }))}>
                <Text bold wrap="truncate-end">{r.agent.name}</Text>
              </Button>
            </Box>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text color={INK.nowStep} mono wrap="truncate-end">{headLineNow(r)}</Text>
            </Box>
            {chart(r)}
            <Text dimColor tabular>{r.elapsed}</Text>
          </Box>
          {summaryLine(r)}
          {r.subagents.map((s) => (
            <Box flexDirection="row" gap={1} marginLeft={4}>
              <Text color={stateColour(s.state)}>{`↳ ${AGENT_STATE_GLYPH[s.state]}`}</Text>
              <Text wrap="truncate-end">{s.agent.name}</Text>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text color={INK.nowStep} mono wrap="truncate-end">{s.now}</Text>
              </Box>
              <Text dimColor tabular>{s.elapsed}</Text>
            </Box>
          ))}
          {open && details(r)}
        </Box>
      )
    }

    /** The countdown line under a waiting row: a still ring that steps with the pane's own redraws, and no seconds. Only the own session's row has the button. */
    const autoLine = (r: ModRibbon) => {
      const line = lines.get(r.agent.id)
      if (line === undefined) return null
      if (line.over) return <Box key={`auto-gone:${r.agent.id}`}><Text> </Text></Box>
      return (
        <Box key={`auto:${r.agent.id}`} flexDirection="row" gap={2} marginLeft={2}>
          <Text dimColor>{`${AUTO_RING_GLYPHS[autoLineStep(line, now)] ?? ''} ${AUTO_WAIT_WORDS.line}`}</Text>
          {r.agent.sessionId === ownSession && (
            <Button key={`auto-hold:${r.agent.id}`} plain onPress={() => hold(r, line)}>
              <Text>{AUTO_WAIT_WORDS.hold}</Text>
            </Button>
          )}
        </Box>
      )
    }

    /** The row of one agent, in the surface's look. */
    const row = (r: ModRibbon) => (app === null ? ribbon(r) : appRibbon(app, r))

    /** A repository heading as in the tab: fold arrow, letter badge, name, running and waiting counts. */
    const group = (g: ModGroup) => {
      if (g.repo === '') return <Box flexDirection="column">{g.ribbons.map(row)}</Box>
      const shut = (ui.collapsed ?? []).includes(g.repo)
      return (
        <Box flexDirection="column" marginTop={1}>
          <Button key={`grp:${g.repo}`} plain onPress={() => update($, uiAtom, (u) => ({ ...cur(u), collapsed: toggle(cur(u).collapsed, g.repo) }))}>
            <Text dimColor>{shut ? '▸ ' : '▾ '}</Text>
            {badge(Text, g.ribbons[0], g.repo, true)}
            <Text bold>{` ${g.repo} `}</Text>
            <Text color={stateColour('running')}>{`${AGENT_STATE_GLYPH.running} ${String(g.running)}`}</Text>
            {g.needsYou > 0 && <Text color={stateColour('needs-you')}>{` ${AGENT_STATE_GLYPH['needs-you']} ${String(g.needsYou)}`}</Text>}
          </Button>
          {!shut && g.ribbons.map(row)}
        </Box>
      )
    }

    const c = view.counts
    return (
      <Box flexDirection="column">
        {header}
        {view.needsYou.length > 0 && app !== null && appStrip(app, view.needsYou)}
        {view.needsYou.length > 0 && app === null && (
          <Box flexDirection="column" borderStyle="round" borderColor={REVIEW} paddingX={1} marginTop={1}>
            {view.needsYou.map((r) => (
              <Box key={`strip:${r.agent.id}`} flexDirection="column">
                <Text color={REVIEW}>{`${AGENT_STATE_GLYPH['needs-you']} ${needsYouLine(r.agent)}`}</Text>
                {autoLine(r)}
              </Box>
            ))}
          </Box>
        )}
        {answerCards(answers)}
        {view.ribbons.length === 0 && <Text dimColor>No agents running.</Text>}
        {view.groups.map(group)}
        <Box flexDirection="row" marginTop={1}>
          <Text backgroundColor={INK.badgeLabel} color={INK.onBadge}>{' agents '}</Text>
          <Text backgroundColor={INK.badgeCount} color={INK.onBadge}>{` ${String(c.running)} running `}</Text>
          <Text backgroundColor={stateColour('shipped')} color={ON_TONE.dark}>{` ${String(c.shipped)} shipped `}</Text>
          {c.failed > 0 && <Text backgroundColor={stateColour('failed')} color={ON_TONE.dark}>{` ${String(c.failed)} ${AGENT_STATE_GLYPH.failed} `}</Text>}
        </Box>
      </Box>
    )
  })
}
