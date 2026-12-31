# Herd

See every running Claude Code agent across your repositories and worktrees, know at once when one needs you, and choose what Claude can use.

> Herd is not made by Anthropic. It works beside the official Claude Code extension and uses only documented Claude Code interfaces. With the Claude plugin, Herd sends some texts to Anthropic through `claude -p`, and nothing else by itself. The Haiku model gets a long prompt, for its summary, and the end of a session's last chat message (up to 4,000 characters) at each turn end of a main session, to see if Claude waits for you or if a stage ended with work left. With that message go up to 30 task titles of the session, with their states. A long answer that you send from the Herd page also goes to the prompt summary. In a session with automation rules, this check runs after the rules check, when no rule answered. There, the Sonnet model also gets Claude's questions, what Claude wrote before them in the same turn, and your rules. It gets the end of Claude's last message at each turn end, also when Claude asks nothing (see [Privacy](#privacy)). Set `HERD_SUMMARY=off` to stop all of them, or `HERD_AUTO=off` to stop only the rules check.

Herd has two tabs, **Agents** and **Context**, and a link to **Monitor**. Install the Claude plugin too (`claude plugin marketplace add bnayae/awesome-claude`, then `claude plugin install herd@awesome-claude`) for the best experience; the extension works without it. The [install guide](https://github.com/bnayae/awesome-claude/blob/main/docs/install.md) has both steps, sharing with your team, updating and troubleshooting.

## Agents

### What you get

| Moment | Where |
|---|---|
| Does anything need me? Is anything still busy? | Status bar: `✻ 3 running`, and `? 1 needs you` on a warning background when an agent waits. |
| An agent needs me: who, what, where? | The amber strip at the top of the agent view, with **Monitor ↗** (the session monitor in your browser) and **Open chat**. |
| How do I answer it? | Open **Monitor ↗**. A question from the chat has its options as buttons there, and a text box. A stage that ended with work left shows the next step with **Go**. **Dismiss** closes either card. |
| May a rule answer it? | With automation rules, the strip shows **Automation may answer** and **I'll answer**. |
| What did a rule answer? | An **Answered for you** card with **Undo** and close. At most 3 cards show. The others are under **Recent answers** in the session's open row. |
| Why did a rule not answer? | A **Left for you** card names the risky word that stopped the rule. |
| Is a rule too strict, or not strict enough? | Press the reason on a card to see the rule and its level: Strict, Balanced or Relaxed. Pick another level there. It counts from the next question. See the [plugin README](https://github.com/bnayae/awesome-claude/tree/main/claude-plugins/herd#automation-rules-answer-a-question-by-itself). |
| Follow one agent | Click a ribbon to expand it: where it runs, progress, health, last steps, subagents. Pin it to keep it open. |
| What finished? What broke? | **history** in the view's footer, with reasons. |
| How did today go? | Click the badge in the footer: Shipped, Success %, Streak, Fastest, Agent time, and **Copy badge as Markdown**. |

**Docs** in the header of each tab opens this guide on GitHub, in your browser.

The view lives in its own sidebar: click the Herd icon in the activity bar, run **Herd: Open agents**, or click the status bar. To put it on another screen, run **Herd: Open agents in a tab** (or the ↗ button on the sidebar), then **Move into New Window** on the tab.

### States

| Icon | State | Meaning |
|---|---|---|
| ✻ coral | Running | The agent works. |
| ✻ teal | Near done | Running, with 75% or more of its tasks done. Only with a task list. |
| ? amber | Needs you | Claude waits for your answer or a permission, or a stage ended with work left. |
| ⏸ grey | Quiet | Running, but no step for 25 seconds or more (a setting). |
| ✓ green | Shipped | Finished successfully. Shown for 4 seconds, then in history. |
| ✕ red | Failed | Ended with an error. |

**Running count**: running, near done, quiet, and needs you. **Today**: since local midnight.

### Keys

When the agent view has focus: `j`/`k` move, `Enter` expand, `p` pin, `a` allow, `d` deny, `o` change order, `g` by repo or flat, `/` filter, `Esc` close the filter. Typing in the filter, and shortcuts with Cmd, Ctrl, or Alt, never trigger these keys. Each key is also a command ("Herd: Agents: …") with no default binding, so you can bind your own keys.

### Open chat

For a session in a folder of this window, **Open chat** opens it in the official Claude Code chat. For a session in another folder, it opens a terminal that resumes the session there (`claude --resume`).

**Stop** shows only for background sessions from `claude agents`.

### Setup

The extension works alone: it reads `claude agents --json --all`, so it sees your running sessions and whether they are busy. While the Claude plugin is missing, the view shows a setup chip (`◐ 1/3 ready`) and one line with what you miss. **Herd: Check setup** or the chip opens the setup card, with the exact commands and an **Install** button. Nothing installs without your click. You can hide the chip; it comes back only if something gets worse.

### Settings

| Setting | Default | Meaning |
|---|---|---|
| `herd.streak` | `calendar` | How the streak counts: `calendar` days, or `workdays` (weekends neither break nor add). |
| `herd.quietAfterSeconds` | `25` | An agent with no step for this long shows as quiet. |
| `herd.experimental.answerFromView` | `false` | Shows **Allow** and **Deny** for permission prompts in the needs-you strip, next to the full request. Claude Code's own dialog keeps working; the first answer wins. Off until it is checked with interactive sessions. |
| `herd.marketplaceSource` | `bnayae/awesome-claude` | Where setup adds the plugin marketplace from: GitHub `owner/repo`, a git URL, or a local folder. Only your user settings count, never a workspace's. |

### Commands

| Command | What it does |
|---|---|
| Herd: Open agents | Opens the agent view tab. |
| Herd: Go to the first agent that needs you | Opens the view at the first waiting agent. |
| Herd: Check setup | Opens the setup card. |
| Herd: Show service state | Writes the agents Herd sees to the "Herd" output channel. |

### Badge

The badge card copies a [shields.io](https://shields.io) badge as Markdown, for example `![agents](https://img.shields.io/badge/agents-12%20shipped%20%C2%B7%2092%25-4cc283)`. Herd never loads or sends it; it only goes somewhere if you paste it. Daily numbers are kept in `~/.claude-herd/stats.json` so the streak survives restarts.

### Add-ons

Other extensions can add session openers, agent actions, avatars, badge stats, and agent sources through Herd's API (version 1). Herd's own Open chat, Stop, and avatars use the same API. See the [example add-on](https://github.com/bnayae/awesome-claude/tree/main/extensions/example-addon).

## Context

See every plugin, skill, subagent and MCP server Claude Code can use. Find them with one search, and switch them on or off where you choose. It reads local files. Herd writes your settings files itself. "+ Add" runs `claude plugin install`.

### What you get

- **One search line.** It really filters: what does not match is gone. Typed filters work next to the chips: `type:skill`, `is:active`, `plugin:<name>`, `marketplace:<name>`, `scope:project`, `is:fav`.
- **Chips with counts**: kind (All, Plugins, Skills, MCP, Agents), state (Active, Inactive, Not installed), plugin, marketplace and scope. Counts follow the other active filters.
- **Seven sort orders**: Best match, A-Z, Popularity, Most used, Context cost, Least used, Recently added or updated. Each row shows the number its order uses.
- **Favorites shelf.** Star a unit. The shelf folds to one line, and Herd remembers it.
- **Expanded row**: description, a "Learn more" link to the plugin's page on the web, where it is on in every scope, its parts, and their cost.

Empty search sorts A-Z and hides "Not installed". With search text, it sorts by best match.

### Scopes

Each switchable unit shows three scope buttons:

| Button | Scope | File |
|---|---|---|
| **U** | User, everywhere | `~/.claude/settings.json` |
| **P** | Project, this repository, for everyone | `<repo>/.claude/settings.json` |
| **L** | Local, this repository, just for you | `<repo>/.claude/settings.local.json` |

A button shows the letter, an icon and a `▾`: `✓` is on, `✕` is off. Not set has no icon. A click opens a menu with **On**, **Off** and **Not set**. The current value has a small "current" tag. Each item has an `ⓘ`. Point at it to see what the item does. An item that cannot be picked is greyed, and its `ⓘ` says why.

A pick shows "saving…" on the row, then the result, for example "Project: off". An error shows on the row and as a toast. The expanded row shows the same controls on one line, User, Project and Local. The tooltip of each button names its settings file.

Claude Code's precedence decides the effective state: local over project over user. An installed plugin with no entry in any scope is off.

Herd writes the settings files itself (`enabledPlugins`, `skillOverrides` and `permissions.deny`). It does not run `claude plugin enable` or `claude plugin disable`. **Not set** removes the entry. It does not uninstall the plugin.

"This repository" is the folder of the active editor, or the one you pick in the header. With no folder open, only U works.

### Undo a row

A row you changed shows an **Undo row** link, with a curved arrow, after the scope buttons. A click opens a confirm. It says that Undo row reverts every change to the row since you opened the panel, not only the last one. It lists each scope with its file. Confirm, and Herd writes the first values back. A scope that cannot be written now is listed as "Cannot restore", with the reason.

### Add

- **+ Add** (not installed): pick a scope. A confirm shows the exact `claude plugin install <id> --scope ...` command.

Nothing installs without a confirm that shows the command. A failed command shows its message and leaves the list as it was.

To uninstall a plugin, run `claude plugin uninstall <id>` yourself. Herd does not uninstall.

### Read-only items, and why

| Item | Why |
|---|---|
| MCP servers | Their on/off lives in `~/.claude.json`, which has no documented writer. The state is shown, not changed. |
| Agents, MCP servers and hooks of a plugin | Claude Code switches them only with their plugin. The row says "only with its plugin". |
| Skills of a plugin | They have the same scope buttons. The second item is **Blocked** (`⊘`), not Off. It writes `Skill(<plugin>:<skill>)` to `permissions.deny`. Claude cannot run a blocked skill. It stays listed and still costs context. A block covers every installed copy of that plugin name. Herd checked it with Claude Code 2.1.351 at User, Project and Local scope. A skill or plugin name with `*`, a space or a parenthesis gets no block control. A wider rule such as `Skill(<plugin>:*)`, `Skill(<skill>)`, `Skill(*)` or `Skill` also shows as Blocked, read-only. |
| Managed and synced plugins | Set by your organization or by sync. The buttons show, with the reason. |
| A scope that holds `name-only` or `user-invocable-only` for a skill | Herd writes only `on` or `off`, and never overwrites these values. |

Hooks are listed inside their plugin and never switched.

### Cost and usage

- **Cost** comes only from `claude plugin details`. If its text cannot be parsed, the row says "details unavailable". Your own skills and own MCP servers show "-". Herd makes no estimates.
- **Usage** (Most used, Least used) counts calls in the last 30 days. If the Herd service runs, Herd reads `GET /usage` from it and never starts it for this. Without it, you can run a one-time, opt-in import of your session files. It shows as "partial" with its date. Only counts are kept.

### Safety

- Settings writes keep every unknown key, refuse a file that does not parse, and use a temp file that is exclusive, then an atomic rename.
- Project and local writes refuse a symlink that leaves the repository.
- The host trusts only places it computed itself, never a path from the webview.

### Troubleshooting

The Output channel **Herd Context** logs each pick: the unit, the scope, the value you chose and the result.

### Known limits

- MCP on/off is read-only.
- With `CLAUDE_CONFIG_DIR` set, Herd uses that folder for user settings, `.claude.json` and transcripts. Own skills and agents are still read from `~/.claude`.
- Plugin agents and MCP servers switch only with their plugin.
- Not-installed plugins are listed at plugin level only, matched on name and description.
- Cost shows only for installed plugins.
- MCP server names that Claude Code rewrites in tool names (for example dots) may not match usage counts.

### Commands

| Command | What it does |
|---|---|
| Herd: Open context | Opens the Context tab. A second call shows the same tab. |
| Herd: Refresh context | Reads everything again, including the list of available plugins. |

### Where the data comes from

- `claude plugin list --json`, `claude plugin list --available --json` and `claude plugin details <id>`. `claude mcp list` is never run, because it health-checks remote servers.
- Your settings files, your own skills and agents, and your MCP configuration.
- Repositories: your workspace folders, folders you add by hand, and repositories the Herd service knows.
- Plugin details are cached per `id@version`. A failed read is kept for the session; Refresh tries again. The available list is cached for 24 hours.

## Monitor

Every session, running or ended, has a live Herd page on this machine. Pick **Monitor in browser** (your browser) or **Monitor in integrated browser** (a VS Code editor tab) at the top of the row's **Open ▾** menu. A VS Code without the integrated browser warns and opens your browser. It shows the session's steps, tasks and subagents, and any question Claude opened there. You can also answer a question from the end of a turn there, and approve the next step. **Dismiss** closes such a card with no answer. Where Herd does not run inside the session, the page offers to copy your answer. The [plugin README](https://github.com/bnayae/awesome-claude/tree/main/claude-plugins/herd#answer-a-question-from-the-chat-on-the-page) tells how. Update the plugin and the extension together, and restart open sessions. A pending permission prompt shows read-only: answer it in the terminal or VS Code. If the Herd service is not running, the click starts it and waits up to 5 seconds; if it still does not connect, a warning says "Herd service is not running."

To follow one long job task by task, run `/herd:monitor` in Claude (or ask for a task monitor). The session's Herd page then shows every task, the progress and an ask card. To follow it from your phone, ask Claude for a claude.ai page too. Only then does Claude publish one. It is private, and the Herd page links to it. See the [plugin README](https://github.com/bnayae/awesome-claude/tree/main/claude-plugins/herd).

## Privacy

Herd runs on your machine. With the Claude plugin, it sends these texts to Anthropic through `claude -p`: to the Haiku model, a long prompt, for its summary, and the end of a session's last chat message (up to 4,000 characters) with up to 30 task titles and their states, at each turn end of a main session. A long answer that you send from the Herd page also goes to the summary, as a long typed prompt does. In a session with automation rules, the turn-end check runs after the rules check, when no rule answered. In such a session, to the Sonnet model: the end of Claude's last message at each turn end, also when Claude asks nothing; each question with its options or plan; up to 4,000 characters of what Claude wrote before that in the same turn; and the `id`, `action`, `when` and `how` of the rules in scope. Set `HERD_SUMMARY=off` to stop all of them, or `HERD_AUTO=off` to stop only the rules check. Apart from these, Herd sends nothing to any server by itself. Claude also publishes a private claude.ai page of a job, but only when you ask for it. The Herd service listens on loopback only (`127.0.0.1` and `::1`) and needs a token stored in `~/.claude-herd/service.json`, readable only by you. Claude's tools run as you too, so a script Claude starts could read that token and answer Allow/Deny itself. It could also send Claude a prompt as you, while a question or a next step waits on the Herd page: Herd treats Claude on this machine as trusted. A key that Claude cannot read is planned.

## Moving from Fleet

Herd replaces the old Fleet and Context builds. It moves `~/.claude-fleet` to `~/.claude-herd` and copies your `fleet.*` settings by itself, once. If the old Fleet service is still running, Herd asks it to stop first. If the folder still cannot move, Herd starts with a new folder and moves the old one at a later start, when no Herd or Fleet service is running; what Herd saved in between is kept in `~/.claude-herd.pending-<number>`. The setup card offers to remove the old Fleet plugin. If you installed a local `claude-fleet` or `claude-context` build, uninstall it by hand. Context favorites from those builds do not carry over, and the agent view starts fresh too: pins, order and the other view choices, and a hidden setup chip. VS Code keeps all of these per extension.

## Not made by Anthropic

Herd works beside the official Claude Code extension. It does not replace its chat.
