// The monitor in Claude's own panel: one row in the band above the prompt, beside the model and the
// status line, for every session. The link opens the session's Herd page on this machine (a local
// `http://localhost` address (`127.0.0.1` when the service could not hold `::1`) from the snapshot's `pages`). Its progress shows when the session has tasks,
// "waiting for you" only while a question is open. After a turn ends the session is in `history`; the row stays,
// drawn from its newest history entry. No page for this session, no row.
// It draws from the snapshot the poll loop keeps (mod.tsx), so it needs no state of its own.
import { atom, read } from 'claude-code'
import type { On } from 'claude-code'

const snapshotAtom = atom({ plugin: 'herd', key: 'snapshot' } as const, '')

export type Monitor = {
  readonly url: string
  readonly taskPage?: string
  readonly done: number
  readonly total: number
  readonly step?: string
  readonly question?: string
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)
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
  const total = count(tasks['total'])
  const done = Math.min(count(tasks['done']), total)
  const steps = Array.isArray(agent['recentSteps']) ? agent['recentSteps'] : []
  const step = text(agent['currentStep']) ?? text(steps.at(-1))
  const question = agent === running ? text(agent['question']) : undefined
  return {
    url: page,
    ...(local && taskPage !== null ? { taskPage } : {}),
    done,
    total,
    ...(step !== undefined ? { step } : {}),
    ...(question !== undefined ? { question } : {}),
  }
}

/** Ten cells, filled for the share of tasks done. */
export function bar(done: number, total: number): string {
  const filled = total === 0 ? 0 : Math.round((done / total) * 10)
  return '▰'.repeat(filled) + '▱'.repeat(10 - filled)
}

const TEAL = '#3fb9a0'
const RUN = '#d97757'
const AMBER = '#e2a03f'

export function registerMonitorBand(on: On): void {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    // The mod reaches the service on this machine with its own `$.http.fetch`, so it runs on this machine.
    // The engine has no field for "shown on a remote surface" (`isWorkspaceRemote` is about the workspace).
    const m = monitorOf(await read($, snapshotAtom), await $.session.id(), true)
    if (m === null) return next(e)
    const { Box, Text, Link } = $.ui.resolve(e)
    const all = m.total > 0 && m.done === m.total
    return (
      <Box flexDirection="row" gap={1}>
        <Text color={all ? TEAL : RUN}>◉</Text>
        <Text bold>{m.total > 0 ? 'Task monitor' : 'Session monitor'}</Text>
        {m.total > 0 ? <Text color={all ? TEAL : RUN}>{bar(m.done, m.total)}</Text> : null}
        {m.total > 0 ? <Text dimColor>{`${String(m.done)}/${String(m.total)} tasks`}</Text> : null}
        {m.total === 0 && m.step !== undefined ? <Text dimColor wrap="truncate-end">{m.step}</Text> : null}
        {m.question !== undefined ? <Text color={AMBER} wrap="truncate-end">{`? waiting for you · ${m.question}`}</Text> : null}
        <Link href={m.url} label="Open monitor ↗" />
      </Box>
    )
  })
}
