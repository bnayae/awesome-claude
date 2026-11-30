# Fleet plugin for Claude Code (working name)

Reports every Claude Code session on this machine to the local Fleet service. With it, Fleet shows each session live: when it needs you, what it does now, its subagents, and its task progress.

> **Status: M4, early development.** The hooks report every session, and the Fleet pane shows your agents inside Claude itself.

## Install

From a clone of this repository:

```sh
claude plugin marketplace add /path/to/claude-for-vs-code
claude plugin install fleet@fleet-local
```

The Fleet VS Code extension offers the same commands under "Fleet: Check setup". Nothing installs without your click.

After you install, sessions that already run need `/reload-plugins` or a restart. Claude Desktop needs a restart.

## The Fleet pane inside Claude

Type `/fleet` to open the pane. It never opens by itself. It works in the terminal, in Claude Desktop, and in the VS Code chat panel, with or without VS Code and the Fleet extension.

- **Needs you** at the top: who waits, where, and what Claude asks.
- **One line per agent**: state, name, what it does now, time since it started. Press a line to see where it runs, its progress, its health, and its last steps.
- **⇅** changes the order: needs you first, near done first, started first, latest activity.
- **Badge line** at the bottom: `agents | N running | N shipped | N ✕`.
- **Status line**: `✻ 3 running · ? 1`, even while the pane is closed.
- **⧉** opens the full agent view in a VS Code editor tab, when VS Code and the Fleet extension are installed. When VS Code is installed without the extension, the pane shows how to get it. Nothing installs without your press.

The plugin starts the local Fleet service itself when none runs, so the pane works with VS Code closed. It reads `~/.claude-fleet/service.json` and asks the service for its state every 2 seconds once you have opened the pane in a session (every 10 seconds before that). If the service cannot start, the pane says why, for example when `node` is not on the PATH Claude Code sees. It answers no permission prompts.

### Turn the pane off

Set the plugin option **Agent pane** to off (in `/config`, or `pluginConfigs.fleet.pane: false` in your settings). The hooks keep reporting; the pane and `/fleet` go away.

## What the hooks report

Each hook sends its event to the Fleet service on `127.0.0.1` and exits at once. Hooks never print anything and never block your session. If the service is not running, they do nothing.

| Events | What Fleet shows |
|---|---|
| `SessionStart`, `UserPromptSubmit`, `Stop`, `StopFailure`, `SessionEnd` | Sessions that run, end their turn, or fail |
| `PreToolUse`, `PostToolUseFailure` | The current step, tool calls, errors |
| `PermissionRequest`, `PermissionDenied`, `Notification` | "Needs you" and the question Claude asks |
| `SubagentStart`, `SubagentStop` | Subagents under their session |
| `TaskCreated`, `TaskCompleted` | Task progress |

One exception to "exits at once": the `PermissionRequest` hook waits up to 120 seconds for Allow or Deny from an open Fleet view. Your own permission dialog stays open and works while it waits; whichever answers first applies. With no Fleet view open, it exits at once. Change the limit with the `FLEET_PERMISSION_WAIT_MS` environment variable.

## Privacy

Everything stays on your machine. The service listens on `127.0.0.1` only and needs a token that is stored in `~/.claude-fleet/service.json` with owner-only permissions.

## Remove

```sh
claude plugin uninstall fleet@fleet-local
```

## Not made by Anthropic

Fleet uses only documented Claude Code interfaces.
