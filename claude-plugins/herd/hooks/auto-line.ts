// The countdown line of a waiting row in the Herd pane: which rows have one, and `I'll answer`.
import type { EngineInterface } from 'claude-code'

import { fetchSnapshot, readServiceInfo, verify } from './connection'
import { nextAutoLine, questionAutoWait, type AutoLine, type ModRibbon } from './lib/herd-view.js'

// Kept between renders, so a ring never fills again when the end moves. After a reload it starts from the wait's own times.
let drawn: ReadonlyMap<string, AutoLine> = new Map()

/** The countdown lines of the waiting rows, by agent id. */
export function autoLines(rows: readonly ModRibbon[], now: number): ReadonlyMap<string, AutoLine> {
  drawn = new Map(rows.flatMap(({ agent }) => {
    const line = nextAutoLine(drawn.get(agent.id), agent.question, questionAutoWait(agent), now)
    return line === undefined ? [] : [[agent.id, line] as const]
  }))
  return drawn
}

const sending = new Set<string>()

/**
 * Ends one wait, so that the user answers. Returns the snapshot after it, or null when the service did not take it: then
 * nothing changes and the button still works. Never throws.
 */
export async function holdWait($: EngineInterface, sessionId: string, waitId: string): Promise<string | null> {
  if (sending.has(waitId)) return null
  sending.add(waitId)
  try {
    const info = await readServiceInfo($)
    if (info === null || !(await verify($, info)).ok) return null
    const res = await $.http.fetch(`http://127.0.0.1:${String(info.port)}/auto-hold`, {
      method: 'POST',
      headers: { 'x-herd-token': info.token, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, waitId }),
      timeoutMs: 5_000,
    })
    return res.ok ? await fetchSnapshot($, info) : null
  } catch {
    return null
  } finally {
    sending.delete(waitId)
  }
}
