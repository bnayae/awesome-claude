// The task monitor (herd:monitor) in Claude's own panel: one row in the band above the prompt, beside
// the model and the status line, while this session has a monitor page. Its progress, "waiting for you"
// only while a question is open, and a link that opens the page. No monitor, no row.
// It draws from the snapshot the poll loop keeps (mod.tsx), so it needs no state of its own.
import { atom, read } from 'claude-code'
import type { On } from 'claude-code'

const snapshotAtom = atom({ plugin: 'herd', key: 'snapshot' } as const, '')

export type Monitor = { readonly url: string; readonly done: number; readonly total: number; readonly question?: string }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

/** The page's address only over https: a remote surface links to nothing else, and nor do we. */
function httpsUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null
  try {
    return new URL(v).protocol === 'https:' ? v : null
  } catch {
    return null
  }
}

/** This session's monitor from a `GET /snapshot` body (as text), or null when it has none. */
export function monitorOf(snapshotText: string, sessionId: string): Monitor | null {
  let snapshot: unknown
  try {
    snapshot = JSON.parse(snapshotText)
  } catch {
    return null
  }
  if (!isRecord(snapshot) || !isRecord(snapshot['state'])) return null
  const agents = snapshot['state']['agents']
  const agent = isRecord(agents) ? agents[sessionId] : undefined
  if (!isRecord(agent)) return null
  const url = httpsUrl(agent['monitorUrl'])
  if (url === null) return null
  const tasks = isRecord(agent['tasks']) ? agent['tasks'] : {}
  const total = count(tasks['total'])
  const done = Math.min(count(tasks['done']), total)
  const q = agent['question']
  const question = typeof q === 'string' && q.trim() !== '' ? q.trim() : undefined
  return question === undefined ? { url, done, total } : { url, done, total, question }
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
    const m = monitorOf(await read($, snapshotAtom), await $.session.id())
    if (m === null) return next(e)
    const { Box, Text, Link } = $.ui.resolve(e)
    const all = m.total > 0 && m.done === m.total
    return (
      <Box flexDirection="row" gap={1}>
        <Text color={all ? TEAL : RUN}>◉</Text>
        <Text bold>Task monitor</Text>
        {m.total > 0 ? <Text color={all ? TEAL : RUN}>{bar(m.done, m.total)}</Text> : null}
        {m.total > 0 ? <Text dimColor>{`${String(m.done)}/${String(m.total)} tasks`}</Text> : null}
        {m.question !== undefined ? <Text color={AMBER} wrap="truncate-end">{`? waiting for you · ${m.question}`}</Text> : null}
        <Link href={m.url} label="Open monitor ↗" />
      </Box>
    )
  })
}
