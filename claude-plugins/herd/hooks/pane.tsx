// The Herd pane inside Claude (spec 6.9), drawn like the agent tab in VS Code: the header with the
// Sessions/Agents and By repo/Flat switches and the order, the needs-you strip, ribbons grouped by
// repository with letter badges, and the badge footer. Drawn with the elements every surface has
// (Box, Text, Button), so one tree serves the terminal, Claude Desktop, and the VS Code chat panel.
// A Button holds only strings and Text: a Button around a Box is a card, which VS Code draws as its
// label alone. It never opens by itself: /herd opens it.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, PluginOptions } from 'claude-code'

import type { HerdModUi } from '../types'
import { AGENT_STATE_GLYPH, AGENT_STATE_TONE, GLYPH, headLineNow, INK, kpiLine, modView, ON_TONE, ORDERS, PALETTE, parseAgent, sessionActivity, sessionSummary, terminalBars, type Agent, type ModGroup, type ModRibbon, type TerminalBar } from './lib/herd-view.js'
import { bandCells, cellColor, pageUrlOf } from './monitor-band'
import { DEFAULT_UI, STARTING, UNCHECKED } from './defaults'
import { installExtension, openEditorTab } from './vscode'

const snapshotAtom = atom({ plugin: 'herd', key: 'snapshot' } as const, '')
const connectionAtom = atom({ plugin: 'herd', key: 'connection' } as const, STARTING)
const uiAtom = atom({ plugin: 'herd', key: 'ui' } as const, DEFAULT_UI, { shape: 'ui-1' })
const paneOpenedAtom = atom({ plugin: 'herd', key: 'paneOpened' } as const, false)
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

/** The session's agent and its subagents from the snapshot's state, as the model reads them. */
function sessionAgents(text: string, sessionId: string): { readonly session: Agent; readonly subagents: readonly Agent[] } | null {
  const json = parse(text)
  if (!isRecord(json) || !isRecord(json['state']) || !isRecord(json['state']['agents'])) return null
  const all = Object.values(json['state']['agents']).flatMap((v) => {
    const a = parseAgent(v)
    return a === null ? [] : [a]
  })
  const session = all.find((a) => a.id === sessionId && a.kind === 'session')
  if (session === undefined) return null
  return { session, subagents: all.filter((a) => a.kind === 'subagent' && a.sessionId === sessionId) }
}

const DETAILS_INDENT = 4
const STATE_CELLS = 10
/** Columns a head line keeps for its glyph, badge, name, now text and elapsed time; the chart gets the rest. */
const HEAD_ROOM = 36

/** Neighbouring bars of one tone, drawn as one Text. */
function toneRuns(bars: readonly TerminalBar[]): readonly TerminalBar[] {
  return bars.reduce<TerminalBar[]>((runs, b) => {
    const last = runs.at(-1)
    if (last !== undefined && last.tone === b.tone) return [...runs.slice(0, -1), { glyph: `${last.glyph}${b.glyph}`, tone: b.tone }]
    return [...runs, b]
  }, [])
}

type Ui = HerdModUi
const cur = (u: Ui | undefined): Ui => u ?? DEFAULT_UI
const toggle = (list: readonly string[] | undefined, id: string): string[] => ((list ?? []).includes(id) ? (list ?? []).filter((x) => x !== id) : [...(list ?? []), id])

function nextOrder(order: HerdModUi['order']): HerdModUi['order'] {
  const i = ORDERS.findIndex((o) => o.id === order)
  return ORDERS[(i + 1) % ORDERS.length]?.id ?? 'needs'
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
    const { Box, Text, Button } = $.ui.resolve(e)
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
        </Box>
        {vscode.code && !vscode.extension && (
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

    /** The tab's square letter badge: the repo's letter on its colour, or the agent type's emoji. */
    const badge = (r: ModRibbon | undefined, repo: string, heading = false) => {
      const a = r?.avatar
      // A heading always shows the repo's letter, as the tab does; a ribbon may show its agent type's emoji.
      if (!heading && a !== undefined && a.kind === 'emoji') return <Text>{a.emoji}</Text>
      const letter = a?.kind === 'letter' ? a.letter : (repo.at(0)?.toUpperCase() ?? '?')
      return <Text backgroundColor={a?.kind === 'letter' ? a.colour : '#aaaaaa'} color="#111111" bold>{` ${letter} `}</Text>
    }

    const details = (r: ModRibbon) => {
      const found = r.agent.kind === 'session' ? sessionAgents(snapshot, r.agent.sessionId) : null
      const summary = found === null ? null : sessionSummary(found.session, found.subagents, now)
      const room = Math.max(0, e.props.bodyColumns - DETAILS_INDENT)
      // One cell per task, coloured by state, as the band draws them.
      const cells = summary === null || summary.total === 0 ? null : bandCells(found?.session.taskList ?? summary.tasks, r.state === 'needs-you', Math.min(STATE_CELLS, room))
      const doneText = summary === null || cells === null ? '' : ` ${String(summary.done)}/${String(summary.total)}`
      const page = r.agent.kind === 'session' ? pageUrlOf(snapshot, r.agent.sessionId) : null
      return (
        <Box flexDirection="column" marginLeft={DETAILS_INDENT}>
          <Text dimColor>{`Where     ${r.agent.repo.name} ${r.agent.place.kind === 'worktree' ? '⎇ worktree' : '⑂ branch'} ${r.agent.place.name}`}</Text>
          {cells !== null && (
            <Box flexDirection="row">
              {cells.map((c, i) => <Text key={String(i)} color={cellColor(c)}>{GLYPH.cell}</Text>)}
              <Text color={stateColour(r.state)}>{doneText}</Text>
            </Box>
          )}
          {summary !== null && <Text dimColor>{kpiLine(summary, now)}</Text>}
          {page !== null && <Text dimColor>{`Monitor: ${page}`}</Text>}
          {r.agent.monitorUrl !== undefined && <Text dimColor>{`Task page: ${r.agent.monitorUrl}`}</Text>}
        </Box>
      )
    }

    /**
     * A session's activity chart from its tool calls (`sessionActivity`), the newest bars that fit, as the sidebar's head
     * line. One block glyph per bar, one column each: the terminal has one text size. Tones come from the tokens.
     */
    const chart = (r: ModRibbon) => {
      if (r.agent.kind !== 'session') return null
      const session = parseAgent(r.agent)
      const bars = session === null ? [] : terminalBars(sessionActivity(session, now), e.props.bodyColumns - HEAD_ROOM)
      if (bars.length === 0) return null
      return (
        <Box flexDirection="row" flexShrink={0}>
          {toneRuns(bars).map((b, i) => <Text key={String(i)} color={PALETTE.dark[b.tone]}>{b.glyph}</Text>)}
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
            {badge(r, r.agent.repo.name)}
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

    /** A repository heading as in the tab: fold arrow, letter badge, name, running and waiting counts. */
    const group = (g: ModGroup) => {
      if (g.repo === '') return <Box flexDirection="column">{g.ribbons.map(ribbon)}</Box>
      const shut = (ui.collapsed ?? []).includes(g.repo)
      return (
        <Box flexDirection="column" marginTop={1}>
          <Button key={`grp:${g.repo}`} plain onPress={() => update($, uiAtom, (u) => ({ ...cur(u), collapsed: toggle(cur(u).collapsed, g.repo) }))}>
            <Text dimColor>{shut ? '▸ ' : '▾ '}</Text>
            {badge(g.ribbons[0], g.repo, true)}
            <Text bold>{` ${g.repo} `}</Text>
            <Text color={stateColour('running')}>{`${AGENT_STATE_GLYPH.running} ${String(g.running)}`}</Text>
            {g.needsYou > 0 && <Text color={stateColour('needs-you')}>{` ${AGENT_STATE_GLYPH['needs-you']} ${String(g.needsYou)}`}</Text>}
          </Button>
          {!shut && g.ribbons.map(ribbon)}
        </Box>
      )
    }

    const c = view.counts
    return (
      <Box flexDirection="column">
        {header}
        {view.needsYou.length > 0 && (
          <Box flexDirection="column" borderStyle="round" borderColor={REVIEW} paddingX={1} marginTop={1}>
            {view.needsYou.map((r) => (
              <Text color={REVIEW}>{`? ${r.agent.name} · ${r.agent.repo.name}: ${r.agent.question ?? 'Claude is waiting for you'}`}</Text>
            ))}
          </Box>
        )}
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
