// What the automation rules pane draws, from the last list the service sent. It holds no `$`: every act comes in as a
// function. Rule text, paths and service messages are drawn with `Text`, never `Markdown`, and through `drawableText`,
// so no hidden character can change how a rule reads. Rule text is never cut: the owner trusts what they see. Each part
// of a rule (when, how, wait, level) is its own `Text`, so one cannot pass for another.
import type { BoxProps, ButtonProps, ElementConstructor, InputProps, RenderElement, SelectProps, TextProps } from 'claude-code'

import type { HerdAutoDraft, HerdAutoUi } from '../types'
import { fieldText } from './answers'
import { AUTO_SCOPES, AUTO_SENSITIVITIES, AUTO_WAIT_DEFAULT_S, DOCS_WORDS, drawableText, formatClock, PALETTE, parseAutoRuleChange, ruleSensitivity, ruleWaitSeconds, SENSITIVITY_WORDS, type AutoAction, type AutoFileView, type AutoLogView, type AutoRuleChange, type AutoRulesView, type AutoRuleView, type AutoScope, type AutoSensitivity, type AutoTrustRequest, type RuleRef } from './lib/herd-view.js'

/** The elements the pane draws with, as `$.ui.resolve(e)` hands them out. */
export interface AutoPaneElements {
  readonly Box: ElementConstructor<BoxProps>
  readonly Text: ElementConstructor<TextProps>
  readonly Button: ElementConstructor<ButtonProps>
  readonly Input: ElementConstructor<InputProps>
  readonly Select: ElementConstructor<SelectProps>
}

export interface AutoPaneActions {
  /** Opens the guide in the browser. */
  readonly docs: () => Promise<void>
  readonly refresh: () => Promise<void>
  /** `root` and `hash` are those of the list as it was drawn, so only what the owner saw is trusted. */
  readonly trust: (root: string, scope: AutoTrustRequest['scope'], hash: string) => Promise<void>
  readonly restart: () => Promise<void>
  /** `view` is the list as it was drawn, so a change is checked against what the owner saw. */
  readonly add: (view: AutoRulesView) => Promise<void>
  readonly edit: (scope: AutoScope, rule: AutoRuleView) => Promise<void>
  readonly toggle: (view: AutoRulesView, scope: AutoScope, rule: AutoRuleView) => Promise<void>
  /** Keeps what the owner typed or picked in the form. */
  readonly type: (text: Partial<Omit<HerdAutoDraft, 'from'>>) => Promise<void>
  readonly save: (view: AutoRulesView) => Promise<void>
  readonly cancel: () => Promise<void>
  /** Opens the question; `confirmDelete` is its yes. */
  readonly askDelete: (ref: RuleRef) => Promise<void>
  readonly confirmDelete: (view: AutoRulesView, ref: RuleRef) => Promise<void>
  /** Sends the waiting change again. `rules` are exactly the rules that the question drew. */
  readonly confirmSave: (view: AutoRulesView, rules: readonly RuleRef[]) => Promise<void>
  /** Closes a question and sends nothing. */
  readonly dropQuestion: () => Promise<void>
}

const SCOPE_TITLE: Readonly<Record<AutoScope, string>> = {
  user: 'User · all projects',
  project: 'Project · shared through git',
  local: 'Local · only you, this project',
}

const SCOPE_NAME: Readonly<Record<AutoScope, string>> = { user: 'User', project: 'Project', local: 'Local' }

const ACTION_NAME: Readonly<Record<AutoAction, string>> = { approve: 'Approve', decide: 'Answer' }
const ACTIONS: readonly AutoAction[] = ['approve', 'decide']

const howText = (how: string): string => `How to answer: ${drawableText(how)}`
const waitText = (rule: { readonly waitSeconds?: number }): string => `waits ${String(ruleWaitSeconds(rule))} s`
const levelText = (rule: { readonly sensitivity?: AutoSensitivity }): string => `Sensitivity: ${SENSITIVITY_WORDS[ruleSensitivity(rule)].name}`
/** Undefined when Herd cannot tell: an entry it cannot read whole, with no level in the list. An off entry with no text can have one. */
const knownLevel = ({ sensitivity, complete }: AutoRuleView): AutoSensitivity | undefined => sensitivity ?? (complete ? 'strict' : undefined)
/** With its own name, so a note cannot pass for another part of the rule. */
const noteText = (note: string): string => `Note: ${drawableText(note)}`

const WARN = PALETTE.dark.review
const INDENT = 2

/** The service refuses a change of an untrusted or a bad file, so the pane offers none. */
export function takesChanges({ state, trusted }: AutoFileView): boolean {
  return state !== 'bad' && trusted
}

/** The change as it waited in the state, or null when it cannot be read back. */
export function storedChange(text: string): AutoRuleChange | null {
  try {
    return parseAutoRuleChange(JSON.parse(text))
  } catch {
    return null
  }
}

/** A rule that a change would turn on, as the question draws it: where it will be, and the text it will have. */
export interface ActivatedRule extends RuleRef {
  readonly when: string
  readonly action: AutoAction
  readonly how?: string
  readonly waitSeconds?: number
  readonly sensitivity?: AutoSensitivity
}

const isSameId = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase()

/** The rule that an edit or a move writes, at its new place. The list, from before the change, has it only at its old one. Null when it is not there. */
function targetOf(view: AutoRulesView, change: AutoRuleChange | null): ActivatedRule | null {
  if (change === null || (change.kind !== 'edit' && change.kind !== 'move')) return null
  const { scope, id, set } = change
  const source = view.files.find((file) => file.scope === scope)?.rules.find((rule) => isSameId(rule.id, id))
  if (source === undefined) return null
  // What will be saved: the service trims a new text, keeps the old one as it is, and removes on null.
  const action = set?.action ?? source.action
  const how = action !== 'decide' || set?.how === null ? undefined : (set?.how?.trim() ?? source.how)
  const waitSeconds = set?.waitSeconds === null ? undefined : (set?.waitSeconds ?? source.waitSeconds)
  const sensitivity = set?.sensitivity === null ? undefined : (set?.sensitivity ?? source.sensitivity)
  return {
    scope: change.kind === 'move' ? change.to : scope,
    id: set?.id ?? id,
    when: set?.when?.trim() ?? source.when,
    action,
    ...(how === undefined ? {} : { how }),
    ...(waitSeconds === undefined ? {} : { waitSeconds }),
    ...(sensitivity === undefined ? {} : { sensitivity }),
  }
}

/** False when the owner could not see what the rule does. */
const isShowable = ({ when, action, how = '' }: { readonly when: string; readonly action: AutoAction; readonly how?: string }): boolean =>
  when.trim() !== '' && (action !== 'decide' || how.trim() !== '')

/** The rules that `change` would also turn on, each with its text. Null when the owner could not see the text of each one, so there is nothing to agree to. */
export function activatedRules(view: AutoRulesView, refs: readonly { readonly scope: string; readonly id: string }[], change: AutoRuleChange | null): readonly ActivatedRule[] | null {
  const target = targetOf(view, change)
  const found = refs.flatMap(({ scope, id }): readonly ActivatedRule[] => {
    if (target !== null && target.scope === scope && isSameId(target.id, id)) return isShowable(target) ? [{ ...target, id }] : []
    const file = view.files.find((one) => one.scope === scope)
    const rule = file?.rules.find((one) => one.id === id)
    if (file === undefined || rule === undefined || !isShowable(rule)) return []
    const { when, action, how, waitSeconds, sensitivity } = rule
    return [{ scope: file.scope, id, when, action, ...(how === undefined ? {} : { how }), ...(waitSeconds === undefined ? {} : { waitSeconds }), ...(sensitivity === undefined ? {} : { sensitivity }) }]
  })
  return found.length === 0 || found.length < refs.length ? null : found
}

/** The last part of a path: a mod has no `node:path`. */
function folderName(path: string): string {
  return drawableText(path.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? path)
}

function statusText({ status, by }: AutoRuleView): string {
  const from = by === undefined ? 'another scope' : by
  switch (status) {
    case 'on':
    case 'off':
      return status
    case 'untrusted':
      return 'not trusted'
    case 'overridden':
      return `overridden by ${from}`
    case 'turned-off':
      return `turned off by ${from}`
  }
}

function unreadableText(count: number): string {
  return count === 1
    ? '⚠ Herd cannot read 1 record in this file. It stays in the file.'
    : `⚠ Herd cannot read ${String(count)} records in this file. They stay in the file.`
}

/** In place of the rule's buttons. */
function deleteQuestion({ Box, Text, Button }: AutoPaneElements, view: AutoRulesView, { scope, id }: RuleRef, act: AutoPaneActions): RenderElement {
  return (
    <Box flexDirection="column">
      <Text color={WARN}>{`Delete "${drawableText(id)}" from ${SCOPE_NAME[scope]}?`}</Text>
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        <Button key="delete-yes" label="Delete" onPress={() => act.confirmDelete(view, { scope, id })} />
        <Button key="delete-keep" label="Keep" onPress={act.dropQuestion} />
      </Box>
    </Box>
  )
}

/** `deleting`: the rule a delete question is open for. Then no rule has its buttons, as no other act starts. */
function ruleRow(el: AutoPaneElements, view: AutoRulesView, file: AutoFileView, rule: AutoRuleView, deleting: HerdAutoUi['deleting'], act: AutoPaneActions): RenderElement {
  const { Box, Text, Button } = el
  const { scope } = file
  const on = rule.status === 'on'
  const level = knownLevel(rule)
  const isAsked = deleting?.scope === scope && deleting.id === rule.id
  return (
    <Box key={`rule:${scope}:${rule.id}`} flexDirection="column" marginLeft={INDENT}>
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        <Text color={on ? PALETTE.dark.ok : PALETTE.dark.wait}>{on ? '●' : '○'}</Text>
        <Text bold>{drawableText(rule.id)}</Text>
        <Text dimColor>{statusText(rule)}</Text>
      </Box>
      <Box flexDirection="column" marginLeft={INDENT}>
        {rule.when === '' ? <Text dimColor>no text</Text> : <Text>{drawableText(rule.when)}</Text>}
        {rule.how === undefined ? null : <Text>{howText(rule.how)}</Text>}
        {/* An untrusted file is read before it is trusted, so there the default wait shows too. */}
        {rule.waitSeconds !== undefined || !file.trusted ? <Text dimColor>{waitText(rule)}</Text> : null}
        {level === undefined ? null : <Text dimColor>{levelText({ sensitivity: level })}</Text>}
        {/* The one level with no second check: the owner reads what it means before they trust the file. */}
        {!file.trusted && level === 'relaxed' ? <Text>{SENSITIVITY_WORDS.relaxed.hint}</Text> : null}
        {rule.note !== undefined && rule.note !== '' ? <Text dimColor>{noteText(rule.note)}</Text> : null}
        {takesChanges(file) && isAsked ? deleteQuestion(el, view, { scope, id: rule.id }, act) : null}
        {takesChanges(file) && deleting === undefined ? (
          <Box flexDirection="row" gap={1} flexWrap="wrap">
            <Button key={`toggle:${scope}:${rule.id}`} label={rule.enabled ? 'Turn off' : 'Turn on'} onPress={() => act.toggle(view, scope, rule)} />
            <Button key={`edit:${scope}:${rule.id}`} label="Edit" onPress={() => act.edit(scope, rule)} />
            <Button key={`delete:${scope}:${rule.id}`} label="Delete" onPress={() => act.askDelete({ scope, id: rule.id })} />
          </Box>
        ) : null}
      </Box>
    </Box>
  )
}

/** Under a file's rules, so the button comes after everything it covers. */
function trustButton({ Box, Button }: AutoPaneElements, root: string, { scope, state, trusted, hash }: AutoFileView, act: AutoPaneActions): RenderElement | null {
  if (scope === 'user' || state !== 'ok' || trusted || hash === null) return null
  return (
    <Box marginLeft={INDENT}>
      <Button key={`trust:${scope}`} label="Trust this file" onPress={() => act.trust(root, scope, hash)} />
    </Box>
  )
}

function gitText({ path }: AutoFileView): string {
  return `⚠ git does not ignore this file, so a commit can share it: ${drawableText(path)}`
}

function fileSection(el: AutoPaneElements, view: AutoRulesView, file: AutoFileView, deleting: HerdAutoUi['deleting'], act: AutoPaneActions): RenderElement {
  const { Box, Text } = el
  if (file.state === 'bad') {
    return (
      <Box key={`scope:${file.scope}`} flexDirection="column" marginTop={1}>
        <Text bold>{SCOPE_TITLE[file.scope]}</Text>
        <Box flexDirection="column" marginLeft={INDENT}>
          <Text color={WARN}>⚠ Herd cannot read this file: it is not a normal file, not readable, over 256 KB or 500 rules, not JSON, or of an unknown version. Fix it by hand.</Text>
          <Text dimColor>{drawableText(file.path)}</Text>
        </Box>
      </Box>
    )
  }
  return (
    <Box key={`scope:${file.scope}`} flexDirection="column" marginTop={1}>
      <Box flexDirection="row" gap={2} flexWrap="wrap">
        <Text bold>{SCOPE_TITLE[file.scope]}</Text>
        {file.trusted ? null : <Text color={WARN}>⚠ not trusted</Text>}
      </Box>
      {file.rules.length === 0 ? <Box marginLeft={INDENT}><Text dimColor>No rules.</Text></Box> : null}
      {file.rules.map((rule) => ruleRow(el, view, file, rule, deleting, act))}
      {file.unreadable > 0 ? <Box marginLeft={INDENT}><Text color={WARN}>{unreadableText(file.unreadable)}</Text></Box> : null}
      {file.state === 'ok' && file.gitIgnored === false ? (
        <Box marginLeft={INDENT}><Text color={WARN}>{gitText(file)}</Text></Box>
      ) : null}
      {deleting === undefined ? trustButton(el, view.root, file, act) : null}
    </Box>
  )
}

function recentRows({ Box, Text }: AutoPaneElements, recent: readonly AutoLogView[], now: number): RenderElement {
  return (
    <Box key="recent" flexDirection="column" marginTop={1}>
      <Text bold>Recent answers</Text>
      <Box flexDirection="column" marginLeft={INDENT}>
        {recent.length === 0 ? <Text dimColor>None yet.</Text> : null}
        {/* The service sends the newest first. */}
        {recent.map((r) => <Text>{`${formatClock(r.at, now)}  ${drawableText(r.ruleId)} (${r.scope})  ${folderName(r.root)}`}</Text>)}
      </Box>
    </Box>
  )
}

function problemLines({ Box, Text, Button }: AutoPaneElements, problem: NonNullable<HerdAutoUi['problem']>, act: AutoPaneActions): RenderElement {
  return (
    <Box key="problem" flexDirection="column" marginTop={1}>
      <Text color={WARN}>{drawableText(problem.text)}</Text>
      {problem.kind === 'old' ? <Button key="restart" label="Restart Herd service" onPress={act.restart} /> : null}
    </Box>
  )
}

/**
 * A field gets the text as typed, never through `drawableText`: its whole text comes back on the next keystroke, so a
 * drawn U+FFFD would be saved. One bad character would blank the whole pane, so such a text is drawn only in the line
 * below the field.
 */
function textField({ Box, Text, Input }: AutoPaneElements, key: string, label: string, text: string, keep: (value: string) => Promise<void>): RenderElement {
  const shown = drawableText(text)
  return (
    <Box flexDirection="column">
      <Input key={key} label={label} submitLabel="keep" {...(fieldText(text) === text ? { value: text } : {})} onInput={keep} onSubmit={keep} />
      {shown === text ? null : <Text color={WARN}>{`⚠ Herd does not save a hidden character. Each one is shown here as \uFFFD: ${shown}`}</Text>}
    </Box>
  )
}

/** The rule that the form edits, as the list has it now. */
export function editedRule(view: AutoRulesView, from: NonNullable<HerdAutoDraft['from']>): AutoRuleView | undefined {
  return view.files.find((file) => file.scope === from.scope)?.rules.find((rule) => rule.id === from.id)
}

/** The picked level, or else the one the rule has now. Undefined when Herd cannot tell. */
function shownLevel(view: AutoRulesView, { from, sensitivity }: HerdAutoDraft): AutoSensitivity | undefined {
  if (sensitivity !== '') return sensitivity
  const now = from === undefined ? undefined : editedRule(view, from)
  return now === undefined ? undefined : knownLevel(now)
}

/** What the file has now, when it is not what the form opened with, and whether Herd can read all of it. The form keeps the owner's text, so without this they would save over a text they never saw. */
function changedLines({ Box, Text }: AutoPaneElements, view: AutoRulesView, from: NonNullable<HerdAutoDraft['from']>): RenderElement | null {
  const now = editedRule(view, from)
  if (now === undefined) return <Text color={WARN}>⚠ This rule is no longer in the file.</Text>
  const note = now.note ?? ''
  const level = knownLevel(now)
  const wait = now.waitSeconds === undefined ? '' : String(now.waitSeconds)
  const isChanged = now.when !== from.when || now.action !== from.action || (now.how ?? '') !== (from.action === 'decide' ? from.how : '') || wait !== from.wait || ruleSensitivity(now) !== (from.sensitivity || 'strict') || note !== from.note || now.enabled !== from.enabled
  return (
    <Box flexDirection="column">
      {isChanged ? (
        <Box flexDirection="column">
          <Text color={WARN}>⚠ This rule changed in the file after you opened this form. A field that you did not change keeps what the file has now:</Text>
          <Box flexDirection="column" marginLeft={INDENT}>
            <Text>{now.enabled ? 'on' : 'off'}</Text>
            <Text>{now.when === '' ? 'no text' : drawableText(now.when)}</Text>
            <Text>{ACTION_NAME[now.action]}</Text>
            {now.how === undefined ? null : <Text>{howText(now.how)}</Text>}
            <Text>{waitText(now)}</Text>
            {level === undefined ? null : <Text>{levelText({ sensitivity: level })}</Text>}
            {note === '' ? null : <Text dimColor>{noteText(note)}</Text>}
          </Box>
        </Box>
      ) : null}
      {/* The list cannot tell an entry with no text from one whose text Herd does not show. */}
      {now.complete ? null : <Text dimColor>{`Herd shows no text for this entry. If the file holds ${level === undefined ? 'a text, a sensitivity or a note' : 'a text or a note'} that Herd cannot read, it is not shown here. A field that you do not change stays as it is in the file.`}</Text>}
    </Box>
  )
}

function scopeLines({ Box, Text }: AutoPaneElements, scope: AutoScope, file: AutoFileView | undefined): RenderElement {
  return (
    <Box flexDirection="column">
      {file !== undefined && takesChanges(file) ? null : <Text color={WARN}>{`⚠ Herd cannot save to the ${scope} file now: it is not trusted, or Herd cannot read it.`}</Text>}
      {scope === 'project' ? <Text dimColor>This file is shared through git, so others get this rule too.</Text> : null}
      {scope === 'local' && file?.gitIgnored === false ? <Text color={WARN}>{gitText(file)}</Text> : null}
    </Box>
  )
}

/** In place of the list. It stays after a refusal, with the text as typed. */
function ruleForm(el: AutoPaneElements, view: AutoRulesView, draft: HerdAutoDraft, problem: HerdAutoUi['problem'], act: AutoPaneActions): RenderElement {
  const { Box, Text, Button, Select } = el
  const { from, scope, enabled, action } = draft
  const level = shownLevel(view, draft)
  const open = view.files.filter(takesChanges).map((file) => file.scope)
  const pick = async (value: string): Promise<void> => {
    const picked = AUTO_SCOPES.find((one) => one === value)
    if (picked !== undefined) await act.type({ scope: picked })
  }
  const pickAction = async (value: string): Promise<void> => {
    const picked = ACTIONS.find((one) => one === value)
    if (picked !== undefined) await act.type({ action: picked })
  }
  const pickLevel = async (value: string): Promise<void> => {
    const picked = AUTO_SENSITIVITIES.find((one) => one === value)
    if (picked !== undefined) await act.type({ sensitivity: picked })
  }
  return (
    <Box key="form" flexDirection="column" marginTop={1}>
      <Text bold>{from === undefined ? 'New rule' : `Edit ${drawableText(from.id)} (${from.scope})`}</Text>
      {from === undefined ? null : changedLines(el, view, from)}
      {/* The engine draws no picker without options, nor any of the pane around it. */}
      {open.length === 0 ? null : (
        <Select key="form:scope" label="Where" {...(open.includes(scope) ? { value: scope } : {})} options={open.map((value) => ({ value, label: SCOPE_TITLE[value] }))} onSelect={pick} />
      )}
      {scopeLines(el, scope, view.files.find((file) => file.scope === scope))}
      {textField(el, 'form:id', 'Id', draft.id, (id) => act.type({ id }))}
      {textField(el, 'form:when', 'When', draft.when, (when) => act.type({ when }))}
      <Select key="form:action" label="What Herd may do" value={action} options={ACTIONS.map((value) => ({ value, label: ACTION_NAME[value] }))} onSelect={pickAction} />
      {action === 'decide' ? textField(el, 'form:how', 'How to answer', draft.how, (how) => act.type({ how })) : null}
      <Select key="form:sensitivity" label="Sensitivity" {...(level === undefined ? {} : { value: level })} options={AUTO_SENSITIVITIES.map((value) => ({ value, label: SENSITIVITY_WORDS[value].name }))} onSelect={pickLevel} />
      {level === undefined ? null : <Text dimColor>{SENSITIVITY_WORDS[level].hint}</Text>}
      {textField(el, 'form:wait', 'Wait before answering, in seconds', draft.wait, (wait) => act.type({ wait }))}
      <Text dimColor>{`Empty: ${String(AUTO_WAIT_DEFAULT_S)} seconds.`}</Text>
      {textField(el, 'form:note', 'Note', draft.note, (note) => act.type({ note }))}
      <Box flexDirection="row" gap={1} alignItems="center">
        <Text>{enabled ? 'This rule is on.' : 'This rule is off.'}</Text>
        <Button key="form:enabled" label={enabled ? 'Turn off' : 'Turn on'} onPress={() => act.type({ enabled: !enabled })} />
      </Box>
      {problem === undefined ? null : problemLines(el, problem, act)}
      <Box flexDirection="row" gap={1} marginTop={1}>
        <Button key="form:save" label="Save" onPress={() => act.save(view)} />
        <Button key="form:cancel" label="Cancel" onPress={act.cancel} />
      </Box>
    </Box>
  )
}

/** In place of the list or the form. It names each rule with its text, and accepts exactly those. */
function activatesQuestion({ Box, Text, Button }: AutoPaneElements, view: AutoRulesView, rules: readonly ActivatedRule[], act: AutoPaneActions): RenderElement {
  const refs = rules.map(({ scope, id }): RuleRef => ({ scope, id }))
  return (
    <Box key="confirm" flexDirection="column" marginTop={1}>
      <Text color={WARN}>Not saved yet. This change also turns on:</Text>
      {rules.map(({ scope, id, when, how, ...rule }) => (
        <Box key={`confirm:${scope}:${id}`} flexDirection="column" marginLeft={INDENT}>
          <Box flexDirection="row" gap={1} flexWrap="wrap">
            <Text bold>{drawableText(id)}</Text>
            <Text dimColor>{SCOPE_TITLE[scope]}</Text>
          </Box>
          <Box flexDirection="column" marginLeft={INDENT}>
            <Text>{drawableText(when)}</Text>
            {how === undefined ? null : <Text>{howText(how)}</Text>}
            <Text dimColor>{waitText(rule)}</Text>
            <Text dimColor>{levelText(rule)}</Text>
          </Box>
        </Box>
      ))}
      <Box flexDirection="row" gap={1} marginTop={1} flexWrap="wrap">
        <Button key="confirm-save" label="Save and turn on" onPress={() => act.confirmSave(view, refs)} />
        <Button key="confirm-cancel" label="Cancel" onPress={act.dropQuestion} />
      </Box>
    </Box>
  )
}

/** The line for a pane that waits: for its first list, or for a call that runs. */
function statusLine(isFirst: boolean, busy: boolean): string | null {
  if (isFirst) return busy ? 'Loading the rules…' : 'Press Refresh to load the rules.'
  return busy ? 'Working… If this stays, run /herd:auto again.' : null
}

/** `view` is null before the first list. */
export function autoPane(el: AutoPaneElements, view: AutoRulesView | null, ui: HerdAutoUi, act: AutoPaneActions, now: number): RenderElement {
  const { Box, Text, Button } = el
  const { problem, busy, draft, deleting, confirm } = ui
  const status = statusLine(view === null && problem === undefined, busy)
  const activated = view === null || confirm === undefined ? null : activatedRules(view, confirm.rules, storedChange(confirm.request))
  const question = view === null || activated === null ? null : activatesQuestion(el, view, activated, act)
  const form = view === null || question !== null || draft === undefined ? null : ruleForm(el, view, draft, problem, act)
  // With no working service the last list can be out of date, so only the problem is drawn.
  const shown = form === null && question === null && (problem === undefined || problem.kind === 'refused') ? view : null
  // The form and the question name the project too: its project and local files are there.
  const named = form === null && question === null ? shown : view
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
        <Text dimColor bold>AUTOMATION RULES</Text>
        {named === null ? null : <Text>{folderName(named.root)}</Text>}
        <Box flexGrow={1} />
        <Button key="refresh" label="Refresh" onPress={act.refresh} />
        {deleting === undefined && shown?.files.some(takesChanges) === true ? <Button key="add" label="+ Add rule" onPress={() => act.add(shown)} /> : null}
        <Button key="docs" plain label={DOCS_WORDS.name} onPress={act.docs}>
          <Text dimColor underline>{DOCS_WORDS.label}</Text>
        </Button>
      </Box>
      {/* On its own line, so a long path can wrap. */}
      {named === null ? null : <Text dimColor>{drawableText(named.root)}</Text>}
      {problem === undefined || form !== null ? null : problemLines(el, problem, act)}
      {status === null ? null : <Text dimColor>{status}</Text>}
      {form}
      {question}
      {shown !== null && !shown.engineOn ? (
        <Text color={WARN}>⚠ Automation is off, so no rule applies: HERD_AUTO=off or HERD_SUMMARY=off is set for the Herd service.</Text>
      ) : null}
      {shown === null ? null : shown.files.map((file) => fileSection(el, shown, file, deleting, act))}
      {shown === null ? null : recentRows(el, shown.recent, now)}
    </Box>
  )
}
