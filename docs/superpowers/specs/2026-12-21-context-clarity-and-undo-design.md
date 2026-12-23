# Context tab: scope dropdowns, visible state, row Undo, skill block

Date: 2026-12-21. Status: revision 2, approved by the owner on 2026-12-21 with approach A for plugin writes. Revision 1 was approved earlier the same day. The owner then changed the direction of the scope controls. Everything here is built and on `main`. It replaces the scope-control design of 2026-12-16, which was never merged.

## Intent

The Context tab changes real settings, also at user level. The owner must see what a control does before the click, see the result after the click, and be able to put a row back. Each scope (User, Project, Local) has three possible values: on, off, not set. The owner wants to pick any of them directly, in the collapsed row and in the expanded row, and wants every button to say what it does.

## Goals

1. Each scope of a row has a dropdown with three items: On, Off, Not set.
2. Every item has an info icon. Its tooltip says what the item does. For an item that cannot be picked, it also says why.
3. An item that cannot be picked is shown disabled, not hidden.
4. The expanded row shows the same three controls with full names: User, Project, Local.
5. Every button in the Context tab has a tooltip that says what it does.
6. "Move" and "Clear from other places" are removed.
7. A scope shows on, off or not set with an icon and a colour. Built.
8. A change gives feedback on the row: saving, then the new state or an error. Built.
9. Each changed row has an Undo on the same line. It restores the whole row, after a confirm.
10. One skill of a plugin can be blocked per scope.
11. Every row has a unique id. Built.

## Non-goals

- Removing a plugin skill from Claude's context. Claude Code 2.1.351 has no supported way (see Evidence).
- Uninstalling a plugin from the Context tab. "Not set" removes the on/off entry. It does not uninstall.
- Undo for "+ Add". It keeps its confirm dialog.
- The 2.2 MB extension global state that VS Code warns about. It is a separate task.

## Anti-goals

- A control that changes user settings without a way back in the same panel session.
- A label that says "off" for a skill that is only blocked and still costs context.
- An item that is greyed out with no reason given.
- A tooltip that promises an effect the write does not have.

## Owner decisions (2026-12-21)

- A click on a scope opens a dropdown. It does not cycle through the values.
- The three values are on, off and not set. Project and Local write `.claude/settings.json` and `.claude/settings.local.json` in the repository. User writes the user settings file.
- An unsupported change is a disabled item with an info icon that explains why.
- The info icon is part of every item and explains what the item does.
- The expanded row shows the same U, P, L controls with full names, in place of the Move and Clear buttons.
- All buttons, collapsed or expanded, have a tooltip.
- Move and Clear: remove both.
- Undo is an icon on the row after the scope controls, with a gap. It asks for approval and says it undoes the whole row.
- The success toast and the toast's Undo button are removed. Built.
- Herd writes the `enabledPlugins` entry itself for On, Off and Not set (approach A).
- From the playground: the current value in the menu has a small "current" tag, not a check mark. The tooltip opens only on the ⓘ. The Undo control is a drawn curved arrow with the text "Undo row", shown as a quiet link that turns amber on hover. It sits 22px after the scope buttons.
- On and Off show their icon next to the scope name. "Not set" shows no icon: `U ✓`, `P ✕`, `L`, and in the expanded row `User ✓`, `Project ✕`, `Local`.

## Evidence (Claude Code 2.1.351)

Tests from 2026-12-17 to 2026-12-21. The tests on 2026-12-21 used a scratch config folder (`CLAUDE_CONFIG_DIR`) and scratch repositories. The real `~/.claude/settings.json` did not change.

- `claude plugin enable|disable <id> --scope <scope>` writes `enabledPlugins[<id>] = true|false` in that scope's file.
- A direct write of the same key gives a file that is byte for byte the same as the CLI's file, for on and for off. `claude plugin list --json` reports the same state after it.
- The CLI refuses a change in two cases when the scope has no entry:
  - A less specific scope decides and the state already matches: "already enabled at project scope".
  - A more specific scope has an entry: "is installed at local scope, not project". Then the CLI accepts neither enable nor disable for that scope.
- So the CLI cannot always restore a removed entry. Example: User on, Project on, Local off. Remove the Project entry. Both `enable` and `disable --scope project` are now refused.
- An installed plugin with no entry in any scope is off. Removing the entry of a scope that holds the install row keeps the plugin installed. A later enable works.
- `claude plugin uninstall` removes the install row and the entry. Nothing in this design calls it.
- A user entry also switches a plugin whose only install row is a project row of another repository. So a User write is valid for every installed plugin.
- Real `load()`, real `toggle()`, real `load()`, fed through `CatalogView`: the clicked segment changes each time. The stale row from the first report is not reproduced.
- Owner report: the old toast did appear after a click, in the window corner, and was not noticed.
- `skillOverrides` does not affect plugin skills. A project rule `permissions.deny: ["Skill(mattpocock-skills:wizard)"]` blocks the call with "Skill execution blocked by permission rules". The skill stays in the skill list. Checked with Claude Code 2.1.351 at User, Project and Local scope. The User check used one temporary rule in the real user settings, with the owner's approval, and the file was restored.

## Approaches

### How On and Off are written for a plugin

- A. Herd writes the `enabledPlugins` entry itself for On, Off and Not set. Picked by the owner. Every item works in every scope. Undo restores a row exactly. The file is the same as the CLI's file. Cost: Herd no longer runs `claude plugin enable|disable`, which was a deliberate choice until now. Herd already removes the entry itself today.
- B. Herd keeps the CLI for On and Off. Rejected by the owner. Then On and Off are disabled, with the reason, in the two cases the CLI refuses. Undo cannot restore some rows and must say so. Cost: many greyed items, and an Undo that can fail.
- C. CLI first, direct write when the CLI refuses. Rejected: two write paths for one result, and Herd would have to read the CLI's error text.

### Control shape

- A. A dropdown per scope with On, Off, Not set. Picked by the owner.
- B. A click cycles the three values. Rejected by the owner.

### One skill of a plugin

- A. A block control that writes a `Skill(<plugin>:<skill>)` deny rule. Picked. It is the only mechanism that works.
- B. Document that it is not possible. Rejected: the owner asked for the control if one exists.

### Row Undo

- A. The host records a row's scope values before its first change and restores them on Undo. Picked.
- B. Snapshot whole settings files when the panel opens. Rejected: Undo would also revert edits made outside the panel.

## Design

### 1. Scope control

The collapsed row shows one button per scope: `U ✓ ▾`, `P ✕ ▾`, `L ▾`. On and Off keep the icon and colour built already. "Not set" shows the letter alone, with no icon. The "–" built earlier goes away. The button's tooltip names the scope, its value and its reach: "Project: off. For this repository, everyone. Click to change."

A click opens a small menu under the button. A click on the button never writes. Only one menu is open at a time. It closes on a pick, on Escape and on a click outside. It can be opened and used with the keyboard.

The menu has three items, always in this order, always all shown:

```text
✓ On        ⓘ
✕ Off       ⓘ
  Not set   ⓘ
```

- The current value carries a small "current" tag and cannot be picked again. Its tooltip says it is the current value.
- A pick sends the scope and the target value to the host. The row shows "saving…" until the reloaded data arrives (built).
- An item that cannot be picked is greyed and does nothing on click. Its info icon still works.

### 2. Info icon and tooltips

Each item has an info icon (ⓘ) at its right edge. The tooltip shows when the pointer or the keyboard focus is on the ⓘ itself, not on the rest of the item. It has two parts:

1. What the item does: the effect, who it reaches, and the file. Example for Off on Project: "Turns hookify off for this repository, for everyone who uses it. Writes `.claude/settings.json`."
2. Only for a disabled item, why: "Not available: choose a repository first."

Tooltip texts for "Not set": "Removes the entry from `<file>`. The other scopes then decide. With no entry in any scope a plugin is off."

When a more specific scope has a value, the tooltip adds one sentence: "Local is set to off and wins in this repository." Local wins over Project, and Project wins over User.

Disabled cases and their reasons:

| Case | Items disabled | Reason text |
| --- | --- | --- |
| No repository chosen | all, on Project and Local | Choose a repository first. |
| Settings file does not parse or is not writable | all, on that scope | The file and the error. |
| Managed or synced plugin | all | The existing read-only reason. |
| MCP server, own or part of a plugin | all | The existing reason: switch it in Claude Code with /mcp. It is read-only today too, so nothing is lost. |
| Plugin is not installed | all | Not installed. Use "+ Add". |
| A value Herd does not change (locked) | all, on that scope | The file holds a value Herd does not change. |
| Own agent | On | Claude Code has no setting that forces an agent on. "Not set" removes the block. |
| Skill of a plugin | On | A plugin skill turns on with its plugin. Here it can only be blocked. |
| Row is saving | all | Saving. |

Every row that shows scope segments today gets the menu, also a row where every item is disabled. An agent or MCP server of a plugin shows "only with its plugin" today, with no segments. It stays that way.

The host already knows a settings file that does not parse (`readScopeSettings` gives the error) and has a check for a file that is not writable. It runs both when it builds the data message and sends the result per scope.

One pure function decides, per unit and scope, the state of the three items and the reason. The webview uses it to draw the menu. The host uses it to refuse a message that should not have been sent. If the host still refuses or a write fails, the row shows the error note (built).

### 3. Expanded row

Replaced on 2026-12-23 by 2026-12-23-context-scope-line-and-web-link-design.md: the three controls are on one line and the file path is in the tooltip.

The scopes table and the Move and Clear buttons go away. In their place the expanded row shows three lines:

```text
User ✓     ▾    ~/.claude/settings.json
Project ✕  ▾    .claude/settings.json
Local      ▾    .claude/settings.local.json
```

Each line is the same control with the full scope name and the icon. "Not set" shows the name alone. The tooltip gives the value in words. It opens the same menu, with the same items, tooltips and disabled rules.

### 4. Every button has a tooltip

Every button the Context tab draws has a tooltip that says what it does: sort, filter chips, pickers, favorite star, expand, "+ Add" and its confirm buttons, "Add folder…", "Refresh", "Import usage", "Show more", scope buttons, menu items, Undo and its confirm buttons. A test walks the rendered view and fails on a button with no tooltip.

### 5. What a pick writes

| Kind | On | Off | Not set |
| --- | --- | --- | --- |
| Plugin | `enabledPlugins[id] = true` | `enabledPlugins[id] = false` | remove the key |
| Own skill | `skillOverrides[name] = "on"` | `skillOverrides[name] = "off"` | remove the key |
| Own agent | not available | add `Agent(<name>)` to `permissions.deny` | remove the rule |
| Skill of a plugin | not available | "Blocked": add `Skill(<plugin>:<skill>)` to `permissions.deny` | remove the rule |

All writes use the existing atomic edit, with the existing rule that a Project or Local file may not lead outside the repository. After a write the host reloads, and the effective state still comes from `claude plugin list --json`.

The old `toggle` message is replaced by a message that carries the target value. A message with a target the function marks as disabled is refused and logged.

### 6. Removing Move and Clear

The two buttons, their confirm dialogs, their messages and their host code are removed, with their tests and the README section. "+ Add" stays as it is.

### 7. Click feedback (built)

- The row stays in "saving" until the reloaded data arrives.
- The result shows on the row for a few seconds: "Project: off". An error shows as a line on the row, and as a toast.
- The host writes each step to the Output channel "Herd Context": message received, refusal and reason, the write, the values before and after the reload.
- The webview tells the host when it drops a message that does not parse, and the host logs it.
- The owner checks the pick path in the Extension Development Host once the dropdown is built. The cause of the first report is still not confirmed.

### 8. Row Undo

- Before the first successful change to a row, the host records that row's scope values. User scope is keyed by unit. Project and Local are keyed by repository and unit.
- A changed row shows an Undo control on the same line, after the scope buttons: a drawn curved arrow and the text "Undo row". It looks like a quiet link and turns amber on hover. A gap of 22px separates it from the scope buttons. Owner pick from the playground; the "↶" character is not used. Its tooltip: "Undo all changes to this row since the panel opened."
- A click on the icon changes nothing yet. It opens a confirm under the row. The confirm says:
  - This undoes every change to this row since the panel opened, not only the last one.
  - One line per scope that will change, with its file: "User: off → on (`~/.claude/settings.json`)".
  - Buttons: "Undo row" and "Cancel".
- "Undo row" writes back every scope that differs from the record, with the writes of section 5. Then it reloads.
- The record lives while the panel is open. When the row matches it again, the record is dropped and the icon goes away.
- "+ Add" drops the row record, because it changes where the plugin is installed.
- A record belongs to one row, by unit id. A block record is keyed by its rule, because two copies of a plugin share the rule.
- Records live in the panel. They survive Refresh and a change of repository. They end when the panel closes.
- The confirm is built from fresh data, so it lists the real current value of each scope. Undo overwrites that value, also when it was changed outside the panel after the first change. The confirm line shows exactly this. My call.
- Each scope is written on its own. If one write fails, the others stay, the row shows an error that names the failed scope, and the record stays so the owner can retry. A scope whose items are all disabled now is listed in the confirm as "cannot restore", with the reason. My call.

### 9. Skill block

- A plugin skill row gets the same three scope controls. Their values are "blocked" and "not set". "On" is shown disabled (section 2).
- The values come from the deny rules of each scope file, not from the plugin's entries. A plugin skill row no longer repeats its plugin's U, P, L values. My call.
- The row's state: off when its plugin is off, as today. "Blocked" when the plugin is on and any scope blocks the skill. On otherwise. A blocked skill still counts in the context cost. My call.
- The item is named "Blocked", never "Off". Its tooltip: "Claude cannot run this skill. It stays listed and still costs context."
- The rule holds no marketplace. Two installed copies of one plugin name share it, so a block on one row shows on both.
- Checked at User, Project and Local scope (see Evidence). All three scopes offer "Blocked".

### 11. `CLAUDE_CONFIG_DIR`

Added after the final review. The owner chose full support on 2026-12-21.

- When `CLAUDE_CONFIG_DIR` is set and not empty, Herd's User scope reads and writes `<that folder>/settings.json`. An empty value counts as not set.
- Herd then reads user MCP servers and per-repository state from `<that folder>/.claude.json`, and transcripts from `<that folder>/projects`. Checked with Claude Code 2.1.353 in scratch folders: the file moves also when the variable names `~/.claude` itself.
- Own skills and agents are still read from `~/.claude`. The Claude Code docs do not say that they move. My call.
- The panel shows the real user settings file wherever it names it: the expanded row, the tooltips, the Add choice and the Undo confirm.
- The variable is read once, where the extension builds the panel. Tests pass it in.

### 10. Unique ids (built)

A part id is `<kind>:<plugin>@<marketplace>/<part>`. The detail view lists parts by plugin and marketplace. A stored favorite with an old id moves to the new id when exactly one unit matches.

## Left to the builder

- The menu's exact look, the tooltip technique, and keyboard details beyond open, pick and Escape.
- The icon for "blocked".
- The shape of the new message and of the Undo record in the data message.
- Whether tooltip texts travel in the data message or are built in the webview. The data message must stay small.
- Log line format.
- README and CHANGELOG entries. The webview messages and unit ids are internal, so no public API breaks.

### 12. Wider Skill rules

Added on 2026-12-21, approved by the owner.

- Evidence (Claude Code, Local scope in scratch repositories): these rules block `mattpocock-skills:wizard`: `Skill(mattpocock-skills:*)`, `Skill(wizard)`, `Skill(*)`, and `Skill` with no brackets. These do not: `Skill(mattpocock-skills)` and `Skill(mattpocock-skills:wiz*)`.
- Herd reads those four forms in each scope file. A plugin skill hit by one shows "Blocked" (`⊘`) at that scope, read-only.
- Every item of that scope is disabled. Its tooltip says: "Blocked by the rule `<rule>` in `<file>`. Herd does not change that rule."
- The row's state counts such a block like an exact one.
- Herd never writes or removes these rules. Undo lists such a scope as "cannot restore", with the same reason.
- Out of scope: own skills hit by `Skill(*)` or `Skill`.
