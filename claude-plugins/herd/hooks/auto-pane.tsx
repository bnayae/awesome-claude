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
const paneOpenedAtom = atom({ plugin: 'herd', key: 'paneOpened' } as const, false)

const PANE = 'herd-auto'
type Problem = NonNullable<HerdAutoUi['problem']>

const down = (reason: string): Problem => ({ kind: 'down', text: `Herd service not connected: ${reason}` })
const OLD: Problem = { kind: 'old', text: 'The Herd service that runs is older than this plugin and cannot show automation rules.' }
const RESTARTING: Problem = { kind: 'down', text: 'The Herd service is restarting. Press Refresh in a few seconds.' }

/** The list as it was stored, or null before the first one. */
function storedView(text: string): AutoRulesView | null {
  if (text === '') return null
  try {
    return parseAutoRulesView(JSON.parse(text))
  } catch {
    return null
  }
}

/** Takes the pane for one call. False while another call runs: the check and the set are one update, so two presses cannot both pass. */
async function claim($: EngineInterface): Promise<boolean> {
  let mine = false
  await update($, autoUiAtom, (ui) => {
    mine = !ui.busy
    return ui.busy ? ui : { ...ui, busy: true }
  })
  return mine
}

/** Ends a call: not busy, with its problem or with none. A draft or a question stays. */
async function settle($: EngineInterface, problem?: Problem): Promise<void> {
  await update($, autoUiAtom, ({ problem: _last, ...rest }): HerdAutoUi => ({ ...rest, busy: false, ...(problem === undefined ? {} : { problem }) }))
}

async function keepView($: EngineInterface, view: AutoRulesView): Promise<void> {
  await update($, autoViewAtom, () => JSON.stringify(view))
}

async function showList($: EngineInterface, call: AutoCall<AutoRulesView>): Promise<void> {
  if (call.kind === 'ok') await keepView($, call.value)
  await settle($, call.kind === 'ok' ? undefined : call.kind === 'old' ? OLD : down(call.reason))
}

/** Every answer carries a fresh list, also a refusal. */
async function showAnswer($: EngineInterface, call: AutoCall<AutoChangeAnswer>): Promise<void> {
  if (call.kind !== 'ok') return showList($, call)
  const answer = call.value
  await keepView($, answer.view)
  await settle($, answer.ok ? undefined : { kind: 'refused', text: `Herd refused this: ${answer.message}.` })
}

async function refresh($: EngineInterface): Promise<void> {
  if (await claim($)) await showList($, await listRules($))
}

async function trust($: EngineInterface, scope: AutoTrustRequest['scope'], hash: string): Promise<void> {
  if (await claim($)) await showAnswer($, await trustRules($, { scope, hash }))
}

/** Asks the older service to stop; the poll loop then starts the bundled one. Runs only on a press. */
async function restart($: EngineInterface): Promise<void> {
  if (!(await claim($))) return
  // Another session may have replaced the service since the button was drawn: a good one is not stopped.
  const call = await listRules($)
  if (call.kind !== 'old') return showList($, call)
  const failed = await stopService($)
  // The poll loop looks every 2 s instead of 10 s, so the bundled service starts sooner.
  if (failed === null) await update($, paneOpenedAtom, () => true)
  await settle($, failed === null ? RESTARTING : down(failed))
}

/** The plugin option `pane` turns this pane and its command off, as it does the agents pane. */
export function registerAutoPane(on: On, options: PluginOptions): void {
  if (!paneEnabled(options)) return

  on('command.run', { command: 'herd:auto' }, async ($) => {
    // Not `claim`: a call that a reload cut off would leave the pane busy for the rest of the session.
    await update($, autoUiAtom, (ui) => ({ ...ui, busy: true }))
    await $.ui.open({ id: PANE, title: 'Automation rules' })
    // The pane is open: a failure from here on must not pass the command on to the model.
    await listRules($).then((call) => showList($, call)).catch(() => undefined)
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
