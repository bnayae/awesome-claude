// The task list of the Herd pane's card on app surfaces, in the sidebar's order (card.ts `taskList`): the milestone
// header (only with named milestones), each open task row with the agents running on it, `+ N more`, `N working with
// no task`, the done rows while the fold is open, and the fold button. Every line and its words come from the model's
// `taskListModel`; colours and glyphs from the tokens. No drill-down and no chart on a task row: the pane is read-only,
// and the fold is its only button. pane-app.tsx calls it; nothing here runs at load.
import type { RenderElement } from 'claude-code'

import {
  AGENT_KIND_BADGE, agentSpan, doneFoldLine, GLYPH, GUESSED_WORD, milestoneCount, moreTasksLine, noTaskLine, PALETTE, PICTURE_AGENT_STATE,
  TASK_STATE_GLYPH, TASK_STATE_TONE, taskListModel,
  type ModRibbon, type PictureAgent, type SessionSummary, type TaskRowModel, type TaskState,
} from './lib/herd-view.js'
import { toggle } from './pane'
import type { AppPane } from './pane-app'

/** A task state glyph in its tone, with the wait mark when the task waits for you (card.ts `stateIcon`). */
function taskIcon(p: AppPane, state: TaskState, waiting: boolean): RenderElement {
  const { Box, Text } = p.table
  return (
    <Box flexDirection="row" flexShrink={0}>
      <Text color={PALETTE.dark[TASK_STATE_TONE[state]]}>{TASK_STATE_GLYPH[state]}</Text>
      {waiting && <Text>{GLYPH.waitMark}</Text>}
    </Box>
  )
}

/** One task row: its state icon, its title, and its time words (`running · 5m`). */
function taskRow(p: AppPane, id: string, row: TaskRowModel): RenderElement {
  const { Box, Text } = p.table
  return (
    <Box key={`task:${id}:${row.task.id}`} flexDirection="row" gap={1} alignItems="center">
      {taskIcon(p, row.task.state, row.waiting)}
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text wrap="truncate-end">{row.title}</Text>
      </Box>
      <Text dimColor tabular>{row.time}</Text>
    </Box>
  )
}

/** One agent under its task: state icon, kind badge, label (dimmed for a guessed link), `guessed` after a guessed link, span. */
function agentRow(p: AppPane, id: string, taskId: string, a: PictureAgent): RenderElement {
  const { Box, Text } = p.table
  return (
    <Box key={`tagent:${id}:${taskId}:${a.id}`} flexDirection="row" gap={1} alignItems="center" marginLeft={2}>
      {taskIcon(p, PICTURE_AGENT_STATE[a.state], false)}
      <Text dimColor size="caption">{AGENT_KIND_BADGE[a.kind]}</Text>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text dimColor={a.guessed} wrap="truncate-end">{a.label}</Text>
      </Box>
      {a.guessed && <Text dimColor size="caption">{GUESSED_WORD}</Text>}
      <Text dimColor tabular>{agentSpan(a, p.now)}</Text>
    </Box>
  )
}

/**
 * The session's task list, or null for a session with no tasks. The done fold is kept per session in `ui.doneOpen`
 * (by session id, as the sidebar keeps it); a `ui` stored without `doneOpen` reads every fold as closed.
 */
export function appTaskList(p: AppPane, a: ModRibbon['agent'], summary: SessionSummary): RenderElement | null {
  if (summary.tasks.length === 0) return null
  const { Box, Text, Button } = p.table
  // The sidebar's rule is question or ask; opening an ask sets the question too (model applyAskOpen).
  const { milestone, open, more, lone, done } = taskListModel(summary, p.now, a.question !== undefined)
  const id = a.sessionId
  const doneOpen = (p.ui.doneOpen ?? []).includes(id)
  return (
    <Box flexDirection="column">
      {milestone !== undefined && (
        <Box flexDirection="row" gap={1}>
          <Text bold>{milestone.name}</Text>
          <Text dimColor tabular>{milestoneCount(milestone.done, milestone.total)}</Text>
        </Box>
      )}
      {open.flatMap((row) => [taskRow(p, id, row), ...row.agents.map((ag) => agentRow(p, id, row.task.id, ag))])}
      {more > 0 && <Text dimColor>{moreTasksLine(more)}</Text>}
      {lone > 0 && <Text dimColor>{noTaskLine(lone)}</Text>}
      {doneOpen && done.map((row) => taskRow(p, id, row))}
      {done.length > 0 && (
        <Button key={`done:${id}`} plain onPress={() => p.setUi((u) => ({ ...u, doneOpen: toggle(u.doneOpen, id) }))}>
          <Text dimColor>{doneFoldLine(done.length, doneOpen)}</Text>
        </Button>
      )}
    </Box>
  )
}
