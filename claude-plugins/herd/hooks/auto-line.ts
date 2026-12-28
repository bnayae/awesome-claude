// The countdown line of a waiting row in the Herd pane: which rows have one.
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
