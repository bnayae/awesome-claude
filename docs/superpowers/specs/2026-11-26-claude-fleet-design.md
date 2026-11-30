# Claude Fleet: design

Date: 2026-11-26. Status: draft for approval.
"Claude Fleet" is a working name. See "Open decisions".

Related documents:

- Research and feature list: [docs/research/2026-11-26-feature-research.md](../../research/2026-11-26-feature-research.md)
- Approved agent view prototype: [docs/design/agent-view-prototype.html](../../design/agent-view-prototype.html). Open it in a browser. It runs a live simulation.

## 1. Intent

Developers who use Claude Code run many agents at once, in many repositories and worktrees. Today they cannot see all of them in one place. The official VS Code extension shows agents in a list inside the chat area. It is hard to work while it is open, it opens a new screen over the current one, and it does not cover many repositories.

This project builds a monorepo of VS Code extensions and Claude Code plugins. The first product is a "fleet" companion for Claude Code. It shows every running agent across repositories, tells you at once when an agent needs you, and lets you follow one agent without losing your place. It works beside the official Claude Code extension and does not replace its chat.

The project must stay open for extension. Other people must be able to add features without changing the core.

### Audience

Architects and developers who use Claude every day, like it, and know VS Code well. They expect VS Code conventions, keyboard control, and a calm interface. They enjoy small touches of fun, but not noise.

## 2. Goals, non-goals, anti-goals

Goals:

1. One view of all running Claude Code agents on the machine, across repositories, worktrees, and branches.
2. The user sees within one second when an agent waits for an answer, and can answer from the view.
3. The user can follow one agent in place: what it does now, how far it is, whether it is healthy.
4. The view can live in the chat panel (as a mod) or in its own editor tab, which the user can move to another screen.
4a. **Better together, useful alone** (owner principle, 2026-11-26). The best experience is the VS Code extension and the Claude plugin (with the mod) together. Each one still gives value alone and installs on its own: a user with only the extension gets value, and a user with only the plugin (for example in Claude Desktop or the terminal, without VS Code) gets value. The extension actively invites the user to add the plugin and the mod. The mod offers the extension only quietly, when VS Code is installed (my call).
5. A developer can test any change with one command: `pnpm dev`.
6. Other extensions can add features through a public, typed API.

Non-goals for this design:

- An own chat interface. The official extension keeps the conversation.
- Cloud sessions, phone access, account switching.
- The session launcher, workspace manifest, plugin manager, and session review. They are in the research feature list and get their own designs later. This design only keeps room for them.

Anti-goals. The work fails if any of these happen, even if every feature works:

- The view takes focus, opens by itself, or blinks to get attention for anything except "needs you".
- A number or label means different things in different places.
- A worktree or uncommitted work is deleted without a question.
- A core feature depends on an interface that the Claude Code documentation calls internal (transcript `.jsonl` format, `~/.claude/jobs`, `~/.claude/sessions`, `installed_plugins.json`, the IDE lock file).
- The product offers a Claude login, or uses the name "Claude Code" as its product name.

## 3. Constraints

- Use only documented Claude Code interfaces: hooks, `claude agents --json`, `claude plugin ... --json`, the Agent SDK session functions, mods, and the `vscode://anthropic.claude-code/...` URI. Sources are in the research document, section 13.
- Run the user's own installed `claude` command. Do not embed a login.
- The official extension has no extension API. Build beside it.
- pnpm workspaces. TypeScript with strict types. No `any`, no untyped casts, unless a reviewed exception says why.
- Each change that breaks a public API adds an entry to `CHANGELOG.md`.
- Target VS Code 1.148 or later, and Claude Code 2.1.332 or later. These are the versions on the author's machine. The builder may lower them after a check.
- Platforms for the first release: local macOS and Linux. VS Code, the fleet service, and the Claude Code sessions run on the same machine. Windows comes next. Remote-SSH, WSL, and dev containers come later and will need their own design. (Owner decision, 2026-11-26.) Do not add code that blocks Windows later, for example hard-coded `/` paths or Unix-only process calls outside one small module.
- Placeholder IDs (publisher, extension ID, command IDs, settings namespace, npm scope) until the product name is final. Nothing is published to the Marketplace, Open VSX, or npm before that.

## 4. Approaches

Three ways were considered. The research document, section 8, has the detail.

| ID | Approach | Trade-off |
|---|---|---|
| A | Companion only. No own chat. Opens the official chat or a terminal. | Smallest. Uses only documented interfaces. The conversation belongs to Anthropic. |
| B | Full client with an own chat on the Agent SDK. | Full control. Needs API key login under current terms. Rebuilds the official extension. Large. |
| C | A now, with a "session opener" registry so that an own chat can come later as an add-on. | Almost the cost of A. Keeps B possible. |

Picked: **C**, by the project owner, on 2026-11-26. Condition from the owner: where the official extension does something poorly, this project may replace that part. The agent view is the first such part.

## 5. Architecture

```
 Claude Code sessions (terminal, Desktop, VS Code chat)
   │  hooks (command type, posts JSON)          │  mod (inside the session)
   ▼                                            ▼
 ┌─────────────────────────────────────────────────────┐
 │ fleet service  (one local process per machine)       │
 │ - receives hook events on 127.0.0.1                   │
 │ - polls `claude agents --json --all`                  │
 │ - keeps the agent model in memory                     │
 │ - pushes snapshots and changes over a WebSocket       │
 └─────────────────────────────────────────────────────┘
   ▲                         ▲
   │ WebSocket               │ WebSocket
 VS Code extension         fleet mod
 - status bar               - compact agent pane in Claude's own
 - agent view in an           interface (Desktop, VS Code chat
   editor tab                 panel, terminal)
 - public API for add-ons   - ⧉ opens the VS Code editor tab
```

### 5.1 Fleet service

A small Node process in `packages/fleet-service`. One instance per machine.

- It listens on `127.0.0.1` on a free port. It writes the port and a random token to a file in the user's home folder with permission `0600`. Clients must send the token. (My call. The exact folder name is left to the builder.)
- The VS Code extension starts it if it does not run. The mod also starts it if it does not run. So the mod works in Claude Desktop even when VS Code is closed. (My call. It must be checked in spike S6.)
- It stops itself after 10 minutes with no clients and no live sessions.
- The built service is one bundled JavaScript file. A copy ships inside the VSIX and a copy ships inside the reporter plugin, so either side can start it. Clients and service exchange a protocol version on connect. When a client is newer than the running service, it asks the service to stop and starts its own copy. (My call.)
- A client never replaces a newer service, and never one that refuses it or cannot prove its identity. The mod speaks exactly one protocol version: it asks an older service to stop and starts its own; with a newer one it shows "update the plugin" and leaves the service running. (Owner decision, 2026-11-30.)
- It keeps state in memory. It writes the "history" list (`history.json`, without questions or step text) and the daily counters (`stats.json`) to JSON files so that they survive a restart. Writes to that file go through ordered migrations (research principle 11).

### 5.2 Status reporter

The hooks part of the Claude Code plugin in `claude-plugins/fleet` (see 5.3). It installs user-level hooks of type `command`. Each hook runs a small script that posts the hook's JSON input to the fleet service and exits at once. It must never block or slow the session: short timeout, no output, exit code 0 on any error.

One exception, approved by the owner after spike S7: the `PermissionRequest` hook may wait for an Allow or Deny from the agent view. Limits:

- It waits at most a bounded time (default 120 s, a setting), then exits with no decision.
- The session's own permission dialog stays open and works while the hook waits. Whichever answers first applies; a late answer from the view is dropped.
- If the fleet service is down or no view is open, it exits at once, like every other hook.
- M1 proves all three with an interactive session before the view shows Allow and Deny.

Type `http` hooks are documented, but it is not known if a plugin may ship them (spike S2). Use `command` hooks unless the spike shows `http` works from a plugin.

Hook events and what they change:

| Event | Effect on the model |
|---|---|
| `SessionStart` | Create or revive a session agent. Repository and worktree come from `cwd` and `git`. |
| `UserPromptSubmit` | Session state becomes running. |
| `PreToolUse` | Current step = tool name and short input. `lastStepAt` = now. Tool calls + 1. |
| `PostToolUseFailure` | Errors + 1. |
| `PermissionRequest`, `Notification` (permission or question type) | State becomes needs-you. Store the question text. |
| `PermissionDenied`, next `PreToolUse` after a question | Leave needs-you. |
| `SubagentStart` / `SubagentStop` | Create a subagent under its session / mark it shipped or failed. |
| `TaskCreated` / `TaskCompleted` | Update the task progress `done / total`. |
| `Stop` | The turn ended. See "Session end of turn" below. |
| `StopFailure` | Failed, with the reason. |
| `SessionEnd` | Remove the session from the running list. |
| `WorktreeCreate` / `WorktreeRemove` | Update the session's worktree. |

Session end of turn: when a session's turn ends (`Stop`) and none of its subagents run, the session counts as shipped for that turn. It leaves the running list after the fade (section 6.6) and enters history. When the user sends a new prompt, it returns to the running list as the same session. (My call. It matches "focus on what still runs".)

What counts (my call):

- Each finished subagent counts as 1 shipped or 1 failed.
- Each session turn that ends counts as 1 shipped or 1 failed.
- Failed needs evidence: `StopFailure`, `SubagentStop` with an error, or the user's own Stop from this view.
- An interrupt that sends no event counts as nothing. The agent leaves the running list when `SessionEnd` arrives, or after it is quiet for 10 minutes with no process (the builder picks how to check the process).
- The same rules apply in Sessions mode and Agents mode. The mode changes only the list, never the counts.

Background sessions from `claude agents --json --all` fill the gaps for sessions that started before the reporter was installed.

### 5.3 Fleet mod

The mod part of the Claude Code plugin in `claude-plugins/fleet`. It draws the compact agent view as a pane inside Claude's own interface, using the mod element set. It connects to the fleet service. It shares the data model package with the extension, not the drawing code.

The ⧉ button runs `code --open-url vscode://<publisher>.<extension>/agents` through the mod process API. The extension's URI handler opens the agent editor tab. When VS Code or the extension is not installed, the button is hidden. (Spike S5.)

The mod must work without VS Code and without the extension. It starts the fleet service itself (5.1). The standalone mod has: the compact view, the needs-you strip, expand, order, the badge line, the badge card, and history. It does not have: the editor tab and the VS Code status bar.

One Claude plugin, not two (my call): the reporter hooks and the mod ship together as one plugin, `fleet`, so a Claude-side user installs one thing. The mod pane is on by default and can be turned off in the plugin's options. Spike S10 checks whether one plugin can hold both a mod module and classic hooks, and whether the mod's own events can replace some hooks. If one plugin cannot hold both, keep two plugins and install both from one command.

### 5.4 VS Code extension

`extensions/claude-fleet`. It contains:

- The status bar item (section 6.1).
- The agent view as a webview in an editor tab (section 6). A webview is used because the view needs rich, live drawing. An editor tab can be moved to its own window with VS Code's "Move into New Window", which gives the "another screen" behaviour.
- A command to open the view, and a URI handler for `/agents`.
- The public API (section 8).

The extension activates on `onStartupFinished` and on its commands. It must not open the view by itself.

### 5.5 Installation

Goal from the owner: installing the VS Code extension should be enough for most of the value. A Claude plugin install may be asked for in addition, if it adds clear value.

What works with the extension alone:

| Works | Source |
|---|---|
| Background sessions with live state | `claude agents --json --all`, polled |
| Recent sessions per repository, for history and "open" | Agent SDK `listSessions` |
| Status bar, agent view, badge, history | the extension and the service it ships |

What needs the reporter plugin:

| Needs plugin | Why |
|---|---|
| Live state of interactive sessions (terminal, official chat, Desktop) | Only hooks report them as they happen |
| Needs-you for interactive sessions | Comes from `PermissionRequest` and `Notification` hooks |
| Current step, tool calls, errors, subagents, task progress | Come from tool and subagent hooks |

The extension knows what is installed. It reads `claude plugin list --json` and `claude plugin marketplace list --json` on activation, after each install it runs, and when the user runs "Fleet: Check setup". For each part it knows one of: not installed, installed but disabled, installed but older than the extension expects, ready.

Three parts make the product "fully operational":

| Part | What the user gets from it |
|---|---|
| VS Code extension | Status bar, agent view, badge, history, background sessions |
| Reporter plugin | Every session live: needs you, current step, subagents, progress |
| Fleet mod | The agent view inside Claude itself: Desktop, the VS Code chat panel, the terminal |

Flow (owner direction, 2026-11-26: start from the VS Code install, show in the panel what is missing, and actively invite the user to install the reporter and the mod):

1. The user installs the extension. The view works at once with what it has.
2. While a part is missing, the view header shows a setup chip, for example `◐ 1/3 ready`. It uses the same calm style as the rest of the view: no blinking, no popup.
3. While the reporter is missing, one line at the top of the list says what the user misses now, in their own data: "Showing 2 background sessions. 3 other sessions run without live status." with a button "Set up".
4. The setup chip and "Set up" open a setup card in the panel. It is a checklist of the three parts. Each row shows its state, one sentence on what it adds, the scope (user level, all Claude Code sessions on this machine), and the exact commands, for example `claude plugin marketplace add <this repo>` and `claude plugin install fleet@<marketplace>`. With one plugin (5.3), the reporter row and the mod row install the same plugin; the mod row then only turns the mod pane on. Each row has its own Install, Enable, or Update button. Command output shows in the card.
5. When the reporter is ready and the mod is not, the chip stays (`◕ 2/3 ready`) and the card invites the mod: "See your agents inside Claude Desktop and the chat panel too."
6. When all three are ready, the chip shows `✓ ready` for one session, then hides. "Fleet: Check setup" opens the card at any time.
7. Nothing is installed without a click. The user can hide the chip and the missing-parts line. Hiding is remembered. A later problem (a part disabled, removed, or outdated) shows the chip again.
8. After an install, Claude Code sessions that already run may need `/reload-plugins` or a restart to load the plugin. The card says so for each running session it can see.

Second entry point: the Claude plugin alone.

1. The user installs the plugin with `claude plugin install` or from the Desktop plugin browser. Hooks report all sessions. The mod pane shows the agent view inside Claude.
2. The mod knows whether VS Code and the extension are installed (it checks for the `code` command and runs `code --list-extensions`). (My call. Spike S5 confirms the mod can run them.)
3. When VS Code is installed but the extension is not, the mod's header shows the same setup chip. Its card offers "Open the agent view in its own window, on another screen" with one button that runs `code --install-extension <id>`. Nothing installs without the click.
4. When VS Code is not installed, the mod does not mention it.

Both entry points share one setup state in the fleet service, so the chip and the card say the same thing on both sides.

If spike S3 or the "extension only" mode shows that this experience is poor, the builder stops and brings it back to the owner before going on. The owner is open to requiring the plugin.

## 6. Agent view

The approved prototype is the reference for look and behaviour: [docs/design/agent-view-prototype.html](../../design/agent-view-prototype.html). Where this section and the prototype differ, this section wins.

### 6.1 Moments

Each moment shows only its own data.

| # | Moment | Question the user asks | Data | Where |
|---|---|---|---|---|
| 1 | Working, glance | Does anything need me? Is anything still busy? | needs-you count, running count | status bar, footer badge |
| 2 | Agent needs me | Who, what, where? | agent, question, repository | "needs you" strip at the top |
| 3 | Following one agent | What does it do? Is it healthy? How far? | current step, elapsed time, progress, health | ribbon, expanded |
| 4 | After a burst | What finished? What broke? | history with reasons | footer "history" |
| 5 | Showing off | How did today go? | shipped, success %, streak, fastest | badge card |

Status bar: `✻ 3 running` and, only when above zero, `? 1 needs you` on a warning background. Clicking "needs you" opens the view and jumps to the first agent that waits. Clicking "running" opens the view.

### 6.2 States and terms

One meaning per term, everywhere.

| State | Icon | Colour | Rule |
|---|---|---|---|
| Running | spinner `✢ ✳ ✶ ✻ ✽` | coral `#d97757` | Agent works. |
| Near done | spinner | teal `#3fb9a0` | Running and 75% or more of its tasks are done. Only when the agent has a task list. |
| Needs you | `?` in an amber dot | amber `#e2a03f` | Claude waits for an answer or a permission. |
| Quiet | `⏸` | grey | Running, but no step for 25 seconds or more. The limit is a setting. |
| Shipped | `✓` | green | Finished successfully. |
| Failed | `✕` | red | Ended with an error, or stopped by the user. |

Terms:

- **Shipped**: finished successfully today.
- **Failed**: ended with an error or stopped by the user, today.
- **Success %**: shipped / (shipped + failed).
- **Running count**: agents in Running, Near done, Quiet, or Needs you.
- **Today**: since local midnight.

When the agent has a task list, a ring around the state icon fills with progress.

### 6.3 Layout

```
AGENTS  [Sessions|Agents] [By repo|Flat]   ⇅ Needs you first  ⌕  ⧉
┌──────────────────────────────────────────────────────────────┐
│ ? 1 needs you  Fix auth token refresh · api: Allow npm audit? │  [Allow] [Deny]
└──────────────────────────────────────────────────────────────┘
▾ [A] api  ✻ 1  ? 1
┃ ? [A] Fix auth token refresh   Waiting 35s · Allow Bash(npm…   5m 12s
┃          [Allow] [Deny] [Open chat]
▾ [W] web  ✻ 2
┃ ✻ [W] Session store tests      Edit src/session/store.test.ts   8m 50s
┃ ✻ [W] Docs refresh             Edit docs/setup.md               2m 20s
▾ [I] infra  ✻ 1
┃ ⏸ [I] Worktree hook spike      Grep "session_id" · no step 31s  3m 20s
──────────────────────────────────────────────────────────────
[agents | 3 running | 11 shipped | 1 ✕]                history ▾
```

Header controls:

- **Sessions / Agents**: Sessions shows one ribbon per session, with subagents inside the expanded ribbon. Agents shows every running agent as its own ribbon, with `↳ <session>` after subagent names.
- **By repo / Flat**: By repo groups ribbons under a repository header with its own counts. The header collapses. Flat shows one list.
- **Order** (`⇅`), cycles through: Needs you first (default), Near done first, Started first, Latest activity. Pinned agents stay on top in every order. "Needs you first" ranks: needs you, failed, quiet, near done, running, shipped.
- **Filter** (`⌕`): matches agent name, repository, current step, and session name.
- **⧉** in the chat panel opens the editor tab. **⇲** in the editor tab returns focus to the chat panel view.

All header choices are remembered per window.

### 6.4 Ribbon

Compact density is the default. One line per ribbon:

`[state icon] [avatar] name  [↳ session]  [📌]  current step or question …  elapsed`

- The elapsed time is the only number on the line. It means time since the agent started.
- The second part is "what it does now". For needs you, it is `Waiting 35s · <question>`. For quiet, it is `<last step> · no step for 31s`. For shipped, `✓ shipped`. For failed, `✕ <reason>`.
- A "needs you" ribbon always shows its action buttons: Allow, Deny, Open chat.
- Avatars: one emoji per agent type (🔭 Explore, 🧪 test writer, 🛡️ security review, 👓 code reviewer, 🗺️ Plan, 📝 docs writer, 🤖 other). Sessions show a coloured square with the repository's first letter. Add-ons may add avatars through the API.
- A comfortable density setting shows the current step on its own second line.

Expanded ribbon (click, Enter, or pin). Fields in this fixed order, each with its label:

| Label | Content |
|---|---|
| Where | repository, `⎇ worktree` or `⑂ branch`, and its name |
| Progress | bar and `done / total tasks`, or "no task list" |
| Health | tool calls, errors, and "quiet Ns" when quiet |
| Activity | sparkline of tool calls, last 20 seconds (30 in the editor tab) |
| Cost | tokens and model. Hidden when no source gives tokens. |
| Steps | last 3 steps (6 in the editor tab) |
| Subagents | Sessions mode only: one mini row per subagent |
| Actions | Pin, Open chat, Stop. Stop shows only for background sessions from `claude agents`, until spike S8 finds a supported way for other sessions. |

Several ribbons can be expanded at once. A pinned ribbon stays expanded and on top.

### 6.5 Footer

The footer is one line: a badge and a "history" link.

- Badge: `agents | N running | N shipped | N ✕`. The failed part shows only when it is above zero.
- When a number changes, its digits roll once to the new value (about 0.7 seconds). Nothing else in the footer moves.
- Click the badge: a card with Shipped, Success %, Streak (days in a row with at least one shipped agent), Fastest (shortest shipped run today), Agent time (sum of run times today), Tokens (when known), and a button "Copy badge as Markdown". The Markdown is a shields.io badge URL. Nothing is sent anywhere unless the user pastes it.
- "history" opens a list above the footer: newest first, with state, avatar, name, repository, failure reason, run time, and "open".

### 6.6 Motion rules

- Loops only for: the running spinner, and the "needs you" icon (a soft 1.5 pixel bob).
- Numbers roll once on change.
- A shipped agent shows `✓ shipped` for 4 seconds at lower opacity, then leaves the running list. No sparkle, no toast.
- Respect the operating system's "reduce motion" setting: no spinner rotation, no bob, no roll.

### 6.7 Answering from the view

"Allow", "Deny", and "Open chat" need a way to answer a waiting session. The supported way is to open the session in the official chat (`vscode://anthropic.claude-code/open?session=<id>`) or in a terminal with `claude attach`. Allow and Deny answer permission prompts directly through the waiting `PermissionRequest` hook (5.2, spike S7), once M1 proves it. Questions (`AskUserQuestion`) have no supported path: their ribbons show only "Open chat", and the strip says what Claude asks.

### 6.8 Keyboard

When the view has focus: `j`/`k` move, `Enter` expand, `p` pin, `a` allow, `d` deny, `o` change order, `s` sessions/agents, `g` repo/flat, `/` filter, `Esc` close filter. Every action is also a VS Code command, so the user can bind other keys.

### 6.9 Mod version

The mod pane shows the same view with the mod element set. It keeps: needs-you strip, ribbons in compact density, expand, order, the badge line. It may leave out the badge card and history and open the editor tab for them instead. The mod pane never opens by itself.

## 7. Data model

Shared package `packages/model`. Plain types and pure functions. No `vscode` import, so it runs in the service, the extension, the webview, and the mod.

```ts
type AgentState = 'running' | 'near' | 'needs-you' | 'quiet' | 'shipped' | 'failed';

interface Agent {
  id: string;
  kind: 'session' | 'subagent';
  sessionId: string;            // equals id for a session
  name: string;                 // session title, or subagent type
  agentType?: string;           // e.g. "Explore"; drives the avatar
  repo: { name: string; root: string };
  place: { kind: 'worktree' | 'branch'; name: string; path: string };
  startedAt: number;            // epoch ms
  endedAt?: number;
  lastStepAt: number;
  currentStep?: string;
  question?: string;            // set while waiting
  waitingSince?: number;
  tasks?: { done: number; total: number };
  toolCalls: number;
  errors: number;
  tokens?: number;              // only when a source gives it
  model?: string;
  recentSteps: string[];        // newest last, capped at 6
  activity: number[];           // tool calls per second, last 30 s
  failReason?: string;
}
```

The state is derived, never stored: `deriveState(agent, now, settings)`. This keeps one rule per state in one place. The service sends snapshots and changes. Clients compute state and draw.

Tokens: hooks do not carry token counts. The mod can read them through the mod session usage API, which was read in documentation but not tested. Show "Cost" only when a number exists.

## 8. Extension API

The extension returns a versioned API object from `activate()`. Types live in `packages/api` and are published to npm. Every registration returns a `Disposable`.

Registries:

| Registry | Purpose | First users |
|---|---|---|
| `agentSources` | Supply agents to the model | fleet service client |
| `sessionOpeners` | Open a session somewhere | official chat, terminal, new window |
| `agentActions` | Add buttons and commands for an agent | Pin, Open chat, Stop |
| `avatars` | Map an agent type to an avatar | built-in emoji set |
| `badgeStats` | Add a stat to the badge card | streak, fastest |

Rules:

- First-party features use the same registries as outside add-ons.
- The API has a version number. Breaking changes raise the major version and get a `CHANGELOG.md` entry.
- `extensions/example-addon` registers one opener and one action. CI builds and tests it. It fails when the API breaks.

The exact TypeScript signatures are left to the builder.

## 9. Monorepo

```
extensions/
  claude-fleet/          VS Code extension
  example-addon/         proves the public API
packages/
  api/                   public types, published to npm
  model/                 Agent type, deriveState, ordering, terms
  fleet-service/         local service (section 5.1)
  claude-cli/            typed wrapper around `claude agents`, `claude plugin`
  git/                   repository, worktree, branch detection
  webview-agent-view/    the agent view UI (Vite)
claude-plugins/
  fleet/                 one plugin: reporter hooks (5.2) and mod (5.3)
.claude-plugin/
  marketplace.json       this repo is a Claude Code plugin marketplace
scripts/
  dev.mjs
sandbox/                 sample repositories for the dev host
docs/
```

Tooling (evidence in the research document, section 9):

| Topic | Choice |
|---|---|
| Package manager | pnpm workspaces |
| Extension bundler | esbuild |
| Webview bundler | Vite |
| Packaging | bundle everything, then `vsce package --no-dependencies` |
| Builds | `pnpm -r`, `--filter`, `tsc -b` project references |
| Tests | vitest (logic), `@vscode/test-cli` (extension), Playwright (a few end-to-end) |
| Versions | changesets |
| Publishing | one VSIX to the VS Code Marketplace and Open VSX |

Commands:

| Command | Effect |
|---|---|
| `pnpm dev` | Watch-build everything. Start the fleet service. Open an isolated VS Code window (own `--user-data-dir` and `--extensions-dir` under `.dev/`) with the extension loaded and `sandbox/` open. Load the reporter and the mod into Claude Code with `--plugin-dir`. |
| `pnpm dev --only <name>` | Same, for a subset. |
| `pnpm test` | vitest and extension tests. |
| `pnpm check` | lint, typecheck, build, test. The Definition of Done gate. |
| `pnpm package` | VSIX files in `dist/`. |

The fleet service, model, and view are testable without VS Code. The prototype's simulation should become a fake agent source so that `pnpm dev` can show a lively view with no real agents. (My call.)

## 9a. Documentation

Owner requirement (2026-11-26): great documentation for the VS Code extension and for the Claude plugin with its mod, on GitHub and where the user installs each one.

| Place | What |
|---|---|
| Repository `README.md` (GitHub) | What the product is, "better together, useful alone", screenshots or a short GIF of the agent view, install paths for both entry points, links to each part's docs, contributor quick start (`pnpm install`, `pnpm dev`). |
| `extensions/claude-fleet/README.md` | Shown on the Marketplace, Open VSX, and in VS Code's Extensions view. Features, the five moments, states and terms (section 6.2), keyboard keys, settings, setup chip, privacy (local only, nothing sent). |
| VS Code walkthrough (`contributes.walkthroughs`) | Shown in "Get Started" after install. Steps: open the agent view, move it to its own window, install the Claude plugin and mod, read the states. |
| `claude-plugins/fleet/README.md` | Shown on GitHub and in Claude's plugin details. What the hooks report, what the mod pane shows, plugin options, how to turn the pane off, how to remove it. |
| `CHANGELOG.md` per published part | Shown on the Marketplace "Changelog" tab. Breaking changes say what a caller must change. |
| `CONTRIBUTING.md` and `docs/` | How to add a feature through the public API, with `example-addon` as the template. Architecture overview from this document. |

Rules:

- Docs change in the same change as the behaviour they describe. A milestone is not done until its docs are updated.
- Screenshots and GIFs come from the fake agent source, so they never show real repository or session data.
- Write at a plain level: short sentences, one term per meaning, the terms from section 6.2.

## 10. Milestones

| # | Content | Done when |
|---|---|---|
| M0 | Monorepo scaffold, `pnpm dev`, `pnpm check`, CI, spikes S1 to S10 | A blank extension loads in the dev host from `pnpm dev`. Spike results are written in `docs/spikes/`. |
| M1 | Model, fleet service, reporter, fake source, "extension only" mode, setup card | Real sessions on the machine appear in the service's state, with and without the reporter. |
| M2 | Status bar and agent view in an editor tab | Moments 1 to 4 work with real agents. |
| M3 | Badge card, public API, example add-on | Moment 5 works. The add-on registers an opener in CI. |
| M4 | Fleet mod, standalone | The compact view shows inside Claude Desktop, the terminal, and the VS Code chat panel, with VS Code closed or not installed. ⧉ opens the tab when the extension exists. The mod offers the extension when VS Code is installed. |

Later designs: session launcher with worktree or branch, workspace manifest, plugin and skill manager, session review.

## 11. Spikes

Run in M0. Each result can change this design. Record each in `docs/spikes/`.

| # | Question | If no |
|---|---|---|
| S1 | Does `vscode://anthropic.claude-code/open?session=` open a session whose folder is outside the current window? | Default opener becomes terminal or new window. |
| S2 | Can a plugin ship `type: "http"` hooks? | Keep `command` hooks (the default plan). |
| S3 | Do user-level plugin hooks fire for sessions in Desktop and in the official extension? | Those sessions appear only through the mod (M4) or `claude agents`. |
| S4 | Do two dev extensions with `extensionDependencies` load together in one dev host, and how does reload behave? | Change `scripts/dev.mjs`, or test add-ons from a packaged VSIX. |
| S5 | Can a mod start `code --open-url` and so open our tab? | ⧉ in the mod shows the command name to run instead. |
| S6 | Can a mod start and reach a local service over the network? | The mod shows only its own session's agents. |
| S7 | Is there a supported way to answer a permission or question for another session (hook decision, SDK, CLI)? | Needs-you ribbons show only "Open chat". |
| S8 | Is there a supported way to stop an interactive session or one subagent from outside it? | Stop stays limited to background sessions. |
| S9 | How good is "extension only" mode on a normal day: what share of the user's sessions does it show? | Bring the install flow back to the owner (section 5.5). |
| S10 | Can one plugin hold a mod module and classic hooks together? Can mod events replace some hooks? | Two plugins, installed by one command. |

## 12. Left to the builder

- Exact TypeScript signatures of the API and the service protocol.
- The service's port file location and name.
- Webview framework inside Vite. The prototype is plain DOM. Lit or React are both fine.
- The quiet limit's default may change after real use. Keep it a setting.
- Test layout per package.

## 13. Open decisions

1. Product name. "Claude Fleet" is a working name. A neutral name is needed before publishing. The name "Claude Code" may not be the product name.
2. Whether the badge card's streak counts calendar days or working days.

## 14. Calls made in this document

These were not discussed with the owner. Check them while reading.

- The fleet service is a separate local process, started by the extension or the mod (5.1).
- `command` hooks by default, not `http` (5.2).
- A session that ends its turn counts as shipped for that turn and leaves the running list (5.2).
- Tokens show only when a real source exists (7).
- "Today" means since local midnight (6.2).
- Reduce-motion support (6.6).
- The prototype simulation becomes a fake agent source for development (9).
- Milestone order: editor tab before mod (10).
- What counts as shipped and failed, and that interrupts with no event count as nothing (5.2).
- Stop only for background sessions until spike S8 (6.4).
- The service ships in both the VSIX and the reporter plugin, with a protocol version check (5.1).
- Placeholder IDs, and no publishing before the name is final (3).
- Reporter hooks and mod ship as one Claude plugin, `fleet` (5.3).
- The mod detects VS Code with the `code` command and offers the extension (5.5).

Owner decisions from the review round (2026-11-26): local macOS and Linux first; installation starts from the VS Code extension; the panel shows what is missing to be fully operational and invites the user to install the reporter and the mod, each with one click; nothing installs silently; the mod must work without the VS Code extension.
