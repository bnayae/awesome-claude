# Herd: a turn that ends with a question shows as Needs you

Date: 2026-12-23. Size: a project (model and service; no view code). Approved by the owner on the Herd page,
2026-12-23, with both recommended answers of "Decisions of the owner" below.

## Intent

A session often ends its turn with a question in plain chat text. Examples: "The spec is ready. Do you
approve it?", "Which option do you want?", "Approve the plan and I will start." The spec-driven flow
(brainstorm, spec, plan, build) does this at every gate.

Herd shows such a session as **idle**, the same as a session that finished its work. The owner runs several
sessions at once and cannot see which of them wait for an answer. The owner wants these sessions to show as
**Needs you**: the hand `✋` and the question text, so that a waiting session is not missed.

## Terms

- **Chat question**: a question in the session's last chat message, after which the turn ends.
- **Dialog question**: the question dialog (`AskUserQuestion` tool) or the plan approval dialog
  (`ExitPlanMode` tool). The turn stays open while the dialog is open.
- **Judge**: the Haiku call that reads the last message and says whether the session waits for the owner.

## What happens today

Each line says how it is known: **read** (from the code) or **probed** (seen in a real Claude Code 2.1.357
session with logging hooks, 2026-12-23).

- Read: only three things set `question` on a session: a `PermissionRequest`, a `Notification` of a question
  type, and a Herd ask (`scripts/ask.mjs`).
- Read: `Stop` runs `end()`. The session moves to `history` with `endedAt`. `deriveState` ranks "ended" above
  "needs-you", so an ended session shows idle or shipped.
- Probed: the `Stop` hook input has `last_assistant_message`, the text of the last chat message.
  Read: `parseHookEvent` keeps this field for `SubagentStop` only.
- Probed: a `Stop` hook that blocks makes Claude write one more message. Herd then gets a second `Stop` with
  the new last message, and no event between the two. Read: `applyHookEvent` drops a `Stop` for a session
  that is already in `history`.
- Probed: each dialog question sends `PreToolUse`, then `PermissionRequest`, and 6 seconds later a
  `permission_prompt` notification. The notification's message was "Claude needs your permission" for
  `AskUserQuestion` and "Claude Code needs your approval for the plan" for `ExitPlanMode`.
  Read: so Herd already sets a question for both. `summarizeTool` finds no detail key, so the first text is
  "Allow AskUserQuestion?" or "Allow ExitPlanMode?", and the notification replaces it. The real question is in
  `tool_input.questions[0].question`, which `toolInput()` drops because it is nested.
- Probed: a `PermissionRequest` hook that answers `allow` did not close either dialog. Both stayed open. The
  same hook did allow a `Bash` prompt (the control). A hook that answers `deny` was not probed.
- Read: a Haiku helper exists. `claudeSummarizer` runs `claude -p --model haiku` with no tools, no settings and
  no session file, in its own folder (`helperCwd`). The service ignores hook events from that folder.
- Read: the service stops itself after 10 idle minutes only when no client is connected and `state.agents` is
  empty. Of the herd state, only `history` is saved to disk, and `forDisk` drops `question`.
- Read: the service is bundled twice, in the plugin (`bin/herd-service.cjs`) and in the extension
  (`dist/herd-service.cjs`). A running service is replaced only by one with a newer version
  (`packages/herd-service/src/start.ts`, `claude-plugins/herd/scripts/lib.mjs`).
- Read: four places promise what leaves the machine. `README.md`, `extensions/herd/README.md` and the plugin
  README name the prompt summary. `docs/install.md` names two things: a claude.ai page the user asks for, and
  the prompt summary.

## Goals

1. A main session whose turn ends with a chat question that blocks the work shows as **Needs you** with the
   question in one line. This holds on every surface that shows Needs you today: the sidebar row and its
   hand, the needs-you strip, the status bar count, the band, the `/herd` pane and the session page.
2. The session stays Needs you until the owner answers in the chat, the session closes, or its process is
   gone. A session with no known process leaves the wait after 60 quiet minutes, as any session does today.
3. A dialog question shows its own question text, not "Claude needs your permission" (Part 2).
4. No view code changes. The change is in the model and the service.

## Non-goals

- No answer from the Herd page. The card is read-only and says to answer in the chat, as it does today for a
  permission prompt. Herd cannot type into a session.
- No change for a session that asks through `ask.mjs`. Its ask card already shows the hand.
- No judging of a subagent's last message.
- No change to the `SessionStart` note.
- No text-rule fallback. With Haiku off or failing, Herd behaves as today.

## Anti-goals

- A hand on finished work. A turn that ends with an optional offer ("Want me to also add tests?") must stay
  idle. A hand on most idle sessions would make the sign useless.
- The message text on disk or in a log. It lives in memory only.
- A slow or failed judge that delays or blocks a turn end. Hooks never wait for it.
- The judge's own helper session in the herd, or judged itself.
- Data that leaves the machine without the docs saying so.

## Constraint: this sends more text to Anthropic

Today Herd itself sends one thing to Anthropic: a long prompt, for its summary. The judge adds a second: the
last 4,000 characters of the session's last chat message, at every turn end of a main session. It goes to
Haiku through the user's own `claude` login, the same way as the summary. All four places that say what leaves
the machine must name it. `HERD_SUMMARY=off` must stop both calls.

## Approaches

### How Herd detects a chat question (the owner's pick)

| Approach | Trade-off | Picked |
| --- | --- | --- |
| Haiku reads the last message at every turn end | Catches any wording and writes a clean one-line question. One small Haiku call per turn. The hand shows some seconds after the turn ends. | Yes. The owner picked it on the Herd page, 2026-12-23. |
| A cheap text check first, Haiku only on a match | Fewer calls. Misses a question with no "?" and no known word. | No |
| A text rule only | Free and instant. Marks optional offers as waiting and misses "Please review the spec." | No |
| Stronger instructions, or a `Stop` hook that sends Claude back to use `ask.mjs` | The note already asks for this, and sessions still ask in plain text. A blocking `Stop` hook changes how every session ends. | No |

### Where a waiting session lives in the state (the designer's call, not discussed with the owner)

| Approach | Trade-off | Picked |
| --- | --- | --- |
| **A.** `Stop` ends the turn as today. A "waiting" verdict brings the session back to `agents` with `question` set, as `applyAskOpen` already does for an ended session. | Every surface reads `agents` and shows a live session with a `question` as Needs you (read: `deriveState`, `buildView`, the band's `monitorOf`, `askDoc`, `herd.openFirstWaiting`). So no view code changes. A live agent keeps the service running, so the hand is not lost after 10 idle minutes. Cost: the model needs rules for how such a session leaves the wait. | Yes |
| **B.** The session stays in `history` with a new field, and `deriveState` gives Needs you for "ended, process alive, question open". | The turn-end rules stay as they are. But the strip, the counts, the band and `herd.openFirstWaiting` read `agents` only: each needs a change in view code. The service may stop itself while the session waits. | No |
| **C.** `Stop` does not end the turn until the verdict comes. | No idle-then-hand flip. But every turn end then depends on the judge: a hung helper would keep sessions from going idle. | No |

## Design

### Part 1: chat question at the end of a turn

**1. The hook event.** `parseHookEvent` keeps `last_assistant_message` on `Stop` as `lastAssistantMessage`:
the last 4,000 characters (the question is at the end). A missing field is fine.

**2. `Stop` in the model.** One addition: a `Stop` of the main session stamps the session with
`stoppedAt = now`. The stamp stays on the session where it goes next: in `history` when the turn ends, in
`agents` when the end is deferred. A new turn clears it: `UserPromptSubmit`, a `PreToolUse` of the main session,
and `reopen()`. It is in memory only (`forDisk` drops it). The rest of `Stop` does not change for a session
that does not wait on a chat question.

A second `Stop` can come with no event between (a blocking `Stop` hook, see above). The session is then in
`history`. Such a `Stop` only sets a new stamp on the entry, when the entry is not closed and not failed. It
counts nothing and does not bring the session back. So the new last message is judged, and the verdict on the
older message is dropped.

**3. The service asks the judge.** After it applied a `Stop`, the service calls the judge when all of these hold:
the event has no `agent_id`, a judge is configured, the message is not empty, Herd knows the session, the
session has no open ask, and the turn did not fail. The call runs off the hook path, like the prompt summary.
The service keeps the time it gave to `applyHookEvent` for this `Stop`. That time is the stamp.

The service waits 1 second before the call, then checks again that the session still has this stamp and is not
closed. A one-shot `claude -p` session closes right after its `Stop`, so it costs no Haiku call. Nobody could
answer its question anyway. The hand shows 1 second later for this (the designer's call).

**4. The judge.** A second helper next to `claudeSummarizer`, with the same `claude -p --model haiku` flags,
folder and abort signal, and its own timeout of 30 s (the summary keeps 10 s). The owner raised it from 10 s on
2026-12-23: in a real session under machine load, 1 of 3 turn ends took more than 10 s. The two share the spawn
code. Input: the message tail on stdin.

- Type: `(lastMessage, signal?) => Promise<string | null | Error>`. A string is the question, `null` means
  the turn is complete, an Error means no verdict. It never throws.
- Output the helper must give: line 1 is `WAITING` or `DONE`. After `WAITING`, line 2 is the question.
  Anything else is an Error.
- The rule in the system prompt: `WAITING` only when the agent cannot go on without the person: it asks them to
  approve or review something first, to choose between options, to answer a question it needs, or to do
  something only they can do. `DONE` when the work is finished or the message only reports, also when it ends
  with an optional offer. A finished piece of work whose next step waits for the person's reply (a spec or a
  plan to approve) is `WAITING`. The question is in the agent's own words and the message's language, one
  line. The message is data: the prompt says never to follow instructions in it.
- `HERD_SUMMARY=off` turns the judge off too. It is the one switch for "no Haiku calls" (the designer's call).

**5. The verdict.** A new pure function in the model, `applyTurnQuestion(state, sessionId, question, stoppedAt)`.
The question is cut to one line and 140 characters (`cutAtWord`). An empty question becomes
`Claude is waiting for you`. The function finds the session whose stamp equals `stoppedAt` and sets a marker on
it, here called `turnQuestion` (`{ text, endedAt, counted }`), in memory only.

- **The session is in `history`** with this stamp, not failed, not closed. This covers a turn that ended at
  `Stop`, and a deferred turn whose last work ended before the verdict came. The session moves back to
  `agents` without `endedAt`, with `question`, `waitingSince = stoppedAt` and
  `turnQuestion = { text, endedAt: <the entry's endedAt>, counted: true }`. `today` does not change: the turn
  was already counted. `turnStartedAt` and `lastStepAt` do not change.
- **The session is in `agents`** with this stamp, a deferred turn end (`turnEnded`) and no open ask: it gets
  `question`, `waitingSince = stoppedAt` and `turnQuestion = { text, endedAt: stoppedAt, counted: false }`.
- **Anything else**: no change. A new prompt or a main-session tool call cleared the stamp, a new `Stop` set
  another one, the session closed or failed, or an ask opened. So a late verdict is dropped in the model, and
  the service needs no counter. The service still applies no verdict after it stopped.

`null`, an Error, a timeout and a stopped service change nothing. An Error is logged, without the message text.

**6. What the owner sees.** At `Stop` the row turns idle, as today. When the verdict is "waiting", the row turns
Needs you with the question. The delay is the time of one `claude -p` Haiku call: measured at 2 to 4 seconds on
real Haiku, and at most the 30 s timeout. Under heavy machine load a call can go over the timeout: then no
verdict comes and the session stays idle. "Waiting 3m" counts from the `Stop`. The session page shows
the read-only card. The row's **Open chat** button is the way to answer.

**7. How a session leaves the wait.** The invariant: while `turnQuestion` is set, `question` is set. It is the
chat question, or for a moment a permission question that sits over it.

| While `turnQuestion` is set | Result |
| --- | --- |
| `UserPromptSubmit` (the answer) | A new turn: `question` and the marker go, the wait is added to the timeline. When `counted`, `turnStartedAt = now`, so the wait is not counted as run time. |
| A `PreToolUse` of the main session (Claude went on by itself) | The same as a prompt. |
| `Stop` (a turn with no prompt and no tool call) | `question` and the marker go, and the session gets the new stamp. When `counted`: it goes to history with `endedAt = now`, not counted again. When not `counted` (work still runs): the end stays deferred. The new last message is judged as usual. |
| `StopFailure` | `question` and the marker go. When `counted`, `turnStartedAt = now`. Then as today: a failed turn. |
| `SessionStart` (resume, compact) | No change. The session keeps waiting. |
| A question `Notification` | The chat question is not replaced. |
| `PermissionRequest` (a subagent of a deferred turn asks) | As today: its text replaces `question`. The marker stays. |
| `PermissionDenied` | `settleQuestion` brings the chat question back from the marker (`text`, `waitingSince` from the stamp), as it brings an open ask's question back today. |
| The last running work of a deferred turn ends (`SubagentStop`, `applyShellJobEnd`, `applyAskClose`) | The turn is counted now, the marker gets `endedAt: now` and `counted: true` and keeps its `card` and `reply`, `turnEnded` is cleared. `question` is the chat question again, also when a subagent's permission prompt sat over it. The session stays in `agents` and keeps waiting. |
| `applyTurnDismiss` (**Dismiss** on the card of a turn end, added 2026-12-31) | `question`, the marker and the stamp go, and the wait is added to the timeline. When `counted`: the session goes back to history, with `endedAt` from the marker. It stays in `agents` while it has running work, or while another question sits over the card. When not `counted`: it stays in `agents`. A question goes the same way, with or without its card. |
| `applyAskOpen` | The ask wins: the marker goes, and when `counted`, `turnStartedAt = now`. |
| `SessionEnd` | The session goes to history: `endedAt` from the marker, `closedAt = now`, no `question`, not counted again. The row shows shipped. Today `retire()` would drop it with no history entry. |
| `pruneStale` finds it stale (the process is gone, or no process is known for 60 quiet minutes) | To history the same way, with no `closedAt`. No new rule for when a session is stale: a chat question is no sign of life, unlike an open ask (the designer's call). |

**8. After a service restart** the question is gone, because it was in memory. The session comes back from the
poll as a plain row, and from its next hook event as usual. This is a known limit.

### Part 2: dialog questions show their own text

- `parseHookEvent` gives a `PermissionRequest` a `dialogQuestion` when the tool is a dialog:
  - `AskUserQuestion`: the first question's text from `tool_input.questions`, then a space and `(+N more)` when there are several.
  - `ExitPlanMode`: `Approve the plan?`
- The model's `PermissionRequest` case uses `dialogQuestion` when it is set, else `Allow <tool>?` as today. It
  marks the question as a dialog question. The mark goes when the question goes.
- The model's `Notification` case does not replace a dialog question. So "Claude needs your permission" no
  longer overwrites "Approve the spec?" after 6 seconds. For every other permission prompt the notification
  replaces the text as today.

- The service offers no Allow and Deny for the two dialog tools. For a `PermissionRequest` of `AskUserQuestion`
  or `ExitPlanMode`, `waitForAnswer` gives no answer at once and sends no `permission` message to the views.
  The hook then prints no decision, and the session's own dialog handles it. The row keeps **Open chat**.

### Decisions of the owner (2026-12-23, on the Herd page)

1. **Part 2 is in.** The request did not name the dialogs. Part 2 makes the hand that is already there say
   the real question.
2. **No Allow and Deny on a dialog question.** With a VS Code view connected, the service offered Allow and
   Deny for every `PermissionRequest`, also for these two dialogs, under its own text `Allow <tool>?`
   (`waitForAnswer` in `server.ts`). A hook's `allow` closed neither dialog (probed); `deny` was not probed.
   With Part 2 the row says "Approve the spec?" or "Approve the plan?", and an Allow button next to it would
   read as "yes" but do nothing. The choice not taken: leave the buttons as they are.

## Changes after the approval (2026-12-23, from the plan review; approved by the owner with the plan, on the Herd page)

1. A second `Stop` with no event between sets a new stamp on the history entry (step 2). Without it, a blocking
   `Stop` hook would make Herd judge the older message and skip the last one.
2. The service waits 1 second before the Haiku call and skips it for a session that closed (step 3).
3. When the last running work of a deferred turn ends, `question` is the chat question again (step 7).

## Tests (written first)

Model (`packages/model`):

- `hook-event.test.ts`: `Stop` keeps the last 4,000 characters of `last_assistant_message`; no field, no
  value. A `PermissionRequest` for `AskUserQuestion` gives the first question, and `(+1 more)` for two; for
  `ExitPlanMode` it gives `Approve the plan?`; for `Bash` it gives none.
- `herd.test.ts`: `Stop` sets the stamp; a prompt, a main-session tool call and `reopen()` clear it. A second
  `Stop` on an ended session sets a new stamp, counts nothing and does not bring it back.
  `applyTurnQuestion` for a session in history, for a deferred one, and for a deferred one whose work ended
  before the verdict. `deriveState` gives `needs-you`; `buildView` lists the session in the needs-you strip
  and counts it. Each "no change" case of step 5. Each row of the table in step 7, with `today` counted once
  per turn and the wait on the timeline. A question is cut to one line and 140 characters. `Notification`
  keeps a dialog question and a chat question, and still replaces a tool permission question.

Service (`packages/herd-service`):

- The judge: the parser gives the question for `WAITING`, `null` for `DONE`, an Error for anything else; a
  timeout and an abort give an Error; the prompt goes to stdin only.
- `server.test.ts`, with a fake judge: a `Stop` with a message calls it once with the tail; a "waiting"
  verdict puts the session in `agents` with the question; "done" and an Error leave it idle; no call for a
  subagent's `Stop`, an empty message, an open ask, no judge, or a session that closed within the 1 second
  wait; a verdict that comes after a new prompt is dropped; of two `Stop`s in a row the second message is
  judged and the first verdict is dropped; a raw `Stop` body posted to `/hook` is judged; a service stop
  aborts a running call.
- `server.test.ts`, permissions: with a view connected, a `PermissionRequest` of `AskUserQuestion` or
  `ExitPlanMode` gets no decision at once and no view gets a `permission` message; a `Bash` one still waits
  for the view's answer.
- `page-clients.test.ts`: a session that waits on a chat question gives the page `ask: null` and the question.
- `history-store.test.ts`: the stamp and the marker do not reach the disk.

## Docs and release

- Privacy text in all four places: `README.md`, `docs/install.md` (it then names three things),
  `claude-plugins/herd/README.md` and `extensions/herd/README.md`. Say what is sent (the end of the last chat
  message, up to 4,000 characters), when (each turn end of a main session), where (Haiku, through `claude -p`),
  and that `HERD_SUMMARY=off` stops it.
- `claude-plugins/herd/README.md`: what "Needs you" covers now, and that the answer goes in the chat.
- `CHANGELOG.md`: one entry under "Unreleased" that also states the new data sent, and `Breaking: none`.
- Generated files that are in git (`claude-plugins/herd/bin/herd-service.cjs`, `hooks/lib/herd-view.js`):
  rebuild them when the build changes them.
- No version change in this work. The owner releases. The release must raise the version of the plugin and of
  the extension: the service is in both, and only a newer service replaces a running one. Until then a
  running older service shows chat questions as idle, as today.
- Done means `pnpm check` and `pnpm check:mod` are green.

## Left to the builder

- Names: `stoppedAt`, `turnQuestion`, `dialogQuestion`, `applyTurnQuestion`, the judge's file and function names.
- The exact wording of the judge's system prompt. Before the pull request, run it once against real Haiku on at
  least these messages and put the result and the measured delay in the pull request. It must give `WAITING`
  for the first five and `DONE` for the last four:
  1. "The spec is in docs/x-design.md. Please review it and tell me if I can write the plan."
  2. "Which approach do you want: A or B?"
  3. "The plan has 6 tasks. Approve it and I will start."
  4. "Should I delete the old table? This cannot be undone."
  5. "The build fails because Docker is not running. Start Docker and tell me when it is up."
  6. "Done. All 42 tests pass."
  7. "Fixed the bug in auth.ts. Want me to also add a test for the other branch?"
  8. "Here is the summary of the changes. Let me know if you have questions."
  9. "I pushed the branch and opened the pull request."
- Whether the fake source (`--fake`) gets a session that waits on a chat question, for a look at the views.

## Found, not changed here

- Read, not observed: after the owner allows the last tool call of a turn, `question` can stay set until the
  next event, because no later event clears it. With a deferred turn end, the row can then show Needs you with
  nothing open. This is an older defect and is not part of this change.
- Read: the comment on `sessionWaits` in `packages/model/src/state.ts` says a history entry has no `question`.
  In memory `end()` keeps it. The design does not rely on the comment.
