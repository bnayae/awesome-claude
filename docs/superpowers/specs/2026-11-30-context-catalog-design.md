# Context Catalog: Design

Date: 2026-11-30. Status: draft for owner approval (owner answers of 2026-11-30 folded in). Working name "Context catalog"; placeholder ids as for Fleet (design 2026-11-26, section 3).

> **Replaced in part (2026-12-21).** The scope controls in this document (the U / P / L toggle that writes at once with a toast, `claude plugin enable` / `disable`, Move to scope, Clear from other places) are replaced by [the Context tab design of 2026-12-21](2026-12-21-context-clarity-and-undo-design.md): a dropdown per scope with On, Off and Not set, direct writes to the settings files, row Undo and skill blocks. Move and Clear are removed. The rest of this document still holds.

Look reference: [docs/design/context-catalog-mockup.html](../../design/context-catalog-mockup.html) (direction "B1", chosen by the owner). Where this document and the mockup differ, this document wins.

## 1. Intent

Find, and opt in or out of, every unit that can enter Claude's context: plugins, skills, MCP servers, and subagents. A whole group goes in or out with its plugin; single units go in or out on their own where Claude Code allows it.

The owner's pain (2026-11-30): in `/plugins`, the search box does not filter (typing "jibrish" still lists every installed plugin), and nothing hides what is irrelevant. On the owner's machine `claude plugin list --available --json` returns 4,041 available plugins and 72 installed ones (40 disabled at user level, 22 enabled, 5 synced, 3 managed, 2 project). The owner wants to search installed and not-installed units, keep favorites, switch units on and off quickly, and control where a plugin is installed and clear it from other places.

Audience: the same as Fleet: architects and developers who use Claude Code daily and know VS Code.

## 2. Goals, non-goals, anti-goals

Goals:

- One search over plugins (installed and available), skills, MCP servers, and subagents, that really filters.
- Filters as chips, favorites first, seven sort orders (section 6).
- Quick on/off per unit where Claude Code supports it, with the scope always visible.
- Scope control: see every place a plugin or skill is installed or enabled (user; project and local per repository), move it, and clear it from the others.
- Show what each unit costs in context, and how much the owner uses it.

Non-goals:

- Agent management (that is Fleet's agent view; this is a separate product).
- Writing or editing skills, plugins, or MCP server definitions.
- Publishing to marketplaces.
- Hooks on/off: Claude Code has no per-hook switch (section 4). Hooks are listed inside their plugin, read-only.

Anti-goals (a failure even if it works):

- A search that shows non-matching items, or a list where the owner cannot tell why an item is shown.
- A switch that pretends to turn off something Claude Code cannot turn off on its own.
- Any write to a settings file, or any install, without a click that shows the exact scope and destination first (research principle 12). The scope toggle meets this: each segment names its scope, and the toast names scope and repository with Undo. Install, uninstall, Move and Clear show a confirm with the exact command.
- A hard dependency on Fleet: the catalog must be useful with Fleet absent.

## 3. Constraints

- Only documented Claude Code interfaces, except where section 5 marks a documented location without a documented writer; those are called out and gated.
- TypeScript strict, no `any`, no untyped casts; parse outside data with guards.
- Local only: nothing leaves the machine.
- macOS and Linux first; nothing that blocks Windows later (spec 2026-11-26, section 3).
- Placeholder ids until the product name is final; no publishing.

## 4. Units and what can be switched

From the Claude Code documentation (checked 2026-11-30):

| Unit | On/off on its own | Mechanism | Scopes |
|---|---|---|---|
| Plugin (group) | Yes | `claude plugin enable/disable <id> --scope user\|project\|local`; state is `enabledPlugins` in the matching settings file | user, project, local |
| Plugin install | Yes | `claude plugin install <id> --scope …`, `claude plugin uninstall <id> --scope …` | user, project, local |
| Own skill (`~/.claude/skills`, `.claude/skills`) | Yes | `skillOverrides: { "<skill>": "on" \| "off" }` in user, project, or local settings. The values `name-only` and `user-invocable-only` also exist; the toggle never overwrites them and shows that segment read-only | user, project, local |
| Skill inside a plugin | **No** | Only by turning the plugin off ("Plugin skills are not affected by `skillOverrides`") | — |
| MCP server (own or from a plugin) | Yes, per project | The `/mcp` toggle; stored as `disabledMcpServers` in `~/.claude.json` per project | project |
| Subagent | Yes | `permissions.deny: ["Agent(<name>)"]` in a settings file; for a plugin's subagent this is **not documented** | user, project, local |
| Hook | **No** | Only `disableAllHooks`, or the whole plugin | — |

The row shows a dimmed plain switch with the text "turned off only with its plugin: <plugin>" for units that cannot be switched alone. Pressing it offers to switch the plugin.

## 5. Data sources

| Data | Source | Notes |
|---|---|---|
| Installed plugins, versions, dates, plugin MCP servers | `claude plugin list --json` (documented) | Run with the repository as the working directory. One row per install, so an id can repeat across scopes (seen 2026-11-30); the catalog merges them into one unit. |
| Per-scope on/off for plugins, own skills, own subagents | `enabledPlugins`, `skillOverrides`, `permissions.deny` read from `~/.claude/settings.json`, `<repo>/.claude/settings.json`, `<repo>/.claude/settings.local.json` (documented keys and files) | Source of the U/P/L segments. The effective plugin state shown is Claude Code's own `enabled` from `plugin list` in that repository; spike S15 checks it agrees with local over project over user per entry. |
| Available plugins, description, marketplace, install count | `claude plugin list --available --json` (documented) | `installCount` is present for 276 of 4,041 on the owner's machine. |
| Marketplaces | `claude plugin marketplace list --json` (documented) | |
| A plugin's components and token cost (installed plugins only) | `claude plugin details <id>` (documented command, **text output only**) | Parsed from text; cached per plugin version. A parse failure shows "details unavailable", never wrong numbers. |
| Own skills | Folders `~/.claude/skills/*/SKILL.md`, `<repo>/.claude/skills/*/SKILL.md` (documented locations) | Name and description from the frontmatter. |
| Skill state | `skillOverrides` in user, project, local settings (documented) | |
| MCP servers | Own: `mcpServers` in `~/.claude.json` (user), `projects[<repo>].mcpServers` there (local), `<repo>/.mcp.json` (project), all documented locations. Plugin: `mcpServers` on `plugin list` rows and `claude plugin details` | Not `claude mcp list`: it runs a live health check against every server (network) and takes seconds. |
| MCP on/off | `projects[<repo>].disabledMcpServers` in `~/.claude.json` (seen 2026-11-30; plugin servers are named `plugin:<plugin>:<server>`, claude.ai connectors `claude.ai <Name>`; **no documented writer**) | Writing Claude Code's own state file while sessions run is a risk. M5 reads it to show state; the switch is gated behind a spike (section 10, S11). |
| Usage | Fleet service, new read-only route (section 7) | Optional. |
| Repositories (for the header picker and "clear from other places") | Repositories of live and past Fleet sessions (existing `/snapshot` and `history.json` data, no new route) when Fleet is present; plus this window's workspace folders; plus repositories the owner adds by hand | Kept in `globalState`. |
| Favorites, saved UI choices | Extension `globalState` (per machine) | Catalog's own data; nothing in Claude Code. |

## 6. The experience (approved direction: B1)

A VS Code editor tab, "Context". Layout, top to bottom (see the mockup):

1. **Search line.** Free text, and typed filters that stay in sync with the chips (`type:skill`, `is:active`, `plugin:caveman`, `marketplace:claude-plugins-official`, `scope:project`, `is:fav`). The search really filters: a unit that does not match is gone.
2. **Sort button** `⇅ <order>` at the right of the search line (section 6.2).
3. **Chips, as filters**, each with a live count of matches:
   - kind: All, Plugins, Skills, MCP, Agents;
   - state: Active, Inactive, Not installed;
   - plugin ▾ and marketplace ▾ (type-ahead pickers), scope ▾.
   Chips combine: kinds are OR, states are OR, groups are AND. Counts reflect the other active filters, so the owner sees where matches are before clicking.
4. **Favorites shelf** (`▾ ★ Favorites`): the favorites that match, as small cards with kind, the sort metric, and their switch. **Collapsible**: a click on the header folds it to one line with the count; the choice is remembered.
5. **Everything else:** one line per unit: star, kind tag, name, "in <plugin>" or "your skill" or marketplace, the sort metric (amber), always-on cost, and the scope toggle (section 6.3) or "+ Add".
6. Click a line to expand: description, where it is installed or enabled in every scope and repository known, components (for a plugin), per-component cost, usage, and actions (section 6.3).

### 6.0 What search covers

- Installed plugins: the plugin and every part (skills, subagents, MCP servers, hooks), from `claude plugin details`.
- Not-installed plugins: the plugin only, matched on name and description. Their parts are not shown and not searched, since no documented source lists them before install (owner answer, 2026-11-30). The expanded line says "Parts are listed after install."
- Own skills, MCP servers, and subagents: always.

### 6.1 Defaults

- Empty search: sort A–Z, chips All + Active + Inactive (installed only); Not installed is off until chosen or until the search has text with no installed match.
- With search text: sort Best match.
- Favorites shelf open.

### 6.2 Sorting (owner-approved, 2026-11-30)

| Order | Rule | Data |
|---|---|---|
| Best match | Closeness to the search text: name over description; favorites and active win ties | always |
| A–Z | Name | always |
| Popularity | Marketplace install count, highest first; units without a count last, shown "—"; a skill in a plugin uses its plugin's count | `installCount` |
| Most used | The owner's calls in the last 30 days, **counted everywhere** (all repositories, terminal, Desktop, VS Code chat); a plugin adds up its parts | Fleet usage (section 7) |
| Context cost | Always-on tokens, heaviest first | `claude plugin details` |
| Least used | Active units with no calls in 30 days, heaviest first | usage + cost |
| Recently added or updated | Install or update date, newest first | `claude plugin list` |

Each row shows the number the current order uses (amber), so the order is explainable. The favorites shelf follows the same order. Without Fleet, "Most used" and "Least used" are marked "partial" and use the one-time import (section 7).

### 6.3 Actions

- **Scope toggle** (owner decision, 2026-11-30). In place of one on/off switch, each switchable unit shows three small segments: **U** user (everywhere), **P** project (this repository, everyone, committed), **L** local (this repository, just me). Each segment shows the setting at that scope: on (blue), off (red), not set (grey). A click flips that one scope **at once**, with no confirm; a toast says what changed and where ("Turned off in local · <repo> · Undo"). The effective state follows Claude Code's precedence (local over project over user) and shows as the row's on/off look; a tooltip says which scope decides it. Units with fewer scopes show only those (an MCP server: P only). Units that cannot be switched alone keep the dimmed plain switch (section 4). Managed and synced plugins show their segments read-only, with the reason.
- "This repository" is the folder of the active editor, or the one picked in the header's repository picker (section 5). With no folder open, only U is active.
- **+ Add** (not installed): pick the scope (user, this repository for everyone, this repository just for me) in a small confirm that shows the exact command (`claude plugin install <id> --scope …`) and the settings file it changes.
- **Move to scope** (plugins only in M5): install at the new scope, then uninstall at the old one, in one confirmed step.
- **Clear from other places** (plugins only in M5): list every scope and repository where the plugin is installed or enabled; checkboxes; one confirm; runs the `uninstall --scope` (or `disable`) commands per repository with that repository as the working directory.
- **Favorite** (star): per machine.
- Every write shows its result; a failure shows the command's message and leaves the list as it was.

## 7. Usage counting (with Fleet)

- The Fleet service already receives every `PreToolUse` hook. It adds a usage counter: `Skill` → `input.skill`; `Agent` → `input.subagent_type`; `mcp__<server>__<tool>` → MCP server `<server>`. Counts per unit per day, kept 30+ days in `$FLEET_HOME/usage.json` (versioned, same rules as `stats.json`).
- New read-only route `GET /usage` (token) on the Fleet service. The catalog finds the service through `service.json` (and its challenge proof), reads `/usage`, and never writes.
- Without Fleet: a **one-time, opt-in** import that reads the owner's session files under `~/.claude/projects` (an undocumented format) for the same tool names. Shown as "partial, imported <date>".
- The Fleet reporter keeps its rule of never blocking a session; counting happens in the service, not the hook.

## 8. Approaches considered

| | Shape | Trade-off |
|---|---|---|
| **1 · Own extension, Fleet optional (picked by the owner)** | `extensions/claude-context`, own tab and data layer, shares only monorepo packages; usage from Fleet when present, else a one-time import | Clean separation, one optional link |
| 2 · A module inside Fleet | Second tab in the Fleet extension, using the service directly | Least work, but not isolated |
| 3 · Own extension, fully independent | Like 1 plus its own counting hook plugin | Most isolated, duplicates Fleet's reporter |

## 9. Structure

- `extensions/claude-context`: the extension (placeholder id `fleet-placeholder.claude-context`), its webview (Lit, like Fleet's), commands "Context: Open catalog", "Context: Refresh".
- `packages/context-model`: pure types and functions: the unified unit list, search scoring, chip filters with counts, sort orders, the typed-filter parser. Tested with vitest.
- `packages/claude-cli`: grows runners for `plugin details` (text parser), `mcp list`/`mcp get` (text parsers), install/uninstall/enable/disable with `--scope` and a working directory.
- `packages/fleet-service`: usage counter and `GET /usage` (section 7).
- No dependency from the catalog on `extensions/claude-fleet`.

## 10. Spikes and open checks

| # | Question | If no |
|---|---|---|
| S11 | Can the catalog switch an MCP server per project safely: is writing `disabledMcpServers` in `~/.claude.json` while sessions run reliable, or is there a supported writer? | MCP rows show state, and the switch opens Claude Code's `/mcp` instead |
| S12 | Does `permissions.deny: ["Agent(<name>)"]` work for a plugin's subagent (name form `plugin:agent`?) | Plugin subagents are "only with its plugin" |
| S13 | How stable is the `claude plugin details` text across Claude Code updates (try two versions)? | Cost columns hide when parsing fails; ask Anthropic for `--json` |
| S14 | How long does `claude plugin list --available --json` take, and how often must it refresh? **Answered 2026-11-30:** 2.2 s, 2.4 MB, 4,041 plugins. | Cache with a "refreshed <time>" note and a Refresh command |
| S15 | Do `enabledPlugins` and `skillOverrides` merge per entry across user, project and local (so local `false` turns off one plugin that user sets `true`, and leaves the others)? | The toggle offers only scopes whose write changes the effective state; the row explains why |

## 11. Calls made in this document (not discussed with the owner)

- The catalog is a VS Code editor tab, not a sidebar view, like Fleet's agent view.
- Favorites and UI choices are per machine (`globalState`), not synced.
- Kinds OR, states OR, groups AND, for combining chips.
- Defaults in 6.1, including "Not installed" off until asked for.
- Usage kept 30+ days; "Least used" means no calls in 30 days.
- Hooks are listed but never switchable (no supported way).
- Subagents and MCP switches wait for spikes S11 and S12.
- Managed and synced plugins are shown, read-only, with the reason.
- The repository list comes from Fleet sessions (live and past), open folders, and repositories added by hand; no new Fleet route for it.
- Cost of own skills and own MCP servers shows "—": no estimates, so no wrong numbers.
- Move and Clear cover plugins only in M5; own skills later.
- The scope toggle's look (three segments, colors) and "not set" shown as grey; clearing a scope back to "not set" happens through "Clear from other places", not the toggle.

## 12. Left to the builder

- Exact typed-filter grammar beyond the keys in 6, and the scoring formula for Best match.
- Caching and refresh intervals within S14's findings.
- Webview layout details beyond the mockup.
