// The monitor in Claude's own panel: one row in the band above the prompt, beside the model and the
// status line, for every session. The link opens the session's Herd page on this machine (a local
// `http://localhost` address (`127.0.0.1` when the service could not hold `::1`) from the snapshot's `pages`). Its progress shows when the session has tasks,
// "waiting for you" only while a question is open. After a turn ends the session is in `history`; the row stays,
// drawn from its newest history entry. No page for this session, no row.
// It draws from the snapshot the poll loop keeps (mod.tsx), so it needs no state of its own.
import { atom, read } from 'claude-code'
import type { BoxProps, ElementConstructor, On, RenderElement, RenderSurface, TextProps } from 'claude-code'

import { openInBrowser } from './browser'
import { AGENT_STATE_GLYPH, AGENT_STATE_TONE, BAND_WORDS, bandTasks, GLYPH, isFinished, PALETTE, parseTaskList, stateBarCells, TASK_STATE_GLYPH, TASK_STATE_LABEL, TASK_STATE_TONE, TASK_STATES, taskWaits, type BandTasks, type TaskState } from './lib/herd-view.js'

const snapshotAtom = atom({ plugin: 'herd', key: 'snapshot' } as const, '')

export type Monitor = {
  readonly url: string
  readonly taskPage?: string
  readonly done: number
  readonly total: number
  readonly step?: string
  readonly question?: string
  /** The states of the session's task list, when it has one. */
  readonly taskStates?: readonly TaskState[]
  /** The session has an open question or ask: it waits for the user. */
  readonly waiting: boolean
  /** The current milestone, the working tasks and the blocked ones, from the session's task list. */
  readonly picture: BandTasks
  /** Subagents of this session that run now, plus its running background shell jobs. */
  readonly workingCount: number
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)
const isTaskState = (v: unknown): v is TaskState => TASK_STATES.some((s) => s === v)
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined)

/** An https address only: the task page (a claude.ai artifact) is linked on no other scheme. */
function httpsUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null
  try {
    return new URL(v).protocol === 'https:' ? v : null
  } catch {
    return null
  }
}

/** A session page only on this machine: `http://localhost:<port>/m/<sessionId>`, or the same on `127.0.0.1`. No credentials. */
function localPage(v: unknown, sessionId: string): string | null {
  if (typeof v !== 'string') return null
  try {
    const u = new URL(v)
    const host = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
    return u.protocol === 'http:' && host && u.username === '' && u.password === '' && u.pathname === `/m/${encodeURIComponent(sessionId)}` ? v : null
  } catch {
    return null
  }
}

function parseSnapshot(snapshotText: string): Record<string, unknown> | null {
  try {
    const snapshot: unknown = JSON.parse(snapshotText)
    return isRecord(snapshot) ? snapshot : null
  } catch {
    return null
  }
}

/** The Herd page of this session from a `GET /snapshot` body (as text): only its own `pages` entry, and only if local. */
export function pageUrlOf(snapshotText: string, sessionId: string): string | null {
  const pages = parseSnapshot(snapshotText)?.['pages']
  return isRecord(pages) ? localPage(pages[sessionId], sessionId) : null
}

/**
 * This session's monitor from a `GET /snapshot` body (as text), or null when it has none.
 * `local`: the Herd page is the link, and the https `monitorUrl` is kept as `taskPage`.
 * Not local: the https `monitorUrl` is the only link.
 */
export function monitorOf(snapshotText: string, sessionId: string, local: boolean): Monitor | null {
  const snapshot = parseSnapshot(snapshotText)
  if (snapshot === null || !isRecord(snapshot['state'])) return null
  const agents = snapshot['state']['agents']
  const running = isRecord(agents) ? agents[sessionId] : undefined
  // Between turns the session sits in history (newest first); its last turn has ended, so no question waits.
  const history = snapshot['state']['history']
  const ended = isRecord(running) || !Array.isArray(history) ? undefined : history.find((h) => isRecord(h) && h['id'] === sessionId)
  const agent = isRecord(running) ? running : ended
  if (!isRecord(agent)) return null
  const taskPage = httpsUrl(agent['monitorUrl'])
  const page = local ? pageUrlOf(snapshotText, sessionId) : taskPage
  if (page === null) return null
  const tasks = isRecord(agent['tasks']) ? agent['tasks'] : {}
  const list = Array.isArray(agent['taskList']) ? agent['taskList'] : []
  const taskStates = list.flatMap((t): TaskState[] => (isRecord(t) && isTaskState(t['state']) ? [t['state']] : []))
  // A task list gives the counts itself: done and skipped both count as finished.
  const total = taskStates.length > 0 ? taskStates.length : count(tasks['total'])
  const done = taskStates.length > 0 ? taskStates.filter(isFinished).length : Math.min(count(tasks['done']), total)
  // Subagents are `state.agents` entries of this session with no end; shell jobs sit on the session agent.
  const jobs = Array.isArray(agent['shellJobs']) ? agent['shellJobs'] : []
  const runningJobs = jobs.filter((j) => isRecord(j) && j['state'] === 'running').length
  const runningSubagents = isRecord(agents) ? Object.values(agents).filter((a) => isRecord(a) && a['kind'] === 'subagent' && a['sessionId'] === sessionId && a['endedAt'] === undefined).length : 0
  const steps = Array.isArray(agent['recentSteps']) ? agent['recentSteps'] : []
  const step = text(agent['currentStep']) ?? text(steps.at(-1))
  const question = agent === running ? text(agent['question']) : undefined
  const waiting = agent === running && (question !== undefined || isRecord(agent['ask']))
  return {
    url: page,
    ...(local && taskPage !== null ? { taskPage } : {}),
    done,
    total,
    waiting,
    picture: bandTasks(parseTaskList(list)),
    workingCount: runningJobs + runningSubagents,
    ...(taskStates.length > 0 ? { taskStates } : {}),
    ...(step !== undefined ? { step } : {}),
    ...(question !== undefined ? { question } : {}),
  }
}

/** The band's line: `M6 4/7 · T6 running · ⛔ T5 waits on you · 2 working`. A blocked task shows only while the session waits. */
export function bandText(m: Monitor): string {
  const { milestone, working, blocked } = m.picture
  const parts = [
    ...(milestone === undefined ? [] : [`${milestone.name} ${String(milestone.done)}/${String(milestone.total)}`]),
    ...working.map((t) => `${t.id} ${TASK_STATE_LABEL[t.state].toLowerCase()}`),
    ...(m.waiting ? blocked.map((id) => `${TASK_STATE_GLYPH.blocked} ${id} ${BAND_WORDS.waits}`) : []),
    m.workingCount > 0 ? `${String(m.workingCount)} ${BAND_WORDS.working}` : BAND_WORDS.idle,
  ]
  return parts.join(BAND_WORDS.join)
}

/** The band draws at most this many cells. */
const BAND_CELLS = 10

/** One task cell: its task state, and whether the task waits for you (a ✋ sits over it). */
export type BandCell = { readonly state: TaskState; readonly waiting: boolean }

/** A cell is its task state's tone, on every surface. The terminal has no theme signal, so the band and pane use the dark palette. */
export const cellColor = (state: TaskState): string => PALETTE.dark[TASK_STATE_TONE[state]]
/** Which state a cell shows when tasks share it: the higher rank wins. */
const CELL_RANK: Readonly<Record<TaskState, number>> = { blocked: 8, failed: 7, fixing: 6, review: 5, running: 4, done: 3, skipped: 2, pending: 1 }

/**
 * One cell per task, at most `max`: more tasks share cells in order, the worst state wins (blocked, failed, fixing,
 * review, running, done, skipped, pending), and a shared cell waits when any of its tasks waits.
 * `sessionWaiting`: the session has an open question or ask.
 */
export function bandCells(tasks: readonly { state: TaskState }[], sessionWaiting: boolean, max = BAND_CELLS): readonly BandCell[] {
  const cells = tasks.map((t): BandCell => ({ state: t.state, waiting: taskWaits(t.state, sessionWaiting) }))
  if (cells.length <= max) return cells
  return Array.from({ length: max }, (_, i) => {
    const group = cells.slice(Math.floor((i * cells.length) / max), Math.floor(((i + 1) * cells.length) / max))
    const worst = group.reduce((w, c) => (CELL_RANK[c.state] > CELL_RANK[w.state] ? c : w))
    return { state: worst.state, waiting: group.some((c) => c.waiting) }
  })
}

/** The two elements the cell row is drawn with, as `$.ui.resolve(e)` hands them out. */
export type CellElements = { readonly Box: ElementConstructor<BoxProps>; readonly Text: ElementConstructor<TextProps> }

/**
 * The task cells of the band and the pane: one ■ per cell in its state tone, with a ✋ over each waiting cell, at
 * caption size. The marker is built from the cells on every render, so a hand goes away once its task stops waiting.
 *
 * Terminal: a marker line above the cell row. Its column i is cell i, since a space and a ■ are each one column. The
 * terminal draws ✋ two columns wide, so it shows one hand, over the first waiting cell (spec 10, terminal limits).
 * Other surfaces: a space and a ■ are not as wide there (the ■ comes from a wider font), so a padded line drifts left.
 * Each cell is its own column instead (`cell-<i>`), its hand stacked right above its ■, bottom-aligned with the rest.
 */
export function taskCells({ Box, Text }: CellElements, cells: readonly BandCell[], surface: RenderSurface): RenderElement {
  if (surface !== 'terminal') {
    return (
      <Box flexDirection="row" alignItems="flex-end">
        {cells.map((c, i) => (
          <Box key={`cell-${String(i)}`} flexDirection="column" alignItems="center">
            {c.waiting ? <Text color={PALETTE.dark.review} size="caption">{GLYPH.waitMark}</Text> : null}
            <Text color={cellColor(c.state)} mono>{GLYPH.cell}</Text>
          </Box>
        ))}
      </Box>
    )
  }
  const hand = cells.findIndex((c) => c.waiting)
  return (
    <Box flexDirection="column">
      {hand >= 0 ? (
        // Column i of this line is cell i: a space and a ■ are one terminal column each.
        <Text color={PALETTE.dark.review} mono>
          {Array.from({ length: hand + 1 }, (_, i) => (i === hand ? <Text key={String(i)} size="caption">{GLYPH.waitMark}</Text> : ' '))}
        </Text>
      ) : null}
      <Box flexDirection="row">
        {cells.map((c, i) => <Text key={String(i)} color={cellColor(c.state)} mono>{GLYPH.cell}</Text>)}
      </Box>
    </Box>
  )
}

/** The band's mark takes the session state tone: amber while it waits for you, ok when every task is finished, else run. */
const markColor = (m: Monitor): string => PALETTE.dark[AGENT_STATE_TONE[m.waiting ? 'needs-you' : m.total > 0 && m.done === m.total ? 'near' : 'running']]

export function registerMonitorBand(on: On): void {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    // The mod reaches the service on this machine with its own `$.http.fetch`, so it runs on this machine.
    // The engine has no field for "shown on a remote surface" (`isWorkspaceRemote` is about the workspace).
    const m = monitorOf(await read($, snapshotAtom), await $.session.id(), true)
    if (m === null) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const cells = m.taskStates === undefined ? null : bandCells(m.taskStates.map((state) => ({ state })), m.waiting)
    const fallback = m.total === 0 ? null : stateBarCells({ done: m.done, total: m.total }, BAND_CELLS)
    return (
      <Box flexDirection="row" gap={1} alignItems="flex-end">
        <Text color={markColor(m)}>◉</Text>
        <Text bold>{m.total > 0 ? 'Task monitor' : 'Session monitor'}</Text>
        {cells !== null ? (
          taskCells({ Box, Text }, cells, e.surface)
        ) : fallback !== null ? (
          <Box flexDirection="row">
            <Text color={cellColor('done')}>{GLYPH.cell.repeat(fallback.filled)}</Text>
            <Text color={cellColor('pending')}>{GLYPH.cell.repeat(fallback.empty)}</Text>
          </Box>
        ) : null}
        {m.total > 0 ? <Text>{`${String(m.done)}/${String(m.total)} tasks`}</Text> : null}
        <Text wrap="truncate-end">{bandText(m)}</Text>
        {m.total === 0 && m.step !== undefined ? <Text dimColor wrap="truncate-end">{m.step}</Text> : null}
        {m.question !== undefined ? <Text color={PALETTE.dark.review} wrap="truncate-end">{`${AGENT_STATE_GLYPH['needs-you']} waiting for you · ${m.question}`}</Text> : null}
        <Button key="open-monitor" plain onPress={() => openInBrowser($, m.url)}>
          <Text>Open monitor ↗</Text>
        </Button>
      </Box>
    )
  })
}
