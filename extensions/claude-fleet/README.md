# Fleet (working name)

See every running Claude Code agent across your repositories and worktrees, and know at once when one needs you.

> **Status: early development (M1).** The agent view arrives in M2. Today the extension starts the Fleet service and offers two commands.

## Commands

| Command | What it does |
|---|---|
| Fleet: Show service state | Lists the agents Fleet sees now, with state, repository, and branch or worktree, in the "Fleet" output channel. |
| Fleet: Check setup | Shows the three parts (this extension, the reporter plugin, the Fleet mod) and whether each is ready. Pick a part that is not ready to install it. Nothing installs without your click. |

## Without the Claude plugin

The extension works alone. It reads `claude agents --json --all`, so it sees your running sessions and whether they are busy. With the Fleet plugin for Claude Code, it also sees each session's current step, its subagents, its task progress, and when it needs you.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `fleet.marketplaceSource` | `bnayae/claude-for-vs-code` | Where "Fleet: Check setup" adds the plugin marketplace from: GitHub `owner/repo`, a git URL, or a local folder. |

## Privacy

Fleet runs on your machine only. It sends nothing to any server. The Fleet service listens on `127.0.0.1` only and needs a token stored in `~/.claude-fleet/service.json`, readable only by you.

## Not made by Anthropic

Fleet works beside the official Claude Code extension. It does not replace its chat.
