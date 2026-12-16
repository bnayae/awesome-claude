// The monitor in Claude's own panel: one row in the band above the prompt, beside the model and the
// status line, for every session. The link opens the session's Herd page on this machine (a local
// `http://localhost` address (`127.0.0.1` when the service could not hold `::1`) from the snapshot's `pages`). Its progress shows when the session has tasks,
// "waiting for you" only while a question is open. After a turn ends the session is in `history`; the row stays,
// drawn from its newest history entry. No page for this session, no row.
// It draws from the snapshot the poll loop keeps (mod.tsx), so it needs no state of its own.
import { atom, read } from 'claude-code'
import type { On } from 'claude-code'

import { openInBrowser } from './browser'
import { GLYPH, isFinished, PALETTE, TASK_STATE_TONE, TASK_STATES, type TaskState, type Tone } from './lib/herd-view.js'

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
    ...(taskStates.length > 0 ? { taskStates } : {}),
    ...(step !== undefined ? { step } : {}),
    ...(question !== undefined ? { question } : {}),
  }
}

/** The band draws at most this many cells. */
const BAND_CELLS = 10

export type BandCell = 'done' | 'running' | 'waiting' | 'failed' | 'skipped' | 'pending'

/** A cell takes its task state's tone; a cell that waits for you is review (amber). */
const CELL_TONE: Readonly<Record<BandCell, Tone>> = {
  done: TASK_STATE_TONE.done,
  running: TASK_STATE_TONE.running,
  waiting: 'review',
  failed: TASK_STATE_TONE.failed,
  skipped: TASK_STATE_TONE.skipped,
  pending: TASK_STATE_TONE.pending,
}
/** The terminal has no theme signal, so the band uses the dark palette. */
export const cellColor = (c: BandCell): string => PALETTE.dark[CELL_TONE[c]]
/** Which state a cell shows when tasks share it: the higher rank wins. */
const CELL_RANK: Readonly<Record<BandCell, number>> = { waiting: 6, failed: 5, running: 4, done: 3, skipped: 2, pending: 1 }

function cellOf(state: TaskState, waiting: boolean): BandCell {
  switch (state) {
    case 'blocked': return 'waiting'
    case 'running':
    case 'review':
    case 'fixing': return waiting ? 'waiting' : 'running'
    case 'done':
    case 'failed':
    case 'skipped':
    case 'pending': return state
  }
}

/**
 * One cell per task, at most `max`: more tasks share cells in order, and the worst state wins
 * (waiting, failed, running, done, skipped, pending). `waiting`: the session has an open question or ask,
 * so every running, review or fixing task shows as waiting.
 */
export function bandCells(tasks: readonly { state: TaskState }[], waiting: boolean, max = BAND_CELLS): readonly BandCell[] {
  const cells = tasks.map((t) => cellOf(t.state, waiting))
  if (cells.length <= max) return cells
  return Array.from({ length: max }, (_, i) => {
    const group = cells.slice(Math.floor((i * cells.length) / max), Math.floor(((i + 1) * cells.length) / max))
    return group.reduce((worst, c) => (CELL_RANK[c] > CELL_RANK[worst] ? c : worst))
  })
}

const OK = PALETTE.dark.ok
const RUN = PALETTE.dark.run
const REVIEW = PALETTE.dark.review

export function registerMonitorBand(on: On): void {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    // The mod reaches the service on this machine with its own `$.http.fetch`, so it runs on this machine.
    // The engine has no field for "shown on a remote surface" (`isWorkspaceRemote` is about the workspace).
    const m = monitorOf(await read($, snapshotAtom), await $.session.id(), true)
    if (m === null) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const all = m.total > 0 && m.done === m.total
    const cells = m.taskStates === undefined ? null : bandCells(m.taskStates.map((state) => ({ state })), m.waiting)
    const fallbackFilled = m.total === 0 ? 0 : Math.round((m.done / m.total) * BAND_CELLS)
    const waitingAt = cells?.flatMap((c, i) => (c === 'waiting' ? [i] : [])) ?? []
    // The terminal has one text size and draws ✋ two columns wide, so it shows one hand, over the first waiting
    // task (spec 10, terminal limits). Other surfaces show a small hand over every waiting task.
    const hands = e.surface === 'terminal' ? waitingAt.slice(0, 1) : waitingAt
    const lastHand = hands.at(-1)
    return (
      <Box flexDirection="row" gap={1} alignItems="flex-end">
        <Text color={all ? OK : RUN}>◉</Text>
        <Text bold>{m.total > 0 ? 'Task monitor' : 'Session monitor'}</Text>
        {cells !== null ? (
          <Box flexDirection="column">
            {lastHand !== undefined ? (
              // Built from the current cells on every render, so a hand goes away once its task stops waiting.
              // Column i of this line is cell i: the spaces stay at body size and `mono` makes a space as wide as a ■.
              <Text color={cellColor('waiting')} mono>
                {Array.from({ length: lastHand + 1 }, (_, i) => (hands.includes(i) ? <Text key={String(i)} size="caption">{GLYPH.waitMark}</Text> : ' '))}
              </Text>
            ) : null}
            <Box flexDirection="row">
              {cells.map((c, i) => <Text key={String(i)} color={cellColor(c)} mono>{GLYPH.cell}</Text>)}
            </Box>
          </Box>
        ) : m.total > 0 ? (
          <Box flexDirection="row">
            <Text color={cellColor('done')}>{GLYPH.cell.repeat(fallbackFilled)}</Text>
            <Text color={cellColor('pending')}>{GLYPH.cell.repeat(BAND_CELLS - fallbackFilled)}</Text>
          </Box>
        ) : null}
        {m.total > 0 ? <Text dimColor>{`${String(m.done)}/${String(m.total)} tasks`}</Text> : null}
        {m.total === 0 && m.step !== undefined ? <Text dimColor wrap="truncate-end">{m.step}</Text> : null}
        {m.question !== undefined ? <Text color={REVIEW} wrap="truncate-end">{`? waiting for you · ${m.question}`}</Text> : null}
        <Button key="open-monitor" plain onPress={() => openInBrowser($, m.url)}>
          <Text>Open monitor ↗</Text>
        </Button>
      </Box>
    )
  })
}
