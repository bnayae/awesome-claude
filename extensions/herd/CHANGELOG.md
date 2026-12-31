# Changelog

## 1.11.0

- With the Claude plugin, the session page answers questions from the chat. It has a button for each option that Claude offered, and a text box. Claude gets your answer as your own prompt.
- Session page: when a stage ends with work left, the session shows as Needs you, with a "Stage done" card. You can edit the suggested next step and press "Go". Nothing goes to Claude without your click.
- Session page: "Dismiss" closes the card of a question or a next step. Typing an answer stops the countdown of an automation rule.
- The turn-end check now also sends up to 30 task titles with their states to Anthropic's Haiku model. Set `HERD_SUMMARY=off` in the service's environment to stop this and all other model calls.
- Update the Claude plugin to 1.11.0 with the extension, then restart your open Claude sessions.

## 1.10.0

- With the Claude plugin, automation rules can answer Claude's questions for you. The strip and the session page show a countdown, "Automation may answer" and an "I'll answer" button. See the [plugin README](https://github.com/bnayae/awesome-claude/tree/main/claude-plugins/herd#automation-rules-answer-a-question-by-itself).
- In a session with automation rules, Herd sends Claude's last message, what Claude wrote before it in the same turn, the question and your rules to Anthropic's Sonnet model. Set `HERD_AUTO=off` in the service's environment to stop this.
- After an automatic answer, an "Answered for you" card has Undo. Older answers are under "Recent answers" in the session's open row.
- When a risky word stops a rule, a "Left for you" card names the word. Press the reason on a card to see the rule and change its sensitivity: Strict, Balanced or Relaxed.
- A "Docs" link in the Agents and Context tabs opens the matching guide on GitHub.
- With the Claude plugin, a session whose turn ends with a question shows as Needs you. Herd sends the end of the last chat message to Anthropic's Haiku model to find it. Set `HERD_SUMMARY=off` in the service's environment to stop this and all other model calls.
- The question dialog and plan approval show their own question, with no Allow and Deny. Answer in Claude's own dialog.
- Session page: the repository and branch show under the title. A session with no task list shows its agents. A choice card has a box for your own answer.
- Context: the scope buttons are on one line, and a "Learn more" link opens the plugin's web page.
- A busy computer no longer makes Herd replace a healthy service that is slow for some seconds.
- The service now speaks protocol 5. Update the Claude plugin to 1.10.0 with the extension, then restart your open Claude sessions.

## 1.9.0

- Session page: agents and background shell jobs show under the task they work on. Agents with no task show in "With no task".
- Session page: "Collapse done tasks" is on by default and also folds skipped tasks.
- The session page and the plugin now speak page protocol 4. Update the Claude plugin to 1.9.0 with the extension.

## 1.8.2

- Larger icon: the giraffe now fills more of the square, so it is easier to see in the Extensions list.

## 1.8.1

- New icon: a redrawn, coloured giraffe on a scooter, on a transparent background.

## 1.8.0

- Context: each scope is a button with a letter and an icon (`✓` on, `✕` off, none for not set) and a menu with On, Off and Not set. Every item has an `ⓘ` that says what it does, and why it cannot be picked.
- Context: Herd writes the settings files itself and no longer runs `claude plugin enable` or `disable`. Not set removes the entry and does not uninstall.
- Context: a row shows "saving…", then the result, for example "Project: off". Errors show on the row and as a toast. The Output channel "Herd Context" logs each pick.
- Context: "Undo row" restores every scope of a row to its state when the panel opened, after a confirm.
- Context: block one plugin skill per scope with a `Skill(<plugin>:<skill>)` deny rule. It works at User, Project and Local scope.
- Context: Herd honours `CLAUDE_CONFIG_DIR` for User scope. It reads and writes `<folder>/settings.json`, and reads `<folder>/.claude.json` and `<folder>/projects`.
- Context: a plugin skill blocked by a wider `Skill` rule shows as Blocked, read-only, with the rule named.
- Removed: Move and Clear from other places.
- Removed: the success toast and its Undo.
- Part ids now hold the marketplace. A favorite on a plugin part moves to the new id when exactly one part matches.
- Breaking for callers: none. Messages and ids go only to the webview and to stored favorites.
- Sidebar: each row of the needs-you strip has a Monitor ↗ button before Open chat. It opens the session monitor in your browser. In a narrow sidebar the strip's buttons move to the next line; none is cut off.
- Sidebar: a session that waits for you has a small ✋ on the corner of its row's state icon, and on its icon in the needs-you strip.
- With the Claude plugin, a closed ask sets the session's blocked tasks back to running. Before, a task stayed blocked until Claude reset it, so the page could show "Needs you" with no question open.

## 1.7.0

- With the Claude plugin, the band above the prompt in VS Code puts the ✋ over the blocked task's cell, not several cells to its left.
- The row's Open ▾ menu starts with Monitor in browser, then Monitor in integrated browser (the VS Code integrated browser), then Open chat and the other openers. A VS Code without the integrated browser warns and opens the page in your browser.
- Task rows no longer draw start and end times under their chart. Hover the row's state and duration text for `start – end · duration`, as on a narrow page.
- Task page: more room between task groups, larger group headings, group times right after the group chart, and task times right after the task chart on wide pages.
- With the Claude plugin, the page shows an orange box that says to type `/herd:monitor` when a session shows no steps because it started before Herd could set up its task list.
- Update the extension together with the plugin.

## 1.6.1

- Task state icons on the task page and in the sidebar: done ✓, running ▶, in review 👓, fixing 🐞, blocked ⛔, failed ✕, pending ○, skipped ⤳. Each is the bare glyph with a thin halo in its state colour, readable in the light and dark themes. A blocked task of a session that waits for you (open question or approval) has a small ✋ on its icon's corner. Running, review and fixing tasks get none.
- A denser task table on the page: the id sits before the title, the status column shows the icon (and the label on a wide window), and an Activity column shows each task's chart (at most 12 bars). Task rows show no times; the chart's tooltip holds the span its bars cover (up to 6 hours; a longer task shows its newest 12 bars). Group times stay.
- On a narrow page the Note column is hidden; a row with a note shows `ⓘ`, and the note shows when you hover or focus the row. The page does not scroll sideways at 360 px.
- The sidebar's task rows and task drill-down show the same icons.
- With the Claude plugin, the `/herd` pane shows the session's summary line, and a task added in the middle of a session reaches the sidebar, the page and the band.
- With the Claude plugin, the band and the `/herd` pane put the ✋ only on blocked tasks of a waiting session, as the page and the sidebar do. In 1.6.0 they also put it on running, review and fixing tasks.
- Update the extension together with the plugin.

## 1.6.0

- The Herd page is the claude.ai task page, served locally, with activity charts (bar height is tool calls). The "Create claude.ai page" row is gone from the sidebar; the claude.ai link shows when the session has one.
- Every session card shows a summary line (the newest prompt). With the Claude plugin, a long prompt is summarized by Anthropic's Haiku model: the service sends that prompt (up to 4000 characters) through `claude -p`. Set `HERD_SUMMARY=off` in the service's environment to stop it.
- Task page charts have thin bars of one width: 3 px with a 1 px gap. The page's session chart covers the whole session in up to 60 bars. A bar covers up to 30 minutes.
- Task page times: each started task shows its start and end time (or `now`) under its chart. Each group heading shows its start, its end (or `now`) and its duration at the right.
- Sidebar charts look like the task page charts: thin bars of one width, height by tool calls. The open card's chart covers the whole session, each task row shows its start and end times, and the closed card's head line shows the newest bars in place of the quiet time. On the page and in the sidebar, a bar with any work is at least 3 px tall, always above the 2 px idle tick.
- Head lines show ages and the elapsed time in whole minutes, never seconds: `Waiting 1m · …`, `archived 3m ago`, `5m`, `2h 45m` (`<1m` under a minute). Subagent rows, the badge's agent time, the fastest run and `last done` read the same way.
- Task cells in the band and the `/herd` pane are `■` in each task state's colour, with a small ✋ over a task that waits for you.
- The sidebar, the band and the `/herd` pane use the task page colours (light and dark themes), labels and time formats. An open card has one activity chart. The copied badge is green.
- A newer extension or plugin replaces an older running Herd service by itself. The extension replaces an older service when it starts, and the plugin does it at the next session start. This works for any older service, 1.5.0 included.
- Update the extension together with the plugin.

## 1.5.0

- With two or more Chrome profiles, `Task page on claude.ai ↗` asks `Open in which Chrome profile?`. `Remember my choice` saves a default; `✎ <profile name>` changes or clears it (`Clear default`). With zero or one profile it works as before.
- If Chrome is missing, the link opens the normal way.
- claude.ai page links survive a Herd service restart (kept 30 days).

## 1.4.0

- The Sessions/Agents toggle is gone: subagents always nest under their session. Breaking for settings: the command **Herd: Agents: sessions or agents** (`herd.agents.mode`) and the `s` key are removed; remove any keybinding that uses them. A stored mode is ignored.
- Idle sessions (between turns, process still running) stay listed, and a closed session never shows as idle.
- Task and group charts span their own active time and take the status color; activity bars count only real work.
- A task can be skipped: it counts as done in the totals but shows as skipped.

## 1.3.0

- The session card in the Herd sidebar shows the big picture: a task-state bar, done/total, an activity chart, KPIs (waited on you, subagents, tokens and cost estimate, commits, last task done) and a task list with a drill-down. A chat session keeps a one-line card with a mini chart.

## 1.2.1

- Monitor in browser warns "No Herd page for this session. Update the Herd Claude plugin, then try again." when the running service is too old to have pages, instead of doing nothing.
- An open ask keeps its wait time from when it opened, also after a permission prompt.

## 1.2.0

- Monitor in browser works for every session: it opens a live Herd page with steps, tasks, subagents, Allow/Deny, and an ask card.
- Monitor in browser also works for ended sessions and their subagents.
- Monitor in browser stays enabled when the Herd service is down: the click starts it, waits up to 5 seconds, then opens the page, or warns "Herd service is not running."
- A session with an open ask stays "Needs you" while Claude keeps working, until the ask is answered or closed.

## 1.1.1

- The status bar no longer counts archived sessions, and recounts as soon as one is archived or restored.

## 1.1.0

- The agent view now lives in its own sidebar, with a Herd icon in the activity bar. **Herd: Open agents**, the status bar and the `/agents` link open it there.
- **Herd: Open agents in a tab** (also the ↗ button on the sidebar) still opens the editor tab, for **Move into New Window**.
- A filter box, always shown: every word must match a name, repo, branch, step or question. Beside it, **Active ≤ 24h** (5m to 7d, or any time) hides agents with no recent step; agents that need you always show, and a line says how many are hidden.
- Quiet times read `1d 3h 12m` instead of raw seconds, and fade to grey as they age.
- Each row, on hover: **Open ▾** (Open chat, Open in terminal, Monitor in browser, then Stop and add-on actions), 📌 Pin, and **Archive**. Archive takes a session off the list and remembers it across windows, with Undo; **Archived (n)** at the bottom has **Restore**. An archived session that takes a new step or asks a question comes back by itself.
- The expanded row shows only what the agent reported, as small chips (branch, tasks, calls, errors, activity), then its steps. "Open in new window" is gone.
- Every icon describes itself on hover.

## 1.0.2

- README only, no code change: a link to the install guide, and both commands to install the Claude plugin (`claude plugin marketplace add bnayae/awesome-claude`, then `claude plugin install herd@awesome-claude`).

## 1.0.1

- First release on the Marketplace. The display name is now "Herd": the Marketplace refused "Herd for Claude Code" as too close to another extension's name. 1.0.0 was never published.

## 1.0.0

- First release. Herd joins Fleet (all agents), Context (what Claude can use) and the task monitor. Neither Fleet nor Context was published under its old name.
