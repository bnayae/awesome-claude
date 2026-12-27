// The automation rules pane (/herd:auto): state, calls and the command. What it draws is in auto-pane-view.tsx, the
// calls to the service in auto-client.ts. The command itself is commands/auto.md, since `$.command.register` takes no
// `:` in a name; the hook here answers it before its text can reach the model.
// The pane loads when it opens, after each act and on Refresh. It never polls the rule files.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, PluginOptions } from 'claude-code'

import type { HerdAutoUi } from '../types'
import { listRules, stopService, trustRules, type AutoCall } from './auto-client'
import { autoPane } from './auto-pane-view'
import { parseAutoRulesView, type AutoChangeAnswer, type AutoRulesView, type AutoTrustRequest } from './lib/herd-view.js'
import { paneEnabled } from './pane'

const IDLE: HerdAutoUi = { busy: false }

const autoUiAtom = atom({ plugin: 'herd', key: 'autoUi' } as const, IDLE, { shape: 'auto-ui-1' })
const autoViewAtom = atom({ plugin: 'herd', key: 'autoView' } as const, '')

const PANE = 'herd-auto'
type Problem = NonNullable<HerdAutoUi['problem']>

const down = (reason: string): Problem => ({ kind: 'down', text: `Herd service not connected: ${reason}` })
const OLD: Problem = { kind: 'old', text: 'The Herd service that runs is older than this plugin and cannot show automation rules.' }
const RESTARTING: Problem = { kind: 'down', text: 'The Herd service is restarting. This can take up to a minute. Then press Refresh.' }

/** The list as it was stored, or null before the first one. */
function storedView(text: string): AutoRulesView | null {
  if (text === '') return null
  try {
    return parseAutoRulesView(JSON.parse(text))
  } catch {
    return null
  }
}

const begun = (ui: HerdAutoUi): HerdAutoUi & { readonly call: number } => ({ ...ui, busy: true, call: (ui.call ?? 0) + 1 })

/** Takes the pane for one call and gives the call's id. Null while another call runs: the check and the set are one update, so two presses cannot both pass. */
async function claim($: EngineInterface): Promise<number | null> {
  let call: number | null = null
  await update($, autoUiAtom, (ui) => {
    call = null
    if (ui.busy) return ui
    const next = begun(ui)
    call = next.call
    return next
  })
  return call
}

/** As `claim`, but also while another call runs, so a call that a reload cut off cannot block the pane for good. */
async function takeOver($: EngineInterface): Promise<number> {
  let call = 0
  await update($, autoUiAtom, (ui) => {
    const next = begun(ui)
    call = next.call
    return next
  })
  return call
}

/** Ends a call: not busy, with its list and its problem, or with none. A draft or a question stays. Does nothing when a newer call has started: that one ends by itself. */
async function settle($: EngineInterface, call: number, problem?: Problem, view?: AutoRulesView): Promise<void> {
  if ((await read($, autoUiAtom)).call !== call) return
  if (view !== undefined) await update($, autoViewAtom, () => JSON.stringify(view))
  await update($, autoUiAtom, (ui): HerdAutoUi => {
    if (ui.call !== call) return ui
    const { problem: _last, ...rest } = ui
    return { ...rest, busy: false, ...(problem === undefined ? {} : { problem }) }
  })
}

async function showList($: EngineInterface, call: number, got: AutoCall<AutoRulesView>): Promise<void> {
  if (got.kind === 'ok') return settle($, call, undefined, got.value)
  await settle($, call, got.kind === 'old' ? OLD : down(got.reason))
}

/** Every answer carries a fresh list, also a refusal. */
async function showAnswer($: EngineInterface, call: number, got: AutoCall<AutoChangeAnswer>): Promise<void> {
  if (got.kind !== 'ok') return showList($, call, got)
  const answer = got.value
  await settle($, call, answer.ok ? undefined : { kind: 'refused', text: `Herd refused this: ${answer.message}.` }, answer.view)
}

async function refresh($: EngineInterface): Promise<void> {
  const call = await claim($)
  if (call !== null) await showList($, call, await listRules($))
}

async function trust($: EngineInterface, scope: AutoTrustRequest['scope'], hash: string): Promise<void> {
  const call = await claim($)
  if (call !== null) await showAnswer($, call, await trustRules($, { scope, hash }))
}

/**
 * Asks the older service to stop. The poll loop then starts the bundled one: it sleeps between two looks, and starts a
 * service at most once a minute, so this can take up to a minute. Runs only on a press.
 */
async function restart($: EngineInterface): Promise<void> {
  const call = await claim($)
  if (call === null) return
  // Another session may have replaced the service since the button was drawn: a good one is not stopped.
  const got = await listRules($)
  if (got.kind !== 'old') return showList($, call, got)
  const failed = await stopService($)
  await settle($, call, failed === null ? RESTARTING : down(failed))
}

/** The plugin option `pane` turns this pane and its command off, as it does the agents pane. */
export function registerAutoPane(on: On, options: PluginOptions): void {
  if (!paneEnabled(options)) return

  on('command.run', { command: 'herd:auto' }, async ($) => {
    const call = await takeOver($)
    await $.ui.open({ id: PANE, title: 'Automation rules' })
    // The pane is open: a failure from here on must not pass the command on to the model.
    await listRules($).then((got) => showList($, call, got)).catch(() => undefined)
    return { text: 'Automation rules pane opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const ui = await read($, autoUiAtom)
    const view = storedView(await read($, autoViewAtom))
    return autoPane({ Box, Text, Button }, view, ui, {
      refresh: () => refresh($),
      trust: (scope, hash) => trust($, scope, hash),
      restart: () => restart($),
    }, Date.now())
  })
}
