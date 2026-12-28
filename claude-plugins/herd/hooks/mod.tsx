// The Herd mod (spec 5.3): Herd inside Claude itself, without VS Code. One plugin with the reporter
// hooks (spike S10). This file: the poll loop. The pane is in pane.tsx, the automation rules
// pane in auto-pane.tsx, undos and chat answers in undo.ts; the status line, this session's own tasks, in session-tasks.ts.
import { atom, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { HerdConnection } from '../types'
import { registerAutoPane } from './auto-pane'
import { askToStop, fetchSnapshot, readServiceInfo, startService, verify, type Verdict } from './connection'
import { registerMonitorBand } from './monitor-band'
import { paneEnabled, registerPane, startPane } from './pane'
import { registerSessionTasks, restoreStatus } from './session-tasks'
import { registerUndo, startUndo } from './undo'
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
/** The waits before the second and the third look for VS Code, when `code` gave no answer. */
const VSCODE_RETRY_MS = [30_000, 300_000] as const

/**
 * One poll: find the service, check it, fetch the snapshot. `mayStart` is false on the first poll of
 * a session: the SessionStart hook starts the service then, and two starters would race.
 */
export async function tick($: EngineInterface, mayStart: boolean): Promise<boolean> {
  const info = await readServiceInfo($)
  const verdict: Verdict = info === null ? { ok: false, kind: 'none', reason: 'no Herd service runs yet' } : await verify($, info)
  if (info === null || !verdict.ok) {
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
    return false
  }
  await update($, snapshotAtom, () => text)
  await update($, connectionAtom, (): HerdConnection => ({ status: 'ok' }))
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

/**
 * Looks for VS Code and keeps the answer. When `code` gives no answer (a busy machine can outlast
 * its limit), nothing is kept and it looks again after each wait, then stops until the next session.
 */
async function lookForVsCode($: EngineInterface): Promise<void> {
  for (const wait of [0, ...VSCODE_RETRY_MS]) {
    if (wait > 0) await $.clock.sleep(wait)
    const found = await detectVsCode($)
    if (found !== null) {
      await update($, vscodeAtom, () => found)
      return
    }
  }
}

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    const id = `${String(await $.clock.now())}-${String(Math.random())}`
    await update($, loopAtom, () => id)
    // Not awaited: Claude's own start must never wait for Herd. An unload (reload, session end) ends
    // the loop by rejecting its sleep; that is not an error.
    void loop($, id).catch(() => undefined)
    // Not a part of the pane: an undo must work with the pane switched off.
    await startUndo($).catch(() => undefined)
    // VS Code is looked for until it answers, three times a session at most (a reload keeps the
    // answer), never while drawing.
    const known = await $.state.get({ plugin: 'herd', key: 'vscode' } as const)
    if (known.value?.checked !== true) void lookForVsCode($).catch(() => undefined)
    // The status line is this session's own tasks; a reload or a resume brings it back.
    await restoreStatus($).catch(() => undefined)
    // The /herd command is extra: if registering it fails, polling and the status line go on.
    if (paneEnabled(options)) await startPane($).catch(() => undefined)
    return next(e)
  })
  registerPane(on, options)
  // The automation rules pane, opened by /herd:auto.
  registerAutoPane(on, options)
  // The task monitor's row above the prompt: drawn only while this session has a monitor page.
  registerMonitorBand(on)
  // The status line under the prompt: this session's tasks (done, in progress, pending, share done).
  registerSessionTasks(on)
  registerUndo(on)
}
