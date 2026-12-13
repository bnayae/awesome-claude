// The Herd mod (spec 5.3): Herd inside Claude itself, without VS Code. One plugin with the reporter
// hooks (spike S10). This file: the poll loop and the status line. The pane is in pane.tsx.
import { atom, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { HerdConnection } from '../types'
import { askToStop, fetchSnapshot, readServiceInfo, startService, verify, type Verdict } from './connection'
import { modView } from './lib/herd-view.js'
import { registerMonitorBand } from './monitor-band'
import { paneEnabled, registerPane, startPane } from './pane'
import { detectVsCode } from './vscode'
import { STARTING, UNCHECKED } from './defaults'

const snapshotAtom = atom({ plugin: 'herd', key: 'snapshot' } as const, '')
const connectionAtom = atom({ plugin: 'herd', key: 'connection' } as const, STARTING)
const loopAtom = atom({ plugin: 'herd', key: 'loop' } as const, '')
const lastStartAtom = atom({ plugin: 'herd', key: 'lastStart' } as const, 0)
const vscodeAtom = atom({ plugin: 'herd', key: 'vscode' } as const, UNCHECKED)

const OPEN_POLL_MS = 2_000
const CLOSED_POLL_MS = 10_000
const MAX_BACKOFF_MS = 30_000
const START_EVERY_MS = 60_000

/**
 * One poll: find the service, check it, fetch the snapshot. `mayStart` is false on the first poll of
 * a session: the SessionStart hook starts the service then, and two starters would race.
 */
export async function tick($: EngineInterface, mayStart: boolean): Promise<boolean> {
  const info = await readServiceInfo($)
  const verdict: Verdict = info === null ? { ok: false, kind: 'none', reason: 'no Herd service runs yet' } : await verify($, info)
  if (info === null || !verdict.ok) {
    $.ui.status(undefined)
    const reason = verdict.ok ? '' : verdict.reason
    // A newer service is not ours to replace; a refusing one may be a stranger on the port.
    if (!verdict.ok && (verdict.kind === 'newer' || verdict.kind === 'refused')) {
      await update($, connectionAtom, (): HerdConnection => ({ status: 'down', reason }))
      return false
    }
    if (!mayStart) {
      await update($, connectionAtom, (): HerdConnection => STARTING)
      return false
    }
    const now = await $.clock.now()
    const last = (await $.state.get({ plugin: 'herd', key: 'lastStart' } as const)).value ?? 0
    if (last !== 0 && now - last < START_EVERY_MS) {
      await update($, connectionAtom, (): HerdConnection => ({ status: 'down', reason }))
      return false
    }
    await update($, lastStartAtom, () => now)
    if (info !== null && !verdict.ok && verdict.kind === 'old') await askToStop($, info)
    const failed = await startService($)
    await update($, connectionAtom, (): HerdConnection => (failed === null ? STARTING : { status: 'down', reason: failed }))
    return false
  }
  const text = await fetchSnapshot($, info)
  if (text === null) {
    await update($, connectionAtom, (): HerdConnection => ({ status: 'down', reason: 'the service did not send its state' }))
    $.ui.status(undefined)
    return false
  }
  await update($, snapshotAtom, () => text)
  await update($, connectionAtom, (): HerdConnection => ({ status: 'ok' }))
  const view = modView(parse(text), { order: 'needs', expanded: [] }, await $.clock.now())
  if ('error' in view) {
    $.ui.status(undefined)
  } else {
    // Moment 1 inside Claude: `✻ 3 running`, and `? 1` only above zero (spec 6.1).
    $.ui.status(`✻ ${String(view.counts.running)} running${view.counts.needsYou > 0 ? ` · ? ${String(view.counts.needsYou)}` : ''}`)
  }
  return true
}

export function parse(text: string): unknown {
  try {
    const json: unknown = JSON.parse(text)
    return json
  } catch {
    return null
  }
}

/** Polls until a newer loop (after a module reload) takes over: at most one loop runs per session. */
async function loop($: EngineInterface, id: string): Promise<void> {
  let backoff = OPEN_POLL_MS
  for (let n = 0; ; n++) {
    // Any failure in one round (a host call, the network) is one bad round, never the end of the loop:
    // a silently dead loop would leave the last counts on screen as if live.
    try {
      const owner = await $.state.get({ plugin: 'herd', key: 'loop' } as const)
      if (owner.value !== id) return
      const ok = await tick($, n > 0)
      const opened = (await $.state.get({ plugin: 'herd', key: 'paneOpened' } as const)).value === true
      backoff = ok ? (opened ? OPEN_POLL_MS : CLOSED_POLL_MS) : Math.min(backoff * 2, MAX_BACKOFF_MS)
    } catch {
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS)
    }
    await $.clock.sleep(n === 0 ? OPEN_POLL_MS : backoff)
  }
}

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    const id = `${String(await $.clock.now())}-${String(Math.random())}`
    await update($, loopAtom, () => id)
    // Not awaited: Claude's own start must never wait for Herd. An unload (reload, session end) ends
    // the loop by rejecting its sleep; that is not an error.
    void loop($, id).catch(() => undefined)
    // VS Code is looked for once per session (a reload keeps the answer), never while drawing.
    const known = await $.state.get({ plugin: 'herd', key: 'vscode' } as const)
    if (known.value?.checked !== true) {
      void detectVsCode($)
        .then((found) => update($, vscodeAtom, () => found))
        .catch(() => undefined)
    }
    // The /herd command is extra: if registering it fails, polling and the status line go on.
    if (paneEnabled(options)) await startPane($).catch(() => undefined)
    return next(e)
  })
  registerPane(on, options)
  // The task monitor's row above the prompt: drawn only while this session has a monitor page.
  registerMonitorBand(on)
}
