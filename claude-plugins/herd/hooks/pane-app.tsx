// The Herd pane's agent row on app surfaces (Claude Desktop, the VS Code chat panel, any surface but the
// terminal whose table has `Svg`), drawn as the VS Code sidebar's ribbon: the state icon and the mini chart
// as drawings from the model, the summary, and for a session with tasks the sub line and the state bar.
// Every colour, glyph and word comes from the model (lib/herd-view.js). The pane never acts on another
// session: the name only opens and closes the row. pane.tsx picks this row; nothing here runs at load.
import type { ElementTable, RenderElement } from 'claude-code'

import type { HerdModUi } from '../types'
import {
  activityChartSvg, AGENT_STATE_GLYPH, AGENT_STATE_TONE, BAND_WORDS, GLYPH, headLineNow, INK, PALETTE, pctDoneText, ROW_WORDS,
  sessionActivity, sessionMarks, sessionSummary, stateBarParts, stateIconSvg, TASK_STATE_TONE,
  type Agent, type ModRibbon,
} from './lib/herd-view.js'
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
}

/**
 * The owner's choice (2026-12-23, seen in the VS Code chat panel): the icon drawing holds only the ring, and the
 * state glyph is Text after it. True draws the glyph and the wait mark inside the drawing instead.
 */
const GLYPH_IN_SVG: boolean = false

/** The state bar's height in cells: the engine's thin level bar on a graphical surface (the sidebar's is 8 px). */
const BAR_HEIGHT = 0.3

/**
 * One agent row: the head line (icon, avatar, name to press, what it does now, the needs-you pill, the mini chart,
 * elapsed), then the summary, then for a session with tasks `repo · place · N% done` and the state bar with
 * `done/total`. Nothing under it when open: the card comes later.
 */
export function appRibbon(p: AppPane, r: ModRibbon): RenderElement {
  const { Box, Text, Button, Svg } = p.table
  const palette = PALETTE.dark
  const a = r.agent
  // The icon's fixed box keeps the names in one column, also with no ring; its alt text says the state.
  const icon = stateIconSvg(r.state, a.tasks, palette, GLYPH_IN_SVG)
  const session = sessionOf(p.agents, r)
  const levels = session === undefined ? undefined : sessionActivity(session, p.now)
  const chart = session === undefined || levels === undefined ? null : activityChartSvg(levels, 'mini', sessionMarks(session, levels, p.now), p.now, palette)
  const summary = session === undefined ? null : sessionSummary(session, subagentsOf(p.agents, session), p.now)
  const place = a.place.name === '' ? [] : [a.place.name]
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexDirection="row" flexShrink={0} alignItems="center">
          <Svg source={icon.source} alt={icon.alt} width={icon.width} height={icon.height} />
          {!GLYPH_IN_SVG && <Text color={palette[AGENT_STATE_TONE[r.state]]}>{AGENT_STATE_GLYPH[r.state]}</Text>}
          {!GLYPH_IN_SVG && r.state === 'needs-you' && <Text>{GLYPH.waitMark}</Text>}
        </Box>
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
    </Box>
  )
}
