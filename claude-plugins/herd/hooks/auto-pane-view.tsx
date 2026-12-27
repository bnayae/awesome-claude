// What the automation rules pane draws, from the last list the service sent. It holds no `$`: every act comes in as a
// function. Rule text, paths and service messages are drawn with `Text`, never `Markdown`, and through `drawableText`,
// so no hidden character can change how a rule reads. Rule text is never cut: the owner trusts what they see.
import type { BoxProps, ButtonProps, ElementConstructor, RenderElement, TextProps } from 'claude-code'

import type { HerdAutoUi } from '../types'
import { drawableText, formatClock, PALETTE, type AutoFileView, type AutoLogView, type AutoRulesView, type AutoRuleView, type AutoScope, type AutoTrustRequest } from './lib/herd-view.js'

/** The elements the pane draws with, as `$.ui.resolve(e)` hands them out. */
export interface AutoPaneElements {
  readonly Box: ElementConstructor<BoxProps>
  readonly Text: ElementConstructor<TextProps>
  readonly Button: ElementConstructor<ButtonProps>
}

export interface AutoPaneActions {
  readonly refresh: () => Promise<void>
  /** `hash` is the one of the file as it was drawn, so only what the owner saw is trusted. */
  readonly trust: (scope: AutoTrustRequest['scope'], hash: string) => Promise<void>
  readonly restart: () => Promise<void>
}

const SCOPE_TITLE: Readonly<Record<AutoScope, string>> = {
  user: 'User · all projects',
  project: 'Project · shared through git',
  local: 'Local · only you, this project',
}

const WARN = PALETTE.dark.review
const INDENT = 2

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

function ruleRow({ Box, Text }: AutoPaneElements, scope: AutoScope, rule: AutoRuleView): RenderElement {
  const on = rule.status === 'on'
  return (
    <Box key={`rule:${scope}:${rule.id}`} flexDirection="column" marginLeft={INDENT}>
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        <Text color={on ? PALETTE.dark.ok : PALETTE.dark.wait}>{on ? '●' : '○'}</Text>
        <Text bold>{drawableText(rule.id)}</Text>
        <Text dimColor>{statusText(rule)}</Text>
      </Box>
      <Box flexDirection="column" marginLeft={INDENT}>
        {rule.when === '' ? <Text dimColor>no text</Text> : <Text>{drawableText(rule.when)}</Text>}
        {rule.note !== undefined && rule.note !== '' ? <Text dimColor>{drawableText(rule.note)}</Text> : null}
      </Box>
    </Box>
  )
}

/** Under a file's rules, so the button comes after everything it covers. */
function trustButton({ Box, Button }: AutoPaneElements, { scope, state, trusted, hash }: AutoFileView, act: AutoPaneActions): RenderElement | null {
  if (scope === 'user' || state !== 'ok' || trusted || hash === null) return null
  return (
    <Box marginLeft={INDENT}>
      <Button key={`trust:${scope}`} label="Trust this file" onPress={() => act.trust(scope, hash)} />
    </Box>
  )
}

function fileSection(el: AutoPaneElements, file: AutoFileView, act: AutoPaneActions): RenderElement {
  const { Box, Text } = el
  if (file.state === 'bad') {
    return (
      <Box key={`scope:${file.scope}`} flexDirection="column" marginTop={1}>
        <Text bold>{SCOPE_TITLE[file.scope]}</Text>
        <Box flexDirection="column" marginLeft={INDENT}>
          <Text color={WARN}>⚠ Herd cannot read this file: it is not readable, not JSON, or of an unknown version. Fix it by hand.</Text>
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
      {file.rules.map((rule) => ruleRow(el, file.scope, rule))}
      {file.unreadable > 0 ? <Box marginLeft={INDENT}><Text color={WARN}>{unreadableText(file.unreadable)}</Text></Box> : null}
      {file.state === 'ok' && file.gitIgnored === false ? (
        <Box marginLeft={INDENT}><Text color={WARN}>{`⚠ git does not ignore this file, so a commit can share it: ${drawableText(file.path)}`}</Text></Box>
      ) : null}
      {trustButton(el, file, act)}
    </Box>
  )
}

function recentRows({ Box, Text }: AutoPaneElements, recent: readonly AutoLogView[], now: number): RenderElement {
  return (
    <Box key="recent" flexDirection="column" marginTop={1}>
      <Text bold>Recent auto-approvals</Text>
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

/** The line for a pane that waits: for its first list, or for a call that runs. */
function statusLine(isFirst: boolean, busy: boolean): string | null {
  if (isFirst) return busy ? 'Loading the rules…' : 'Press Refresh to load the rules.'
  return busy ? 'Working… If this stays, run /herd:auto again.' : null
}

/** `view` is null before the first list. */
export function autoPane(el: AutoPaneElements, view: AutoRulesView | null, ui: HerdAutoUi, act: AutoPaneActions, now: number): RenderElement {
  const { Box, Text, Button } = el
  const { problem, busy } = ui
  const status = statusLine(view === null && problem === undefined, busy)
  // With no working service the last list can be out of date, so only the problem is drawn.
  const shown = problem === undefined || problem.kind === 'refused' ? view : null
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
        <Text dimColor bold>AUTOMATION RULES</Text>
        {shown === null ? null : <Text>{folderName(shown.root)}</Text>}
        <Box flexGrow={1} />
        <Button key="refresh" label="Refresh" onPress={act.refresh} />
      </Box>
      {problem === undefined ? null : problemLines(el, problem, act)}
      {status === null ? null : <Text dimColor>{status}</Text>}
      {shown !== null && !shown.engineOn ? (
        <Text color={WARN}>⚠ Automation is off, so no rule applies: HERD_AUTO=off or HERD_SUMMARY=off is set for the Herd service.</Text>
      ) : null}
      {shown === null ? null : shown.files.map((file) => fileSection(el, file, act))}
      {shown === null ? null : recentRows(el, shown.recent, now)}
    </Box>
  )
}
