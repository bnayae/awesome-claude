# Context (working name)

See every plugin, skill, subagent and MCP server Claude Code can use, and which ones are on.

> **Status: early development (M5).** Read-only for now: the catalog shows state and never changes a settings file.

## Commands

| Command | What it does |
|---|---|
| `Context: Open catalog` | Opens the catalog in an editor tab. A second call shows the same tab. |
| `Context: Refresh` | Reads everything again, including the list of available plugins. |

## Where the data comes from

- `claude plugin list --json`, `claude plugin list --available --json` and `claude plugin details <id>`. Nothing leaves your machine, and `claude mcp list` is never run.
- Your settings files (`~/.claude/settings.json`, `<repo>/.claude/settings.json`, `<repo>/.claude/settings.local.json`), your own skills and agents, and your MCP configuration.
- Repositories: your workspace folders, folders you add by hand, and repositories a running Fleet service knows. The catalog never starts Fleet.
- Plugin details are cached per `id@version`. The available list is cached for 24 hours.
