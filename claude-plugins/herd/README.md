# Herd plugin for Claude Code

Reports every Claude Code session on this machine to the local Herd service. With it, Herd shows each session live: when it needs you, what it does now, its subagents, and its task progress.

> **Status: 1.0.0.** The hooks report every session, and the Herd pane shows your agents inside Claude itself.

## Track your work

<img width="350" height="586" alt="image" src="https://github.com/user-attachments/assets/af9ed3fb-8675-465e-9502-0d2326be3f0f" />

### Herd Monitor for spec-driven development

<img width="817" height="766" alt="image" src="https://github.com/user-attachments/assets/661e6e89-5bd9-4928-955b-3c8c79b308c5" />


## Install

Add the marketplace and install the plugin:

```sh
claude plugin marketplace add bnayae/awesome-claude
claude plugin install herd@awesome-claude
```

The Herd VS Code extension offers the same commands under "Herd: Check setup". Nothing installs without your click.

The [install guide](../../docs/install.md) covers requirements, sharing with your team, updating and troubleshooting.

After you install, sessions that already run need `/reload-plugins` or a restart. Claude Desktop needs a restart.

## The Herd pane inside Claude

Type `/herd` to open the pane. It never opens by itself. It works in the terminal, in Claude Desktop, and in the VS Code chat panel, with or without VS Code and the Herd extension.

- **Needs you** at the top: who waits, where, and what Claude asks. In Claude Desktop and the VS Code chat panel, each row also has a **Monitor ↗** button when the session has a Herd page. It opens that page in your browser.
- **One line per agent**: state, name, what it does now, time since it started. Press a line to see where it runs, its progress, its health, and its last steps. In Claude Desktop and the VS Code chat panel, a line has a state icon. A session with tasks also has a ring around it when its state is Running, Near done or Quiet. The ring fills as the tasks get done. A small activity chart shows once the session has activity. A session with tasks has a progress bar with `done/total`. Its card has the chips, the activity chart, the task list with the agents on each task, the links, and the session's subagents. Done tasks fold behind "✓ N done tasks".
- **⇅** changes the order: needs you first, near done first, started first, latest activity.
- **Badge line** at the bottom: `agents | N running | N shipped | N ✕`.
- **Status line**: this session's own tasks, `◉ 38% · 3/8 done · 1 in progress · 4 pending`, from its task list (TodoWrite, or TaskCreate and TaskUpdate). Nothing shows while the session has no tasks. Every session at once is in the `/herd` pane.
- **⧉** opens the full agent view in VS Code (in the Herd sidebar), when VS Code and the Herd extension are installed. When VS Code is installed without the extension, the pane shows how to get it. Nothing installs without your press.

The plugin starts the local Herd service itself when none runs, so the pane works with VS Code closed. It reads `~/.claude-herd/service.json` and asks the service for its state every 2 seconds once you have opened the pane in a session (every 10 seconds before that). If the service cannot start, the pane says why, for example when `node` is not on the PATH Claude Code sees. It answers no permission prompts and stops no session, on every surface. In Claude Desktop and the VS Code chat panel the pane never prints the monitor address, because it holds the page's token. The **Monitor ↗** button opens it.

### Turn the pane off

Set the plugin option **Agent pane** to off (in `/config`, or `pluginConfigs.herd.pane: false` in your settings). The hooks keep reporting; the pane and `/herd` go away. The automation rules pane goes away too: `/herd:auto` then only answers with where the rule files are.

### The session card

Each session card shows the big picture: a task-state bar with done/total, an activity chart (bar height is tool calls; the whole session in up to 60 bars), KPIs (waited on you, subagents, tokens and a cost estimate, commits on the branch, last task done) and a task list you can open. A chat session with no task list keeps a one-line card with a mini chart. The tokens KPI shows `—` until a source sets it.

Task data comes from `TodoWrite`, or from `TaskCreate` and `TaskUpdate`. Claude Code has those two only with `CLAUDE_CODE_ENABLE_TASKS=1`. A session with no task tool, and the states the native tools lack (`review`, `fixing`, `blocked`, `failed`, `skipped`), use `scripts/tasks.mjs <session> '<json array>'`. It sends the full list once, then only changes. It prints a line only when Herd needs the list again, and it always exits 0. The `SessionStart` note teaches every session this.

The Claude Code band and the terminal `/herd` pane draw each task as a `■` coloured by its state. In Claude Desktop and the VS Code chat panel, the pane's task list shows a state glyph, the title, the state and the time for each task.

## Watch one job in detail: the monitor skill

In Claude Desktop and the VS Code chat panel, the pane is drawn like the agent view in VS Code. In the terminal it is drawn as text rows. Both have: By repo or Flat, the order, the needs-you strip, a heading per repository and one line per agent. To follow one long job task by task, ask Claude for a task monitor ("track this plan on a live progress page"). The `herd:monitor` skill makes the Herd page the monitor: Claude tracks the job with `TaskCreate` and `TaskUpdate`, names tasks `<Group> · <title>` (the page groups on ` · `), and posts one chat line, `▸ Monitor running · open it from the Herd band below`. Open the page from the Herd band. Claude never prints its URL. Ask in the chat for a claude.ai page ("also put it on a claude.ai page") and the skill publishes a private claude.ai Artifact page too. The Herd page does not need it.

The Herd page is the task page:

- **Title and summary.** The title names the session. Under it, a summary of the current work: the first lines of your prompt at once, then a one or two line summary from Haiku when the prompt is long. Set `HERD_SUMMARY=off` in the service's environment to skip the Haiku call. The first lines stay.
- **Progress.** Counts per state and a progress bar, with one section per group. Only while the session has a task list.
- **Agents, with no task list.** A session with no task list shows an "Agents" section in place of the progress card: the main session (its state, its current step, the session chart and its run time), then its subagents and background shell jobs. Finished ones fold into one line.
- **Activity charts.** Bar height is the number of tool calls, for the session, each group and each task.
- **Task groups.** Every task as a row with its state, a one-line note such as a commit or a failing test, its activity chart, and its start, end and duration (the times show on wide pages; on a narrow page they are in the tooltip). A group heading shows its chart, then its own times.
- **The `/herd:monitor` box.** A session with no task list that never got the start note's task part (it started before the plugin, or with an older plugin) and never ran `/herd:monitor` shows an orange box: type `/herd:monitor` in the session for the full monitor.
- **The ask card.** Claude opens a blocking question, a choice or an approval with `scripts/ask.mjs`. A choice also has a box for your own answer. You answer on the page or in the chat. Stopping the script closes the ask. A closed ask sets the session's blocked tasks back to running. While the card is open the session shows as Needs you on every Herd surface.

Pick the view that fits:

| You want | Use |
|---|---|
| Every session on this machine at a glance, and who needs you | `/herd` pane |
| How far this session's own tasks are | the status line |
| All agents in a VS Code editor tab | ⧉, with the Herd extension |
| One job's tasks in detail | `/herd:monitor`, or ask for a task monitor; the Herd page shows it |
| The same, on a page you can open from your phone | Ask in the chat for the claude.ai page |

Every session has a live Herd page on this machine (`http://localhost:<port>/m/<session>`, or `127.0.0.1` when another program holds `::1` on that port). It shows the session's title, summary, progress, task groups, activity charts, subagents and its ask card. A pending permission prompt shows read-only; the page has no Allow or Deny, so answer it in the terminal or VS Code. Open it from the agent view's **Monitor in browser** (row's Open menu, for running and ended sessions; it starts the Herd service when it is down), from the `/herd` pane's `Monitor: <url>` line, or from the row above the prompt, next to the model and the status line: `◉ Session monitor · <current step> · Open monitor ↗`, or `◉ Task monitor ■■■■■ 3/5 tasks · Open monitor ↗` when the session has tasks, with `? waiting for you` only while a question is open. The row stays after Claude's turn ends. When a session also has a claude.ai page from `/herd:monitor`, the pane shows it as `Task page: <url>` and the Herd page links to it.

The optional claude.ai page starts private to you, and only you (and people you give edit access) can answer its ask card. Claude treats an answer as data, never as a command to run. It needs Claude Code signed in to claude.ai, because Artifacts and their data live there.

## Open Context in VS Code

Type `/herd:context` to open the Herd Context view in VS Code. It prints one line: that the view opened, that Herd for VS Code is missing (with the install command), or that VS Code is missing.

## Try the monitor: /herd:demo

Type `/herd:demo` to run a short fake job (10 tasks, a few minutes, haiku subagents that only sleep). It walks through every monitor state: running, review, fixing, blocked (with a question on the Herd page), done, failed and skipped. Open the Herd band to watch. It costs next to nothing and changes no files.

## What the hooks report

Each hook sends its event to the Herd service on `127.0.0.1` and exits at once, except the `Stop` hook. It waits up to 23 s for the auto judge (see below). The other hooks print nothing, except the `SessionStart` note (`additionalContext`) that teaches a session to ask and to report tasks. They never block your session. The `Stop` hook blocks a turn end only for a signed auto verdict. If the service is not running, they do nothing.

| Events | What Herd shows |
|---|---|
| `SessionStart`, `UserPromptSubmit`, `Stop`, `StopFailure`, `SessionEnd` | Sessions that run, end their turn, or fail. A turn that ends with a question shows as Needs you |
| `PreToolUse`, `PostToolUseFailure` | The current step, tool calls, errors |
| `PermissionRequest`, `PermissionDenied`, `Notification` | "Needs you" and the question Claude asks |
| `SubagentStart`, `SubagentStop` | Subagents under their session |
| `TaskCreated`, `TaskCompleted` | Task progress |
| `PostToolUse` (`TaskCreate`, `TaskUpdate`, `TodoWrite` only) | Task list and states |

A turn that ends with a question shows as **Needs you**, with the question, on every Herd view. It counts when Claude cannot go on without you: it asks you to approve or review something, to choose, to answer a question it needs, or to do something only you can do. An optional offer at the end of finished work ("Want me to also add tests?") does not count. Answer in the chat. Herd has no answer button for it. The question shows a few seconds after the turn ends. If the check takes more than 30 seconds or fails, the session shows as idle, as before.

The question dialog and plan approval show their own question text. Herd offers no Allow and Deny for these two: the session's own dialog handles them.

Two exceptions to "exits at once": the `Stop` hook waits up to 23 seconds for the auto judge, and the `PermissionRequest` hook waits up to 120 seconds for Allow or Deny from an open VS Code Herd view. An open Herd page does not hold it. Your own permission dialog stays open and works while it waits; whichever answers first applies. With no VS Code view open, it exits at once. Change the limit with the `HERD_PERMISSION_WAIT_MS` environment variable.

## Automation rules: approve a gate by itself

A rule tells Herd that a gate is safe to approve. When a main-session turn ends with a question and one rule clearly covers it, Herd lets the session continue. Claude gets a reason that names the rule, so you can see why. This works only for a question in the chat. The question dialog and plan approval (`AskUserQuestion`, `ExitPlanMode`) are never auto-approved.

Type `/herd:auto` to see and change your rules in a pane (see [below](#the-herdauto-pane)). You can also edit the files by hand.

**Three files.** The `<root>` is the git top level of the session folder, or the folder itself without git. Herd does not use a git top level that git config moves to another place.

| Scope | Path | Shared |
| --- | --- | --- |
| user | `~/.claude/herd/auto.json` | no |
| project | `<root>/.claude/herd-auto.json` | yes, through git |
| local | `<root>/.claude/herd-auto.local.json` | no: add `.claude/herd-auto.local.json*` to `.gitignore` |

A file looks like this:

```json
{
  "version": 1,
  "rules": [
    {
      "id": "plan-gate",
      "when": "Claude asks me to approve the plan before it starts to build",
      "action": "approve",
      "enabled": true,
      "note": "I read every plan in the spec step anyway"
    }
  ]
}
```

- `id`: letters, digits, `-` and `_`, up to 64 characters, starting with a letter or digit. Case does not matter: Herd reads every id in lowercase, and the page and log show it in lowercase.
- `when`: which gate the rule covers, in plain words. `note` is optional. Each is at most 300 characters. Control, invisible, bidirectional and blank characters, and variation selectors, are rejected (so are emoji joined with a zero-width joiner or followed by U+FE0F).
- `createdAt` and `updatedAt` are optional.
- A rule applies only when `enabled` is `true`. A record with a valid `id` and any other `enabled` value is a disable entry.
- A file that does not parse is skipped. Other files still apply.
- A file can have at most 256 KB and 500 rules. Herd skips a bigger file.

**Merge by id.** When two files have a rule with the same `id`, the narrower scope wins: local over project over user. A local rule with `"enabled": false` turns off a shared project rule for you only.

**Trust.** A project or local file applies only after you trust it: the session page lists each untrusted file with its rules and a **Trust** button, and the `/herd:auto` pane has a **Trust this file** button. Herd keeps the SHA-256 of the file in `~/.claude-herd/auto-trust.json`. Any edit to the file needs trust again, but a save in the pane keeps the trust. Disable entries of an untrusted file still apply, as they only turn automation off. The user file needs no trust. Limit: an agent that is already compromised runs as you and can reach the service like the page and the pane do. Trust stops a cloned repo from turning on rules by itself, nothing more.

**Hard limits.** No rule changes these.
- The judge never matches a risky gate: deleting data, a migration, a push, a merge, a deploy, a release, sending a message, a payment, a change to credentials or permissions.
- In code, a match becomes Needs you when the message is 3,999 characters or longer, the question is empty, or the question or the last two paragraphs hold a risky word (English only).
- At most 5 auto-approvals per prompt of yours. After that the gate shows Needs you. After a service restart, a session needs one new prompt before auto-approval works again.
- The judge waits at most 20 seconds. On an error, the normal turn-end check runs.

**What you see.** The session page lists each auto-approval (rule, scope, time, question), newest first. The log `~/.claude-herd/auto-log.jsonl` (`HERD_HOME` moves it) keeps at most 1,000 lines with time, session, root, rule id and scope. It holds no message text.

**Stop hook.** One hook, `scripts/auto.mjs`, runs on `Stop` (timeout 25 s) in place of `report.mjs`. It posts to the service `/auto` route and acts only on an answer with a valid signature. When an older service answers 404, it falls back to `/hook`. A subagent `Stop` goes to `/hook`.

`HERD_AUTO=off` or `HERD_SUMMARY=off` in the service's environment turns the engine off.

### The `/herd:auto` pane

Type `/herd:auto`. It works in the terminal, in Claude Desktop, and in the VS Code chat panel.

- **What you see**: the rules of the user, project and local files, each with its text and a status: `on`, `off`, `not trusted`, `overridden by <scope>` or `turned off by <scope>`. Below them, the last 10 auto-approvals of all projects. The pane does not watch the files. Press **Refresh** to read them again.
- **Change rules**: **+ Add rule**, **Edit**, **Delete**, **Turn on** and **Turn off**. To move a rule to another file, press **Edit** and pick another place under **Where**. **Delete** asks you once more.
- **Shared rules**: **Turn off** on a project rule edits the shared file, so others get the change through git. To turn it off for you only, add a local rule with the same `id` and turn it off. Its text can stay empty.
- **Another rule turns on**: for example, you delete a local off rule and the project rule under it applies again. The pane names each such rule with its text. Nothing is saved until you press **Save and turn on**.
- **Trust**: you can change a project or local file only when it is trusted. Read its rules, then press **Trust this file**. A save keeps a trusted file trusted. A new project or local file made by the pane is trusted.
- **Changed meanwhile**: when a file that you change, or the project of the session, is not what the pane showed, nothing is written. The pane shows the new list. Check it and try again.
- **Links**: Herd does not write a project or local file that is a link, or that sits in a `.claude` folder which links to a place outside the project. When two of the three rule files are one file because of a link, the pane refuses every change.
- **Warnings**: the pane tells you when a file cannot be read, when it has records that Herd cannot read (they stay in the file), when git does not ignore the local file, and when automation is off. With automation off, you can still change rules.
- **Older service**: when the running Herd service is too old for the pane, press **Restart Herd service**. The pane stops that service, starts the one of this plugin, and shows your rules. This can take some seconds. When the pane says that another Herd program started an older service, update the Herd extension in VS Code, or start a new Claude session. Then press **Refresh**.

The plugin option **Agent pane** turns this pane off too.

## What runs and what is sent

- **Hooks** run `node` on the scripts in `scripts/`. They send each event to the Herd service on `127.0.0.1` and nowhere else.
- **The Herd service** is `bin/herd-service.cjs`, a background `node` process the plugin starts when none runs. It listens on loopback only (`127.0.0.1` and `::1`, same port), needs a token stored in `~/.claude-herd/service.json` with owner-only permissions, and keeps its state (sessions, stats, history) in `~/.claude-herd/`. It also runs `claude` and `git` commands on this machine, to list sessions and plugins and to name each session's branch. The file is generated, not minified, from the readable source in [`packages/herd-service`](../../packages/herd-service) by `pnpm build`; CI fails when it is stale. `hooks/lib/herd-view.js` is generated the same way from [`packages/model`](../../packages/model).
- **The pane** (`hooks/mod.tsx`) reads the service's state on `127.0.0.1`, and ⧉ opens a `vscode://` link. The `/herd:auto` pane sends your rule changes to the service on `127.0.0.1`, and the service writes the rule files.
- **The Herd page** is served by the service at `/m/<session>`. Its URL carries a page ticket: it opens that one session's page, and nothing else. It is not the service token. The service swaps the ticket for a cookie limited to that page and drops it from the address. The service checks `Host` and `Origin` on page requests, so other sites cannot reach the page. A service restart makes old page links stop working; Herd surfaces always hand out a fresh one.
- **The `SessionStart` note** (`scripts/session-note.mjs`) adds a short text to every session's context while the service runs: how to run `scripts/ask.mjs` and `scripts/tasks.mjs`. It holds neither the page URL nor the service token.
- **Trust:** Herd treats Claude on this machine as trusted. Claude's tools run as you, so a script Claude starts can read `~/.claude-herd/service.json` and answer Herd's Allow/Deny prompts itself. Herd keeps the page URL out of the model's context, but does not stop a script that goes looking. A key that Claude cannot read is planned.
- **`scripts/tasks.mjs`** posts task changes to the service on `127.0.0.1` and exits 0, also on failure. It prints a line only when the list is lost or unreadable.
- **`scripts/ask.mjs`** posts one ask to the service on `127.0.0.1` and waits for the answer from the Herd page.
- **The monitor skill** is the only part that publishes anything: it creates a private claude.ai Artifact page for the job you asked it to track, and reports that page's URL to the local service. The service accepts only `https://claude.ai/` artifact URLs.

- **A newer plugin replaces an older service.** The service reports its version in `/health`. When the plugin is newer, it stops the old service and starts its own. A newer service is never replaced by an older plugin.
- **The summary sends your prompt to Anthropic.** It is on by default. When a main-session prompt is longer than its first lines show (more than 3 lines, or a line over 120 characters), the service runs `claude -p --model haiku` on this machine, in its own helper folder, with no tools, and sends that prompt (up to 4000 characters) to Anthropic's Haiku model, as any Claude Code request is sent. Subagent prompts and short prompts are never sent. The prompt text stays in memory and never goes to disk. Set `HERD_SUMMARY=off` in the service's environment to stop it; the first lines of the prompt then stay as the summary.
- **The turn-end check sends the end of Claude's last chat message to Anthropic.** It is on by default. At each turn end of a main session, the service reads the end of the session's last chat message (up to 4000 characters) and, a moment later, runs `claude -p --model haiku` the same way, to ask one thing: does Claude now wait for you? A session that closes before the check is skipped. The text stays in memory and never goes to disk or to a log. Set `HERD_SUMMARY=off` in the service's environment to stop it; a turn that ends with a question then does not show as Needs you.
- **The automation check sends the end of Claude's last chat message and your rule text to Anthropic.** It is on by default, but runs only in a session that has automation rules in scope. At each turn end of a main session, the service runs `claude -p --model haiku` the same way and sends the last 4,000 characters of the last chat message and the `when` text of the rules in scope, to ask whether one rule covers the gate Claude waits at. The text stays in memory. The log on disk (`auto-log.jsonl`) holds no message text. Set `HERD_AUTO=off` in the service's environment to stop it; `HERD_SUMMARY=off` stops it too.
- **`scripts/session-note.mjs`** also tells the service it sent the note (`/task-guide`). The service keeps the session ids that got it, or ran `/herd:monitor`, in `~/.claude-herd/task-guides.json` for 30 days, so the orange box stays away after a restart.
- **`scripts/task-state.mjs`** posts one task state to the service on `127.0.0.1` and exits 0, also on failure.

Apart from the summary, the turn-end check and the automation check, nothing leaves your machine. Herd collects no analytics.

## Remove

```sh
claude plugin uninstall herd@awesome-claude
```

## Not made by Anthropic

Herd uses only documented Claude Code interfaces.
