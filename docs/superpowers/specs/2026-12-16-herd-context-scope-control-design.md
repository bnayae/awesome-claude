# Herd context view: search fix and clear scope control

Approved by the owner on 2026-12-16 ("approve the context design", option A).
Commit this on its own branch from `main` after feat/herd-local-task-page is finished.

## Why
The owner typed `grill type:skill is:active` and saw many unrelated plugin rows. The U / P / L buttons give no clear feedback, no clear tooltip, and no obvious way to turn something off in this repository only. The owner wants to see at a glance whether an item is on or off at user, project and local level, and which one wins.

## Findings (read-only investigation, not yet reproduced)
- The filter model is right (`packages/context-model/src/list.ts` `listView`; chip counts "Skills 4", "Active 4" were correct).
- Unit ids leave out the marketplace (`packages/context-model/src/unit.ts:184`, `${kind}:${name}/${part}`). `mattpocock-skills` is installed from two marketplaces, so ids collide. Lit `repeat()` keyed by id (`packages/webview-context/src/app.ts:299`) then leaves stale rows. The same ids key favourites, `busy`, `expanded` and the panel lookup (`extensions/herd/src/context/panel.ts:267`).
- U / P / L: colour only (blue on, red off, dim not set), a `title` tooltip, a toast with Undo after the write. Clicking a scope that is not set already writes the opposite of the effective state, so "off in local" exists but is not discoverable.

## Goals
1. Search and chips show exactly the rows the query selects.
2. Each scope shows on / off / not set without relying on colour.
3. Each row says the result and which scope decides it.
4. A click says what it will do before doing it, and shows the result after.
5. Turning an item off (or on) in one scope only is obvious, and a scope can be cleared.

## Non-goals
- MCP servers stay read-only (buttons explain why).
- Skills and agents inside a plugin still follow their plugin.

## Design (option A, approved)
- **Ids:** include the marketplace: `skill:mattpocock-skills@mattpocock/grilling`; plugins `plugin:<name>@<marketplace>`. Saved favourites with old ids move to the new id when exactly one unit matches; else they are dropped.
- **Buttons:** U / P / L stay. Each shows `✓` on, `✕` off, `–` not set, plus the colour.
- **Status line on each row:** `On · from User · off in Local` or `Off · from Local`. For plugins it uses Claude Code's reported state; if that disagrees with the settings files, the line says so.
- **Click opens a menu:** `Turn on in <Scope>`, `Turn off in <Scope>`, `Clear <Scope> (use <next scope or default>)`. An action that cannot run is shown greyed with the reason (for example an agent cannot be turned on from not set).
- **Clear** removes the entry from that scope's settings file (new action; the CLI has no clear).
- **Tooltips:** User = every repository, `~/.claude/settings.json`; Project = this repository, shared with the team, `.claude/settings.json`; Local = this repository, only you, `.claude/settings.local.json`; plus the current value and whether this scope decides.
- **Feedback:** the clicked button shows "saving…" at once; after the reload it shows the new state; the toast with Undo stays; on failure the button goes back and an error shows.
- **Legend:** `✓ on · ✕ off · – not set` in the header.

## Approaches considered
- A (chosen): keep U / P / L, make them explicit, add a status line and a menu.
- B: one dropdown per row plus a scope table in the details. Less space, but the scopes are not visible at a glance.

## Tests
- Same plugin from two marketplaces: distinct ids, no stale rows after filter changes (webview test re-rendering an existing list).
- Favourites migration.
- Each button state glyph and tooltip; status line for each combination (user on + local off, local on only, both on, none set).
- Menu actions write the right file; Clear removes the key; greyed actions carry a reason; failure reverts.

## Left to the builder
Menu component details, the exact status-line wording for CLI disagreement, where the legend sits.
