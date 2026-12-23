# Context tab: scopes on one line, and a web link in the expanded row

Date: 2026-12-23. Status: approved by the owner on 2026-12-23. Amended the same day, after approval, when planning found a gap: see "Amendment" below. The owner has not yet seen the amendment.

This is a short design for a small change. It replaces section 3 ("Expanded row") of `2026-12-21-context-clarity-and-undo-design.md`, and the words "the expanded row" in its section 9 list of places that show the user settings file.

## Intent

The expanded row of the Context tab spends three lines on the scope controls, and each line repeats a settings file path. The owner wants that block smaller. The owner also wants a way to learn more about an item: a link from the expanded row to the place where the plugin lives on the web.

## Goals

1. The expanded row shows the User, Project and Local buttons side by side, on one line.
2. The settings file path is no longer printed next to the buttons. It is in the tooltip of each button.
3. The expanded row has a link to the web page of the plugin. The row of a skill, agent or MCP server that belongs to a plugin shows the link of its plugin.

## Non-goals

- A link for the owner's own skills, agents and MCP servers. They have no web page, so their expanded row shows no link.
- A deep link to the folder of one skill inside a plugin. Version 1 links to the plugin.
- A clickable path inside a tooltip. The tooltips are plain text.
- The paths in the Undo confirm and the "+ Add" confirm. They stay.
- The collapsed row. Its buttons and tooltips stay as they are.

## Anti-goals

- The panel never opens a URL that the webview sent. The host looks the URL up in its own data.
- The panel never links to the `url` of an own MCP server. That is an endpoint, not a page, and it can carry a token.
- The panel never opens a URL that is not `https:`.

## What was found

- `packages/webview-context/src/app.ts`, `renderDetail`: one `.sline` per scope, each with the button and a `.file` span. `renderScope` draws the button for the collapsed row and for the expanded row.
- The ⓘ tooltip of every menu item already names the settings file (`doesText` in `packages/context-model/src/options.ts`). The tooltip of the button does not.
- `claude plugin marketplace list --json` gives `name`, `source` (`github`, `git` or `directory`), `repo` or `url`, and `installLocation`. `parseMarketplaceList` keeps only `name` and `source`. The loader does not call `listMarketplaces` yet.
- `<installLocation>/.claude-plugin/marketplace.json` lists every plugin with its `source` and, often, a `homepage`. On the owner's machine 300 of the 316 entries of `claude-plugins-official` have a `homepage`. All 13 marketplaces have the file.
- `claude plugin list --available --json` gives a `source` for a plugin that is not installed. It gives no `homepage`, and nothing for an installed plugin.
- Found while planning: 6,759 of the 7,054 not-installed plugins on the owner's machine belong to `anthropic-plugin-directory`. That marketplace is not in `claude plugin marketplace list` and has no `marketplace.json` on disk. Every one of those rows has an object `source` on `github.com`. 11 installed plugins belong to it too, and an installed plugin is not in the available list.
- `claude plugin list --json` gives an `installPath` per installed plugin. `<installPath>/.claude-plugin/plugin.json` has a `homepage` or a `repository` for 10 of those 11 plugins.
- The agent view opens a URL through the host with `vscode.env.openExternal`, and takes the URL from the host's own state.

## Approaches

**A. Read each marketplace's `marketplace.json` (picked).** One rule covers installed and not-installed plugins, and it finds the `homepage` that plugin authors chose. The cost is one new disk read per marketplace. The file format is documented, and its location comes from the documented `marketplace list` command.

**B. Use only the CLI output.** No new disk read. A not-installed plugin links to its `source` repository. An installed plugin can only link to the repository of its marketplace, because the CLI gives it no `source`. The link is often wrong for the official marketplace, whose plugins live in other repositories.

**C. Read `plugin.json` of each installed plugin.** On the owner's machine 30 of 75 installed plugins have a `homepage` or `repository` there. Not-installed plugins get nothing.

A is picked: it is the only one that gives a correct link for most plugins in both states.

### Amendment: A alone is not enough

A gives no link for a plugin of a marketplace that is not on disk. That is most not-installed plugins. So the design uses A first and then parts of B and C as fallbacks, in this order:

1. The plugin's entry in `marketplace.json`: its `homepage`, else the page of its `source` (A).
2. Not installed: the page of the object `source` on the plugin's row of `claude plugin list --available --json` (B).
3. Installed: the `homepage`, else the `repository`, in the plugin's own `plugin.json` (C). Without this rule a link would show before "+ Add" and go away after the install.
4. The repository page of the marketplace.

As built, rule 2 reads the available row whenever one exists for the plugin id, also for an installed plugin. An installed plugin is normally not in the available list, so this changes nothing in practice.

All sources are documented commands or documented files. The undocumented `plugin-directory-cache-v2.json` is not read.

## Design

### 1. Scopes on one line

The expanded row shows one line under the "Scopes" heading:

```text
SCOPES · /path/to/repo
[ User ✓ ▾ ]  [ Project ✕ ▾ ]  [ Local ▾ ]
```

- The three buttons are the same controls as today, with the same menus, items and disabled rules.
- The `.file` span and its style go away.
- The tooltip of a button in the expanded row adds the file: `User: on. Applies everywhere. File: ~/.claude/settings.json. Click to change.` The file text is the one the host sends, so it is the real file when `CLAUDE_CONFIG_DIR` moves it.
- The tooltip of a button in the collapsed row does not change.
- The menu of a button opens under it, from the left edge of the button. In the expanded row the tooltip of a menu item opens under the menu, from the left edge of the menu. Measured in Chrome after the build: the Local menu with its tooltip ends at 460px. Before this change every tooltip ended at 461px.

### 2. Web link

The expanded row shows one more line, under the description:

```text
Learn more: github.com/JuliusBrussee/caveman ↗
```

- The text after "Learn more:" is the URL without `https://`, cut with an ellipsis when it is long. The tooltip is `Opens <full URL> in your browser.`
- A plugin row shows the link of the plugin. This also holds for a plugin that is not installed.
- A skill, agent or MCP server of a plugin shows the same link, with the label `Learn more (plugin <name>):`.
- An item with no link shows no line.

**Where the URL comes from.** The four sources of the amendment, in that order. The first one that gives an `https:` URL wins. The page of a `source` is built the same way everywhere:

- An object `source` with a `url`: the repository page. On `github.com`, with a `path`, the folder page: `https://github.com/<owner>/<repo>/tree/<ref or HEAD>/<path>`. An object `source` of kind `github` with a `repo` counts as `https://github.com/<repo>`.
- A relative `source` such as `./plugins/x` (only in `marketplace.json`): the same folder in the repository of the marketplace (`repo`, or `url`). `./` gives the repository page. `metadata.pluginRoot` of the file, when set, comes before the relative path.
- No page: a `directory` marketplace, a `command` source, a URL that is not `https:`, a path with a `..` part (the repository page is used). A URL with a user name or a password gives no page.

A `.git` ending is removed. A host other than `github.com` gets the repository page only.

**Data flow.**

- `packages/claude-cli`: `Marketplace` gains optional `repo`, `url` and `installLocation`. A new reader returns the links of one `marketplace.json`. A file that is missing or does not parse gives only the repository page of the marketplace.
- `packages/claude-cli`: `AvailablePlugin` gains optional `web`, the page of an object `source`. Only the URL text is kept, never the `source` object. `InstalledPlugin` gains optional `installPath`. A new reader returns the link of one `plugin.json`.
- The stored available list (`context.available` in `globalState`) keeps `web`. The stored record gets a version, so a list stored by an older Herd is read again once and the links show at the first open.
- The loader calls `listMarketplaces` with the other reads. A failure becomes a note, like the other sources. It reads a `plugin.json` only for an installed plugin that has no link from its marketplace.
- `packages/context-model`: `Unit` gains optional `web`. Only plugin units carry it. A part finds its plugin in the webview, the way `showPlugin` does. This keeps the data message small.
- `packages/webview-context`: `parseUnit` reads `web`. A new message `{ type: 'open-link', unitId }` goes to the host.
- `extensions/herd`, context panel: on `open-link` the host finds the unit in its latest data, takes the `web` of the unit or of its plugin, checks that it is `https:`, and calls `vscode.env.openExternal`.

### 3. Tests

- `app.test.ts`: the tests that read `.sline .file` change. They check one `.sline` with three buttons, and the file in the tooltip, also with a moved user file.
- New webview tests: the link line for a plugin, for a part, for a not-installed plugin, and no line for an own skill. The click posts `open-link` with the unit id.
- New tests for the URL function: an entry with a `homepage`, a `git-subdir` source on GitHub, a relative source in a `github` marketplace, `./`, a `directory` marketplace, an `http:` URL.
- New tests for the fallbacks: a not-installed plugin of a marketplace with no file (a `git-subdir` source on its available row), and an installed plugin of such a marketplace (`plugin.json`).
- A store test: `web` survives a write and a read of the available list, and a record with no version reads as missing.
- A host test: `open-link` opens the `https:` URL of the unit, and opens nothing for an unknown unit or a unit with no link.
- The existing test "every button has a tooltip" covers the link.

## Left to the builder

- The exact look of the link line and where the ellipsis cuts.
- Decided while planning: `marketplace.json` is not cached between loads. The largest file on the owner's machine is 186 KB.
- Decided while planning, and the owner is told: `web` stays on the plugin units. With the directory plugins the data message grows by about 0.5 MB (about 13%, over the 10% line this document first set). The stored available list grows by about 0.45 MB (about 18%); the 2026-12-21 spec already names that list as too big. Sending the link only for the expanded row would save the message bytes, but it adds a late line that moves the scope buttons, and the stored list grows either way.
- README and CHANGELOG entries. The webview messages and `Unit` are internal, so no public API breaks.
- A note at section 3 of the 2026-12-21 spec that points to this document.
