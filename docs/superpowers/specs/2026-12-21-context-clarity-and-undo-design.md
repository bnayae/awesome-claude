# Context tab: clear labels, visible state, row Undo, skill block

Date: 2026-12-21. Status: approved by the owner on 2026-12-21, including removal of the success toast.

## Intent

The Context tab changes real settings, also at user level. The owner must see what a control does before the click, see the result after the click, and be able to put a row back. Today the Move buttons read "Move U → P", a click on U, P or L can look like it did nothing, and there is no way to switch off one skill of a plugin.

## Goals

1. Move buttons say what they do in words.
2. A scope segment shows on, off or not set with an icon and a colour.
3. A click on a segment always gives visible feedback on the row: saving, then the new state or an error.
4. Each changed row has an Undo on the same line. It restores the whole row.
5. One skill of a plugin can be blocked per scope.
6. Every row has a unique id.

## Non-goals

- Removing a plugin skill from Claude's context. Claude Code 2.1.351 has no supported way (see Evidence).
- Undo for Add, Move and Clear. They keep their confirm dialogs.
- The 2.2 MB extension global state that VS Code warns about. It is a separate task.

## Anti-goals

- A control that changes user settings without a way back in the same panel session.
- A label that says "off" for a skill that is only blocked and still costs context.

## Evidence (2026-12-17 to 2026-12-21, Claude Code 2.1.351)

- `claude plugin disable|enable <id> --scope project|local` writes the right file for `mattpocock-skills@claude-plugins-official`, also with a project row in another repository. User files did not change.
- Real `load()`, real `toggle()`, real `load()`, fed through `CatalogView`: the clicked segment changes class each time. The stale row is not reproduced. No Herd error is in the VS Code logs.
- Owner report on 2026-12-21: the toast does appear after a click. It sits in the window corner and was not noticed. The host shows the toast only after the write and the reload, so both ran. Whether the row then changed is not confirmed.
- The "off" segment is dark red (`#4a2b2b`) text at 10px on a dark background, and "not set" is grey. The change is easy to miss.
- Real data holds 29 duplicate unit ids. Part ids are `skill:<plugin>/<part>` with no marketplace, and two marketplaces ship `mattpocock-skills`. In a test Lit's `repeat` then drew 13 of 17 rows.
- `skillOverrides` does not affect plugin skills (docs and test). A project rule `permissions.deny: ["Skill(mattpocock-skills:wizard)"]` blocks the call with "Skill execution blocked by permission rules". The skill stays in the skill list.

## Approaches

### Segment click with no visible result (cause unknown)

- A. Make every step visible and logged, then find the cause with the log. Picked. It helps the owner whatever the cause is, and it gives the evidence that is missing now.
- B. Optimistic update only. Rejected: it can show a state the settings file does not have.
- C. Keep hunting with no product change. Rejected: tests already pass on every path that can run outside VS Code.

### One skill of a plugin

- A. A "block" control that writes a `Skill(<plugin>:<skill>)` deny rule. Picked. It is the only mechanism that works.
- B. Document that it is not possible. Rejected: the owner asked for the control if one exists.

### Row Undo

- A. The host records a row's segments before its first change and restores them on Undo. Picked.
- B. Snapshot whole settings files when the panel opens. Rejected: Undo would also revert edits made outside the panel.

## Design

### 1. Move buttons

Text: "Move from User to Project". Tooltip: both settings files and who the target scope affects. The button row already wraps.

### 2. Segments

Text is the letter plus an icon: `U ✓` on, `P ✕` off, `L –` not set. Colours stay. The tooltip adds what a click will do, for example "Click: turn off for this repository, everyone". `aria-label` holds the full sentence.

### 3. Click feedback

- The row stays in "saving" until the reloaded data arrives, not only until the command ends. Today busy ends before the reload, so the row looks unchanged and can be clicked again.
- The result shows on the row itself, next to the segments, for a few seconds: "Turned off in project". The owner missed the toast, so the row must not depend on it.
- An error shows as a line on the row, and as a toast.
- The host writes each step to an Output channel "Herd Context": click received, command and folder, exit, segments before and after reload. Every early return in `panel.toggle` logs its reason and shows a row note.
- New extension-host test: a toggle changes `lastData`.
- The webview tells the host when it drops a message that does not parse, and the host logs it. Today that drop is silent.
- The owner checks the click path in the Extension Development Host right after this item is built, before the items that build on it.
- Two causes are still possible: the row changed and the look was too weak to see, or the row did not change. Items 2 and 3 fix the first. The log and the new test find the second, and its fix is a follow-up inside this work.

### 4. Row Undo

- Before the first successful change to a row, the host records that row's segments. User scope is keyed by unit. Project and local are keyed by repository and unit.
- A changed row shows an undo icon (↶) on the same line, after the U, P and L segments. A clear gap separates it from the segments so a segment click cannot hit it by mistake. Owner decision, 2026-12-21.
- A click on the icon changes nothing yet. It opens a confirm under the row, in the style of the Move confirm. Owner decision, 2026-12-21. The confirm says:
  - This undoes every change to this row since the panel opened, not only the last one.
  - One line per scope that will change, with its file: "User: off → on (`~/.claude/settings.json`)".
  - Buttons: "Undo row" and "Cancel".
- "Undo row" writes back every scope that differs from the record: on and off through the normal write path, not set by removing the entry. Then it reloads.
- The record lives while the panel is open. It is dropped when the row matches it again, and the icon goes away.
- Add, Move and Clear drop the row record. They change where the plugin is installed, so an older record would remove a live entry.
- The toast is not the place for undo. Owner decision, 2026-12-21: the toast's Undo button is removed.
- My reading of the same decision: the success toast goes away too, because item 3 shows the result on the row. Error toasts stay. The owner can keep the success toast as plain text instead.

### 5. Skill block

- A plugin skill row gets U, P and L block segments. They add or remove `Skill(<plugin>:<skill>)` in `permissions.deny` of that scope's file, with the code path own agents use for `Agent(<name>)`.
- States: blocked or not set. Any scope that blocks wins, as with agents.
- The rule holds no marketplace. Two installed copies of one plugin name share it, so a block on one row shows on both.
- Wording: "blocked: Claude cannot run it. It stays listed and still costs context."
- Tested at project scope only. The builder checks user and local scope before shipping them.

### 6. Unique ids

A part id becomes `<kind>:<plugin>@<marketplace>/<part>`. The detail view lists parts by plugin and marketplace. A stored favorite with an old id moves to the new id when exactly one unit matches. `ui.expanded` with an old id resets.

## Left to the builder

- Exact icons, the saving look, CSS.
- The data message shape for the Undo record and the row note.
- The size of the gap before the undo icon, and its tooltip text.
- Log line format.
- README and CHANGELOG entries. Unit ids go to the webview and to stored favorites only, so no public API breaks.
