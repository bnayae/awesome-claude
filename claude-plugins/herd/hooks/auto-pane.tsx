// The automation rules pane (/herd:auto and /herd:auto:rules): state, calls and the commands. What it draws is in
// auto-pane-view.tsx, the calls to the service in auto-client.ts. The commands themselves are commands/auto.md and
// commands/auto/rules.md, since `$.command.register` takes no `:` in a name; the hook here answers them before their
// text can reach the model.
// The pane loads when it opens, after each act and on Refresh. It never polls the rule files.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, PluginOptions } from 'claude-code'

import type { HerdAutoDraft, HerdAutoUi } from '../types'
import { changeRules, listRules, replaceService, stopService, trustRules, type AutoCall, type Restarted } from './auto-client'
import { activatedRules, autoPane, editedRule, storedChange, takesChanges } from './auto-pane-view'
import { openInBrowser } from './browser'
import { AUTO_SCOPES, AUTO_WAIT_DEFAULT_S, AUTO_WAIT_MAX_S, AUTO_WAIT_MIN_S, HERD_DOCS, isWaitSeconds, parseAutoRulesView, type AutoAction, type AutoChangeAnswer, type AutoChangeCode, type AutoRuleChange, type AutoRulesView, type AutoRuleView, type AutoScope, type AutoTrustRequest, type RulePatch, type RuleRef } from './lib/herd-view.js'
import { paneEnabled } from './pane'

const IDLE: HerdAutoUi = { busy: false }

const autoUiAtom = atom({ plugin: 'herd', key: 'autoUi' } as const, IDLE, { shape: 'auto-ui-4' })
// The shape changes with the parts of a rule: a list from an older pane would show a rule without its new part.
const autoViewAtom = atom({ plugin: 'herd', key: 'autoView' } as const, '', { shape: 'auto-view-2' })

const PANE = 'herd-auto'
type Problem = NonNullable<HerdAutoUi['problem']>

const down = (reason: string): Problem => ({ kind: 'down', text: `Herd service not connected: ${reason}` })
const OLD: Problem = { kind: 'old', text: 'The Herd service that runs is older than this plugin and cannot show automation rules.' }
const RESTARTING: Problem = { kind: 'down', text: 'The Herd service is restarting. This can take some seconds.' }
const STUCK: Problem = { kind: 'old', text: 'The older Herd service did not stop. Try again.' }
const CAME_BACK: Problem = { kind: 'old', text: 'Another Herd program started an older service. Update the Herd extension in VS Code, or start a new Claude session. Then press Refresh.' }
const REFUSED: Problem = { kind: 'refused', text: 'Herd refused this request (400). The folder of this session may be gone.' }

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

const isAsking = ({ deleting, confirm }: HerdAutoUi): boolean => deleting !== undefined || confirm !== undefined

/** The state a call starts from, or null when it may not start. */
type Start = (ui: HerdAutoUi) => HerdAutoUi | null

/** For an act on a rule: an open question is answered first. */
const unlessAsking: Start = (ui) => (isAsking(ui) ? null : ui)

/** Takes the pane for one call and gives the call's id. Null while another call runs, or when `start` says no: the checks and the set are one update, so two presses cannot both pass. */
async function claim($: EngineInterface, start: Start = (ui) => ui): Promise<number | null> {
  let call: number | null = null
  await update($, autoUiAtom, (ui) => {
    call = null
    const from = ui.busy ? null : start(ui)
    if (from === null) return ui
    const next = begun(from)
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

interface Outcome {
  readonly problem?: Problem
  readonly view?: AutoRulesView
  /** The change is in the file, so the form that asked for it is done. */
  readonly isSaved?: boolean
  /** The question to ask about `view`. */
  readonly confirm?: HerdAutoUi['confirm']
}

function withoutQuestion({ deleting: _deleting, confirm: _confirm, ...rest }: HerdAutoUi): HerdAutoUi {
  return rest
}

/** The form is gone, and a refusal that was about it. */
function closed({ draft: _draft, problem, ...rest }: HerdAutoUi): HerdAutoUi {
  return problem === undefined || problem.kind === 'refused' ? rest : { ...rest, problem }
}

/** Ends a call: not busy, with its list and its problem, or with none. A draft stays, but for a saved one. An open question goes: it was about the list before this one. Does nothing when a newer call has started: that one ends by itself. */
async function settle($: EngineInterface, call: number, { problem, view, isSaved = false, confirm }: Outcome): Promise<void> {
  if ((await read($, autoUiAtom)).call !== call) return
  if (view !== undefined) await update($, autoViewAtom, () => JSON.stringify(view))
  await update($, autoUiAtom, (ui): HerdAutoUi => {
    if (ui.call !== call) return ui
    const { problem: _last, ...rest } = withoutQuestion(isSaved ? closed(ui) : ui)
    return { ...rest, busy: false, ...(problem === undefined ? {} : { problem }), ...(confirm === undefined ? {} : { confirm }) }
  })
}

async function showList($: EngineInterface, call: number, got: AutoCall<AutoRulesView>): Promise<void> {
  if (got.kind === 'ok') return settle($, call, { view: got.value })
  await settle($, call, { problem: problemOf(got) })
}

function problemOf(got: Exclude<AutoCall<unknown>, { kind: 'ok' }>): Problem {
  if (got.kind === 'old') return OLD
  return got.kind === 'refused' ? REFUSED : down(got.reason)
}

/** What the owner can do about a refused save, after the service's own message. */
const SAVE_HINTS: Partial<Record<AutoChangeCode, string>> = {
  stale: ' The pane now has the new content: check it, then try again.',
  'incomplete-rule': ' To turn a rule on, type its text in When. A rule that answers also needs How to answer. If the file holds a sensitivity that Herd does not show, pick one too. If Herd still refuses it, fix the entry in the file by hand.',
  'bad-id': ' An id has 1 to 64 characters: English letters, digits, - and _. The first one is a letter or a digit.',
  // Only when no question can be asked (`questionOf`).
  activates: ' Herd does not offer to turn them on: the project or a file changed meanwhile, or the text of one of them cannot be shown. Check the list, then try again.',
}

type Refused = Extract<AutoChangeAnswer, { ok: false }>

/** What the files hold after a write that failed. `paths` can be empty, and then only the trust record is wrong. */
function filesText({ code, paths }: Refused): string {
  if (code === 'trust-not-saved') return ' Nothing was changed.'
  if (code !== 'partial-write' || paths === undefined) return ''
  if (paths.length === 0) return ' The rule files are as before, but the trust record could not be put back.'
  return ` These files hold the new content: ${paths.join(', ')}`
}

/** Every answer carries a fresh list, also a refusal. `hints`: what to add to a refusal, by its code. */
async function showAnswer($: EngineInterface, call: number, got: AutoCall<AutoChangeAnswer>, hints: Partial<Record<AutoChangeCode, string>> = {}): Promise<void> {
  if (got.kind !== 'ok') return showList($, call, got)
  const answer = got.value
  if (answer.ok) return settle($, call, { view: answer.view, isSaved: true })
  const text = `Herd refused this: ${answer.message}.${filesText(answer)}${hints[answer.code] ?? ''}`
  await settle($, call, { view: answer.view, problem: { kind: 'refused', text } })
}

async function refresh($: EngineInterface): Promise<void> {
  const call = await claim($)
  if (call !== null) await showList($, call, await listRules($))
}

async function trust($: EngineInterface, request: Omit<AutoTrustRequest, 'cwd'>): Promise<void> {
  const call = await claim($, unlessAsking)
  if (call !== null) await showAnswer($, call, await trustRules($, request))
}

/** The hash of each file the change touches, and of each file of an accepted rule, as the list that was drawn has it. */
function expectedOf(view: AutoRulesView, change: AutoRuleChange, accept: readonly RuleRef[] = []): Partial<Record<AutoScope, string | null>> {
  const expected: Partial<Record<AutoScope, string | null>> = {}
  for (const { scope, hash } of view.files) {
    if (scope === change.scope || (change.kind === 'move' && scope === change.to) || accept.some((ref) => ref.scope === scope)) expected[scope] = hash
  }
  return expected
}

/**
 * The question to ask when the change would also turn on other rules, or null when it cannot be asked: the pane cannot
 * show the text of each rule, or what the change itself touches is no longer what the owner saw in `shown`.
 */
function questionOf(answer: AutoChangeAnswer, shown: AutoRulesView, change: AutoRuleChange): HerdAutoUi['confirm'] | null {
  if (answer.ok || answer.code !== 'activates') return null
  const { view, activates: rules = [] } = answer
  const before = expectedOf(shown, change)
  const now = expectedOf(view, change)
  const isSame = view.root === shown.root && AUTO_SCOPES.every((scope) => before[scope] === now[scope])
  return isSame && activatedRules(view, rules, change) !== null ? { request: JSON.stringify(change), rules } : null
}

/** Sends one change, checked against the list the owner was looking at (`view`). `accept`: the other rules the owner agreed to turn on. */
async function send($: EngineInterface, call: number, view: AutoRulesView, change: AutoRuleChange, accept?: readonly RuleRef[]): Promise<void> {
  const got = await changeRules($, { root: view.root, expected: expectedOf(view, change, accept), changes: [change], ...(accept === undefined ? {} : { accept }) })
  if (got.kind === 'ok') {
    const confirm = questionOf(got.value, view, change)
    if (confirm !== null) return settle($, call, { view: got.value.view, confirm })
  }
  await showAnswer($, call, got, SAVE_HINTS)
}

async function save($: EngineInterface, view: AutoRulesView, change: AutoRuleChange): Promise<void> {
  const call = await claim($, unlessAsking)
  if (call !== null) await send($, call, view, change)
}

/** Not on a list that was drawn before the last call: the rule can be gone, and then no place is left to draw the question. */
async function askDelete($: EngineInterface, drawn: HerdAutoUi, { scope, id }: RuleRef): Promise<void> {
  await update($, autoUiAtom, (ui): HerdAutoUi => {
    const isCurrent = !drawn.busy && !ui.busy && ui.call === drawn.call
    return isCurrent && !isAsking(ui) && ui.draft === undefined ? { ...closed(ui), deleting: { scope, id } } : ui
  })
}

/** `Keep` and `Cancel`: back to the list, or to the form with its draft. */
async function dropQuestion($: EngineInterface): Promise<void> {
  await update($, autoUiAtom, withoutQuestion)
}

/** The start of the call takes the question away, so a second press finds none. */
async function confirmDelete($: EngineInterface, view: AutoRulesView, { scope, id }: RuleRef): Promise<void> {
  const call = await claim($, (ui) => (ui.deleting?.scope === scope && ui.deleting.id === id ? withoutQuestion(ui) : null))
  if (call !== null) await send($, call, view, { kind: 'delete', scope, id })
}

const UNREADABLE: Problem = { kind: 'refused', text: 'Herd could not read this change back, so nothing was sent. Make the change again.' }

/** Sends the change again. `view` and `rules` are those the question was drawn with, so no other text and no other rule is accepted. */
async function confirmSave($: EngineInterface, drawn: HerdAutoUi, view: AutoRulesView, rules: readonly RuleRef[]): Promise<void> {
  const { confirm } = drawn
  if (confirm === undefined) return
  // The same call number: the open question is the drawn one.
  const call = await claim($, (ui) => (ui.confirm !== undefined && ui.call === drawn.call ? withoutQuestion(ui) : null))
  if (call === null) return
  const change = storedChange(confirm.request)
  await (change === null ? settle($, call, { problem: UNREADABLE }) : send($, call, view, change, rules))
}

/** An `approve` rule has no how, whatever the form still holds. */
const howOf = ({ action, how }: { readonly action: AutoAction; readonly how: string }): string => (action === 'decide' ? how : '')

/** The wait as typed, in seconds: null for the default. `saveForm` has checked the text. */
const waitOf = (wait: string): number | null => (wait.trim() === '' ? null : Number(wait.trim()))

/**
 * What the owner changed in the form, against the values it opened with. Text goes as typed. A picked level is compared
 * with `view`, the list that is drawn: the picker shows that one, so a pick must never be dropped for an older value.
 */
function patchOf(draft: HerdAutoDraft, from: NonNullable<HerdAutoDraft['from']>, view: AutoRulesView): RulePatch {
  return {
    ...(draft.id === from.id ? {} : { id: draft.id }),
    ...(draft.when === from.when ? {} : { when: draft.when }),
    ...(draft.action === from.action ? {} : { action: draft.action }),
    ...(howOf(draft) === howOf(from) ? {} : { how: howOf(draft) === '' ? null : howOf(draft) }),
    ...(draft.wait.trim() === from.wait ? {} : { waitSeconds: waitOf(draft.wait) }),
    ...(draft.sensitivity === '' || draft.sensitivity === editedRule(view, from)?.sensitivity ? {} : { sensitivity: draft.sensitivity }),
    ...(draft.enabled === from.enabled ? {} : { enabled: draft.enabled }),
    ...(draft.note === from.note ? {} : { note: draft.note === '' ? null : draft.note }),
  }
}

/** The change that saves the form, or null when the owner changed nothing. */
function changeOf(draft: HerdAutoDraft, view: AutoRulesView): AutoRuleChange | null {
  const { from, scope, id, when, sensitivity, note, enabled } = draft
  if (from === undefined) {
    const answers = draft.action === 'decide' ? { action: draft.action, how: draft.how } : {}
    const waitSeconds = waitOf(draft.wait)
    return { kind: 'add', scope, rule: { id, when, enabled, ...answers, ...(waitSeconds === null ? {} : { waitSeconds }), ...(sensitivity === '' ? {} : { sensitivity }), ...(note === '' ? {} : { note }) } }
  }
  const set = patchOf(draft, from, view)
  const isPatched = Object.keys(set).length > 0
  if (scope !== from.scope) return { kind: 'move', scope: from.scope, id: from.id, to: scope, ...(isPatched ? { set } : {}) }
  return isPatched ? { kind: 'edit', scope, id: from.id, set } : null
}

/** Not while a call runs: a save that ends well closes the form, and that must be its own form. Not over an open question. */
async function openForm($: EngineInterface, draft: HerdAutoDraft): Promise<void> {
  await update($, autoUiAtom, (ui): HerdAutoUi => (ui.busy || isAsking(ui) ? ui : { ...closed(ui), draft }))
}

/** Not from an older drawing while a question is open: its Cancel needs the draft. */
async function closeForm($: EngineInterface): Promise<void> {
  await update($, autoUiAtom, (ui) => (isAsking(ui) ? ui : closed(ui)))
}

/** Save with nothing to save. While a call runs the form stays: a refusal that is still to come belongs to it. */
async function closeUnchanged($: EngineInterface): Promise<void> {
  await update($, autoUiAtom, (ui) => (ui.busy || isAsking(ui) ? ui : closed(ui)))
}

async function openNew($: EngineInterface, view: AutoRulesView): Promise<void> {
  const first = view.files.find(takesChanges)
  if (first !== undefined) await openForm($, { scope: first.scope, id: '', when: '', action: 'approve', how: '', wait: '', sensitivity: 'balanced', note: '', enabled: true })
}

async function openEdit($: EngineInterface, scope: AutoScope, { id, when, action, how = '', waitSeconds, sensitivity, note = '', enabled }: AutoRuleView, isOn = enabled): Promise<void> {
  const text = { id, when, action, how, wait: waitSeconds === undefined ? '' : String(waitSeconds), note }
  await openForm($, { from: { scope, ...text, sensitivity: sensitivity ?? '', enabled }, scope, ...text, sensitivity: '', enabled: isOn })
}

/** A rule that cannot be turned on as it is needs its text first, so the form opens, set to on. */
async function toggle($: EngineInterface, view: AutoRulesView, scope: AutoScope, rule: AutoRuleView): Promise<void> {
  if (!rule.enabled && !rule.complete) return openEdit($, scope, rule, true)
  await save($, view, { kind: 'edit', scope, id: rule.id, set: { enabled: !rule.enabled } })
}

/** A keystroke that arrives after the form closed must not open it again. */
async function type($: EngineInterface, text: Partial<Omit<HerdAutoDraft, 'from'>>): Promise<void> {
  await update($, autoUiAtom, (ui): HerdAutoUi => (ui.draft === undefined ? ui : { ...ui, draft: { ...ui.draft, ...text } }))
}

const BAD_WAIT: Problem = {
  kind: 'refused',
  text: `Wait must be a whole number of seconds from ${String(AUTO_WAIT_MIN_S)} to ${String(AUTO_WAIT_MAX_S)}. Leave it empty for ${String(AUTO_WAIT_DEFAULT_S)}.`,
}

/** Digits only: `Number` also reads `1e2` and `0x1e`. */
const isWaitText = (wait: string): boolean => wait === '' || (/^\d+$/.test(wait) && isWaitSeconds(Number(wait)))

async function saveForm($: EngineInterface, view: AutoRulesView): Promise<void> {
  const { draft } = await read($, autoUiAtom)
  if (draft === undefined) return
  if (!isWaitText(draft.wait.trim())) {
    await update($, autoUiAtom, (ui): HerdAutoUi => (ui.busy || isAsking(ui) || ui.draft === undefined ? ui : { ...ui, problem: BAD_WAIT }))
    return
  }
  const change = changeOf(draft, view)
  await (change === null ? closeUnchanged($) : save($, view, change))
}

function showRestarted($: EngineInterface, call: number, got: Restarted): Promise<void> {
  switch (got.kind) {
    case 'stuck':
      return settle($, call, { problem: STUCK })
    case 'old':
      return settle($, call, { problem: CAME_BACK })
    case 'not-started':
      return settle($, call, { problem: down(got.reason) })
    case 'no-answer':
      return settle($, call, { problem: { kind: 'down', text: `The new Herd service does not answer yet: ${got.reason}. Press Refresh to look again.` } })
    default:
      return showList($, call, got)
  }
}

/**
 * Asks the older service to stop and puts the bundled one in its place. Not left to the poll loop: it starts a service
 * at most once a minute, and an open VS Code window brings its own older one back before that. Runs only on a press.
 */
async function restart($: EngineInterface): Promise<void> {
  const call = await claim($)
  if (call === null) return
  // Another session may have replaced the service since the button was drawn: a good one is not stopped.
  const got = await listRules($)
  if (got.kind !== 'old') return showList($, call, got)
  await update($, autoUiAtom, (ui): HerdAutoUi => (ui.call === call ? { ...ui, problem: RESTARTING } : ui))
  const stoppedAt = await stopService($, got.service)
  // Not awaited: the waits on the clock would use up the time that the engine gives a hook.
  void replaceService($, got.service, stoppedAt)
    .then((done) => showRestarted($, call, done))
    .catch(() => settle($, call, { problem: down('the restart did not finish') }))
    .catch(() => undefined)
}

/** Both open the same pane. */
const COMMANDS = ['herd:auto', 'herd:auto:rules'] as const

/** The plugin option `pane` turns this pane and its commands off, as it does the agents pane. */
export function registerAutoPane(on: On, options: PluginOptions): void {
  if (!paneEnabled(options)) return

  for (const command of COMMANDS) {
    on('command.run', { command }, async ($) => {
      const call = await takeOver($)
      await $.ui.open({ id: PANE, title: 'Automation rules' })
      // The pane is open: a failure from here on must not pass the command on to the model.
      await listRules($).then((got) => showList($, call, got)).catch(() => undefined)
      return { text: 'Automation rules pane opened.' }
    })
  }

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Select } = $.ui.resolve(e)
    const ui = await read($, autoUiAtom)
    const view = storedView(await read($, autoViewAtom))
    return autoPane({ Box, Text, Button, Input, Select }, view, ui, {
      docs: () => openInBrowser($, HERD_DOCS.rules),
      refresh: () => refresh($),
      trust: (root, scope, hash) => trust($, { root, scope, hash }),
      restart: () => restart($),
      add: (shown) => openNew($, shown),
      edit: (scope, rule) => openEdit($, scope, rule),
      toggle: (shown, scope, rule) => toggle($, shown, scope, rule),
      type: (text) => type($, text),
      save: (shown) => saveForm($, shown),
      cancel: () => closeForm($),
      askDelete: (ref) => askDelete($, ui, ref),
      confirmDelete: (shown, ref) => confirmDelete($, shown, ref),
      confirmSave: (shown, rules) => confirmSave($, ui, shown, rules),
      dropQuestion: () => dropQuestion($),
    }, Date.now())
  })
}
