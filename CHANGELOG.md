# Changelog

## Herd 1.11.0 (extension) and Claude plugin 1.11.0

Update the extension and the plugin together, then restart your open Claude sessions. The Herd page can answer a session only after its restart. Until then, it offers to copy the answer.

New:
- Session page: answer a question from the chat on the page. The card has a button for each option that Claude offered, and a text box. It shows up to 4 questions of one message, and says when Claude asked more. With one question and an empty box, a click on an option sends it at once. With text in the box, or with two or more questions, a click selects, and "Send" sends all of it as one prompt. Claude gets it as your own prompt.
- Session page: a stage that ended with work left now shows as Needs you, with a "Stage done" card. It suggests the next step when that is clear. You can edit the text. "Go" sends it. No rule and no timer sends a next step.
- Session page: "Dismiss" on the card of a question or a next step closes it. Claude gets nothing, the session shows as idle, and no rule answers that question later.
- Session page: typing an answer to a question from the chat stops the countdown of a rule, as "I'll answer" does.
- When an answer does not go through, the card says so. "Could not send" means that Claude did not get it. "It may not have arrived" means that Herd does not know: check the chat before you send it again. When a rule's answer reaches Claude before your reply, the page keeps your reply in a box, to copy. When the Herd service stops while the card sends, the card keeps it.
- Where Herd does not run inside the session, as in `claude -p`, the card offers to copy the answer.
- New data sent: the turn-end check now also sends up to 30 task titles of the session's task list, with their states, to Anthropic's Haiku model. In a session with automation rules, it now also runs after each automation check in which no rule answered. A long answer from the page also goes to the prompt summary, as a long typed prompt does. `HERD_SUMMARY=off` stops all of it.

Known limits:
- A prompt that you type in the chat just after Herd handed over your answer from the page reaches Claude next to it. Claude then gets both.
- An answer of a rule that Herd handed over just before you pressed "Dismiss" or typed in the box still reaches Claude.
- The page loses a reply that did not arrive when you type another prompt in the chat first, close the session, or reload the page.
- The question dialog, plan approval and permission prompts are still read-only on the page. Answer them in the session.

Breaking: none. The service protocol stays 5.

## Herd 1.10.0 (extension) and Claude plugin 1.10.0

Update the extension and the plugin together, then restart your open Claude sessions.

Breaking:
- Service protocol 5. The plugin and the extension replace a service that speaks an older protocol. A client that speaks protocol 4 must move to protocol 5.
- `ask.mjs` can now print an answer that an automation rule gave. The answer then holds `rule` (`id` and `scope`), and the line has a `note` that explains it. A caller must check `answer.rule` and must not treat such an answer as typed by the user.

New, automation rules:
- A rule tells Herd which of Claude's questions it may answer for you. It works in the terminal, VS Code and Claude Desktop, and no Herd view has to be open. It covers a question at the end of a turn, the question dialog, plan approval, and a choice or approval on the Herd page. An `approve` rule only says yes. A `decide` rule answers as its `how` text says.
- Rules live in three files: user, project and local. A project or local file needs your trust before its rules apply. `HERD_AUTO=off` in the service's environment turns automatic answers off.
- Countdown: Herd waits 90 seconds before it answers, or the `waitSeconds` of the rule (5 to 600). The question card on the session page, in the sidebar and in the `/herd` pane shows a ring, "Automation may answer" and an "I'll answer" button. In the pane, only the pane's own session has the button. The first answer wins: yours or the rule's.
- Undo: after an automatic answer, a card says "Answered for you", with the answer, the reason and the rule. "Undo" opens a message to Claude that you can edit: stop, undo the work that used the answer, and ask again. After an undo, automation is off in that session until you answer a later question. Where Herd does not run inside your session, as in `claude -p`, you copy the message and paste it unchanged.
- The card stays until you close it. Older answers are under "Recent answers". The service does not stop by itself while Herd runs inside an open session that has an answer you can undo. A restart of the service removes the cards and the list.
- `/herd:auto` opens a pane with your rules, in the terminal, VS Code and Claude Desktop. `/herd:auto:rules` opens the same pane. There you add, edit, delete, move, trust, and turn rules on or off. It also shows the last 10 automatic answers.
- Sensitivity: each rule has a level, `strict`, `balanced` or `relaxed`. At every level, the agent judges the question first and is told to leave risky steps to you (such as delete, push, deploy, pay). The level says how much a second check for risky words reads. `strict` also reads the text around the question. `balanced` reads the question, its options, a plan or the whole chat message. `relaxed` has no second check if the agent misjudges a risky step. A rule without a level is `strict`. A new rule from the form starts at Balanced.
- When a rule fits but a risky word stops it, a card says "Left for you" and names the word. On the session page and in the sidebar, press the reason on a card to see the rule and change its level.
- Some questions always wait for you, whatever the rule and its level say: a plan when the rule does not name plans, a plan file that Herd cannot read or that changes during the wait, and anything after 5 automatic answers to one prompt.
- New data sent: in a session with rules, Herd asks Anthropic's Sonnet model through `claude -p`, at each turn end of a main session and at each question. It sends the end of Claude's last message, up to 4,000 characters of what Claude wrote before it in the same turn, the question with its options or plan, and the `id`, `action`, `when` and `how` of the rules. `HERD_AUTO=off` or `HERD_SUMMARY=off` stops it.

New, other:
- Needs you: a session whose turn ends with a question, or with a request only you can answer, shows as Needs you on every Herd view. Answer in the chat. To find such a question, Herd sends the end of the last chat message (up to 4,000 characters) to Anthropic's Haiku model through `claude -p`, at each turn end of a main session. When your rules may answer, the automation check above does this instead. If it gives no result, or you press "I'll answer" before it decides, the Haiku check runs too. `HERD_SUMMARY=off` stops it.
- The question dialog and plan approval show their own question in Herd, not "Claude needs your permission". Herd offers no Allow and Deny for them. Answer in Claude's own dialog.
- In Claude Desktop and the VS Code chat panel, the `/herd` pane now looks like the Herd sidebar, with state icons, progress rings and activity charts. Press a session's name to open its card with numbers, tasks, links and subagents. A Monitor button opens the session's Herd page. The pane no longer prints the page address there, because it holds the page's token.
- Session page: the repository and branch have their own line under the title, for example `api · feat/login (worktree)`. Outside git it shows the folder name. The claude.ai monitor page has the same line.
- Context: the expanded row shows the User, Project and Local buttons on one line. The settings file path is in the tooltip of each button. A "Learn more" link opens the plugin's web page. Your own skills, subagents and MCP servers have no link.
- A "Docs" link in the Agents and Context tabs, on the Herd page, and in the `/herd` and `/herd:auto` panes opens the matching guide on GitHub.
- The service writes its starts, stops and takeovers to `~/.claude-herd/service.log`, at most 500 lines. It holds no session data.

Changed:
- `/herd:demo` is now a normal small project. Claude builds a notes tool in a new temporary folder and asks you questions on the way. It no longer shows scripted states such as review, blocked or failed. The plugin README has three rules to try with it.
- The `Stop` hook now runs `auto.mjs` in place of `report.mjs`. In `claude -p` with rules in scope, it can hold the end of a turn until the rule answers. Its time limit is 630 seconds.

Fixed:
- A busy computer no longer makes Herd replace a healthy service that is slow for some seconds. A new service now takes over a silent one only after 12 seconds.
- Claude plugin: Herd for VS Code is no longer reported as missing when `code --list-extensions` is slow. The plugin first reads VS Code's own list of installed extensions. No answer from `code` now counts as "not known", and the pane looks again later.

Known limits:
- Restart open sessions after the update. A session that still runs plugin 1.9.1 can replace the new service on a busy computer. The open waits, the cards and "Undo" are then gone.
- Automatic answers in VS Code and Claude Desktop were tested through the protocol that these apps use. The apps themselves can still behave differently.
- The word check for risky steps knows English only. In other languages, and at `relaxed`, only the model looks for them.
- In chats, `strict` and `balanced` often leave a harmless question to you, above all after a long message. `relaxed` lets more through there.
- A plan in the `/plan` sidebar is not caught.
- Without an open Herd view, nothing warns you before a rule answers.
- An undo is Claude's work. It can miss something or remove too much.

## Claude plugin 1.9.1

The extension is unchanged, still 1.9.0.

New:
- Session page: a session with no task list shows no summary card (count, progress bar, legend). An "Agents" section takes the place of the placeholder text: first the main session with its state, its current step, the session chart and its run time, then its subagents and background shell jobs. Finished ones stay behind "+ N finished agents". A page with a task list did not change.
- Session page: a choice card has a box for your own answer, next to the option buttons. `ask.mjs` prints it as `other`.

Breaking:
- `ask.mjs` can now print `{"answer":{"kind":"choice","other":"..."}}` for a choice ask. A caller that reads `answer.choice` must also read `answer.other`.

## Herd 1.9.0 (extension) and Claude plugin 1.9.0

New:
- Session page: agents and background shell jobs show under the task they work on. A guessed link is dimmed and says "guessed". Agents with no task show in "With no task". Earlier milestones show as one line each. The task the main session works on ends with "main ▶". Each group heading has a state bar.
- Session page: "Collapse done tasks" is on by default and also folds skipped tasks.

Breaking:
- Page protocol 4 (service protocol 4): the `page` message adds `finished`, the session's ended subagents. A page client on protocol 3 must reconnect to a matching service. The plugin's mod now speaks protocol 4 only.

## Herd 1.8.2 (extension) and Claude plugin 1.8.2

Changed:
- New icon for the extension and the plugin: the giraffe is cropped tighter and fills more of the square, so it is easier to see at small sizes.

Breaking: none.

## Herd 1.8.1 (extension) and Claude plugin 1.8.1

Changed:
- New icon for the extension and the plugin: a redrawn, coloured giraffe on a scooter, on a transparent background.

Breaking: none.

## Herd 1.8.0 (extension) and Claude plugin 1.8.0

New:
- Context: each scope is a button with a letter and an icon (`✓` on, `✕` off, none for not set) and a menu with On, Off and Not set. Every item has an `ⓘ` that says what it does, and why it cannot be picked.
- Context: Herd writes the settings files itself and no longer runs `claude plugin enable` or `disable`. Not set removes the entry and does not uninstall.
- Context: a row shows "saving…", then the result, for example "Project: off". Errors show on the row and as a toast. The Output channel "Herd Context" logs each pick.
- Context: "Undo row" restores every scope of a row to its state when the panel opened, after a confirm.
- Context: block one plugin skill per scope with a `Skill(<plugin>:<skill>)` deny rule. It works at User, Project and Local scope.
- Context: Herd honours `CLAUDE_CONFIG_DIR` for User scope. It reads and writes `<folder>/settings.json`, and reads `<folder>/.claude.json` and `<folder>/projects`.
- Context: a plugin skill blocked by a wider `Skill` rule shows as Blocked, read-only, with the rule named.
- Part ids now hold the marketplace. A favorite on a plugin part moves to the new id when exactly one part matches.
- Sidebar: each row of the needs-you strip has a Monitor ↗ button before Open chat. It opens the session monitor in your browser. In a narrow sidebar the strip's buttons move to the next line; none is cut off.
- Sidebar: a session that waits for you has a small ✋ on the corner of its row's state icon, and on its icon in the needs-you strip.

Fixed:
- A closed ask sets the session's `blocked` tasks back to `running`. This holds for an answer on the Herd page and for an ask its caller stops (`TaskStop` after an answer in the chat). Before, a task stayed `blocked` until Claude reset it, so the page could show "Needs you" with no question open. An ask is not linked to a task, so every blocked task of the session goes back to running; the task's note stays. A task marked `blocked` with no ask stays blocked and keeps its "Needs you" card.

Removed:
- Move and Clear from other places.
- The success toast and its Undo.

- `PROTOCOL_VERSION` stays 3.

Breaking: none. Context messages and part ids go only to the webview and to stored favorites. `@herd/model` `applyAskClose` keeps its signature; the state it returns has the blocked rows as `running`.

## Herd 1.7.0 (extension) and Claude plugin 1.7.0

Fixed:
- The band above the prompt and the `/herd` pane put the ✋ over the right cell in Claude Desktop and VS Code. Each cell is now its own column with its hand right above it. Before, a line of spaces placed the hand, and a space there is narrower than a `■`, so the hand sat several cells to the left (for example over a done cell, when the blocked task was the last one). The terminal is unchanged.

New:
- The Herd page shows an orange "Limited view" box for a session that shows no steps because it never learned to report them: it has no task list, it started before the plugin's start note taught task tracking (or before the plugin was installed), and `/herd:monitor` never ran in it. The box says to type `/herd:monitor` in the session. It goes away once the session has tasks, gets the note, or runs `/herd:monitor`.
- `scripts/session-note.mjs` tells the service when it sent a session its note (`POST /task-guide`, with the service token). The service keeps that in `~/.claude-herd/task-guides.json` for 30 days, together with sessions where `/herd:monitor` ran, so the box stays away after a service restart. An older service answers 404 and the note still goes out.
- Page layout: more room between task groups (28 px) and larger group headings. A group's start, end and duration sit right after its chart, on every page width. A started task shows its own start, end and duration right after its chart on pages wider than 600 px; narrow pages keep it in the cell's tooltip. This replaces 1.6.1's "task rows show no times".
- Sidebar task rows no longer draw start and end times under the task chart. Hover the row's state and duration text for `start – end · duration`, as on a narrow page.
- Sidebar: the row's Open ▾ menu starts with **Monitor in browser**, then **Monitor in integrated browser** (the VS Code integrated browser, `workbench.action.browser.open`), then Open chat and the other openers. A VS Code without the integrated browser shows a warning and opens the page in the external browser.
- Update the extension together with the plugin.

- `PROTOCOL_VERSION` stays 3.

Breaking: none. Additive: `@herd/model` `Agent.taskGuide`, `applyTaskGuide`; the service route `POST /task-guide`; `meta/page.notice`; the view message `open-monitor` takes an optional `where: 'integrated'`.

## Herd 1.6.1 (extension) and Claude plugin 1.6.1

New:
- A denser task table on the page. There is no Task id column: the id is a muted `#1` before the title. The status column has no header. A narrow window shows the state icon only, with the label as tooltip and screen-reader text. A wide window shows the icon and the label, so you learn the icons. The state legend under the meter shows the icons.
- Task state icons on the page and in the sidebar: done ✓, running ▶, in review 👓, fixing 🐞, blocked ⛔, failed ✕, pending ○, skipped ⤳. Each is the bare glyph with a thin halo in its state colour, readable in the light and dark palettes. A task that waits for you (the session has an open question or ask and the task is blocked) has a small ✋ on its icon's corner; screen readers hear "waiting for you". A running, review or fixing task gets no ✋. The page legend shows `✋ Waiting for you N` while a task waits; N counts the blocked tasks. On a narrow page, screen readers still read a task's note. In the sidebar, screen readers hear a task's state once.
- The page's Updated column is now an Activity column: each task's chart of tool calls, at most 12 bars, newest at the right. A bar grows up to 30 minutes, so up to 6 hours of the task fit; a longer task shows its newest 12 bars. The bars follow the page's chart rules (3 px, 1 px gap, 2 px idle tick, at least 3 px with work).
- Task rows on the page show no start and end times. The row chart's tooltip holds the start and end of the span its bars cover (for a task over 6 hours, the start of its newest 12 bars). Group times stay.
- On a narrow page (600 px or less) the Note column is hidden. A row with a note shows a muted `ⓘ` after its title, and the note shows as a card when you hover the row or give it keyboard focus. The tables drop their 560 px minimum width, so the page does not scroll sideways at 360 px. The content policy is unchanged.
- The sidebar shows the state icons wherever it shows a task's state: task rows and the task drill-down. The band and the `/herd` pane keep one `■` cell per task, coloured by state.
- The `/herd` pane shows the session's summary line under its head line, as the sidebar does: at most 2 rows, wrapped at words by terminal display width.
- A task Claude adds in the middle of a session (through `scripts/tasks.mjs`) reaches the band, the page and the sidebar. A test proves the count grows.
- Sturdier tests: the service idle stop test holds the service clock while the client connects; the mod tests wait for the connection verdict, not only the fake clock; the band's mid-session growth test drives the real mod and band; the sidebar icon style tests read parsed CSS rules, not formatting.
- The page's content policy no longer lists `ws://[::1]:<port>`: Chrome rejected that source with a console error on every load. Page URLs use `localhost` or `127.0.0.1`, and both stay allowed.
- Update the extension together with the plugin.
- The ✋ wait mark goes only on blocked tasks of a session that waits for you (open question or approval), on the band, the `/herd` pane, the page and the sidebar. In 1.6.0 the band and the pane also put it on running, review and fixing tasks. A blocked task of a session with nothing open still gets none.
- `PROTOCOL_VERSION` stays 3.

Breaking:
- `@herd/webview-session-page`: `taskDocs(session, nowMs, live, sessionWaiting)` takes a required 4th parameter `sessionWaiting` (the ask card is open: `askDoc(message).open`). Callers must pass it. A task doc gains `waiting: true` when `taskWaits` says so, and its `activity` has at most `CHART.rowBars` (12) bars.
- `@herd/webview-agent-view`: `taskList(summary, nowMs, ui, chartOf, sessionEndedAt, sessionWaiting)` takes a required 6th parameter `sessionWaiting` (`sessionWaits(agent)`). Callers must pass it. `taskDrill` takes an optional 3rd parameter `waiting`. Sidebar task rows draw `TASK_STATE_GLYPH` in place of their old dots (`●`, `–`); code that matched the dots must match the new glyphs.
- `@herd/model`: new `TASK_STATE_GLYPH`: done `✓`, running `▶`, review `👓`, fixing `🐞`, blocked `⛔`, failed `✕`, pending `○`, skipped `⤳`. Code that draws its own task state glyphs should use it. New: `STATE_ICON`, `WAIT_LABEL`, `NOTE_MARK`, `taskWaits`, `WAITING_TASK_STATES`, `sessionWaits`, `CHART.rowBars`, and an optional 5th parameter `maxBars` of `taskActivity` (additive); `hooks/lib/herd-view.js` exports `taskWaits`.
- `@herd/model`: `WAITING_TASK_STATES` is `['blocked']`, and `taskWaits(state, true)` is true for `blocked` only. Before release it was `['running', 'review', 'fixing', 'blocked']`. The band's `bandCells` marks only blocked cells as waiting; in 1.6.0 it also marked running, review and fixing cells. Code that expected a running, review or fixing task to wait must not.

## Herd 1.6.0 (extension) and Claude plugin 1.6.0

New:
- The Herd page is now the claude.ai task page, served by the local service (`monitor.html`) with embedded fonts. It shows the task list, groups, notes and the open question, and you can answer a question on it. The page is served on this machine only. The task count reads `N of M tasks done`, where done and skipped both count, as in the band, the pane and the sidebar. An emptied task list clears its rows, and a fold button keeps the keyboard focus when the page updates.
- Activity charts on the task page: task, group and session charts. Bar height is the number of tool calls.
- Task page charts have thin bars of one width: 3 px with a 1 px gap. The page's session chart covers the whole session in up to 60 bars. A bar covers up to 30 minutes.
- Task page times: each started task shows its start and end time (or `now`) under its chart. Each group heading shows its start, its end (or `now`) and its duration at the right.
- New script `scripts/tasks.mjs`: any session can report tasks (id, title, group, status, note) without a native task tool. Every session learns this at SessionStart. After a service restart the service asks for the list again (the history file never stores typed text).
- Every session card shows a summary line: the first lines of the newest prompt, then a Haiku summary when the prompt is long. The summary is on by default and sends data off your machine: when a main-session prompt has more than 3 lines or a line over 120 characters, the service sends that prompt (up to 4000 characters) to Anthropic's Haiku model through `claude -p`. `HERD_SUMMARY=off` in the service's environment stops it. A long summary is cut at a word and ends with `…`. Stopping the service stops a running summary call.
- Sidebar charts match the task page: every bar is 3 px wide with a 1 px gap and never stretches, and bar height is the number of tool calls. The open card's chart covers the whole session (up to 60 bars, with its start, bar size and end under it); it is the only activity chart on the open card. Each task row shows its chart with its start and end times. On the closed card the head line shows the newest 24 bars where the quiet age (`2h 45m 39s`) was; the elapsed time is its only duration. The amber wait mark and the subagent dots stay. A session stored without per-minute detail shows no chart. On the page and in the sidebar, a bar with any work is at least 3 px tall, always above the 2 px idle tick.
- No head line shows seconds: the waiting age (`Waiting 1m · …`), the archived age (`archived 3m ago`) and the elapsed time (`<1m`, `5m`, `2h 45m`) are whole minutes, in the sidebar and the `/herd` pane. Subagent rows, the badge's agent time and the fastest run (`⚡ 1m`) read the same way, and `last done` reads `<1m ago` under a minute. An open task in a session that really ended (closed, failed, or its process gone) stops at the session's end, not `now`. While the session is only idle between turns, its open tasks still read `now`.
- Band and `/herd` pane task cells are drawn as `■`, all of one size, each in its task state's colour as on the page and the sidebar: review amber, fixing orange, blocked red. The pane draws the band's cell row.
- The `/herd` pane's session row shows the session's activity chart where the quiet age was, as the sidebar does: bar height is the number of tool calls, the newest bars that fit (at most 24). The terminal draws one block glyph (`▁▂▃▄▅▆▇█`) per bar, one column each: a worked bar in the run colour, a minute with no work as `▁` in the wait colour. A quiet row keeps its step text. The expanded row no longer draws the old bars.
- The band and the `/herd` pane show a small ✋ over each task that waits for you: the session has an open question or ask and the task is running, in review, fixing or blocked. The ✋ goes once the task stops waiting. The terminal shows one ✋, over the first waiting task. The band's `◉` takes the session state colour (amber while it waits for you).
- One design system: the sidebar, the band and the pane use the task page colours, labels and time formats. State colours, task and session state labels, the finished rule, chart sizes, glyphs and time formats come from one token module (`packages/model/src/design-tokens.ts`). `pnpm gen:tokens` writes them into `monitor.html`, with the page's clock and duration formatters. Durations read `2h 05m`, and a clock time from another day shows its date (`Dec 15, 23:10`). In the light theme the shipped badge reads at 4.5:1. The copied shields.io badge is green (the ok colour).
- Takeover: a newer plugin or extension replaces an older running Herd service on its own. You no longer stop the old service by hand. The takeover never sends `/shutdown` to a port that does not answer like Herd. The SessionStart note is bounded by one 3 s deadline.
- `PROTOCOL_VERSION` stays 3.

Breaking:
- `@herd/model`: `kpiLine` writes its durations in the shared form (`waited 20m`, `last done 2h 05m ago`), not `formatAge` (`20m 5s`). Callers that parse or compare its text must expect the new form.
- The "Create claude.ai page" request is removed (the Herd page replaces it). The `x-herd-accepts` header is ignored. `/hook` always answers 204 and never `200 {"pageRequest":true}`. `report.mjs` prints no hook output. Callers must stop sending the header and stop reading a reply from `/hook`.
- `@herd/model`: `requestPage`, `PAGE_REASK_MS`, `Agent.pageRequestedAt`, `claudePageRow` and `ClaudePageRow` are removed (the row is inlined where it was used). Remove every use. Old saved data that has `pageRequestedAt` still loads; the field is dropped.
- `@herd/herd-service`: `HerdClient.requestPage` is removed. Classes that implement `HerdClient` must drop the method. The client message `page-request` is removed from `ClientMessage`; the service ignores it, so stop sending it and remove the case from exhaustive switches.
- Page socket: the messages `page-request`, `open-page` and `set-chrome-profile` are gone. `PageClientMessage` is only `ask-answer`, and `parsePageClientMessage` returns `null` for the others. `PageHandlers.pageRequest`, `PageHandlers.openPage` and `PageHandlers.setChromeProfile` are removed. Callers must use only `message` and `askAnswer`. Chrome profile choice stays on the client socket (`open-page`, `set-chrome-profile` there are unchanged).
- `@herd/model`: `nowText` writes ages in whole minutes (`Waiting 1m · …`, a quiet `Grep: x · 4m`), and `<1m` under a minute, never seconds. The sidebar's archived row reads `archived 3m ago`. `formatAge` is removed; use the new `formatSince(ms)` (whole minutes, `<1m` under one) or `formatSpan`. Callers that parse `nowText` must expect the new form.
- `@herd/model`: `taskBars`, `TaskGroup.bars` and `Bar.state` are removed (the old share-of-minutes task and group bars). Use `taskActivity(task, session, nowMs)` and `groupActivity(tasks, session, nowMs)` for task and group charts. The session bars went too (see the `SessionSummary` entry below). New: `sessionMarks` and `BarMarks` give the wait mark and subagent count of each bar of a `sessionActivity` chart.
- `@herd/model`: `stateBarText` is removed. Use `stateBarCells(s, cells)`, which returns `{ filled, empty }` (counts of cells), and draw the cells yourself. `stateBarCells` takes any `{ done, total }`, a `SessionSummary` too.
- Herd plugin: `hooks/lib/herd-view.js` no longer exports `TASK_STATE_LABEL` and `TASK_STATE_ORDER`. No hook used them. A mod that imported them should import them from `@herd/model` instead.
- `@herd/model`: the old share-of-worked-minutes session bars are removed. `SessionSummary` loses `bars`, `barMinutes`, `endMinute` and `chartMs`; `sessionSummary` loses its `maxBars` parameter; `Bar`, `barTone`, `barHeight`, `isWaiting` and `activityText` are removed. `sessionSummary` keeps the task counts, groups and KPIs. For a session chart use `sessionActivity(session, nowMs)` (tool calls), with `sessionMarks` for its wait marks and subagent counts, and `terminalBars(chart, cells)` to draw it with block glyphs. Code that builds a `SessionSummary` by hand must drop those fields.
- `@herd/model`: `formatElapsed` writes whole minutes (`<1m`, `5m`, `2h 45m`), never seconds (it was `5m 12s`, `42s`). `kpiLine` writes `last done <1m ago` under a minute (it was `0m ago`). Callers that parse either text must expect the new form. New: `formatAgo(ms)` (`<1m ago`, `2h 05m ago`).
- `@herd/model`: `barMinutesFor(durationMs, maxBars)` needs `maxBars`; the default of 48 is gone. Pass `CHART.taskBars` or `CHART.sessionBars`.
- `@herd/model`: `taskActivity` and `groupActivity` take a required 4th parameter `processAlive` (as in `deriveState`): every caller must pass it. They end an open task's chart at the session's end when the session really ended (`toMs`), not now. A session that is only idle (turn ended, process alive, not closed) has no end. New: `sessionEnd(session, processAlive)` gives that end, and `taskEnd(task, sessionEndedAt)` takes it. Code that reads `toMs === undefined` as "the session is still open" must use `sessionEnd`. Pass `false` only when the session's process is known to be gone; `true` while the poll sees it.
- `@herd/webview-session-page`: `taskDocs(session, nowMs, live)` takes a required 3rd parameter `live`, the page message's `live` flag. Callers must pass it; with `true` an idle session's open tasks have no end (they read `now`).
- `@herd/model`: `applyTaskSummary` cuts a summary longer than 140 characters at a word and ends it with `…` (it cut mid-word with no mark). Callers that compare the stored text must expect the `…`.
- `@herd/model`: `TaskChange` has a fourth variant, `{ kind: 'items', items }` (a full list from `scripts/tasks.mjs`). Code with an exhaustive switch on `TaskChange.kind` must handle it.
- `@herd/model`: `PageServerMessage.chrome` is removed (the page has no Chrome picker), and `parsePageServerMessage` drops a `chrome` field. `@herd/herd-service`: `pageMessage` loses its `chrome` parameter. Callers must stop passing and reading it. Chrome profiles stay on the client socket and in `GET /snapshot`.
- `@herd/model`: `badgeMarkdown` colours the badge `4cc283` (the ok tone), not `d97757`. Code that matches the old URL must expect the new colour.
- `@herd/model`: new tokens `AGENT_STATE_LABEL`, `AGENT_STATE_HINT`, `AGENT_STATE_PAGE_NOTE` and `FINISHED_STATES`; `isFinished` reads `FINISHED_STATES`. Additive.
- `@herd/herd-service`: `Summarize` takes an optional second parameter, an `AbortSignal`; the service aborts it on stop. Additive for callers; a custom `Summarize` should stop its work on abort.
- `@herd/herd-service`: `ensureService` has a fifth parameter `ownVersion` (default `HERD_PLUGIN_VERSION`). It may now shut down an older running service. Callers that must keep an old service alive must not call it with a newer version.
- The task page of the local service is now `monitor.html`, fed by a `db` adapter. The old lit page API of the private package `packages/webview-session-page` (the `SessionPage` element and `Connection` type) is gone. Use the `db` adapter and the template instead.
- Sidebar: the "Create claude.ai page" row and the webview view message `page-request` are removed. The page link shows only when the session has a claude.ai link.
- The running service is now replaced on update. The plugin replaces an older service at the next session start, and the extension replaces it when it starts. This works for any older service, 1.5.0 included.

## Herd 1.5.0 (extension) and Claude plugin 1.5.0

- With two or more Chrome profiles, clicking `Task page on claude.ai ↗` asks `Open in which Chrome profile?`. `Remember my choice` saves a default. `✎ <profile name>` changes or clears it (`Clear default`). With zero or one profile it works as before.
- If Chrome is missing, the link opens the normal way.
- claude.ai page links now survive a Herd service restart. They are kept 30 days in `~/.claude-herd/monitor-links.json`. Idle sessions (turn ended) get their link back too.
- The default profile is stored in `~/.claude-herd/settings.json`.
- API (additive, but exhaustive switches must change): `ServerMessage` gains `open-page-result`. Add the new case to any exhaustive switch.
- API: `ClientMessage` gains `open-page` and `set-chrome-profile`. `PageClientMessage` gains `open-page` and `set-chrome-profile`. Add the new cases to exhaustive switches.
- API: `HerdClient` gains the required methods `openPage` and `setChromeProfile`. Classes that implement `HerdClient` must add both.
- API: `pageMessage` gains an optional `chrome` parameter. The snapshot, state and page payloads and `GET /snapshot` gain an optional `chrome`.
- API: new `@herd/model` exports: `ChromeInfo`, `ChromeProfile`, `OpenPageResult`, `CHROME_NOT_FOUND`, `chromeInfo`, `parseChromeInfo`, `parseOpenPageResult`, `parseOpenChoice`, `parseProfileSetting`.
- API: new `@herd/herd-service` exports `OpenChoice` and `ChromeEnv`; `ServerOptions` gains optional `chrome`.
- A page socket's `set-chrome-profile` changes the global default and gets no reply.
- `PROTOCOL_VERSION` stays 3. The running service is not replaced on update; stop it (POST `/shutdown`) so the 1.5.0 service starts.

## Herd 1.4.0 (extension) and Claude plugin 1.4.0

- Claude plugin: activity bars count only real work; waiting shows as a thin amber strip. Task and group charts span their own active time and take the status color.
- Claude plugin: the Herd page follows the claude.ai task-page style: a summary card (its chart sits on the progress line), groups with "N of M done", a collapse-done control, finished groups collapse by themselves, quieter charts, and a narrow layout.
- Claude plugin: the band above the prompt shows one colored cell per task and ✋ for a waiting task. Its button opens the system browser.
- Claude plugin: the monitor skill posts one chat line and uses the Herd page first; the claude.ai page is made on request. The Herd page has a **Create claude.ai page** button, with **Ask again** after a request. New command `/herd:demo` runs a short fake job.
- Extension: the Sessions/Agents toggle is gone (see below); idle sessions stay listed while their process lives. See [the extension changelog](extensions/herd/CHANGELOG.md).
- Breaking (API): `taskList(tasks, …)` is now `taskList(summary, …)`. Pass the task summary, not the task array.
- Breaking (API): `barTone` no longer returns `'waiting'`. Code that switches on its result must drop that case.
- Plugin: the monitor skill runs `task-state.mjs` only for review, fixing, blocked, failed and skipped; the native task tools cover the other states. The service still accepts every state.
- `PROTOCOL_VERSION` stays 3. The running service is not replaced on update; stop it (POST `/shutdown`) so the 1.4.0 service starts.
- The Create claude.ai page button needs the 1.4.0 service: after updating, stop the old service with POST /shutdown.
- Update the extension together with the plugin: a 1.3.0 extension does not know the skipped task state.
- API: `AgentState` gains `'idle'` (a session between turns whose process is still running). Add-ons with an exhaustive switch on `AgentState` must handle it.
- Herd: task and group charts span their own active time (first start to last end, or now while open), at most 24 bars, and a pending task has no chart. New task fields `startedAt` and `endedAt`; old stored sessions still load and fall back to their work runs.
- Model: breaking. `TaskState` gains `skipped`. A `skipped` task report is stored as `skipped`, no longer as `done`; it still counts as done in the totals. Code that switches over `TaskState` or `Record<TaskState, ...>` must handle `skipped`. `TaskChange` report `state` is now `TaskState` (it already includes `skipped`).
- Extension: the Sessions/Agents toggle is gone; subagents always nest under their session. Breaking: the command `herd.agents.mode` ("Herd: Agents: sessions or agents") and the `s` key are removed; remove any keybinding that uses them. A stored UI state with a `mode` still loads (the value is ignored).
- Breaking (API): `ViewMode`, `ViewOptions.mode`, `UiState.mode`, `ModUi.mode` and `RibbonModel.session` are removed. Callers must stop passing `mode`.

## Herd 1.3.0 (extension) and Claude plugin 1.3.0

- Claude plugin: a "big picture" session card on the VS Code sidebar, the Herd page and the `/herd` pane. It shows a task-state bar, done/total, an activity chart (working, waiting, idle per minute, up to 48 bars), KPIs (waited on you, subagents, tokens and a cost estimate, commits on the branch, last task done) and a task list with a drill-down. The tool-call count and step lines left the card body. A chat session (no task list) keeps a one-line card with a mini chart.
- Claude plugin: new `PostToolUse` hook (matcher `TaskCreate|TaskUpdate|TodoWrite`) reports task changes. New script `scripts/task-state.mjs <session> <taskId> <state> [note]` (silent, always exits 0); the monitor skill calls it at each status change. Claude Code has `TaskCreate` and `TaskUpdate` only with `CLAUDE_CODE_ENABLE_TASKS=1`; `TodoWrite` works by default.
- Service: new route `POST /task-state` (token required). It counts commits on the branch with git (`rev-list --count <default-branch>..HEAD`) when a session's step changes, at most once a minute. `history.json` keeps task rows (without subjects, notes or blocked reasons), activity runs and commits; old files still load. The tokens KPI shows `—` until a source sets tokens.
- Model: new optional Agent fields `taskList`, `timeline` and `commits`. Nothing breaks: `PROTOCOL_VERSION` stays 3 and no message changes shape.
- Extension: see [the extension changelog](extensions/herd/CHANGELOG.md).

## Claude plugin 1.2.3

- When Herd runs, the claude.ai monitor page shows Claude's open question read-only, with "Answer it on the Herd page (the band, /herd or VS Code), or in the chat." The answer reaches Claude at once through `ask.mjs`, with no polling. Without Herd, the page's ask card works as before. The extension is unchanged (still 1.2.1).

## Claude plugin 1.2.2

- Claude plugin: the Herd page answers asks only. Tool Allow/Deny moved off the page, because answering it needs a secret Claude cannot read, which Herd cannot offer. A pending permission prompt still shows read-only; answer it in the terminal or VS Code. The page protocol drops `permissions` and the `answer` message.
- Claude plugin: a connected Herd page no longer holds the terminal prompt. Only an open VS Code view makes the `PermissionRequest` hook wait.
- Extension: unchanged, still 1.2.1.

## Herd 1.2.1 (extension) and Claude plugin 1.2.1

- Claude plugin: the `SessionStart` note no longer holds the page URL. The URL carries a ticket that can answer Allow/Deny, so it stays out of the model's context. People still open the page from the band, the `/herd` pane and the extension. The docs now state that Herd treats Claude on this machine as trusted.
- Model: while an ask is open, the wait time counts from when the ask opened, also after a permission prompt. An open ask keeps a session with no known process from being dropped after 60 quiet minutes.
- Extension: see [the extension changelog](extensions/herd/CHANGELOG.md).

## Herd 1.2.0 (extension) and Claude plugin 1.2.0

- Claude plugin: every session has a live Herd page on this machine (`http://localhost:<port>/m/<session>`). The `/herd` pane shows it as `Monitor: <url>`; a claude.ai task page moves to a `Task page: <url>` line. The row above the prompt shows for every session, and stays after the turn ends.
- Claude plugin: new script `scripts/ask.mjs` opens a blocking question, choice or approval on the Herd page and prints the answer as one JSON line. A new `SessionStart` note (`scripts/session-note.mjs`) adds a short text to every session's context while the service runs: the page URL and how to use `ask.mjs`.
- Service: new routes `GET /m/<session>` (the page), `GET /m/<session>/app.js` (its script) and the page WebSocket `/m/<session>/ws` (all three need a per-session page ticket, not the service token) and `POST /ask` (token required, held until answered). The service now also listens on `::1`, same port. The snapshot and `state` messages gain an optional `pages` field. Nothing breaks: `PROTOCOL_VERSION` stays 3 and `@herd/api` is unchanged.
- Extension: see [the extension changelog](extensions/herd/CHANGELOG.md).

## Herd 1.1.1 (extension) and Claude plugin 1.1.2

- Claude plugin: the status line shows this session's own tasks (share done, done, in progress, pending) instead of every session's running count. Nothing shows while the session has no tasks.
- Extension: the status bar no longer counts archived sessions.

## Claude plugin 1.1.1

- The task monitor shows a blocked task with no open question in a read-only "Needs you" card, so it never waits unseen. Claude keeps checking for an answer typed on the page while a question is open, instead of giving up. The extension is unchanged (still 1.1.0).

## Herd 1.1.0

- Extension: the agent view moves to its own Herd sidebar (**Herd: Open agents in a tab** keeps the tab). A word filter and an **Active ≤ 24h** window narrow the list. Quiet times read `1d 3h 12m` and fade to grey. Each row has an **Open ▾** menu (chat, terminal, task monitor), Pin and **Archive**, with Undo, an **Archived** group and **Restore**. "Open in new window" is gone. Details in [the extension changelog](extensions/herd/CHANGELOG.md).
- Claude plugin 1.1.0: the `/herd` pane is drawn like the agent view (Sessions/Agents, By repo/Flat, repo headings). A session with a task monitor shows a row above the prompt with its progress, "waiting for you" only while a question is open, and a link to the page. The monitor page no longer shows an empty "Waiting for you" card, and its template publishes as is.

## Herd 1.0.2

- The extension README links to the new [install guide](docs/install.md) and gives both commands to install the Claude plugin. No code change. The Claude plugin stays at 1.0.0.

## Herd 1.0.1

- First release on the Marketplace. The extension's display name is now "Herd", not "Herd for Claude Code", which the Marketplace refused as too close to another extension's name. Herd 1.0.0 was tagged but never reached the Marketplace.

## Herd 1.0.0

- Fleet, Context and the task monitor become one product, Herd. One VS Code extension, `BnayaEshet.herd` ("Herd for Claude Code"), with an Agents tab and a Context tab. One Claude plugin, `herd@awesome-claude`, with `/herd`, `/herd:context` and `/herd:monitor`.
- Neither Fleet nor Context was published under its old name, so there is nothing to migrate on the Marketplace. Herd moves `~/.claude-fleet` to `~/.claude-herd` and copies `fleet.*` settings by itself, once. Setup offers to remove the old `fleet@fleet-local` plugin. Context favorites do not carry over.
- Names changed: settings `herd.*`, environment variables `HERD_*` (for example `HERD_HOME`, `HERD_CLAUDE`, `HERD_PERMISSION_WAIT_MS`), packages `@herd/*`, add-on ids `herd.*`. Add-ons that depend on `BnayaEshet.claude-fleet` must depend on `BnayaEshet.herd` and import `@herd/api`.
- A session started with `/herd:monitor` shows an **Open monitor** button in the agent view and a `Monitor: <url>` line in the `/herd` pane.

## Before Herd (Fleet and Context, never published)

- The planned Fleet and Context 1.0.0 release became Herd 1.0.0, above: one extension on the Marketplace release channel, not pre-release. The v0.1.0 pre-release was never published to the Marketplace. The mod's install chip runs `code --install-extension` without `--pre-release`.
- The Fleet plugin gained the skill `fleet:task-monitor` (in Herd: `/herd:monitor`): a live claude.ai Artifact page for one job's tasks, with an ask card that takes answers from the page. The plugin also has an icon now (`.claude-plugin/icon.png`, 512 px).

- M4: the Fleet mod in `claude-plugins/fleet`: `/fleet` opens the agent pane inside Claude (terminal, Desktop, VS Code chat panel), a status line with the counts, ⧉ to the VS Code editor tab, and an offer of the extension. The mod finds or starts the Fleet service itself and checks its identity (challenge proof).
- Service: `GET /snapshot` for pull clients.
- The plugin now ships two generated files, committed: `bin/fleet-service.cjs` and `hooks/lib/fleet-view.js` (from `packages/model`). CI fails when they are stale. The plugin's vitest tests moved to `claude-plugins/fleet-tests`.

- Fleet's own features now all go through the add-on registries (design section 8): the service is the built-in agent source `fleet.service` (its agents keep their ids), Pin and Open chat are the actions `fleet.pin` and `fleet.openChat`, Streak and Fastest are the badge stats `fleet.streak` and `fleet.fastest`, and a new opener `fleet.newWindow` opens a session's folder in a new window.
- The history list is saved in `~/.claude-fleet/history.json` (version 1) and comes back after a service restart. Questions, the current step, and step text are not written to disk.
- Badge stat rows sent to the view now carry their `id` (internal message change).

- M3: badge card (moment 5) with Shipped, Success %, Streak, Fastest, Agent time, and Copy badge as Markdown; daily numbers in `~/.claude-fleet/stats.json` (version 1, with ordered migrations).
- **Public API version 1** (`packages/api`): `agentSources`, `sessionOpeners`, `agentActions`, `avatars`, `badgeStats`. The extension's `activate()` now returns this API object; the internal test probe moved under `_test` and is not part of the API.
- Service protocol 2 (unreleased): snapshot gains `days`, new server message `stats`.
- `extensions/example-addon`: template add-on, built and tested in CI.

- M2: status bar and the agent view in an editor tab (`packages/webview-agent-view`, Lit), with the needs-you strip, ribbons, expand, order, filter, the footer badge, history, and the setup chip and card.
- **Breaking: service protocol version 2.** Fleet state gains `kinds` and agents gain `cwd`; new client message `stop` (background sessions only) and server messages `stopped`, `permission-cancel`, and `setup`. A client meets an older service by asking it to stop and starting its own (as `ensureService` already does), so callers change nothing. A version 1 client cannot read version 2 state.
- "Fleet: Check setup" now opens the setup card in the agent view instead of a quick pick.

- M1: fleet service (`packages/fleet-service`), reporter plugin (`claude-plugins/fleet`), "extension only" mode through `claude agents`, fake source for `pnpm dev`, and "Fleet: Check setup".
- Service protocol version 1 (first version). Clients send `hello` with a role: `view` (can answer permission prompts), `mod`, or `status`.
- `pnpm dev` keeps VS Code user data in a temp folder keyed by the repository path, no longer in `.dev/user-data`. Settings made in the old dev profile are not carried over.
- Initial scaffold.
