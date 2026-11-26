# Fleet plugin for Claude Code (working name)

Reports every Claude Code session on this machine to the local Fleet service. With it, Fleet shows each session live: when it needs you, what it does now, its subagents, and its task progress.

> **Status: M1, early development.** The hooks work. The mod pane (Fleet inside Claude itself) comes in M4.

## Install

From a clone of this repository:

```sh
claude plugin marketplace add /path/to/claude-for-vs-code
claude plugin install fleet@fleet-local
```

The Fleet VS Code extension offers the same commands under "Fleet: Check setup". Nothing installs without your click.

After you install, sessions that already run need `/reload-plugins` or a restart. Claude Desktop needs a restart.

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
