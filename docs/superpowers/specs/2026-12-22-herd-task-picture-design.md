# Herd task picture: tasks, milestones and the agents that work on them

Date: 2026-12-22. Size: a project. Owner picked the approach (option 3) and the look (playground prompt) on
2026-12-22.

## Intent

The owner looks at Herd to answer one question: **what is happening right now in this session?** That means
two things on one screen:

1. Which milestones and tasks of the plan are done, running or still pending.
2. Which agents work right now, and on which task.

Today Herd shows the task list, but it does not show background shell jobs at all. It shows subagents only
as a "Subagents N" count of running ones, under their type name (`general-purpose`) and not their
description. The Claude Code agent map shows these items, so the owner saw "Final M5 branch review" and a
running `make verify` there, while Herd showed `Subagents 0` and an idle session.

## Goals

1. Herd tracks three kinds of agent per session: the main session, subagents (with their description), and
   background shell jobs (`Bash` with `run_in_background: true`), from start to end, with the exit code for
   a shell job.
2. Herd links each subagent and shell job to a task: by a tag first, by a guess as the fallback. A guessed
   link is shown as guessed.
3. The browser page, the sidebar card and the band show tasks by milestone with their linked agents, as
   described under "Surfaces".
4. The picture is complete whenever the owner opens it: in the middle of a step, after Herd starts late, or
   after the service restarts. It shows the past of the session (finished tasks, finished agents, earlier
   milestones), not only what happened since the page or the service started. Owner's request, 2026-12-22.

## Non-goals

- Milestones from plan files in the repo. A milestone is a task group (`Group · Title`) that this session
  sent. Earlier milestones show only if this session sent them.
- Restoring other live state after a restart (activity chart, asks, usage). Goal 4 covers only the task
  picture.
- Links from an agent to more than one task.
- Changing how tasks are reported (`TaskCreate`, `TodoWrite`, `tasks.mjs` stay as they are).

## Anti-goals

- Herd's own jobs must not show: a background `Bash` whose command runs Herd's `scripts/ask.mjs` or
  `scripts/tasks.mjs`. Today about half the background shells in a session are these.
- A guessed link must never look like a certain one.
- The reporter hook must not get slower: it stays a fire-and-forget post with the 800 ms timeout.

## Approaches

| Approach | Trade-off | Picked |
| --- | --- | --- |
| 1. Tag only: Claude starts each `Agent`/background `Bash` description with `[<task id>]` | Exact. Depends on Claude following the start note; a forgotten tag leaves the agent without a task. | No |
| 2. Guess only: link to the task that was active when the agent started | Needs nothing from Claude. Wrong when two tasks are active at once. | No |
| 3. Tag first, guess as fallback, guessed links marked | Covers the most agents. Adds one visual mark. | **Yes** |

## Design

### Data sources

| What | Source | Today |
| --- | --- | --- |
| Subagent start, end | `SubagentStart`, `SubagentStop` (`agent_id`, `agent_type`) | Received |
| Subagent description, tag | `PreToolUse` of the `Agent` tool: `tool_input.description` | Received, not kept |
| Shell job start, description, tag | `PreToolUse` of `Bash` with `tool_input.run_in_background: true` | Received, not kept |
| Shell job id | The transcript: the `Bash` tool result for the call's `tool_use_id` carries `backgroundTaskId` | Not read |
| Shell job end, exit code | The session transcript (`transcript_path` in every hook input): a `queue-operation` line whose `content` holds `<task-notification>` with `<task-id>`, `<status>` and a summary with `exit code N` | Not read |
| Shell job stopped | `PreToolUse` of `TaskStop` with `tool_input.task_id` | Received, not used |
| Tasks, milestones | Task list (`TaskCreate`/`TaskUpdate`, `TodoWrite`, `tasks.mjs`); group = milestone | Received |

Changes this needs:

- No hook matcher change. Adding `Bash` to the `PostToolUse` matcher would start one more reporter process
  after every `Bash` call, background or not (a matcher cannot filter on `run_in_background`). The
  transcript gives the job id instead. My call, from the anti-goal on hook cost.
- Keep `transcript_path` from the hook input on the session.
- The service reads the transcript only while the session has a running shell job: it reads new bytes from
  the last offset at each poll, and looks only for the `Bash` result lines of known calls and
  `<task-notification>` lines. It stops when no shell job runs.
- **A shell job outlives the turn.** Herd ends a session at every `Stop` and moves it to history
  (`packages/model/src/herd.ts`, `end()`/`dropSession`). A background `make verify` usually runs past that
  point, and that is the case the owner reported. So a running shell job delays the end of the turn, as a
  running subagent does today (`turnEnded`), and the transcript tail goes on until the job ends. A job
  whose Claude process is gone (`claude agents` poll) counts as ended, with no exit code. My call.

### Linking an agent to a task

1. **Tag.** The description starts with `[<id>]`, where `<id>` is the id of a task in the session's list (for
   example `[T6] Final review`, or `[6]` for a `TaskCreate` id). Herd strips the tag from the shown
   description. A tag that names no known task counts as no tag.
2. **Guess.** No usable tag: if exactly one task is working (`running`, `review` or `fixing`; not
   `blocked`, which waits on the owner) when the agent starts, link to it as **guessed**. A link is decided once, at start, and does not move.
3. **No task.** Zero or several active tasks and no tag: the agent has no task.

The main session is linked to the task(s) that are `running`, `review` or `fixing` at that moment; it is
never guessed.

Herd's start note (`claude-plugins/herd/scripts/session-note.mjs`) gets one line: start the description of
each `Agent` call and each background `Bash` call with the task id in brackets, for example
`[3] Review the auth change`.

### Matching a subagent to its `Agent` call

`SubagentStart` has no description. The service keeps the `Agent` calls of a session that have no subagent
yet (description, tag, `subagent_type`, time), and pairs the next `SubagentStart` of that session with the
oldest waiting call of the same type. Exact pairing rules are left to the builder; a subagent with no match
keeps its type as its name and is linked by guess.

### A complete picture at any time (goal 4)

- **Page opened mid-step:** the page gets the whole task picture of the session in its first message, as it
  gets the snapshot today, then live changes.
- **Service is missing the session's picture** (Herd started late, or the service restarted): after a
  restart the service reloads the session from `history.json`, but without task titles, notes or agents
  (`packages/herd-service/src/history-store.ts`, `forDisk`). So the trigger is not "unknown session". It
  is: the first hook of a session whose tasks have no titles and that has no agent records in memory. Then
  the service reads that session's transcript once from the start and rebuilds the task picture from it: task tool calls (`TaskCreate`, `TaskUpdate`, `TodoWrite`,
  and `tasks.mjs` Bash calls), `Agent` calls with their results and `<task-notification>` lines, and
  background `Bash` calls with their ids and ends. Link rules are the same as live: a tag first, then the
  task that was active at the agent's start time in the transcript.
- The rebuild reads the file off the hook path, in the background. Until it ends, the page shows what live
  hooks gave so far. The transcript of the agno session was 21 MB, so the builder must read it as a stream.
- Live events that arrive during the rebuild win over the rebuild for the same task or agent.
- **Storage:** agent descriptions, shell commands and rebuilt task titles stay in memory only. `history.json`
  keeps leaving out typed text (`forDisk`), as today. After a restart, the transcript rebuild fills them in
  again. Owner's answer on the Herd page, 2026-12-22.

### Earlier milestones

An earlier milestone is shown as one line when either is true:

- **Render rule:** the group is not the current group, and all its tasks are `done` or `skipped`. With
  `TaskCreate`, finished tasks stay in the list, so this is the usual case.
- **Kept record:** all rows of a group left the list (`deleted`). The service keeps the group's name and
  `done/total` at that moment. A `TodoWrite` list keeps its `todo-N` ids and rewrites subjects in place
  (`packages/model/src/task-list.ts`), so a group whose rows change to another group counts as left too.

The current group is the group of the most recently active task. My call.

### Surfaces

The glyphs, tones and state labels come from `packages/model/src/design-tokens.ts`. No surface keeps its own
copy. New tokens (agent kind badge text, the "guessed" word) go there.

#### Browser session page

The local page (`/m/<id>`) and the claude.ai monitor pages use one template,
`claude-plugins/herd/skills/monitor/assets/monitor.html`. The change goes into that shared template. Agent
rows come in a new document collection that only the local service fills, so claude.ai pages show none.
The template's existing "Collapse done tasks" toggle stays: it defaults to on, and when on it folds `done`
and `skipped` tasks that have nothing running. Owner's answer on the Herd page, 2026-12-22.

- Each milestone has a header: name, a stacked state bar in Herd's task tones, `N/M done`.
- Finished tasks with nothing running fold into one line: `✓ 4 done: T1, T2, T3, T5`.
- Every other task has its own row. The task that the main session works on shows `main ▶` at the end of
  its row. The main session has no row of its own.
- Under each task, running linked agents show as nested rows: state glyph, kind badge (`agent` or `shell`),
  description, duration, and `exit N` for a finished shell job.
- Finished linked agents fold into one `+ N finished agents` line under the running ones. Opening the line
  lists them (left to the builder: click or hover).
- A guessed link is **dimmed** and carries the word **guessed** after the description.
- Agents with no task get a "With no task" section below the milestones. It shows only when it has rows.
- Earlier milestones of the session show as one line each: `✓ M5 grow  6/6 done`.

```text
M6 control              ███████░░░  4/7 done
  ✓ 4 done: T1, T2, T3, T5
  ▶ T6 Docs and full check                    running 7m · main ▶
      ▶ shell  Run verify m2-m6               6m45s
      + 1 finished agent
  ○ T7 Final review
      ▶ agent  Explore key handling guessed   1m20s    (whole row dimmed)
With no task
  ▶ shell  Port-forward Ollama                41m
✓ M5 grow                                     6/6 done
```

#### VS Code sidebar card

The card already draws a task list with a done fold (`taskList` in `packages/webview-agent-view/src/card.ts`)
and a KPI grid. Remove the `Subagents` KPI. Extend the existing task list, not a second one: a current
milestone header on top, and under each working task the agents running on it. Agents with no task show as
one line: `N working with no task`. My call: a second list would show the active tasks twice.

#### Band above the prompt

Code: `claude-plugins/herd/hooks/monitor-band.tsx`.

One line: milestone progress (`M6 4/7`), the active tasks (`T6 running`), a blocked task that waits on the
owner (`⛔ T5 waits on you`), and the number of subagents and shell jobs running now (`2 working`, or
`nothing running`).

## Left to the builder

- Wire format and model types for agents, links and earlier milestones, and the protocol version bump.
- How the transcript tail is read (offsets, file rotation, a missing file).
- How a finished-agents line opens on the page.
- How long finished agents stay in the session's list (memory only).
- Where the tag is stripped (hook script or service).
