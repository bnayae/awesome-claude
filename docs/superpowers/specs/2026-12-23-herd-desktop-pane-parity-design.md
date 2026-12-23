# Herd pane in Claude Desktop: the same look as the VS Code sidebar

Date: 2026-12-23. Status: approved by the owner on 2026-12-23, as written (answer on the Herd page). Open points 1 and 3 are accepted with it. Open point 2 was answered on 2026-12-23: the button opens the page from Claude Desktop.

## Intent

The owner opened the `/herd` pane in Claude Desktop and saw that it is far from the Herd sidebar in VS Code. The pane shows one text line for each agent. A state text is cut off ("Idle · waitin…"). An expanded row prints the monitor address as raw text, with its `t=` token. The owner wants the pane to catch up with the sidebar, so that Claude Desktop gives a good view of the agents without VS Code.

The owner chose the scope on 2026-12-23: **the same look, read-only**. The agent row and its expanded card look like the sidebar. The pane gets no new action on other sessions.

## What the owner will see

A sketch of one group in the pane on Claude Desktop, with the first agent expanded:

```text
AGENTS  [By repo] Flat   ⇅ Needs you first                          ⧉
┌ ? needs you   herd-fix · awesome-claude: Which scope?   [Monitor ↗] ┐
▾ [A] awesome-claude   ✻ 2   ? 1
  (✻) [A] herd-fix   Editing pane.tsx   needs you   ▁▂▅▇▂   12m
        Fix the extension check and bring the pane closer to the…
        awesome-claude · fix/herd-desktop · 40% done
        [████░░░░░░] 4/10
        ⎇ fix-herd-desktop   ⚠ 1   ◔ 182,400
        ▁▂▃▅▇▅▃▂▁▂▃▅▇
        10:02          1 bar = 2 min          now
        Waited on you  3m          Tokens · cost  182k · ≈ $1.20
        Commits        2           Last done      4m ago
        Desktop fix                               2/3 done
        ▶ Fix the extension check                 running · 5m
            ✻ agent  Explore the sidebar  guessed          2m
        ○ Agree the scope                         pending
        + 3 more
        ✓ 4 done tasks
        [Monitor ↗]   Task page on claude.ai ↗
  (⏸) [A] docs-pass   Idle · waiting for your prompt        2h 45m
```

`(✻)` stands for the state icon: the state glyph in its colour, inside a ring that shows the share of done tasks. The bars are a drawn chart, not text.

## Goals

These hold on the app surfaces: Claude Desktop and the VS Code chat panel.

1. **Head line** as in the sidebar: state icon, avatar, name, what the agent does now, the "needs you" pill, the mini chart, the elapsed time.
   - The state icon is the glyph in the state's colour. It has a ring for done/total tasks while the state is running, near or quiet. It has the ✋ mark while the state is needs-you.
   - The "now" text uses the surface's own font, not the code font. It may shrink, but the chart no longer takes its room: the chart is a small drawing with a fixed width.
   - The mini chart shows the newest 24 bars, with the amber mark for a wait and the dots for subagents.
2. **Lines under the head line**: the summary (2 lines at most), then `repo · place · N% done`, then the stacked state bar with `done/total`. The last two show only for a session with tasks.
3. **Expanded card**, top to bottom:
   - chips: `⎇ name` or `⑂ name`, `⚠ N` errors, `◔ tokens`;
   - the full chart, with its start, `1 bar = N min`, and its end or `now`;
   - the KPI grid: "Waited on you", "Tokens · cost", "Commits", "Last done", with `—` for a missing value;
   - the task list: the milestone header (only with named milestones), open tasks (20 at most, then `+ N more`), the agents and shell jobs under their task with the kind badge and `guessed`, `N working with no task`, and the fold `✓ N done tasks` / `Hide done tasks`;
   - a **Monitor ↗** button and the link **Task page on claude.ai ↗**;
   - the subagent rows, each with its icon and avatar.
   - With nothing to show: "Nothing reported yet."
4. **Needs-you strip**: each row reads as in the sidebar and ends with a **Monitor ↗** button.
5. The words, glyphs, colours and numbers are the sidebar's. They come from the shared model, not from new text in the pane.

## Non-goals

- The filter box and the "Active ≤" list.
- The history panel and the "Today" badge popup.
- Pin, archive, the Archived group and its Undo toast.
- The "Open ▾" menu, "Open chat", Stop, and Allow / Deny.
- The setup chip and the setup card.
- Keyboard keys (j, k, p, …) and hover tooltips. The pane elements have neither.
- The task drill-down (flow bar, time in state, review rounds) and the small chart on each task row. They can follow later.
- The terminal pane. It stays as it is, and it still prints its `Monitor: <address>` line: in a terminal the address is what the user clicks.
- The sidebar itself. Its code does not change, except where a rule moves into the shared model.

## Anti-goals

- On the app surfaces the pane never draws a monitor address as text. The address carries the `t=` token.
- The pane never acts on another session. No stop, no answer, no permission.
- The terminal tree does not change. Every terminal case in `claude-plugins/herd/hooks/pane.test.tsx` keeps its body and its assertions.
- No colour, glyph or label is written in the pane. A second copy would drift from the sidebar.

## What was found

- `claude-plugins/herd/hooks/pane.tsx` draws one tree for every surface, with `Box`, `Text` and `Button` only. Its header comment states this as a rule: "one tree serves the terminal, Claude Desktop, and the VS Code chat panel".
- The pane sizes its head line in terminal columns (`chartRoom`, `e.props.bodyColumns`) and draws the chart as block characters. On an app surface the font is proportional, so the chart takes too much room and the "now" text is cut.
- The expanded row prints `Monitor: <address>` and `Task page: <address>` as plain text.
- The app surfaces have more elements than the pane uses. The element tables are in the engine's types (`Elements` in `claude-code`; the engine writes them to `claude-plugins/herd/.claude-plugin/types/` when it loads the plugin):
  - `terminal` has no `Svg`. `desktop`, `vscode` and `mobile` have `Svg`, `Link` and `Progress`.
  - `Svg`: `source` (the SVG text), `alt` (required), `width`, `height`. It is shown as an image.
  - `Link`: `href`, `label`. On a remote surface it draws plain text for an address that is not `https:`.
  - `Progress`: `label`, `value`, `max`, `valueText`.
- `pane.test.tsx` runs most tests once for each of `terminal`, `desktop` and `vscode` (the loop at line 60). Some of them fix today's look on the app surfaces too. One fixes the text `Monitor: <page url>` on every surface (line 158).
- The band above the prompt already opens the monitor page with a button, through `claude-plugins/herd/hooks/browser.ts`. The address is not drawn.
- The pane already has one part that depends on the surface: `taskCells({ Box, Text }, cells, e.surface)` in `monitor-band.tsx`.
- The sidebar draws the card in `packages/webview-agent-view/src/card.ts` and `app.ts` with HTML and CSS. The numbers behind it (`sessionSummary`, `sessionActivity`, `sessionMarks`, the `CHART` sizes, the formatters) live in `packages/model`.
- The mod can import only what `packages/model/src/mod-entry.ts` exports. `claude-plugins/herd/esbuild.mjs` bundles it into `hooks/lib/herd-view.js`, which is committed. A test fails when `herd-view.d.ts` and the entry differ.
- A drawing shown as an image cannot read the app's colours. No theme signal for a pane was found in the mod API. The pane uses the dark palette today.

## Constraints

- A mod has no DOM. It draws only with the elements of its surface.
- A `Button` holds only strings and `Text`. VS Code draws a `Button` around a `Box` as its label alone.
- An `Svg` source is 131072 characters at most and needs an `alt` text. Colours in it are literal values from `PALETTE`.
- Strict TypeScript: no `any`, no casts. Tests come first. `pnpm check` and `pnpm check:mod` pass before the work is called done.
- The generated files (`hooks/lib/herd-view.js`, `bin/herd-service.cjs`) are rebuilt with `pnpm build` and committed with the change.
- Another session is changing `packages/model` on `main` (`design-tokens.ts`, `index.ts`). This work starts from `main` after that change lands, or rebases on it before its first build.

## Approaches

1. **One frame, two ribbons (chosen, the builder's call; the owner approves it with this document).** The header, the group headings and the footer stay one tree for every surface. The needs-you strip, the ribbon and its expanded card get a second version for the app surfaces, in a new file `pane-app.tsx`. The terminal keeps today's strip, ribbon and card, untouched. The drawings (state icon with ring, chart) are built as SVG text by pure functions in `packages/model`, from the same numbers the sidebar uses.
   - Good: the terminal tree cannot change by accident. The new look is not held back by what a terminal can draw. The drawings are tested without a pane.
   - Cost: two ribbons to keep in step when a new field arrives. This ends the "one tree for every surface" rule for the ribbon, so the header comment of `pane.tsx` changes with it.
2. **One tree, with a switch at every leaf.** Each part asks the surface what to draw. This is right for a small polish. For the chosen scope the app surfaces get many rows the terminal does not have, so nearly every line would carry a switch.
3. **The whole card as one drawing.** One `Svg` per agent would match the sidebar most closely. But text in a drawing does not wrap or follow the app's font, a drawing holds no button, and a screen reader gets only the `alt` text. Dropped.

## Design

- **Where the split is.** The render hook in `pane.tsx` picks the ribbon: `e.surface === 'terminal'` keeps today's `ribbon` and `details`. Any other surface whose table has `Svg` uses the new ones. A surface without `Svg` falls back to today's ribbon.
- **Drawings.** New pure functions in `packages/model`, exported through `mod-entry.ts`:
  - the state icon: glyph, ring from done/total, ✋ mark;
  - the activity chart: `mini` (newest 24 bars) and `full`, with the wait mark and the subagent dots.
  Each returns the SVG text and the `alt` text. They take sizes from the `CHART` tokens and the ring numbers the sidebar uses, and colours from `PALETTE.dark`.
- **State bar.** A row of `Box`es, one for each state with tasks, with whole-percent widths and the state tones. `Progress` is used only for the plain done/total chip of an agent that has no card body.
- **KPI grid.** Two rows of two cells. Each cell is a dim label over its value. The values come from `sessionSummary(...).kpis`, formatted by the model's formatters.
- **Task list.** One row for each task: the state glyph in its tone (✋ when it waits), the title, then `state · 5m` at the right edge. Agent rows sit under their task. The order, the limit of 20, the fold and the words are the sidebar's (`taskList` in `card.ts`). The fold state is kept in the pane's `ui` state, for each session.
- **Monitor ↗.** A `Button` that opens the session's monitor page through the opener in `browser.ts`, as the band does. Used in the expanded card and in the needs-you strip.
- **Task page on claude.ai ↗.** A `Link` with that label. Its address is `https:`, so every surface can open it.
- **Rules that move.** A rule that exists only in the sidebar today, and that the pane now needs (for example which tasks fold, the label of a chart, the cost text), moves into `packages/model`. The sidebar then imports it. No rule is copied.

## First step: a short spike

Three facts decide the shape of the drawing functions, and only a real surface can show them. Before the plan's first task, a throwaway mod draws a test pane in Claude Desktop and in the VS Code chat panel, and the owner looks at it:

1. Does text inside an `Svg` draw well: the state glyphs (✻ ? ⏸ ✓ ✕) and the ✋ mark? If not, the icon function draws only the ring, and the pane puts the glyph next to it as `Text`.
2. Does `$.ui.resolve(e)` give `Svg` with no cast once `e.surface` is checked, and does the test kit's `$.ui.mount({ surface: 'desktop' })` accept an `Svg`?
3. Does the opener of `browser.ts` open a page from Claude Desktop (open point 2)? If not, the opener gets its own fix before this work, outside this plan.

The spike is thrown away. What it showed goes into the plan.

## Tests

- The loop over the three surfaces in `pane.test.tsx` may be split. A terminal case keeps its body and assertions word for word. A `desktop` or `vscode` case that fixes today's look is rewritten for the new look.
- `packages/model`: unit tests for each drawing function (ring share, bar count, marks, `alt` text) and for each moved rule.
- `claude-plugins/herd/hooks/pane.test.tsx`: new tests mount the pane with `surface: 'desktop'` and `surface: 'vscode'` and check each goal above: the icon and chart are `Svg`, the "now" text is not in the code font, the sub line, the state bar, the KPI cells, the task rows, the fold, the Monitor button (it runs the opener; no address is in the tree), "Nothing reported yet."
- One test walks the whole desktop tree and fails when any text holds `t=` or `http://`.
- The terminal tests stay as they are and stay green.

## Left to the builder

- The exact pixel sizes, as long as they come from the tokens.
- How the pane's `ui` state stores the open done-folds (its shape name changes if the shape does).
- Whether the surface gives a light or dark signal. If it does, use it. If not, keep the dark palette.
- Whether the mobile surface can take the new ribbon. If its table has no `Svg`, it keeps today's.

## Order of work

1. The detection fix on `fix/herd-desktop` is merged, so it can ship first as 1.9.1.
2. The other session's change to `packages/model` is on `main`.
3. This work starts on a new branch from that `main`: the spike, then the plan.

Changed by the owner on 2026-12-23: the work starts at once, on `feat/herd-pane-parity`, cut from `fix/herd-desktop`. `main` with the `packages/model` change is merged into it.

The ring numbers (radius 8, length 50.3) are in the sidebar's `app.ts` today. They move into the model's tokens with the icon function.

## Open points for the owner

1. **The one-tree rule.** Approach 1 ends it for the needs-you strip, the ribbon and the card. Is that accepted?
2. **"Open monitor ↗" in Claude Desktop.** The Monitor button reuses the opener of the band above the prompt. Did that band's button open the page from Claude Desktop? **Answered 2026-12-23: yes.** The owner pressed it in Claude Desktop and the page opened in the browser.
3. **A tested behaviour changes.** Today a test fixes the text `Monitor: <page url>` in the expanded row on `desktop` and `vscode`. This design replaces that text with the Monitor ↗ button there, and rewrites those two cases. Is that accepted?

## Calls made while writing this document

The owner did not decide these. Each can be changed.

- The terminal pane keeps its `Monitor: <address>` line.
- The task drill-down and the chart on each task row are left for later.
- The app-surface code goes into a new file, `pane-app.tsx`.
- The drawings are built in `packages/model`, not in the plugin.
- The pane keeps the dark palette unless the surface gives a theme signal.
- A new branch, after the fix is merged.
