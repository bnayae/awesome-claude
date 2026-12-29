// The Herd pane's agent row on app surfaces (Claude Desktop, the VS Code chat panel, any surface but the
// terminal whose table has `Svg`), drawn as the VS Code sidebar's ribbon: the state icon and the mini chart
// as drawings from the model, the summary, and for a session with tasks the sub line and the state bar.
// An open row shows the sidebar's card under it: chips, the full chart, the KPI grid, the task list
// (pane-app-tasks.tsx), the Monitor button, the task page link and the subagent rows. Every colour, glyph and word comes from the model
// (lib/herd-view.js). Over the rows, the needs-you strip (`appStrip`). The pane never acts on another session: the
// name only opens and closes the row, and Monitor only opens the session's page in the browser. pane.tsx picks this
// row; nothing here runs at load.
import type { ElementTable, RenderElement } from 'claude-code'

import type { HerdModUi } from '../types'
import {
  activityChartSvg, AGENT_STATE_GLYPH, AGENT_STATE_TONE, AUTO_WAIT_WORDS, autoLineStep, BAND_WORDS, barSizeText, cardChips, cardIsEmpty, chartEndText, formatClock, GLYPH,
  headLineNow, INK, isMonitorUrl, kpiCells, needsYouLine, PALETTE, pctDoneText, ROW_WORDS, sessionActivity, sessionMarks, sessionSummary, stateBarParts,
  stateIconSvg, TASK_STATE_TONE, waitRingSvg,
  type ActivityLevels, type Agent, type AutoLine, type CardChip, type ModRibbon, type SessionSummary,
} from './lib/herd-view.js'
import { pageUrlOf } from './monitor-band'
import { appTaskList } from './pane-app-tasks'
import { badge, sessionOf, subagentsOf, SUMMARY_LINES, toggle } from './pane'

/** The elements an app ribbon draws with. */
export type AppTable = Pick<ElementTable<'desktop'>, 'Box' | 'Text' | 'Button' | 'Svg' | 'Link' | 'Progress'>

/**
 * What an app ribbon reads: one per render. It holds no `$`: the engine refuses `$` put in an object
 * (`claude plugin validate`), so an act on `$` comes in as a function, as `setUi` does.
 */
export interface AppPane {
  readonly table: AppTable
  readonly ui: HerdModUi
  readonly snapshot: string
  readonly agents: readonly Agent[]
  readonly now: number
  readonly setUi: (change: (u: HerdModUi) => HerdModUi) => Promise<void>
  /** Opens an address in the system browser (`openInBrowser`). */
  readonly open: (url: string) => Promise<void>
  /** The countdown lines of the waiting rows, by agent id (`autoLines`). */
  readonly lines: ReadonlyMap<string, AutoLine>
  /** The session this pane runs in: only its row has `I'll answer`. Null when no wait runs. */
  readonly ownSession: string | null
  /** `I'll answer`: ends the wait of the pane's own session. */
  readonly hold: (r: ModRibbon, line: AutoLine) => Promise<void>
  /** The recent answers of an open row (`recentAnswers`). */
  readonly recent: (id: string) => RenderElement | null
}

/**
 * The owner's choice (2026-12-23, seen in the VS Code chat panel): the icon drawing holds only the ring, and the
 * state glyph is Text after it. True draws the glyph and the wait mark inside the drawing instead.
 */
const GLYPH_IN_SVG: boolean = false

/** The state bar's height in cells: the engine's thin level bar on a graphical surface (the sidebar's is 8 px). */
const BAR_HEIGHT = 0.3

/** The KPI grid's cells in one row. */
const KPI_COLUMNS = 2

/** A state icon: the drawing, then (with `GLYPH_IN_SVG` off) the state glyph in its tone and the wait mark. */
function stateIcon(p: AppPane, r: ModRibbon): RenderElement {
  const { Box, Text, Svg } = p.table
  const palette = PALETTE.dark
  // The icon's fixed box keeps the names in one column, also with no ring; its alt text says the state.
  const icon = stateIconSvg(r.state, r.agent.tasks, palette, GLYPH_IN_SVG)
  return (
    <Box flexDirection="row" flexShrink={0} alignItems="center">
      <Svg source={icon.source} alt={icon.alt} width={icon.width} height={icon.height} />
      {!GLYPH_IN_SVG && <Text color={palette[AGENT_STATE_TONE[r.state]]}>{AGENT_STATE_GLYPH[r.state]}</Text>}
      {!GLYPH_IN_SVG && r.state === 'needs-you' && <Text>{GLYPH.waitMark}</Text>}
    </Box>
  )
}

/** One chip of the card (`cardChips`). The spark (the sidebar's per-second sparkline) is left out before this. */
function chip(p: AppPane, c: CardChip, id: string): RenderElement | null {
  const { Box, Text, Progress } = p.table
  switch (c.kind) {
    case 'place':
      return (
        <Box key={`chip:${id}:place`} flexDirection="row" gap={1}>
          {c.repo !== undefined && <Text bold size="caption">{c.repo}</Text>}
          <Text size="caption">{c.text}</Text>
        </Box>
      )
    case 'tasks':
      return (
        <Box key={`chip:${id}:tasks`}>
          <Progress label={c.title} value={c.done} max={c.total} valueText={c.text} />
        </Box>
      )
    case 'errors':
      return <Text key={`chip:${id}:errors`} color={PALETTE.dark.block} size="caption">{c.text}</Text>
    case 'tokens':
      return <Text key={`chip:${id}:tokens`} size="caption">{c.text}</Text>
    case 'spark':
      return null
  }
}

/** The session's card body, as the sidebar's: the full chart with its start, bar size and end, the KPI grid, then the task list. */
function cardBody(p: AppPane, a: ModRibbon['agent'], session: Agent | undefined, levels: ActivityLevels | undefined, summary: SessionSummary): RenderElement {
  const { Box, Text, Svg } = p.table
  const chart = session === undefined || levels === undefined ? null : activityChartSvg(levels, 'full', sessionMarks(session, levels, p.now), p.now, PALETTE.dark)
  const cells = kpiCells(summary.kpis, p.now)
  const rows = [cells.slice(0, KPI_COLUMNS), cells.slice(KPI_COLUMNS, 2 * KPI_COLUMNS)]
  return (
    <Box flexDirection="column" gap={1}>
      {chart !== null && levels !== undefined && (
        <Box flexDirection="column" alignSelf="flex-start">
          <Svg source={chart.source} alt={chart.alt} width={chart.width} height={chart.height} />
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text dimColor size="caption" tabular>{formatClock(levels.fromMs, p.now)}</Text>
            <Text dimColor size="caption">{barSizeText(levels.barMinutes)}</Text>
            <Text dimColor size="caption" tabular>{chartEndText(levels.toMs, p.now)}</Text>
          </Box>
        </Box>
      )}
      {rows.map((row, i) => (
        <Box key={`kpi:${a.id}:${String(i)}`} flexDirection="row" gap={1}>
          {row.map(([label, value]) => (
            <Box key={`kpi:${a.id}:${label}`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Text dimColor size="caption">{label}</Text>
              <Text tabular>{value}</Text>
            </Box>
          ))}
        </Box>
      ))}
      {appTaskList(p, a, summary)}
    </Box>
  )
}

/**
 * The open row's card, in the sidebar's order: the chips, the session's card body, the Monitor button (only with a
 * local page) then the claude.ai task page link (only an address `isMonitorUrl` takes), then the subagent rows. With
 * nothing to show, `ROW_WORDS.nothing` and the links. The local page's address holds its token: it is never drawn,
 * only opened.
 */
function appCard(p: AppPane, r: ModRibbon, session: Agent | undefined, levels: ActivityLevels | undefined, summary: SessionSummary | null): RenderElement {
  const { Box, Text, Button, Link } = p.table
  const a = r.agent
  // The pane has no drawing for the spark: a card with only a spark says `ROW_WORDS.nothing`, never draws blank.
  const chips = cardChips(a, p.ui.grouping ?? 'repo', summary).filter((c) => c.kind !== 'spark')
  const page = a.kind === 'session' ? pageUrlOf(p.snapshot, a.sessionId) : null
  const taskPage = a.monitorUrl !== undefined && isMonitorUrl(a.monitorUrl) ? a.monitorUrl : null
  const links = taskPage === null && page === null ? null : (
    <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
      {page !== null && (
        <Button key={`monitor:${a.id}`} onPress={() => p.open(page)}>
          <Text>{ROW_WORDS.monitor}</Text>
        </Button>
      )}
      {taskPage !== null && <Link href={taskPage} label={ROW_WORDS.taskPage} />}
    </Box>
  )
  if (cardIsEmpty(chips, r.subagents.length, summary)) {
    return (
      <Box flexDirection="column">
        <Text dimColor>{ROW_WORDS.nothing}</Text>
        {links}
        {p.recent(a.id)}
      </Box>
    )
  }
  return (
    <Box flexDirection="column" gap={1}>
      {chips.length > 0 && <Box flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">{chips.map((c) => chip(p, c, a.id))}</Box>}
      {summary !== null && cardBody(p, a, session, levels, summary)}
      {links}
      {r.subagents.length > 0 && (
        <Box flexDirection="column">
          {r.subagents.map((sub) => (
            <Box key={`sub:${sub.agent.id}`} flexDirection="row" gap={1} alignItems="center">
              {stateIcon(p, sub)}
              {badge(Text, sub, sub.agent.repo.name)}
              <Box flexShrink={1} minWidth={0}>
                <Text wrap="truncate-end">{sub.agent.name}</Text>
              </Box>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text color={INK.nowStep} wrap="truncate-end">{sub.now}</Text>
              </Box>
              <Text dimColor tabular>{sub.elapsed}</Text>
            </Box>
          ))}
        </Box>
      )}
      {p.recent(a.id)}
    </Box>
  )
}

/** The countdown line under a waiting row: the ring in still steps, the words, and on the own session's row `I'll answer`. An empty row once the wait is over. */
function autoLine(p: AppPane, r: ModRibbon): RenderElement | null {
  const { Box, Text, Button, Svg } = p.table
  const line = p.lines.get(r.agent.id)
  if (line === undefined) return null
  if (line.over) return <Box key={`auto-gone:${r.agent.id}`}><Text size="caption"> </Text></Box>
  const ring = waitRingSvg(autoLineStep(line, p.now), AUTO_WAIT_WORDS.line)
  return (
    <Box key={`auto:${r.agent.id}`} flexDirection="row" gap={1} alignItems="center">
      <Svg source={ring.source} alt={ring.alt} width={ring.width} height={ring.height} />
      <Text dimColor size="caption">{AUTO_WAIT_WORDS.line}</Text>
      <Box flexGrow={1} />
      {r.agent.sessionId === p.ownSession && (
        <Button key={`auto-hold:${r.agent.id}`} plain onPress={() => p.hold(r, line)}>
          <Text size="caption">{AUTO_WAIT_WORDS.hold}</Text>
        </Button>
      )}
    </Box>
  )
}

/**
 * The needs-you strip, as the sidebar's (`stripRow`): per waiting session its state icon, `ROW_WORDS.needsYou`, the
 * line `name · repo: question`, and the Monitor button when its session has a local page (a subagent's
 * row opens its session's page). The sidebar's Allow, Deny
 * and Open chat are left out: the pane never acts on another session. The line wraps to `SUMMARY_LINES` lines: the
 * pane has no tooltip for the rest of a long question. The page's address holds its token: it is only opened, never drawn.
 */
export function appStrip(p: AppPane, rows: readonly ModRibbon[]): RenderElement {
  const { Box, Text, Button } = p.table
  const palette = PALETTE.dark
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={palette.review} paddingX={1} marginTop={1}>
      {rows.map((r) => {
        const a = r.agent
        // A subagent's `sessionId` is its session's: its row opens that session's page, as the sidebar's does.
        const page = pageUrlOf(p.snapshot, a.sessionId)
        return (
          <Box key={`strip:${a.id}`} flexDirection="column">
            <Box flexDirection="row" gap={1} alignItems="center">
              {stateIcon(p, r)}
              <Text color={palette.review} size="caption">{ROW_WORDS.needsYou}</Text>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text wrap="wrap" maxLines={SUMMARY_LINES}>{needsYouLine(a)}</Text>
              </Box>
              {page !== null && (
                <Button key={`strip-monitor:${a.id}`} onPress={() => p.open(page)}>
                  <Text>{ROW_WORDS.monitor}</Text>
                </Button>
              )}
            </Box>
            {autoLine(p, r)}
          </Box>
        )
      })}
    </Box>
  )
}

/**
 * One agent row: the head line (icon, avatar, name to press, what it does now, the needs-you pill, the mini chart,
 * elapsed), then the summary, then for a session with tasks `repo · place · N% done` and the state bar with
 * `done/total`. When open, the card under it (`appCard`).
 */
export function appRibbon(p: AppPane, r: ModRibbon): RenderElement {
  const { Box, Text, Button, Svg } = p.table
  const palette = PALETTE.dark
  const a = r.agent
  const session = sessionOf(p.agents, r)
  const levels = session === undefined ? undefined : sessionActivity(session, p.now)
  const chart = session === undefined || levels === undefined ? null : activityChartSvg(levels, 'mini', sessionMarks(session, levels, p.now), p.now, palette)
  const summary = session === undefined ? null : sessionSummary(session, subagentsOf(p.agents, session), p.now)
  const place = a.place.name === '' ? [] : [a.place.name]
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={1} alignItems="center">
        {stateIcon(p, r)}
        {badge(Text, r, a.repo.name)}
        <Box flexShrink={1} minWidth={0}>
          <Button key={`rib:${a.id}`} plain onPress={() => p.setUi((u) => ({ ...u, expanded: toggle(u.expanded, a.id) }))}>
            <Text bold wrap="truncate-end">{a.name}</Text>
          </Button>
        </Box>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text color={INK.nowStep} wrap="truncate-end">{headLineNow(r)}</Text>
        </Box>
        {/* The sidebar's rule is question or ask; opening an ask sets the question too (model applyAskOpen). */}
        {a.question !== undefined && <Text color={palette.review} size="caption">{ROW_WORDS.needsYou}</Text>}
        {chart !== null && (
          <Box flexShrink={0}>
            <Svg source={chart.source} alt={chart.alt} width={chart.width} height={chart.height} />
          </Box>
        )}
        <Text dimColor tabular>{r.elapsed}</Text>
      </Box>
      {a.kind === 'session' && a.task !== undefined && <Text dimColor wrap="wrap" maxLines={SUMMARY_LINES}>{a.task}</Text>}
      {summary !== null && summary.total > 0 && (
        <Box flexDirection="column">
          <Text dimColor wrap="truncate-end">{[a.repo.name, ...place, pctDoneText(summary.pct)].join(BAND_WORDS.join)}</Text>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Box flexDirection="row" flexGrow={1} height={BAR_HEIGHT}>
              {stateBarParts(summary.counts, summary.total).map((part) => (
                <Box key={`bar:${a.id}:${part.state}`} width={`${String(part.percent)}%`} height={BAR_HEIGHT} backgroundColor={palette[TASK_STATE_TONE[part.state]]} />
              ))}
            </Box>
            <Text tabular>{`${String(summary.done)}/${String(summary.total)}`}</Text>
          </Box>
        </Box>
      )}
      {p.ui.expanded.includes(a.id) && appCard(p, r, session, levels, summary)}
    </Box>
  )
}
