# M5: Context Catalog, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A separate VS Code extension, "Context", where the owner searches, filters, sorts, favorites, and switches every unit that can enter Claude's context (plugins, skills, MCP servers, subagents), per scope, with usage counted by Fleet when present.

**Architecture:** Pure rules live in a new `packages/context-model` (unit list, typed-filter parser, chip filters with counts, scoring, seven sort orders, effective state). Reading and writing Claude Code's data lives in `packages/claude-cli` (CLI runners plus readers of documented settings files and folders). A Lit webview package `packages/webview-context` draws the B1 layout; `extensions/claude-context` hosts it and runs every read and write. The Fleet service gains a usage counter and a read-only `GET /usage`; the catalog reads it when a verified service answers and works without it. Order: the read-only catalog first (the owner's pain), then writes, then usage.

**Tech Stack:** TypeScript 6 strict, pnpm workspaces, vitest, Lit 3.3.3 + Vite 8.3.8 + happy-dom 21.0.4, esbuild, @vscode/test-cli (VS Code 1.148), Node 24. Claude Code 2.1.332 is the build the probes ran on.

**Spec:** [context catalog design](../specs/2026-11-30-context-catalog-design.md) (owner-approved 2026-11-30, with probe facts folded into sections 2, 4, 5, 10). Look: [mockup](../../design/context-catalog-mockup.html). Fleet service rules: [Fleet design](../specs/2026-11-26-claude-fleet-design.md) section 5.1.

## Global Constraints

- No dependency from the catalog on `extensions/claude-fleet`. Shared code only through `packages/*`. Placeholder id `fleet-placeholder.claude-context`; no publishing.
- Local only. The catalog never runs `claude mcp list` (it health-checks remote servers). Nothing leaves the machine.
- Nothing installs, uninstalls or moves without a confirm that shows the exact command and scope. The scope toggle flips one scope at once, with a toast naming scope and repository and an Undo.
- Scopes: **U** user `~/.claude/settings.json`, **P** project `<repo>/.claude/settings.json`, **L** local `<repo>/.claude/settings.local.json`. Precedence local over project over user (spike S15 confirms per entry).
- Managed and synced plugins: shown, read-only, with the reason. Plugin skills and hooks: switch only with their plugin. MCP servers: state shown, read-only in M5 (spike S11 not run). Plugin subagents: only with their plugin (S12 not run). Own subagents: switchable through `permissions.deny: ["Agent(<name>)"]`.
- `skillOverrides` writes only `"on"` or `"off"`. A scope holding `name-only` or `user-invocable-only` shows read-only and is never overwritten.
- Settings-file writes keep every unknown key. They refuse a file that does not parse, and they write atomically (temp file plus rename, 2-space JSON, trailing newline).
- Not-installed plugins: plugin level only, matched on name and description. Their parts are not listed.
- Costs come only from `claude plugin details`. A parse failure shows "details unavailable". Own skills and own MCP servers show "—". No estimates.
- Fleet link: `readServiceInfo` plus `verifiedHealth` only, never `ensureService`. `GET /usage` is added **without** a `PROTOCOL_VERSION` bump (the mod speaks exactly 2). A 404 means "no usage".
- Tests never run real `claude` writes and never touch the real `~/.claude`, `~/.claude.json` or `~/.claude-fleet`. Use a fake `Exec`, temp folders, and a `home` parameter. Fixtures use public plugins only, with home paths removed.
- Strict types: no `any`, no untyped casts; parse outside data with the guards in `@fleet/model` (`isRecord`, `str`, `num`, `bool`).
- Never build `vscode://anthropic.claude-code/open` with `prompt=`. Never commit `.vscode/settings.json`.

## Review Focus

1. **4,041 available plugins plus all parts:** typing in search must stay fast. Expect filter, score, and sort over 6,000 units in under 50 ms. Test in Task 4.
2. **`claude` missing, a CLI call failing, or `plugin details` text in an unknown shape:** the catalog still shows every other source. The failed source gets a one-line note. Costs show "details unavailable", never a wrong number. Test in Tasks 2 and 7.
3. **A settings file with invalid JSON, a read-only file, or a missing `.claude` folder:** the toggle refuses an unparsable or read-only file, shows the reason, and writes nothing. A missing folder is created. Test in Task 8.
4. **No folder open, or a multi-root workspace:** with no folder, only U is active and P and L are disabled with a tooltip. With several folders, the header picker decides "this repository". Test in Tasks 6 and 7.
5. **One plugin installed at several scopes** (ids repeat in `plugin list`, seen on the owner's machine): it is one unit with merged segments, not two rows. Test in Task 3.

---

### Task 1: Spike S15, scope merge per entry

**Files:** Create `docs/spikes/s15-scope-merge.md`, `scripts/spikes/s15-scope-merge.ts`.

- [ ] **Step 1:** Write the script. It makes a temp repository with `git init`. It picks one plugin that `claude plugin list --json` shows enabled at user scope. It writes `{"enabledPlugins": {"<id>": false}}` to the temp repository's `.claude/settings.local.json`. Then it runs `claude plugin list --json` with that folder as the working directory. It reports the plugin's `enabled` and the `enabled` of two other user-enabled plugins. It never writes outside the temp folder.
- [ ] **Step 2:** Run it with `node scripts/spikes/s15-scope-merge.ts`. Expected: one of two outcomes. In the first, the picked plugin shows `false` and the others stay `true`, so the merge is per entry. In the second, the merge is something else.
- [ ] **Step 3:** Write `docs/spikes/s15-scope-merge.md`. Give the question, the method, the raw result (ids of public plugins only), and the verdict. For `skillOverrides`, record "assumed per entry, same rule; owner check: set a local `off` for one own skill, run `/skills` in that folder".
- [ ] **Step 4:** If the merge is **not** per entry, add a ruling line to the spike file: "effectiveState uses whole-object override". Task 3's `effectiveState` takes the rule as a parameter, so this changes only the value passed in Task 7.
- [ ] **Step 5:** Commit `docs(spike): S15 scope merge per entry`.

### Task 2: CLI runners and parsers

**Files:** Modify `packages/claude-cli/src/run.ts`, `plugins.ts`, `index.ts`, `cli.test.ts`. Create `packages/claude-cli/src/details.ts`, `details.test.ts`, `packages/claude-cli/fixtures/details-agent-sdk-dev.txt`, `fixtures/details-two-parts.txt`.

**Interfaces:**
- Produces:
  - `type Exec = (file: string, args: readonly string[], options?: ExecOptions) => Promise<{ stdout: string }>`.
  - `interface ExecOptions { readonly cwd?: string; readonly timeoutMs?: number }`.
  - `claudeText(exec: Exec, args: readonly string[], options?: ExecOptions): Promise<string | Error>`.
  - `claudeJson` gains the same optional `options`.
  - `InstalledPlugin` gains `installedAt: string`, `lastUpdated: string`, `projectPath?: string`, `mcpServers: readonly string[]`.
  - `interface AvailablePlugin { id; name; description; marketplace; installCount?: number }`. `parseAvailable(json: unknown): AvailablePlugin[]` reads `{ available: [...] }` (`pluginId`, `name`, `description`, `marketplaceName`, `installCount`).
  - `listAvailable(exec): Promise<AvailablePlugin[] | Error>` runs `plugin list --available --json` with a 30 s timeout.
  - `listPlugins(exec, cwd?)`.
  - `interface PluginDetails { name; version; description; skills: string[]; agents: string[]; hooks: string[]; mcpServers: string[]; alwaysOn?: number; parts: Readonly<Record<string, { alwaysOn: number; onInvoke: number }>> }`.
  - `parsePluginDetails(text: string): PluginDetails | null`.
  - `pluginDetails(exec, id): Promise<PluginDetails | Error>`.

- [ ] **Step 1:** Write the failing tests.
  - `parsePluginDetails reads agent-sdk-dev`: skills `['new-sdk-app']`, agents `['agent-sdk-verifier-ts','agent-sdk-verifier-py']`, `alwaysOn` 235, `parts['agent-sdk-verifier-ts']` `{ alwaysOn: 110, onInvoke: 1800 }`. Copy the fixture from the real output in this session, with the `Source:` line kept.
  - `parsePluginDetails reads "~1,991" and "~1.3k"`: the first gives 1991, the second 1300.
  - `parsePluginDetails reads hooks with the harness note`: `Hooks (4)  SessionStart, … (harness-only — no model context cost)` gives four names, without the note.
  - `parsePluginDetails returns null for unknown text`: input `'something else'`.
  - `parseAvailable keeps installCount only when a number`.
  - `parsePluginList keeps duplicate ids and reads projectPath and mcpServers keys`.
  - `listPlugins passes cwd to exec`.
- [ ] **Step 2:** Run `pnpm vitest run packages/claude-cli`. Expected: FAIL (missing exports).
- [ ] **Step 3:** Implement. `execFileRunner` passes `cwd` and `timeout` (default 10 s; `maxBuffer` 10 MB). Grep every `Exec` caller and every `options.exec` caller: `packages/fleet-service/src/server.ts`, `main.ts`, `extensions/claude-fleet`. They stay valid because the third parameter is optional. The details parser works line by line: header `name version`, `Description:`, the `Component inventory` block (`Kind (n)  a, b`), `Always-on: ~N tok`, and the `Per-component` table. It returns null when the header or inventory is missing.
- [ ] **Step 4:** Run `pnpm vitest run packages/claude-cli && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claude-cli): available list, details parser, cwd and timeout`.

### Task 3: Local sources and the unit list

**Files:** Create `packages/claude-cli/src/local.ts`, `local.test.ts`. Create package `packages/context-model` (`package.json` as `@fleet/context-model`, `tsconfig.json`, `src/index.ts`, `src/unit.ts`, `src/unit.test.ts`). Modify the root `tsconfig.json` references and the root `vitest.config.ts` (already covers `packages/*`).

**Interfaces:**
- Produces (claude-cli `local.ts`, all taking `home: string` and `repo: string | null`):
  - `type ScopeName = 'user' | 'project' | 'local'`.
  - `interface ScopeSettings { readonly enabledPlugins: Readonly<Record<string, boolean>>; readonly skillOverrides: Readonly<Record<string, string>>; readonly deniedAgents: readonly string[]; readonly error?: string }`.
  - `readScopeSettings(home, repo): Record<ScopeName, ScopeSettings | null>`. A missing file gives empty settings. With no repo, project and local are null. Invalid JSON gives `error`.
  - `settingsPath(home, repo, scope): string`.
  - `interface OwnItem { name; description; scope: 'user' | 'project'; path }`.
  - `listOwnSkills(home, repo): OwnItem[]` reads `*/SKILL.md` frontmatter `name` and `description`, and falls back to the folder name.
  - `listOwnAgents(home, repo): OwnItem[]` reads `agents/*.md` frontmatter.
  - `interface McpEntry { name; scope: ScopeName; disabled: boolean }`.
  - `listOwnMcp(home, repo): McpEntry[]` reads `~/.claude.json` `mcpServers` (user), `projects[repo].mcpServers` (local), and `<repo>/.mcp.json` `mcpServers` (project). `disabled` comes from `projects[repo].disabledMcpServers`.
  - `disabledMcp(home, repo): readonly string[]`.
- Produces (context-model `unit.ts`):
  - `type Kind = 'plugin' | 'skill' | 'mcp' | 'agent'`.
  - `type Seg = 'on' | 'off' | 'unset' | 'locked'`.
  - `interface Unit { id: string; kind: Kind; name: string; description: string; plugin?: string; marketplace?: string; installed: boolean; segments: Partial<Record<ScopeName, Seg>>; effective: boolean | null; switchable: 'yes' | 'plugin-only' | 'read-only'; readOnlyReason?: string; cost?: number; installCount?: number; addedAt?: string; usageKey: string; favorite: boolean }`.
  - `interface Sources { installed; available; details: Readonly<Record<string, PluginDetails | Error>>; scopes; ownSkills; ownAgents; ownMcp; favorites: readonly string[] }`.
  - `buildUnits(sources: Sources, merge: 'per-entry' | 'whole'): Unit[]`.
  - `effectiveState(segments, merge): boolean | null`.
  - `usageKeyFor(unit): string`. Forms: `skill:<plugin>:<name>` or `skill:<name>`; `agent:<plugin>:<name>` or `agent:<name>`; `mcp:<server>` for own servers and `mcp:plugin_<plugin>_<server>` for plugin servers (the raw middle part of the tool name `mcp__plugin_<plugin>_<server>__<tool>`); `plugin:<name>`.
  - Unit ids: `plugin:<id@marketplace>`, `skill:<plugin>/<name>`, `skill:own/<scope>/<name>`, and likewise for agent and mcp.

`context-model` must not import Node modules. It imports types from `@fleet/claude-cli`, so move the plain types (`InstalledPlugin`, `AvailablePlugin`, `PluginDetails`, `ScopeName`, `ScopeSettings`, `OwnItem`, `McpEntry`) into `packages/claude-cli/src/types.ts`, which imports nothing from Node.

- [ ] **Step 1:** Write the failing tests in `local.test.ts`, each in a temp home and repo.
  - `readScopeSettings reads the three files`.
  - `bad JSON gives error and keeps other scopes`.
  - `no repo gives null project and local`.
  - `listOwnSkills reads frontmatter`.
  - `listOwnMcp reads user, local and project, and marks disabled`.
- [ ] **Step 2:** Write the failing tests in `unit.test.ts`.
  - `one plugin installed at two scopes is one unit` (Review Focus 5).
  - `managed and synced plugins are read-only with reason`.
  - `plugin skills are plugin-only`.
  - `not-installed plugin has no parts`.
  - `effectiveState per-entry: local off beats user on`.
  - `effectiveState: all unset gives null`.
  - `skillOverrides name-only shows locked segment`.
  - `details Error leaves cost undefined`.
  - `usageKeyFor` cases: `superpowers` skill `writing-plans` gives `skill:superpowers:writing-plans`; own skill `pr` gives `skill:pr`; plugin MCP `postman`/`postman` gives `mcp:plugin_postman_postman`.
  - `own skill and own MCP cost stays undefined` (shown "—").
- [ ] **Step 3:** Run `pnpm vitest run packages/claude-cli packages/context-model`. Expected: FAIL.
- [ ] **Step 4:** Implement. Segment from settings: plugin `true` gives on, `false` gives off, absent gives unset. Skill `"on"` and `"off"` map directly; any other value gives locked. Agent: in `deniedAgents` gives off, else unset. MCP: only `project` gets a segment, `off` when disabled for that repo, else `on`; the unit is `read-only` with reason "switch it in Claude Code with /mcp (M5)".
- [ ] **Step 5:** Run `pnpm vitest run packages/claude-cli packages/context-model && pnpm typecheck`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(context-model): unit list from local sources`.

### Task 4: Search, chips, scoring, sorting

**Files:** Create `packages/context-model/src/query.ts`, `query.test.ts`, `list.ts`, `list.test.ts`.

**Interfaces:**
- Produces:
  - `interface Query { text: string; kinds: readonly Kind[]; states: readonly ('active' | 'inactive' | 'not-installed')[]; plugin?: string; marketplace?: string; scope?: ScopeName; favOnly: boolean }`.
  - `parseQuery(line: string): Query` reads typed filters `type:`, `is:active|inactive|not-installed|fav`, `plugin:`, `marketplace:`, `scope:`. Commas join values. Unknown keys stay in the text.
  - `formatQuery(q: Query): string` is the inverse, so chips and the line stay in sync.
  - `type SortId = 'best' | 'az' | 'popularity' | 'most-used' | 'cost' | 'least-used' | 'recent'`.
  - `interface Usage { counts: Readonly<Record<string, number>>; partial: boolean }`.
  - `interface Row { unit: Unit; metric: string; score: number }`.
  - `interface ListView { favorites: Row[]; rest: Row[]; counts: { kinds: Record<Kind | 'all', number>; states: Record<'active' | 'inactive' | 'not-installed', number> }; sort: SortId }`.
  - `listView(units: readonly Unit[], q: Query, sort: SortId | null, usage: Usage | null): ListView`.
  - `defaultStates(units, text): Query['states']`.

Rules (spec 6, 6.0 to 6.2):
- Kinds combine with OR, states with OR, and groups with AND.
- Each chip's count applies every other active filter but not its own group.
- An empty kinds list means All.
- `sort === null` gives `best` with text and `az` without.
- Best match: an exact name scores 100, a name prefix 80, a name substring 60, a word in the description 30, and no match drops the unit. Ties go to favorites, then active units.
- Popularity: units without a count go last and show "—". A skill uses its plugin's count.
- Most used: a plugin sums its parts.
- Least used: active units with 0 calls only, heaviest cost first.
- Recent: `addedAt`, newest first.
- Metric text examples: `12 calls`, `~1.2k tok`, `3,474 installs`, `2026-11-28`.
- `not-installed` stays off by default. It switches on when the text has no installed match.

- [ ] **Step 1:** Write the failing tests.
  - `parseQuery and formatQuery round-trip` on `"review type:skill,agent is:active plugin:caveman"`.
  - `non-matching units are gone` (anti-goal: "jibrish" gives 0 rows).
  - `chip counts ignore their own group`.
  - `plugin: filter narrows skills to that plugin`.
  - `marketplace: filter narrows skills by their plugin's marketplace`.
  - `favorites split out and follow the same order`.
  - Each of the seven sorts, with its metric text.
  - `not-installed turns on when no installed match`.
  - `6,000 units filter, score and sort under 50 ms` (Review Focus 1). Build synthetic units, take the median of 5 runs, assert `< 50`.
- [ ] **Step 2:** Run `pnpm vitest run packages/context-model`. Expected: FAIL.
- [ ] **Step 3:** Implement. Lowercase the name and description once per call.
- [ ] **Step 4:** Run `pnpm vitest run packages/context-model`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(context-model): search, chips, scoring and sort orders`.

### Task 5: The webview

**Files:** Create package `packages/webview-context` (`package.json` `@fleet/webview-context`, `vite.config.ts` writing `dist/context.js`, `tsconfig.json`, `src/main.ts`, `app.ts`, `messages.ts`, `styles.ts`, `app.test.ts`, `messages.test.ts`). Copy the build and test patterns from `packages/webview-agent-view`.

**Interfaces:**
- Consumes: `listView`, `parseQuery`, `formatQuery`, `Unit`, `SortId`, `Usage` from `@fleet/context-model`.
- Produces:
  - `type ToWebview = { type: 'data'; units: Unit[]; usage: Usage | null; repos: string[]; repo: string | null; notes: string[]; refreshedAt: number } | { type: 'ui'; ui: CatalogUi } | { type: 'busy'; unitId: string; busy: boolean }`.
  - `interface CatalogUi { line: string; sort: SortId | null; favoritesOpen: boolean; expanded: string | null }`.
  - `type FromWebview = { type: 'ready' } | { type: 'ui'; ui: CatalogUi } | { type: 'toggle'; unitId: string; scope: ScopeName } | { type: 'favorite'; unitId: string } | { type: 'add'; unitId: string; scope: ScopeName } | { type: 'move'; unitId: string; from: ScopeName; to: ScopeName } | { type: 'clear'; unitId: string } | { type: 'repo'; repo: string | null } | { type: 'add-repo' } | { type: 'refresh' } | { type: 'import-usage' }`.
  - Guards `parseToWebview(json: unknown): ToWebview | null` and `parseFromWebview(json: unknown): FromWebview | null`.

The layout follows the mockup and spec 6:
- A search line with the sort button `⇅ <label> ▾`.
- Chips with live counts, plus pickers for plugin, marketplace and scope (type-ahead lists from the units).
- A favorites header `▾ ★ Favorites (n)` that folds to one line.
- Rows: star, kind tag, name, via, amber metric, cost, then the scope toggle, a dimmed plain switch, or `+ Add`.
- An expanded line: description, a scope table across repositories, parts, per-part cost, usage, and actions.

Scope toggle:
- One button per scope the unit has: U, P, L.
- Classes `on`, `off`, `unset`, `locked`.
- `title` names the scope and file, and says which scope decides.
- With repo `null`, the P and L buttons are disabled with title "Open a folder to use project and local scopes".
- Clicking any key action stops propagation, so the row does not expand.

- [ ] **Step 1:** Write the failing tests (happy-dom).
  - `typing filters rows live` (one keystroke gives fewer rows).
  - `clicking a chip updates the line text`.
  - `favorites header folds and posts ui`.
  - `scope segment click posts toggle with scope`.
  - `segments disabled without repo` (Review Focus 4).
  - `plugin-only switch is dimmed and says "only with its plugin: <p>"`.
  - `+ Add posts add only after the confirm shows the command` (the confirm is in the webview and shows `claude plugin install <id> --scope <s>`).
  - `metric shows in amber per sort`.
  - Guards reject unknown message types.
- [ ] **Step 2:** Run `pnpm vitest run packages/webview-context`. Expected: FAIL.
- [ ] **Step 3:** Implement with Lit. Use CSSOM styles as in the agent view: no inline `style` attributes, because the CSP forbids them.
- [ ] **Step 4:** Run `pnpm vitest run packages/webview-context && pnpm --filter @fleet/webview-context build`. Expected: PASS, and `dist/context.js` exists.
- [ ] **Step 5:** Commit `feat(webview-context): B1 catalog view`.

### Task 6: The extension, read-only

**Files:** Create `extensions/claude-context` (`package.json`, `esbuild.mjs`, `.vscode-test.mjs`, `.vscodeignore`, `tsconfig*.json`, `README.md`, `CHANGELOG.md`, `LICENSE`, `src/extension.ts`, `src/panel.ts`, `src/loader.ts`, `src/loader.test.ts`, `src/store.ts`, `test/catalog.test.ts`). Modify the root `tsconfig.json` references.

**Interfaces:**
- Consumes: Task 2 runners, Task 3 readers and `buildUnits`, Task 5 messages.
- Produces:
  - `interface LoadDeps { exec: Exec; home: string; repo: string | null; cache: DetailsCache; now: () => number }`.
  - `load(deps: LoadDeps): Promise<{ units: Unit[]; notes: string[] }>`.
  - `interface DetailsCache { get(key: string): PluginDetails | undefined; set(key: string, value: PluginDetails): void }`, keyed `id@version`, backed by `globalState`.
  - `CatalogStore` with `favorites`, `ui`, `repos`, and the available-list cache plus its time, all in `globalState`.

Manifest:
- `name` `claude-context`, `displayName` "Context (working name)", publisher `fleet-placeholder`.
- Commands `context.open` "Context: Open catalog" and `context.refresh` "Context: Refresh".
- Activation `onCommand:context.open` and `onWebviewPanel:context.catalog`.
- `fleet.vsixRequires: ["extension/dist/webview/context.js"]`.
- The test env sets `HOME` and `FLEET_HOME` to temp folders and `FLEET_CLAUDE` to `false`. The extension reads the `claude` command from `FLEET_CLAUDE` (as `main.ts` does) so tests never run the real CLI.

Loading:
- All sources load in parallel. Each failure becomes a note, such as "Available plugins: <message>", and the other sources still show (Review Focus 2).
- Details load only for installed plugins, at most 4 at once, with misses only. The first paint does not wait for them: the panel posts again as they arrive.
- The available list is cached and refreshed on Refresh or when older than 24 h. The UI shows "refreshed <time>".

"This repository":
- The workspace folder of the active editor, or the header picker's choice, which wins.
- The repository list is workspace folders, plus repositories added by hand, plus repository roots from a verified Fleet service's `/snapshot` (`state.agents` and `state.history` `repo.root`) when one answers.

- [ ] **Step 1:** Write the failing tests.
  - `loader.test.ts`: `a failing available list leaves installed units and adds a note`, `details are cached by id@version`, `no repo gives user scope only`.
  - `test/catalog.test.ts` (VS Code): `Context: Open catalog opens one panel`, and `the panel gets data with units` (fake `claude` gives errors, so own skills come from a temp `HOME` holding one skill).
- [ ] **Step 2:** Run `pnpm vitest run extensions/claude-context`, then `pnpm --filter claude-context test`. Expected: FAIL.
- [ ] **Step 3:** Implement. Build the panel HTML with a CSP nonce, as `extensions/claude-fleet/src/agent-view-panel.ts` does.
- [ ] **Step 4:** Run the same commands, then `pnpm package`. Expected: PASS; the VSIX content check passes for `claude-context`.
- [ ] **Step 5:** Commit `feat(claude-context): read-only catalog extension`.

### Task 7: Effective-state rule wired from the spike

**Files:** Modify `extensions/claude-context/src/loader.ts` and `loader.test.ts`.

- For plugins, `effective` comes from Claude Code's own `enabled` on the `plugin list` row run in the repository, when present. Otherwise it comes from `effectiveState(segments, MERGE)`.
- `MERGE` is the S15 verdict, a const with a comment linking `docs/spikes/s15-scope-merge.md`.
- [ ] **Step 1:** Write the failing test `plugin effective state prefers the CLI flag over computed segments`.
- [ ] **Step 2:** Run `pnpm vitest run extensions/claude-context`. Expected: FAIL.
- [ ] **Step 3:** Implement the rule.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claude-context): effective state from Claude Code`.

### Task 8: Scope toggle writes, toast and Undo

**Files:** Create `packages/claude-cli/src/settings-edit.ts`, `settings-edit.test.ts`, `packages/claude-cli/src/plugin-commands.ts`, `plugin-commands.test.ts`. Create `extensions/claude-context/src/actions.ts`, `actions.test.ts`.

**Interfaces:**
- Produces:
  - `setEntry(file: string, path: readonly string[], value: string | boolean | undefined): void | Error`. `undefined` removes the key. It creates the file and its folder when missing. It returns an Error for unparsable JSON, a non-object root, or a failed write.
  - `setDeniedAgent(file, name, denied: boolean): void | Error` adds or removes `Agent(<name>)` in `permissions.deny` and keeps other entries.
  - `pluginCommand(exec, verb: 'enable' | 'disable' | 'install' | 'uninstall', id, scope, cwd: string | null): Promise<void | Error>` runs `claude plugin <verb> <id> --scope <scope>` with `cwd`. User scope runs in the home folder.
  - `commandText(verb, id, scope): string`, shown in confirms.
  - `toggle(unit, scope, deps): Promise<{ undo: () => Promise<void | Error> } | Error>` (in `actions.ts`).

Toggle rules:
- A click on `on` writes `off`. A click on `off` writes `on`. A click on `unset` writes the opposite of the current effective state.
- Plugins go through `pluginCommand` (enable or disable). Own skills go through `setEntry(['skillOverrides', name])`. Own agents go through `setDeniedAgent`.
- `locked` and `read-only` never write.
- Undo restores the previous segment. To return a scope to `unset`, it removes the key: `enabledPlugins.<id>` or `skillOverrides.<name>` through `setEntry(…, undefined)`, or the deny entry. Undo is the only path that unsets; "Clear from other places" (Task 9) is the other.
- After each write, the extension reloads and posts data again.
- The toast is `showInformationMessage("Turned <on|off> in <scope> · <repo name>", "Undo")`.
- On failure it shows `showErrorMessage` with the command's message, and the list stays as it was.

- [ ] **Step 1:** Write the failing tests.
  - `setEntry keeps unknown keys`.
  - `setEntry removes a key with undefined`.
  - `setEntry refuses invalid JSON and leaves the file byte-identical` (Review Focus 3).
  - `setEntry creates .claude/ when missing`.
  - `setEntry returns an Error on a read-only file` (chmod 0444, skipped as root).
  - `setDeniedAgent adds and removes, keeps other deny rules`.
  - `pluginCommand passes --scope and cwd` (fake Exec).
  - `toggle on unset writes opposite of effective`.
  - `undo of a write from unset removes the key`.
  - `toggle refuses locked name-only skill`.
  - `toggle refuses managed plugin`.
- [ ] **Step 2:** Run `pnpm vitest run packages/claude-cli extensions/claude-context`. Expected: FAIL.
- [ ] **Step 3:** Implement. Atomic write: write `<file>.tmp-<pid>`, then rename.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claude-context): scope toggle with undo`.

### Task 9: Add, Move, Clear from other places

**Files:** Modify `extensions/claude-context/src/actions.ts` and `actions.test.ts`, `packages/webview-context/src/app.ts` and `app.test.ts`.

**Interfaces:**
- Produces:
  - `addPlugin(id, scope, deps)`.
  - `movePlugin(id, from, to, deps)`, which installs at `to` and then uninstalls at `from`. If the install fails, it stops and uninstalls nothing.
  - `places(id, deps): Place[]`, one per scope and known repository where the plugin is installed or enabled.
  - `clearPlaces(id, places: readonly Place[], deps): Promise<Result[]>`, which uninstalls where installed and removes the `enabledPlugins` key where only enabled. It runs per repository with that repository as `cwd`.

Confirms:
- Every one lists the exact `commandText` lines and the settings files, and runs only after OK.
- Add and Move use a webview dialog; Clear uses a checkbox list in the expanded line.
- Each result shows per place. One failure does not stop the others.
- Move and Clear apply to plugins only.

- [ ] **Step 1:** Write the failing tests.
  - `move stops when install fails`.
  - `clear runs each place in its repository and reports each result`.
  - `clear removes enabled-only entries without uninstall`.
  - Webview: `clear lists places with checkboxes and posts only checked`.
- [ ] **Step 2:** Run `pnpm vitest run extensions/claude-context packages/webview-context`. Expected: FAIL.
- [ ] **Step 3:** Implement the actions and the confirms.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claude-context): add, move and clear plugins across scopes`.

### Task 10: Fleet usage counter and `GET /usage`

**Files:** Create `packages/model/src/usage.ts`, `usage.test.ts`, `packages/fleet-service/src/usage-store.ts`, `usage-store.test.ts`. Modify `packages/fleet-service/src/server.ts`, `server.test.ts`, `index.ts` (export `verifiedHealth`), and regenerate the committed `claude-plugins/fleet/bin/fleet-service.cjs` through `pnpm build`.

**Interfaces:**
- Produces:
  - `usageKeyOf(toolName: string, input: ToolInput): string | null`. `Skill` gives `skill:<input.skill>`. `Agent` and `Task` give `agent:<input.subagent_type>`. `mcp__<server>__<tool>` gives `mcp:<server>`, with `<server>` kept raw (a plugin server stays `plugin_<plugin>_<server>`). Anything else gives null.
  - `type UsageDays = Readonly<Record<DayKey, Readonly<Record<string, number>>>>`.
  - `addUsage(days, day, key): UsageDays` keeps 35 days.
  - `loadUsage(home, log)` and `saveUsage(home, days)` use `usage.json` through `versioned-file.ts`, version 1.
  - Route `GET /usage` (token) returns `{ protocol: 2, days }`.
  - `fetchUsage(info: ServiceInfo, timeoutMs): Promise<UsageDays | null>` in `fleet-service/src/usage-client.ts`, exported. It returns null on 404 or any failure.

Counting:
- It happens in `emit` for `PreToolUse` only, and writes on the same debounce as stats.
- `PROTOCOL_VERSION` stays 2.
- The service keeps the raw server part, so names with `_` never need splitting. `usageKeyFor` (Task 3) builds the same raw form from the plugin and server names.

- [ ] **Step 1:** Write the failing tests.
  - `usageKeyOf` cases: `Skill {skill:'superpowers:writing-plans'}` gives `skill:superpowers:writing-plans`; `Agent {subagent_type:'Explore'}` gives `agent:Explore`; `mcp__github__get_issue` gives `mcp:github`; `Bash` gives null.
  - `addUsage drops days older than 35`.
  - `GET /usage returns counts after PreToolUse hooks`.
  - `GET /usage needs the token`.
  - `protocol stays 2`.
  - `usage.json newer version is never overwritten` (reuse the stats-store pattern).
- [ ] **Step 2:** Run `pnpm vitest run packages/model packages/fleet-service`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `pnpm vitest run packages/model packages/fleet-service && pnpm build && git status --short claude-plugins/fleet`. Expected: PASS, and `bin/fleet-service.cjs` is modified (commit it).
- [ ] **Step 5:** Commit `feat(fleet-service): usage counter and GET /usage`.

### Task 11: Usage in the catalog, and the one-time import

**Files:** Create `extensions/claude-context/src/usage.ts`, `usage.test.ts`. Modify `loader.ts`, `panel.ts`, and `packages/webview-context/src/app.ts`.

**Interfaces:**
- Produces:
  - `readUsage(env, store): Promise<Usage | null>`. It tries `readServiceInfo(fleetHome(env))`, then `verifiedHealth`, then `fetchUsage`, and sums the last 30 days.
  - `importTranscripts(projectsDir: string, sinceMs: number): Promise<Record<string, number>>` reads `*.jsonl` lines. For each `tool_use` with `name` `Skill`, `Agent` or `mcp__…`, it maps the tool through `usageKeyOf`. It skips lines that fail to parse, and never throws.
  - Imported counts are stored in `globalState` with their date.

Rules:
- With Fleet present, the usage is Fleet's.
- Without Fleet, usage is the import when one was done, marked `partial: true`; otherwise it is null.
- When usage is null, the sort menu marks "Most used" and "Least used" as "needs Fleet or an import", and the expanded line offers "Import past usage (reads your session files once)".
- The import runs only after a modal confirm.

- [ ] **Step 1:** Write the failing tests.
  - `no service file gives null`.
  - `service without /usage (404) gives null`.
  - `sums the last 30 days`.
  - `importTranscripts counts Skill and mcp tool uses and skips bad lines` (temp folder fixture with 3 lines, one broken).
- [ ] **Step 2:** Run `pnpm vitest run extensions/claude-context`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(claude-context): usage from Fleet or a one-time import`.

### Task 12: Docs and proof

**Files:** Modify `extensions/claude-context/README.md` and the root `README.md` (one line and link). Create `docs/m5-proof.md`.

- [ ] **Step 1:** Write the README: what it does, scopes and the toggle, what is read-only and why (MCP, plugin parts, managed and synced), the Fleet link, and the privacy line ("reads local files; runs `claude plugin` commands; nothing leaves the machine").
- [ ] **Step 2:** Run `pnpm check && pnpm check:mod && pnpm package`. Expected: all pass; write the counts into the proof.
- [ ] **Step 3:** List the owner checks in `docs/m5-proof.md`:
  - open the catalog and search "jibrish" (0 rows);
  - toggle a plugin's L in this repository, see the toast, and Undo;
  - "+ Add" confirm shows the command;
  - Clear lists every place;
  - "Most used" with Fleet running;
  - the S15 skill check.
- [ ] **Step 4:** Commit `docs: Context catalog docs and M5 proof`.
