# Herd plugin for Claude Code

Reports every Claude Code session on this machine to the local Herd service. With it, Herd shows each session live: when it needs you, what it does now, its subagents, and its task progress.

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
- **Docs** in the header opens this guide on GitHub, in your browser. The Herd page has the same link.
- **⧉** opens the full agent view in VS Code (in the Herd sidebar), when VS Code and the Herd extension are installed. When VS Code is installed without the extension, the pane shows how to get it. Nothing installs without your press.

The plugin starts the local Herd service itself when none runs, so the pane works with VS Code closed. It reads `~/.claude-herd/service.json` and asks the service for its state every 2 seconds once you have opened the pane in a session (every 10 seconds before that). If the service cannot start, the pane says why, for example when `node` is not on the PATH Claude Code sees. It answers no permission prompts, on every surface. It stops a turn only when you send an **Undo** (see [Automation rules](#automation-rules-answer-a-question-by-itself)). In Claude Desktop and the VS Code chat panel the pane never prints the monitor address, because it holds the page's token. The **Monitor ↗** button opens it.

### Turn the pane off

Set the plugin option **Agent pane** to off (in `/config`, or `pluginConfigs.herd.pane: false` in your settings). The pane and `/herd` go away. The hooks keep reporting. Automatic answers in the chat and **Undo** keep working. The automation rules pane goes away too: `/herd:auto` then only answers with where the rule files are.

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
- **The ask card.** Claude opens a blocking question, a choice or an approval with `scripts/ask.mjs`. A choice also has a box for your own answer. You answer on the page or in the chat. Stopping the script closes the ask. A closed ask sets the session's blocked tasks back to running. While the card is open the session shows as Needs you on every Herd surface. An [automation rule](#automation-rules-answer-a-question-by-itself) may answer a choice or an approval. Then `ask.mjs` prints the rule inside the answer, as `rule` with its `id` and `scope`. A free text question always waits for you.
- **The card of a turn end.** A question that Claude asks in the chat, or the next step after a finished stage. See [below](#answer-a-question-from-the-chat-on-the-page).

Pick the view that fits:

| You want | Use |
|---|---|
| Every session on this machine at a glance, and who needs you | `/herd` pane |
| How far this session's own tasks are | the status line |
| All agents in a VS Code editor tab | ⧉, with the Herd extension |
| One job's tasks in detail | `/herd:monitor`, or ask for a task monitor; the Herd page shows it |
| The same, on a page you can open from your phone | Ask in the chat for the claude.ai page |

Every session has a live Herd page on this machine (`http://localhost:<port>/m/<session>`, or `127.0.0.1` when another program holds `::1` on that port). It shows the session's title, summary, progress, task groups, activity charts, subagents, its ask card, the card of a turn end, the cards of automatic answers and **Recent answers**. A pending permission prompt, a question dialog and a plan approval show read-only. The page has no Allow or Deny, so answer them in the session. Open it from the agent view's **Monitor in browser** (row's Open menu, for running and ended sessions; it starts the Herd service when it is down), from the `/herd` pane's `Monitor: <url>` line, or from the row above the prompt, next to the model and the status line: `◉ Session monitor · <current step> · Open monitor ↗`, or `◉ Task monitor ■■■■■ 3/5 tasks · Open monitor ↗` when the session has tasks, with `? waiting for you` only while a question or a next step is open. The row stays after Claude's turn ends. When a session also has a claude.ai page from `/herd:monitor`, the pane shows it as `Task page: <url>` and the Herd page links to it.

### Answer a question from the chat on the page

When a turn ends, Herd reads the end of Claude's message. If Claude waits for you, the page shows a **Waiting for you** card with up to 4 questions. If Herd found more, the card says **Claude asked more. See the chat.** The answers that Claude offered are buttons, and a yes-or-no question has Yes and No. An open question has no buttons. A text box takes your own answer.

- **One question, empty box**: a click on an option sends it at once.
- **Text in the box, or two or more questions**: a click only selects. **Send** sends the selected options and the text together, as one prompt.
- **Dismiss** closes the card with no answer. Claude gets nothing, and the session shows as idle. A countdown ends, and no rule answers this question later.
- **Typing in the box stops the countdown** of an [automation rule](#automation-rules-answer-a-question-by-itself), as **I'll answer** does. So no rule answers over your draft.

If a stage ended and work is left, the card says **Stage done**. It suggests the next step when Claude's message or the task list makes it clear.

- You can edit the text. **Go** sends it.
- **Dismiss** closes the card, and the session shows as idle.
- Nothing sends a next step by itself: no rule and no timer.
- Finished work with nothing left should show no card. The Haiku model decides this, and it can be wrong. **Dismiss** or your next prompt clears the card.

Claude gets your answer as your own prompt. The chat labels it as a prompt from the herd plugin: Claude Code draws that label. Your answer must not start with `/`. In the terminal, with Claude Code 2.1.358, a text that starts with `!` or `#` went to Claude as plain text: `!` ran no shell command. Other apps and versions were not checked. The card says **Sending…** until Claude has the answer. If you answer in the chat first, the card closes.

| The card says | What it means |
|---|---|
| Could not send. Try again, or answer in the chat. | Claude did not get it. Your text and your selection stay on the card. |
| It may not have arrived. Check the chat before you send it again. | Herd does not know if Claude got it. If you send it again, Claude may get it twice. The card also says this when the Herd service stops or restarts while it sends. Then you can copy the answer. |
| A rule answered this question first. Your reply may not have arrived. Check the chat before you send it again. | A rule's answer reached Claude before your reply. The card is closed, and your reply stays in a box of its own, to copy, until you close it. |

Herd must run inside the session: in the terminal, Claude Desktop or the VS Code chat panel, also with the pane off. Elsewhere, as in `claude -p`, the button is **Copy the answer**: paste it into the chat. There, a click on an option only selects it. The same goes for a session that started with an older plugin, until you restart it. Update the plugin and the VS Code extension together.

Known limit: a prompt that you type in the chat just after Herd handed over your answer reaches Claude next to it. Claude then gets both. An answer of a rule that Herd handed over just before you pressed **Dismiss** or typed in the box still reaches Claude.

The optional claude.ai page starts private to you, and only you (and people you give edit access) can answer its ask card. Claude treats an answer as data, never as a command to run. It needs Claude Code signed in to claude.ai, because Artifacts and their data live there.

## Open Context in VS Code

Type `/herd:context` to open the Herd Context view in VS Code. It prints one line: that the view opened, that Herd for VS Code is missing (with the install command), or that VS Code is missing.

## Try it: /herd:demo

Type `/herd:demo`. Claude builds a small notes tool in a new temporary folder, as in any normal session. It shows a short plan for your approval, then asks you how to store the notes. It works through 3 stages with 2 tasks each, and runs tasks with agents at the same time where it can. It asks again before stage 2. At the end it asks before it deletes the folder.

Open the Herd band or the `/herd` pane to watch. It is real work, so it uses tokens as any small project does. It writes only in the temporary folder. A task in a real run shows as waiting, running or done. States such as review or blocked may not appear.

With no rules, every question waits for you. Claude may also ask for permission to write or run files. Rules never answer those.

### Rules to try with the demo

Add these rules to `~/.claude/herd/auto.json`, or add them in the `/herd:auto` pane. A user rule applies in all your projects, so turn these off when you finish.

All three are `decide` rules: an `approve` rule only says yes, and it does not pick an option in a dialog.

```json
{
  "version": 1,
  "rules": [
    {
      "id": "demo-plan",
      "when": "Claude asks me to approve the plan for the small notes tool before it builds it",
      "action": "decide",
      "how": "Approve the plan and go on",
      "sensitivity": "balanced",
      "enabled": true
    },
    {
      "id": "demo-storage",
      "when": "Claude asks how to store the notes and marks one option as recommended",
      "action": "decide",
      "how": "Take the recommended option",
      "waitSeconds": 30,
      "sensitivity": "balanced",
      "enabled": true
    },
    {
      "id": "demo-next-stage",
      "when": "Claude finished stage 1 of the small notes tool and asks me to approve the start of stage 2",
      "action": "decide",
      "how": "Approve the start of stage 2 and go on",
      "waitSeconds": 30,
      "sensitivity": "balanced",
      "enabled": true
    }
  ]
}
```

No rule covers the question about the folder, so it waits for you. A plan that mentions deleting also waits for you, even one that says "ask before deleting".

## What the hooks report

Each hook sends its event to the Herd service on `127.0.0.1` and exits at once, except the `Stop` and `PermissionRequest` hooks (see below). The hooks print nothing, with these exceptions: the `SessionStart` note (`additionalContext`) that teaches a session to ask and to report tasks, a short note that tells Claude when a rule answered a dialog or approved a plan, and the signed answers of your automation rules. The `Stop` hook blocks a turn end only for a signed automatic answer. If the service is not running, the hooks do nothing.

| Events | What Herd shows |
|---|---|
| `SessionStart`, `UserPromptSubmit`, `Stop`, `StopFailure`, `SessionEnd` | Sessions that run, end their turn, or fail. A turn that ends with a question, or with a finished stage and work left, shows as Needs you |
| `PreToolUse`, `PostToolUseFailure` | The current step, tool calls, errors |
| `PermissionRequest`, `PermissionDenied`, `Notification` | "Needs you" and the question Claude asks |
| `SubagentStart`, `SubagentStop` | Subagents under their session |
| `TaskCreated`, `TaskCompleted` | Task progress |
| `PostToolUse` (`TaskCreate`, `TaskUpdate`, `TodoWrite` only) | Task list and states |
| `PostToolUse` (`AskUserQuestion` only) | Nothing new. It tells Claude that a rule answered |

A turn that ends with a question shows as **Needs you**, with the question, on every Herd view. It counts when Claude cannot go on without you: it asks you to approve or review something, to choose, to answer a question it needs, or to do something only you can do. An optional offer at the end of finished work ("Want me to also add tests?") does not count. Answer in the chat or [on the Herd page](#answer-a-question-from-the-chat-on-the-page). When a rule covers it, the card shows a countdown. A finished stage with work left also shows as **Needs you**, as `Next step: ...`, or as `Stage done. What is next?` when no step is clear. The question shows a few seconds after the turn ends. With rules in scope, this can take up to 1 minute, or about 1 and a half minutes when the automation check gives no result. If the Haiku check takes more than 30 seconds or fails, the session shows as idle. When a rule check already found the question, it stays, with a text box and no options.

The question dialog and plan approval show their own question text. Herd offers no Allow and Deny for these two: the session's own dialog handles them. An automation rule may answer them after its wait.

Two hooks can wait:

- The `Stop` hook. Where Herd runs inside your session, it does not wait for your rules. Elsewhere, as in `claude -p`, when rules are in scope, it waits for the agent, up to 1 minute. When a rule covers the question, it then waits until the countdown ends. Its time limit is 630 seconds.
- The `PermissionRequest` hook. For a permission prompt, it waits up to 120 seconds for Allow or Deny from an open VS Code Herd view. An open Herd page does not hold it. With no VS Code view open, it exits at once. Change the limit with the `HERD_PERMISSION_WAIT_MS` environment variable. For the question dialog and plan approval with rules in scope, it waits for the rule's answer, with a time limit of 630 seconds.

Your own dialog stays open and works while a hook waits. Whichever answers first applies.

## Automation rules: answer a question by itself

A rule tells Herd which questions it may answer for you, and when. An agent reads the question and your rules. It answers by one rule that clearly covers it, or it leaves the question to you. The agent has no tools and changes nothing itself. Every question shows at once, as always. The first answer wins: yours, or the rule's.

It works in the terminal, in Claude Desktop and in VS Code. No Herd view has to be open. Only the background service must run. Some parts need Herd to run inside your session. It does so in the terminal, Claude Desktop and the VS Code chat panel, also with the pane off. It does not in `claude -p`.

| How Claude asks | How the answer goes back |
| --- | --- |
| Text at the end of a turn | Where Herd runs inside your session, it sends a prompt. Elsewhere, as in `claude -p`, the `Stop` hook continues the turn. Claude gets the rule's answer there, but may still wait for you when it was told to wait for you |
| Question dialog (`AskUserQuestion`) | The chosen options. The open dialog closes |
| Plan approval (`ExitPlanMode`) | The plan is approved. The open dialog closes |
| A choice or approval on the Herd page (`ask.mjs`) | The script prints the answer |

A dialog with several questions gets an answer to all of them, or to none.

Type `/herd:auto` to see and change your rules in a pane (see [below](#the-herdauto-pane)). You can also edit the files by hand.

**The countdown.** Herd waits 90 seconds before it answers, or the `waitSeconds` of the rule. No automatic answer comes before the end. The question's card on the session page, in the VS Code sidebar and in the `/herd` pane shows one quiet line: a thin ring that empties, **Automation may answer**, and an **I'll answer** button. On the page and in the sidebar, the tooltip holds the seconds left. The pane shows no seconds, its ring moves in steps, and only the pane's own session has the button. **I'll answer** stops automation for this question only. Typing an answer to a chat question on the page does the same. The card never shows the answer before it is given.

- Until the agent decides, the ring uses 90 seconds, or the rules' own time when all rules in scope have the same one. Then it moves to the time of the rule that fits. If that time is over, the answer comes at once.
- When no rule fits, the line fades out and the question stays with you. The same happens when the agent gives no decision in 1 minute.
- A question dialog or a plan is still answered in its own dialog. Claude's own dialogs show no countdown. There, answer in time to stop automation.
- A question in the chat: where Herd runs inside your session, the turn ends as usual, so you can type at any time, or answer on the Herd page, and Herd sends the answer as a prompt after the wait. During the wait, the card on the page has the text box. The options come when the question stays with you. Elsewhere, as in `claude -p`, Claude waits in its `Stop` hook, and **I'll answer** ends that wait at once.
- When you change a rule or trust a file in Herd, all open waits end and those questions stay with you. An edit by hand during a wait stops the answer when it touches the rule that would answer. In the user file, that is any change to the rule, except to its `note` or dates. In a project or local file, it is any edit to the file that holds the rule, because the file then needs trust again.

**The answered card and Undo.** After an automatic answer, a card says **Answered for you**, with the question, the answer and the reason. It shows on the session page, in the sidebar and in the `/herd` pane. It says **Claude goes on with it**, or **Claude finished the work**. It stays until you close it with **✕** (**✕ Close** in the pane). Closing keeps the answer. At most 3 cards show: per session on the page, over all sessions in the sidebar and the pane. Older and closed ones are under **Recent answers** (in the sidebar and the pane, open the session's row). Each answer there has its own **Undo**. Herd keeps them in memory, so a restart of the service removes them, and with them **Undo**. The service does not stop by itself while Herd runs inside an open session that has an answer you can undo. Elsewhere, as in `claude -p`, it can stop about 10 minutes after the last session ended its work. In the sidebar and the pane, the cards of a session also go when it leaves the list, for example when you close it. A closed session or an undone answer has no **Undo**.

**The "Left for you" card.** When a rule fits but the word check stops it, a card says **Left for you**, with the question and the word, for example **Stopped by the word "overwrite".** It comes only when no automatic answer can follow. It has no **Undo** and shares the limit of 3 cards. When the agent itself calls a question risky, there is no card: only **Recent answers** shows it, with the agent's reason. It names no rule and has no level to change. A question that no rule covers shows nothing, unless the agent calls it risky: then **Recent answers** shows it, as above. When the risky word is only in the answer that the agent planned, nothing shows either, because Herd never shows a planned answer.

**Change the level from a card.** On the session page and in the sidebar, press the reason to open the details: the rule, its level, and a picker for another level. Herd writes the level into the rule's file, and it counts from the next question. The other cards of that rule show it too. After an edit by hand, cards keep the old level until the next rule change in Herd. As with any rule change, all open automatic waits end, in all sessions, and those questions stay with you. A project rule says **This file is shared through git.**, so others get your change too. When Herd cannot write the level, the card says why: the file is not trusted, the rule is gone or has other text now, the rule is off or another rule with its id is in use, or the file could not be written. The `/herd` pane shows the level only. Change it there with **Edit** in `/herd:auto`.

**Undo** opens the message for Claude, ready to send and free to edit. It asks Claude to stop, to undo the work that used the answer, to tell you what cannot be undone, and to ask the question again. Claude goes on until you send it with **Undo and ask me again**. Then Herd stops the running turn and sends the message as a prompt. If Claude has finished, the message starts a new turn. **Keep the answer** closes the box and sends nothing. The message must not start with `/`. In the pane, **Undo** and **✕ Close** work only for the pane's own session. Where Herd does not run inside your session, as in `claude -p`, the button is **Copy the message**: paste it into the chat.

After an undo, automation is off in that session until you answer a question that Claude asks after the undo. This also holds after you resume the session or restart the service. With **Copy the message**, it starts when Claude gets the message, and only if you paste it unchanged, so make your changes in the box before you copy. A question in the chat counts only if Herd's check saw it as a question. Where Herd does not run inside your session, it cannot tell who sent a prompt, so a scheduled prompt can also end the pause while a new chat question is open.

**Limits.**
- A plan in the `/plan` sidebar is not caught. The sidebar does not use the plan dialog.
- Without an open Herd view, nothing warns you that a rule will answer. A dialog closes after 90 seconds, or the rule's time, also while you read it.
- An undo is Claude's work. It can miss a file, or remove too much. Some things cannot be undone, such as a sent message.
- Herd never answers permission prompts, forms from MCP servers, or questions from subagents.
- The word check for risky steps is English only. In other languages, and at `relaxed`, only the agent looks for them (see **Sensitivity** below).
- Automatic answers in VS Code and Claude Desktop were tested through the protocol that these apps use. The apps themselves can still behave differently.
- After an update from 1.9.1 or older, restart your open sessions. A session that still runs the old plugin can replace the new service on a busy computer. The open waits, the cards and **Undo** are then gone.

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
    },
    {
      "id": "take-recommended",
      "when": "Claude offers options and marks one as recommended",
      "action": "decide",
      "how": "Take the recommended one",
      "waitSeconds": 120,
      "sensitivity": "balanced",
      "enabled": true
    }
  ]
}
```

- `id`: letters, digits, `-` and `_`, up to 64 characters, starting with a letter or digit. Case does not matter: Herd reads every id in lowercase, and the page and log show it in lowercase.
- `action`: `approve` or `decide`. With `approve`, Herd may approve: a step in the chat, a plan, or an approval on the page. It never picks an option. With `decide`, Herd may answer as `how` says.
- `how`: how to answer, in plain words. A `decide` rule needs it, and an `approve` rule cannot have it.
- `waitSeconds` (optional): how long Herd waits before this rule answers. A whole number from 5 to 600. Without it: 90.
- `sensitivity` (optional): `strict`, `balanced` or `relaxed`. How much a second check for risky words reads (see **Sensitivity** below). Without it: `strict`.
- `when`: which question the rule covers, in plain words. `note` is optional. `when`, `how` and `note` are each at most 300 characters. Control, invisible, bidirectional and blank characters, and variation selectors, are rejected (so are emoji joined with a zero-width joiner or followed by U+FE0F).
- `createdAt` and `updatedAt` are optional.
- A rule applies only when `enabled` is `true`. A record with a valid `id` and any other `enabled` value is a disable entry.
- A file that does not parse is skipped. Other files still apply.
- A file can have at most 256 KB and 500 rules. Herd skips a bigger file.

**Merge by id.** When two files have a rule with the same `id`, the narrower scope wins: local over project over user. A local rule with `"enabled": false` turns off a shared project rule for you only.

**Trust.** A project or local file applies only after you trust it: the session page lists each untrusted file with its rules and a **Trust** button, and the `/herd:auto` pane has a **Trust this file** button. The trust box shows each rule's `when`, `how`, wait and sensitivity. Herd keeps the SHA-256 of the file in `~/.claude-herd/auto-trust.json`. Any edit to the file needs trust again, but a save in the pane or a new level from a card keeps the trust. Disable entries of an untrusted file still apply, as they only turn automation off. The user file needs no trust. Limit: an agent that is already compromised runs as you and can reach the service like the page and the pane do. Trust stops a cloned repo from turning on rules by itself, nothing more.

**Sensitivity.** The agent judges every question first, at every level. It is told to leave you every step that is hard to undo or leaves your machine: delete, migrate, push, merge, deploy, upload, send, pay, credentials. It also reads the last 4,000 characters of what Claude wrote earlier in the turn, to judge a step that the question only calls "the next step". When no text names the step, it is told to leave the question to you.

After the agent, a word check in code looks for risky words. The `sensitivity` of the rule that fits says what it reads. One risky word there stops the rule:

| Level | What the word check reads |
| --- | --- |
| `strict` | The question, its options and the plan. Also the last text that Claude wrote before or with the question, and the block of text before that one. A block ends where Claude used a tool |
| `balanced` | The question, its options with their descriptions, and the plan. In a chat, the whole last message. Not the text around a dialog, a plan or a page question, and not the detail text of a page question |
| `relaxed` | Nothing. Only the agent decides |

- A rule with no `sensitivity`, or with a value that Herd does not know, is `strict`. A new rule from the form starts at Balanced. An old rule stays Strict until someone picks a level.
- In chats, `balanced` stops almost as often as `strict`, because it reads the whole message. There, `relaxed` is the level that lets more through.
- `relaxed` gives up the second check. If the agent misjudges a risky step, no word check stops the answer. The agent also picks which rule fits, so a `strict` rule gives no protection for a question that the agent answers by a `relaxed` rule beside it.
- The word check is English only. One word such as "push" or "release" is enough, also when it has nothing to do with the question. So in chats, `strict` and `balanced` often leave a harmless question to you, above all after a long message. A word that mixes Latin with Cyrillic or Greek letters stops the rule too.
- One exception: a short, plain sentence that says that something is not overwritten, such as "store.js never overwrites a corrupt file". A promise ("I will not overwrite it"), a condition, a doubt or a question in or next to that sentence still stops the rule.

**What always waits for you.** No rule and no level changes these.
- A question that only a person can answer, such as a password or a fact that is not in the context.
- A plan, unless the rule that fits has the word "plan" or "plans" in its `when`. After the approval, Claude leaves plan mode and goes back to the mode from before. That can be "accept edits", where Claude edits files without asking.
- A plan that also asks for permissions.
- A plan whose file Herd cannot read, or whose file changes before the answer. The file is what Claude Code approves, so the agent and the word check of `strict` and `balanced` read the file, not the text that Claude sent with the question.
- A question that Herd cannot read whole: it is too long (a last message of about 4,000 characters or more), the session's transcript cannot be read or does not show it, or Claude Code compacted the session in the same turn and Claude has written little since.
- A choice or approval on the page when Herd cannot find for sure which call of `ask.mjs` opened it: the session's transcript must show exactly one open call with this very question, and a subagent's call does not count.
- A question that no rule covers, and any failure: the service is down, an error, no clear answer, or no decision in 1 minute.

At most 5 automatic answers come after each prompt of yours, counted over all kinds of question. After that the question waits for you. Where Herd runs inside your session, only a prompt that you send starts the count again (also from Remote Control or Slack). A reply that you send from the Herd page counts as one. Elsewhere, as in `claude -p`, prompts from schedules and channels do too. Herd's own messages and notices of background tasks never do. When another plugin changes the text of your own prompts, Herd cannot tell that they are yours, so rules do not answer in that session. After a service restart, a session needs one new prompt before automation works again.

**What you see.** The cards and **Recent answers**, as above. Claude is told that the answer came from your rule, not from you. The log `~/.claude-herd/auto-log.jsonl` (`HERD_HOME` moves it) keeps at most 1,000 lines with time, session, root, rule id, scope, kind of question, and whether it was an answer or an undo. It holds no question, answer or undo text.

**Hooks.** `scripts/auto.mjs` runs on `Stop` in place of `report.mjs`. It posts to the service `/auto` route and acts only on an answer with a valid signature. When an older service answers 404, it falls back to `/hook`. A subagent `Stop` goes to `/hook`. `scripts/permission.mjs` gets the signed answer for a dialog or a plan.

`HERD_AUTO=off` or `HERD_SUMMARY=off` in the service's environment turns the engine off. With the engine off, or with no rule in scope, there is no agent call and no wait.

### The `/herd:auto` pane

Type `/herd:auto`, or `/herd:auto:rules` to see the current rules. Both open the same pane, and a form that you left open stays. It works in the terminal, in Claude Desktop, and in the VS Code chat panel. **Docs** in the header opens this guide.

- **What you see**: the rules of the user, project and local files, each with its text, its sensitivity and a status: `on`, `off`, `not trusted`, `overridden by <scope>` or `turned off by <scope>`. Below them, the last 10 automatic answers of all projects. The pane does not watch the files. Press **Refresh** to read them again.
- **Change rules**: **+ Add rule**, **Edit**, **Delete**, **Turn on** and **Turn off**. In the form, **What Herd may do** is **Approve** or **Answer**. An **Answer** rule has **How to answer**. **Wait before answering, in seconds** left empty means 90. **Sensitivity** is **Strict**, **Balanced** or **Relaxed**, with one line that says what the picked level does. To move a rule to another file, press **Edit** and pick another place under **Where**. **Delete** asks you once more.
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
- **The Herd service** is `bin/herd-service.cjs`, a background `node` process the plugin starts when none runs. It listens on loopback only (`127.0.0.1` and `::1`, same port), needs a token stored in `~/.claude-herd/service.json` with owner-only permissions, and keeps its state in `~/.claude-herd/`: sessions, stats, history, the trusted rule files (`auto-trust.json`), the log of automatic answers (`auto-log.jsonl`), the log of its own starts and stops (`service.log`) and the ids of the sessions where an undo turned automation off (`undo-pauses.json`). It also runs `claude` and `git` commands on this machine, to list sessions and plugins and to name each session's branch. `service.log` has one line for each start, stop and takeover: the time, process ids and a code for the reason. It holds no session data, only you can read it, and it keeps at most 500 lines. The service program is generated, not minified, from the readable source in [`packages/herd-service`](../../packages/herd-service) by `pnpm build`; CI fails when it is stale. `hooks/lib/herd-view.js` is generated the same way from [`packages/model`](../../packages/model).
- **The pane** (`hooks/mod.tsx`) reads the service's state on `127.0.0.1`, and ⧉ opens a `vscode://` link. The `/herd:auto` pane sends your rule changes to the service on `127.0.0.1`, and the service writes the rule files.
- **Undo and answers in the chat** run in your session (`hooks/undo.ts`), also with the pane off. It asks the service on `127.0.0.1` for a waiting answer, undo or reply from the page, stops the turn for an undo, and sends the text as a prompt. It also sends the service the text of each prompt that you send (up to 4,000 characters), to tell your prompts from others. The service keeps it in memory for at most 30 seconds. An undo message is text from the Herd page, the sidebar or the pane that becomes a prompt. It goes only to the session that asked, and only for an answer that a rule gave. A reply from the Herd page also becomes a prompt. It goes only to that page's session, and only while the question or next step on the card is still open. `scripts/answered.mjs` sends the id of an answered dialog.
- **The Herd page** is served by the service at `/m/<session>`. Its URL carries a page ticket: it opens that one session's page, and nothing else. It is not the service token. The service swaps the ticket for a cookie limited to that page and drops it from the address. The service checks `Host` and `Origin` on page requests, so other sites cannot reach the page. A service restart makes old page links stop working; Herd surfaces always hand out a fresh one.
- **The `SessionStart` note** (`scripts/session-note.mjs`) adds a short text to every session's context while the service runs: how to run `scripts/ask.mjs` and `scripts/tasks.mjs`. It holds neither the page URL nor the service token.
- **Trust:** Herd treats Claude on this machine as trusted. Claude's tools run as you, so a script Claude starts can read `~/.claude-herd/service.json` and answer Herd's Allow/Deny prompts itself. With that token it can also send Claude a prompt as you, while the card of a question or a next step is open. Herd keeps the page URL out of the model's context, but does not stop a script that goes looking. A key that Claude cannot read is planned.
- **`scripts/tasks.mjs`** posts task changes to the service on `127.0.0.1` and exits 0, also on failure. It prints a line only when the list is lost or unreadable.
- **`scripts/ask.mjs`** posts one ask to the service on `127.0.0.1` and waits for the answer from the Herd page.
- **The monitor skill** is the only part that publishes anything: it creates a private claude.ai Artifact page for the job you asked it to track, and reports that page's URL to the local service. The service accepts only `https://claude.ai/` artifact URLs.

- **A newer plugin replaces an older service.** The service reports its version in `/health`. When the plugin is newer, it stops the old service and starts its own. An older plugin leaves a newer service in place. One exception: a session that still runs plugin 1.9.1 or older can replace it on a busy computer, so restart open sessions after an update.
- **The summary sends your prompt to Anthropic.** It is on by default. When a main-session prompt is longer than its first lines show (more than 3 lines, or a line over 120 characters), the service runs `claude -p --model haiku` on this machine, in its own helper folder, with no tools, and sends that prompt (up to 4000 characters) to Anthropic's Haiku model, as any Claude Code request is sent. An answer that you send from the Herd page is a prompt too, so a long one is sent the same way. Subagent prompts and short prompts are never sent. The prompt text stays in memory and never goes to disk. Set `HERD_SUMMARY=off` in the service's environment to stop it; the first lines of the prompt then stay as the summary.
- **The turn-end check sends the end of Claude's last chat message and your task titles to Anthropic.** It is on by default. At each turn end of a main session, the service reads the end of the session's last chat message (up to 4000 characters) and, a moment later, runs `claude -p --model haiku` the same way. It also sends up to 30 tasks of the session's task list: the title (up to 200 characters) and the state of each. It asks for the questions with their options, or for the next step when a stage ended with work left. In a session with automation rules, the automation check below runs first, and this check runs after it when no rule answered. A session that closes before the check is skipped. The text stays in memory and never goes to disk or to a log. Set `HERD_SUMMARY=off` in the service's environment to stop it; a turn that ends with a question then does not show as Needs you, and no next step is offered.
- **The automation check sends your question and your rules to Anthropic.** It is on by default, but runs only for a session with automation rules in scope. At each turn end of a main session, also when Claude asks nothing, and at each question dialog, plan approval, and choice or approval on the Herd page, the service asks Anthropic's Sonnet model through `claude -p`, with no tools. It sends the end of Claude's last message, also when Claude asks nothing, and for a question its kind, full text, options and plan. For every kind of question, also a dialog, a plan and a page question, it sends what Claude wrote before it in the same turn: the last text, and the last 4,000 characters of the text before that. When older text was left out, the agent is told so. Herd reads this from the session's transcript on this machine. It also sends the `id`, `action`, `when` and `how` of the rules in scope. Herd keeps the question, the answer and the reason of an automatic answer with the session, to show the card. For a question left to you, it keeps the question and the reason, with the word that stopped the rule. The log on disk (`auto-log.jsonl`) holds none of them. Set `HERD_AUTO=off` in the service's environment to stop it; `HERD_SUMMARY=off` stops it too.
- **`scripts/session-note.mjs`** also tells the service it sent the note (`/task-guide`). The service keeps the session ids that got it, or ran `/herd:monitor`, in `~/.claude-herd/task-guides.json` for 30 days, so the orange box stays away after a restart.
- **`scripts/task-state.mjs`** posts one task state to the service on `127.0.0.1` and exits 0, also on failure.

Apart from the summary, the turn-end check, the automation check and a claude.ai page that you ask for, Herd sends nothing off your machine. Herd collects no analytics.

## Remove

```sh
claude plugin uninstall herd@awesome-claude
```

## Not made by Anthropic

Herd uses only documented Claude Code interfaces.
