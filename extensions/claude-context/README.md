# Context (working name)

See every plugin, skill, subagent and MCP server Claude Code can use. Find them with one search, and switch them on or off where you choose.

> **Status: early development (M5).** Not made by Anthropic. It uses only documented Claude Code commands and settings files.

Reads local files; runs `claude plugin` commands; nothing leaves the machine.

## What you get

- **One search line.** It really filters: what does not match is gone. Typed filters work next to the chips: `type:skill`, `is:active`, `plugin:<name>`, `marketplace:<name>`, `scope:project`, `is:fav`.
- **Chips with counts**: kind (All, Plugins, Skills, MCP, Agents), state (Active, Inactive, Not installed), plugin, marketplace and scope. Counts follow the other active filters.
- **Seven sort orders**: Best match, A-Z, Popularity, Most used, Context cost, Least used, Recently added or updated. Each row shows the number its order uses.
- **Favorites shelf.** Star a unit. The shelf folds to one line, and Context remembers it.
- **Expanded row**: description, where it is on in every scope, its parts, and their cost.

Empty search sorts A-Z and hides "Not installed". With search text, it sorts by best match.

## Scopes and the toggle

Each switchable unit shows three segments:

| Segment | Scope | File |
|---|---|---|
| **U** | User, everywhere | `~/.claude/settings.json` |
| **P** | Project, this repository, shared | `<repo>/.claude/settings.json` |
| **L** | Local, this repository, only you | `<repo>/.claude/settings.local.json` |

A segment is blue when on, red when off, grey when not set. A click flips that one scope at once. A toast names the scope and the repository, and has **Undo**. Claude Code's precedence decides the effective state: local over project over user.

"This repository" is the folder of the active editor, or the one you pick in the header. With no folder open, only U works.

## Add, Move, Clear

- **+ Add** (not installed): pick a scope. A confirm shows the exact `claude plugin install <id> --scope ...` command.
- **Move** (plugins): installs at the new scope, then uninstalls at the old one, in one confirmed step.
- **Clear from other places** (plugins): lists every scope and repository where the plugin is installed or enabled. Tick what to remove. One confirm, then one command per place, run in that repository.

Nothing installs, uninstalls or moves without a confirm that shows the command. A failed command shows its message and leaves the list as it was.

## Read-only items, and why

| Item | Why |
|---|---|
| MCP servers | Their on/off lives in `~/.claude.json`, which has no documented writer. The state is shown, not changed. |
| Skills, hooks and subagents of a plugin | Claude Code switches them only with their plugin. The row says so and offers the plugin. |
| Managed and synced plugins | Set by your organization or by sync. The segments show, with the reason. |
| A scope that holds `name-only` or `user-invocable-only` for a skill | Context writes only `on` or `off`, and never overwrites these values. |

Hooks are listed inside their plugin and never switched.

## Cost and usage

- **Cost** comes only from `claude plugin details`. If its text cannot be parsed, the row says "details unavailable". Your own skills and own MCP servers show "-". Context makes no estimates.
- **Usage** (Most used, Least used) counts calls in the last 30 days. If Fleet runs, Context reads `GET /usage` from it. It never starts Fleet. Without Fleet, you can run a one-time, opt-in import of your session files. It shows as "partial" with its date. Only counts are kept.

## Safety

- Settings writes keep every unknown key, refuse a file that does not parse, and use a temp file that is exclusive, then an atomic rename.
- Project and local writes refuse a symlink that leaves the repository.
- The host trusts only places it computed itself, never a path from the webview.

## Known limits

- MCP on/off is read-only (spike S11 was not run).
- Plugin subagents switch only with their plugin (spike S12 was not run).
- Not-installed plugins are listed at plugin level only, matched on name and description.
- Cost shows only for installed plugins.
- MCP server names that Claude Code rewrites in tool names (for example dots) may not match usage counts.

## Commands

| Command | What it does |
|---|---|
| `Context: Open catalog` | Opens the catalog in an editor tab. A second call shows the same tab. |
| `Context: Refresh` | Reads everything again, including the list of available plugins. |

## Where the data comes from

- `claude plugin list --json`, `claude plugin list --available --json` and `claude plugin details <id>`. `claude mcp list` is never run, because it health-checks remote servers.
- Your settings files, your own skills and agents, and your MCP configuration.
- Repositories: your workspace folders, folders you add by hand, and repositories a running Fleet service knows.
- Plugin details are cached per `id@version`. A failed read is kept for the session; Refresh tries again. The available list is cached for 24 hours.
