# Herd: live activity, quiet monitor, and a demo session

Status: approved by the owner, 2026-12-15 (goal 9 added at approval). Items marked *Claude's call* were not decided by the owner.

## Intent

The owner wants to see, at a glance, that a session is really doing work. Today the activity chart
paints "waiting for you" as amber bars, so a long wait looks like a busy session. The owner also wants
less monitor noise in the chat, a monitor link that opens the external browser from every entry point,
and a repeatable demo session to review the UI against, without spending many tokens.

## Goals

1. **External browser from the chat.** The "Open monitor ↗" link in the Claude chat band
   (`claude-plugins/herd/hooks/monitor-band.tsx`) opens the system browser, never VS Code's
   integrated browser. The sidebar already does this (`vscode.env.openExternal`) and stays as is.
2. **Activity means real work.** A minute counts as working only when the session does something:
   a tool call, a subagent event, a prompt, or Claude reading background output.
   - Monitor upkeep does not count: `ArtifactData` and `mcp__claude-artifacts__db_*` tools,
     Bash calls that run Herd's own scripts (`ask.mjs`, `task-state.mjs`, `monitor-link.mjs`,
     `report.mjs`, `session-note.mjs`), and the task tools (`TaskCreate`, `TaskUpdate`, `TodoWrite`).
     These still update task state; they only do not mark the minute as working.
   - Nothing the Herd page or sidebar does (fetching, polling, WebSocket) marks activity.
3. **Waiting is not a bar.** Waiting minutes draw no bar. A thin amber strip under the baseline marks
   them. A minute that is both working and waiting shows the bar and the strip.
   ```
   ▂▅▇▅▂▁▁▁▁▁▃▇▆
        ═══════      ← waiting on you
   ```
   The "Waited on you" KPI stays.
4. **Per-task activity.** Each task row shows a small activity chart right after its title: the
   session's working minutes while that task was `running` or `fixing`. Same colors and scale rules as
   the session chart, sized to fit one row of a 300 px sidebar. Surfaces: the VS Code sidebar and the
   Herd page (both use `taskList` in `packages/webview-agent-view/src/card.ts`).
5. **Quiet monitor (owner's pick: "Herd page first").**
   - The monitor skill no longer creates a claude.ai artifact by default. The Herd page is the monitor.
     Task state comes from the native task tools; `task-state.mjs` reports only `review`, `fixing`,
     `blocked` and `failed` (states the native tools cannot express).
   - The claude.ai page is made only when the user asks for it (for example, to answer from a phone).
     Its current instructions move to a section of the skill for that case.
   - Chat output (owner's pick): one line at the start with no link,
     `▸ Monitor running · open it from the Herd band below`. The Herd page URL carries a ticket that can
     answer Allow/Deny, so it stays out of Claude's context (rule from 1.2.x). No further monitor lines.
     Asks still post their one question line (unchanged behavior).
6. **Remove the Sessions/Agents toggle** from the sidebar. Keep the Sessions layout (subagents nested
   under their session). Remove the `s` key and the `mode` field of the stored view state.
7. **Demo session: `/herd:demo`.** A plugin command the owner runs any time to review the UI.
   - A real Claude job (owner's pick) with Haiku subagents.
   - 10 tasks in 3 groups: Setup (3), Build (4), Ship (3). *Claude's call* on names and grouping.
   - Each task's subagent runs Bash `sleep` steps (a few seconds each) and reports states, so the run
     is close to deterministic and spends few tokens. Total run about 5 to 8 minutes.
   - The run covers every state: pending, running, review, fixing (2 review rounds on one task),
     blocked with a Herd ask (`ask.mjs`), failed, skipped, done.
   - The command prints the one monitor line of goal 5 (no link).
   - Task subjects use the group prefix of goal 8, so the Herd page shows 3 groups.
8. **The Herd page looks like the claude.ai task page** (owner's pick, from a screenshot of
   `claude-plugins/herd/skills/monitor/assets/monitor.html`), plus activity charts. Full-width layout
   for a browser tab; the 300 px sidebar card stays as it is.
   - Header: session title, place and branch, "● Live".
   - Summary card: "N of M tasks done", a stacked progress bar, a legend with counts per state,
     and a "Collapse done tasks" button (per viewer, kept in the browser, as on the claude.ai page).
   - The session activity chart and KPIs from the current Herd page stay, under the summary card.
   - Groups: a header per group, `DESIGN  2 of 2 done`, with the group's activity chart on the right
     (union of its tasks' working minutes). With collapse on, a group's done tasks fold into one
     "✓ N done tasks" row.
   - Table per group: Task (id), What (subject) with the task's activity chart right after it,
     Status (pill), Note, Updated.
   - Groups come from the task subject (*Claude's call*): `Design · Implementation plan` is group
     "Design", title "Implementation plan". The separator is ` · `. A subject without it goes in one
     unnamed group, shown without a header. The monitor skill tells Claude to name tasks this way.
     Reason: native task tools have no group field, and this needs no new data channel.
   - Drill-down on click stays (state flow, time in state, review rounds, blocked reason).

9. **Meaningful bar tooltips and agent dots** (owner request at approval; details *Claude's call*).
   - Per working minute the service keeps what it saw: counts of tool calls by kind, and the most
     subagents running at once in that minute. Kinds, from the tool name in `PreToolUse`:
     reading (`Read`, `Grep`, `Glob`, `LS`), editing (`Edit`, `Write`, `NotebookEdit`), commands
     (`Bash`), delegating (`Agent`/`Task`), web (`WebFetch`, `WebSearch`), other tools (`mcp__*`, rest).
     Monitor upkeep (goal 2) is not counted.
   - Tooltip on a bar: time range, then busy or waiting, then the kinds, for example
     `12:04–12:06 · busy · editing 3 · commands 2 · 2 subagents`. Waiting-only minutes keep their
     strip tooltip: `12:10–12:16 · waiting on you`.
   - Dots: above a bar, one small dot per subagent that ran in it (at most 3; a 4th or more shows `+`).
     Session charts only; task and group charts show no dots.
   - Not shown: "reasoning". No hook event reports thinking, so Herd cannot see it. A busy minute with
     no tool call (prompt only) shows `busy · thinking or writing`.
   - Storage: one small record per working minute, kept with the timeline and capped like it
     (`MAX_RUNS` in `timeline.ts`). Older sessions without it show the time range and "busy" only.

10. **Create the claude.ai page on request** (owner's pick, 2026-12-15). The Herd page and the sidebar
    always show a claude.ai row. With a page: `Task page on claude.ai ↗`. Without one:
    `Create claude.ai page`. Pressing it stores a request in the service for that session. The plugin's
    hook hands the request to that session's Claude at its next hook event, Claude runs the monitor
    skill's claude.ai section and reports the URL with `monitor-link.mjs`, and the row turns into the
    link. While the request waits, the row reads `claude.ai page requested · made on the next turn`.
    The builder spikes which hook event can carry it (hook `additionalContext`, or a `Stop` hook block
    reason) and picks one that adds no token cost while nothing is requested.
11. **Idle sessions stay listed** (owner approved, 2026-12-15). A session whose turn ended but whose
    Claude process is alive stays in the sidebar as "idle · waiting for your prompt" instead of
    leaving after 4 s (`SHIPPED_LINGER_MS`). It leaves when the process exits or `SessionEnd` arrives.

## Non-goals

- No change to ask handling, Allow/Deny, page access or the page ticket.
- No change to the claude.ai artifact template when the user does ask for it.
- The `/herd` pane shows no task list today; it gets no per-task chart. *Claude's call.*
- The sidebar card keeps its compact layout. It gets the per-task chart (goal 4), not the table or
  groups. *Claude's call:* 300 px has no room for the table.
- No editing of tasks from Herd.

## Anti-goals

- No polling, timer or extra hook that costs tokens or adds chat lines.
- The demo must not cost more than a few cents a run: no Opus or Sonnet subagents, no long prompts.
- A busy-looking chart while nothing happens is a failure, even if every test passes.

## Constraints

- The plugin mod cannot control how the Claude Code host opens a `<Link>`. VS Code's
  `workbench.browser.openLocalhostLinks` sends localhost links to the integrated browser.
- Activity is computed from hook events the service already receives
  (`packages/model/src/herd.ts`, `working()` and `timeline.ts`). Stored as minute runs; keep it small.
- `SessionTask` (`packages/model/src/task-list.ts`) keeps no state history today.
- Type-safe code; no `any`/`unknown` escape hatches.
- Plugin and extension version bumps and `CHANGELOG.md` per repo rules. Removing `mode` from the
  stored view state is a change to a persisted format: old stored state must still load.

## Approaches

### Monitor noise (goal 5)
- **A. Herd page first (picked).** Native task tools feed Herd; the claude.ai page only on request.
  Fewest tool calls; no remote page by default.
- B. Keep both pages, one batched call per state change. Still one visible tool call per change.

### Demo session (goal 7)
- **A. Real Claude job with Haiku subagents (picked).** Tests the real path: plugin hooks, task tools,
  `task-state.mjs`, `ask.mjs`. Costs a few cents; timing varies a little.
- B. A script that posts fake hook events. Free and exact, but skips Claude and the plugin.

### External browser (goal 1), *Claude's call*
- **Button that runs the OS opener** through the mod's `$.process.run`: `open` on macOS, `xdg-open`
  on Linux, `rundll32 url.dll,FileProtocolHandler` on Windows (http(s) URLs only). The mod already runs `code` this way (`hooks/vscode.ts`).
- Rejected: a `vscode://` round trip through the extension (fails without VS Code), and asking the
  user to change the VS Code setting.

### Per-task activity (goal 4), *Claude's call*
- **Mark tasks with the session.** When the service marks a minute as working, it also marks it on
  every task that is `running` or `fixing` at that moment. New optional field on `SessionTask`
  (minute runs, capped like the session timeline). Parallel tasks share the minute.
- Rejected: storing a per-task state history and deriving charts at render time (larger change, larger
  stored data, same result for the owner).

## Builder check: settled calls (*Claude's call*)

- **Demo roles.** The main session drives every state change (`TaskCreate`/`TaskUpdate`, `task-state.mjs`)
  and runs the ask. Haiku subagents only run `sleep` steps and return. Reason: the model ignores task
  tools called by a subagent (`packages/model/src/herd.ts`), and a subagent waking on `ask.mjs` is unproven.
- **Skipped** is a real state (`skipped`), stored as such and counted as finished (plan Task 12). The demo shows it with a "skipped" note.
- **`task-state.mjs` list.** "Only review, fixing, blocked, failed" is what the skill sends. The service
  still accepts every state; no validation change.
- **`/herd` pane.** Waiting no longer adds to bar height (`summary.ts` `barHeight`). The one-row text
  chart gets no strip.
- **Per-task chart axis** (owner, 2026-12-15, replaces the earlier call): each task chart spans the task's
  own active time, from when it first left pending until it ended (done, failed, skipped, cancelled), or
  until now while open. Pending tasks show no chart. A group chart spans its first task's start to its
  last task's end (or now while any is open). At most 24 bars in a task or group chart.
- **Stored UI state.** The loader ignores an old `mode` field instead of rejecting the state
  (`messages.ts`).

## Left to the builder

- Exact filter for "Herd's own scripts" in Bash commands (match the script path under the plugin root).
- Whether reading background output arrives as a hook event Herd sees today; if not, note it and count
  only what arrives. Do not add a poller.
- Strip height and color tokens; mini chart bar count for a task row.
- Migration of stored UI state without `mode`.
- Demo task names, sleep lengths, and which task fails or blocks.
