# Herd session card: the big picture first

Status: draft for owner approval, 2026-12-14. Builder check done; no open owner questions. Layout, data source and build approach were chosen by the owner in the conversation; items marked *Claude's call* were not.

## Intent

A Herd session card today shows tool-level detail: a tool-call count, the last tool steps and prompt text. For a session that runs a multi-task plan, the owner cannot see at a glance how far it is, whether it is alive, and whether it waits for them. The card should lead with the big picture: task states, completion, activity over the session's life, and a few KPIs. One task's detail is second, behind a click.

The priority is sessions with many tasks. Drill-down into one task matters less.

## Goals

1. One shared session summary drives three surfaces: the VS Code agents sidebar, the `/herd` pane, and the Herd page (`/m/<session>`). All three show the same numbers.
2. Layout "One line" (owner's pick from the playground): a dense row under the session head with
   - a stacked bar of task states in fixed colors (done, running, in review, fixing, blocked, failed, pending),
   - `done/total`,
   - a mini activity chart.
3. Activity chart over the session's life:
   - 1-minute bars, growing to 2, 5, 10, 15 or 30 minutes so there are at most 48 bars.
   - Blue when working, amber when waiting for the user, grey when idle.
4. KPIs (owner's pick):
   - completion %
   - time waiting for you
   - subagents running now
   - tokens and cost
   - commits on the branch
   - last task done (ago)
5. Task list: open tasks first. Done tasks fold into one "✓ N done tasks" line.
6. Clicking a task opens a drill-down:
   - its state flow (pending → running → review → done)
   - time in state
   - review rounds
   - blocked reason
   - commits
7. Designed for a 300 px sidebar.
8. The first view no longer shows the tool-call count, the recent tool steps or prompt text.

## Non-goals

- No change to asks, Allow/Deny or page access.
- No editing of tasks from Herd. Herd only shows them.
- The claude.ai monitor page is a separate, queued project (collapsible sections and one-line items).

## Anti-goals

- No polling loop that costs tokens or adds chat noise. Activity comes from events the service already gets.
- The card must not grow taller than today for a session with no task list.

## Data (owner's choice: native states plus a Herd report from the skill)

| What | Source |
|---|---|
| Task id, subject, pending / in progress / completed | Claude Code task tools as they run: `TaskCreate` (id from its result), `TaskUpdate` (status, `deleted`), `TodoWrite` (the whole list). The plugin mod already follows these for the status line (`claude-plugins/herd/hooks/session-tasks.ts`); the service must now follow them too, from the hook events it receives. *Builder: check which events carry the tool result (TaskCreate's id) — `PostToolUse` if needed.* |
| review, fixing, blocked, failed, note, blocked reason, review rounds | New script `claude-plugins/herd/scripts/task-state.mjs <session> <taskId> <state> [note]`, run by the monitor skill at each state change it already writes to claude.ai. It prints nothing and never fails the job (like `monitor-link.mjs`). Review rounds count the moves from review to fixing. |
| Activity per minute | The service already sees every hook event with a time. It keeps per-minute buckets per session: working (any tool or prompt event), waiting (`question` set), else idle. *Claude's call:* store as run-length segments, so day-long sessions stay small; kept with the session in history. |
| Time waiting for you | Sum of waiting minutes. |
| Subagents running now | Existing subagent rows. |
| Tokens | Existing `tokens` when a source gives it. *Claude's call:* cost shown as "≈ $" from a small price table per model, labelled an estimate. |
| Commits on the branch | `git rev-list --count <base>..HEAD` in the session's place. *Claude's call:* the base is the repo's default branch; refreshed when the session's step changes, at most once a minute, never on a timer. |
| Last task done | Time of the newest completion. |

## Builder-check answers (*Claude's calls*, 2026-12-14)

1. **TaskCreate id.** Add a `PostToolUse` hook with matcher `TaskCreate|TaskUpdate|TodoWrite` only, so no other tool pays for an extra hook process. Widen the hook event for these three tools to carry the tool input and, for `TaskCreate`, the created id. Task subjects already reach the service today through step summaries, so this adds no new kind of data. Sending a new optional event shape keeps `PROTOCOL_VERSION`; bump it only if an existing message must change.
2. **Skill report transport.** `task-state.mjs` posts to the service the way `monitor-link.mjs` does: token header, session id from its argument. A report for a task id the service has not seen creates the row (subject from the note, else `Task <id>`).
3. **Merge rule.** The newest event wins, from either source. A native `completed` and a skill `done` both count as done. A later skill `fixing` or `review` reopens a task, and it counts as a review round. "Last task done" uses the newest move into done.
4. **Sessions with no task data** (from history before this release, or running before the service started): an empty summary. The row shows only the activity chart, so the card is no taller than today. A session with no activity data shows no row.
5. **Cost.** A small price table per model family in `packages/model`, labelled "≈ $". When the model or the tokens are unknown, show tokens only, or nothing.
6. **Commits.** Counted by the service with git in the session's place, cached per session, refreshed on a step change at most once a minute. The model stays pure.
7. **Stored activity.** New optional fields on the saved session. Old files load with them missing. No version bump and no migration.

## Approaches

- **Chosen: one shared summary, three thin renderers.** A pure function in `packages/model` turns a session into a summary: state counts, ordered task rows, activity bars for a given bar size, and KPIs. The service builds it and sends it with the state, and each surface only draws it. The bar-size rule lives in one tested place.
- Rejected: each surface computes its own. The surfaces would drift apart, and every rule would be written three times.

## Shape (for the builder)

- `SessionSummary` (model): `{ counts: Record<TaskState, number>, total, done, pct, tasks: TaskRow[], bars: Bar[], barMinutes, kpis: {...} }`. `TaskState` covers the 7 states. `Bar` is `{ minute, working, waiting }` shares.
- Bar size: the smallest of 1, 2, 5, 10, 15, 30 minutes that gives at most 48 bars, else 30.
- Task state merge: a skill report wins over the native state for the same task id while the native state is not `completed`. A native `completed` sets done.
- Protocol: the summary is new optional data. `PROTOCOL_VERSION` changes only if the builder finds an existing message must change shape. *Builder: say which.*

## Surfaces

- **Sidebar** (`packages/webview-agent-view`): the "One line" row replaces the tool-call count and the step lines in the session row. KPIs show in the expanded row. The task list and drill-down show in the expanded row.
- **Herd page** (`packages/webview-session-page`): same row at the top, KPIs, then the task list with drill-down.
- **`/herd` pane** (`claude-plugins/herd/hooks/pane.tsx`): the text form of the one-line row. Block characters for the state bar and the activity chart; no drill-down.

## Release

Extension and Claude plugin minor versions (1.3.0). A tag publishes the extension.

## Left to the builder

- Colors per state as in the playground.
- Exact wording of KPI labels.
- How the `/herd` pane fits the row in its width.
