# Context Clarity and Row Undo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Context tab says in words what each control does, shows the result of a click on the row, lets the owner undo a whole row after a confirm, blocks one plugin skill per scope, and gives every row a unique id.

**Architecture:** The webview (`packages/webview-context`) stays a dumb view: it posts a unit id and a scope, and draws what the host sends. The host (`extensions/herd/src/context`) owns every write, the per-row undo records and the log. Settings edits go through `packages/claude-cli/src/settings-edit.ts`; plugin on and off go through `claude plugin`.

**Tech Stack:** TypeScript (strict), Node 24, pnpm workspace, vitest, happy-dom, lit, VS Code extension API, `@vscode/test-cli`.

**Spec:** `docs/superpowers/specs/2026-12-21-context-clarity-and-undo-design.md`. Read it first; this plan argues from it.

## Global Constraints

- Work on branch `herd-context-clarity-undo`, made from `main`. Do not commit on `main`.
- Type-safe code: no `any`, no `unknown` escape hatches, no untyped casts. Parse outside data with the guards in `@herd/model` (`isRecord`, `str`, `bool`, `num`).
- Text from settings files and plugin names is data. The webview writes it through lit templates only. No `unsafeHTML`, no inline styles: CSS lives in `packages/webview-context/src/styles.ts`.
- The host trusts only what it computed. From the webview it accepts a unit id, a scope and a repository. It never accepts a file path, a rule text or an undo list.
- Every settings write goes through `edit()` in `settings-edit.ts` (atomic rename, refuses a file that does not parse, refuses a symlink that leaves the repository).
- Tests never run the real `claude` CLI and never touch the real home. Use the fake `exec` and temp folders that the existing tests use.
- UI copy, exact values from the spec: segment icons `✓` on, `✕` off, `–` not set. Move button text "Move from User to Project". Undo icon `↶`. Confirm buttons "Undo row" and "Cancel". Block wording "blocked: Claude cannot run it. It stays listed and still costs context."
- The success toast for a segment click is removed. Error toasts stay.
- Each task ends green on: its own tests, `pnpm lint`, `pnpm typecheck`. Then run `pnpm build`; if `git status` shows a changed generated file under `claude-plugins/herd`, commit it with the task.
- Commit messages follow the repo style (`feat(webview-context): …`) and end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Writing style for docs, comments and UI copy: short sentences, plain words, no em dashes.

## Review Focus

Each line names an input the spec implies and the task whose tests pin it.

1. Two fast clicks on one segment: the second click arrives while the row is saving. It writes nothing and the row says to wait. Task 3.
2. A settings file changed by hand between a click and Undo (the scope holds another value, or the file no longer parses): Undo writes the recorded value or shows the file error on the row. It never writes a broken file. Task 5.
3. An existing deny rule in wildcard form (`Skill(wizard *)`) or for another tool (`Bash(rm *)`): it is not shown as a block, and a block or unblock keeps it. Task 4.
4. A stored favorite with an old part id when two marketplaces ship the same plugin name, or while plugin details still load: the favorite stays as it is. No guess. Task 1.
5. Undo confirmed after the repository picker changed: the host refuses with "The repository changed; open the dialog again" and writes nothing. Task 5.

---

### Task 1: Unique part ids

**Files:**
- Modify: `packages/context-model/src/unit.ts` (the `part` function in `pluginUnits`)
- Modify: `packages/webview-context/src/app.ts` (`renderDetail`, the `parts` filter)
- Modify: `extensions/herd/src/context/store.ts`, `extensions/herd/src/context/panel.ts` (`reload`)
- Test: `packages/context-model/src/unit.test.ts`, `packages/webview-context/src/app.test.ts`, `extensions/herd/src/context/store.test.ts`

**Interfaces:**
- Produces: part unit ids of the form `<kind>:<plugin id>/<part>`, where `<plugin id>` is the id from `claude plugin list` (`name@marketplace`, or `name` when the id has no `@`). Example: `skill:mattpocock-skills@claude-plugins-official/wizard`. `usageKey` does not change.
- Produces: `CatalogStore.migrateFavorites(unitIds: readonly string[]): string[]` (returns the stored list after the move).

- [ ] **Step 1: Write the failing tests**

`unit.test.ts`:

```ts
it('parts of two marketplaces with one plugin name get different ids', () => {
  const installed = [row({ id: 'mp@official' }), row({ id: 'mp@other' })];
  const units = buildUnits(sources({ installed, details: { 'mp@official': { ...DETAILS, skills: ['wizard'] }, 'mp@other': { ...DETAILS, skills: ['wizard'] } } }), 'per-entry');
  const ids = units.map((u) => u.id);
  expect(ids).toContain('skill:mp@official/wizard');
  expect(ids).toContain('skill:mp@other/wizard');
  expect(new Set(ids).size).toBe(ids.length);
});
```

`app.test.ts`: `'draws every row when two marketplaces ship one plugin name'`. Send data in three steps (plugins only; parts of `mp@official`; parts of both), six parts each, ids as above. Assert `qa('.row').length` equals the unit count after each step. Second test: `'a plugin detail lists only its own marketplace parts'`: expand `plugin:mp@official`, assert `.detail .parts li` count is 6.

`store.test.ts`:

```ts
it('moves an old part favorite when exactly one unit matches', () => {
  // stored: ['skill:mp/wizard', 'plugin:mp@official', 'skill:own/user/pr']
  expect(store.migrateFavorites(['plugin:mp@official', 'skill:mp@official/wizard'])).toEqual(['skill:mp@official/wizard', 'plugin:mp@official', 'skill:own/user/pr']);
});
it('keeps an old part favorite when two units match, or none', () => {
  expect(store.migrateFavorites(['skill:mp@official/wizard', 'skill:mp@other/wizard'])).toContain('skill:mp/wizard');
  expect(store.migrateFavorites([])).toContain('skill:mp/wizard');
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run packages/context-model/src/unit.test.ts packages/webview-context/src/app.test.ts extensions/herd/src/context/store.test.ts`
Expected: the new tests FAIL (ids without marketplace; 13 rows of 17; `migrateFavorites` missing).

- [ ] **Step 3: Implement**

- `unit.ts`: build the part id from the plugin `id`, not from `name`.
- `app.ts` `renderDetail`: a part belongs to the plugin when `p.plugin === u.name && p.marketplace === u.marketplace`.
- `store.ts` `migrateFavorites`: a stored id is old when it is not in `unitIds` and matches `^(skill|agent|mcp):([^@/]+)/(.+)$`. Its candidates are the unit ids that match `<kind>:<plugin>@<anything>/<part>`. With exactly one candidate, replace the stored id in place. Write the memento only when the list changed.
- `panel.ts` `reload`: call `store.migrateFavorites` once, with the final `load()` result, before `publish(result)`. Never call it from `onProgress`.
- Update fixtures in the three test files that still use the old part id form where they go through `buildUnits`.

- [ ] **Step 4: Run the tests, lint and typecheck**

Run: `pnpm vitest run packages/context-model packages/webview-context extensions/herd/src/context && pnpm lint && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/context-model packages/webview-context extensions/herd/src/context
git commit -m "fix(context-model): part ids carry the marketplace, so rows are unique"
```

---

### Task 2: Move buttons in words, segment icons

**Files:**
- Modify: `packages/webview-context/src/app.ts` (`renderControl`, `renderDetail`), `packages/webview-context/src/styles.ts`
- Test: `packages/webview-context/src/app.test.ts`

**Interfaces:**
- Produces (module constants in `app.ts`, used by Tasks 4 and 5): `SCOPE_TITLE: Record<ScopeName, string>` = `{ user: 'User', project: 'Project', local: 'Local' }`; `SEG_ICON: Record<Seg, string>` = `{ on: '✓', off: '✕', unset: '–', locked: '•' }`; `SCOPE_REACH: Record<ScopeName, string>` = `{ user: 'everywhere', project: 'for this repository, everyone', local: 'for this repository, just you' }`.

- [ ] **Step 1: Write the failing tests**

```ts
test('move buttons say the scopes in words and have a tooltip', async () => {
  await show(dataMsg(), { type: 'ui', ui: { ...DEFAULT_UI, expanded: caveman.id } });
  const b = el('[data-act="move"][data-to="project"]');
  expect(b.textContent.trim()).toBe('Move from User to Project');
  expect(b.getAttribute('title')).toBe('Installs in .claude/settings.json: project (this repository, everyone). Then removes from ~/.claude/settings.json.');
});
test('a segment shows its letter and an icon for on, off and not set', async () => {
  await show(dataMsg());
  const row = '.row[data-id="skill:own/user/pr"]';   // user off, project on, local unset
  expect(text(`${row} [data-scope="user"]`)).toBe('U ✕');
  expect(text(`${row} [data-scope="project"]`)).toBe('P ✓');
  expect(text(`${row} [data-scope="local"]`)).toBe('L –');
});
test('a segment tooltip and aria-label say what a click does', async () => {
  await show(dataMsg());
  const p = el('.row[data-id="plugin:caveman@mk"] [data-scope="project"]');   // unset, effective on
  expect(p.getAttribute('title')).toContain('Click: turn off for this repository, everyone');
  expect(p.getAttribute('aria-label')).toBe(p.getAttribute('title'));
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run packages/webview-context/src/app.test.ts`
Expected: the three new tests FAIL.

- [ ] **Step 3: Implement**

- Button text: `` `Move from ${SCOPE_TITLE[from]} to ${SCOPE_TITLE[to]}` ``. Title: `` `Installs in ${SCOPE_FILE[to]}: ${SCOPE_NAME[to]}. Then removes from ${SCOPE_FILE[from]}.` ``
- Segment text: `` `${LETTER[s]} ${SEG_ICON[seg]}` ``. Append to the existing title, for a segment that is not disabled: `` ` Click: turn ${next} ${SCOPE_REACH[s]}.` `` where `next` is `off` for `on`, `on` for `off`, and for `unset` the opposite of `u.effective` (`effective === false` gives `on`). Set `aria-label` to the title.
- `styles.ts`: `.st button` padding `0 7px`; `.acts` already wraps. Keep the colours.
- Update older tests that read the segment text or the move button text.

- [ ] **Step 4: Run the tests, lint and typecheck**

Run: `pnpm vitest run packages/webview-context && pnpm lint && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/webview-context
git commit -m "feat(webview-context): move buttons in words, on/off/not-set icons on scope segments"
```

---

### Task 3: Click feedback on the row, and a log

**Files:**
- Modify: `packages/webview-context/src/messages.ts`, `packages/webview-context/src/app.ts`, `packages/webview-context/src/styles.ts`
- Create: `extensions/herd/src/context/data-message.ts`, `extensions/herd/src/context/data-message.test.ts`
- Modify: `extensions/herd/src/context/panel.ts`, `extensions/herd/src/context/register.ts`, `extensions/herd/src/extension.ts` (probe)
- Test: `packages/webview-context/src/messages.test.ts`, `packages/webview-context/src/app.test.ts`, `extensions/herd/src/context/data-message.test.ts`, `extensions/herd/test/context.test.ts`

**Interfaces:**
- Produces: `ToWebview` gains `{ readonly type: 'note'; readonly unitId: string; readonly kind: 'ok' | 'error'; readonly text: string }`.
- Produces: `PanelDeps.log: (line: string) => void`.
- Produces: `CatalogPanel.handle(message: FromWebview): Promise<void>` (public; the old private `onMessage` renamed). `HerdTestProbe.contextSend: (message: FromWebview) => Promise<void>`.
- Produces: private `CatalogPanel.note(unitId: string, kind: 'ok' | 'error', text: string): void`, used by Tasks 4 and 5.
- Produces: `FromWebview` gains `{ readonly type: 'dropped'; readonly messageType: string }`. The webview posts it when `parseToWebview` returns `null` for a message that has a string `type`.
- Produces: `extensions/herd/src/context/data-message.ts` with `dataMessage(input: DataInput): DataMessage`, the pure body of today's `sendData`. `DataInput` holds `units`, `notes`, `refreshedAt`, `favorites`, `usage`, `repos`, `repo` and `importedAt: number | undefined`. Task 5 adds `undo` to it.

- [ ] **Step 1: Write the failing tests**

`messages.test.ts`: `parseToWebview({ type: 'note', unitId: 'x', kind: 'ok', text: 't' })` returns the same object; `kind: 'loud'` returns `null`.

`app.test.ts`:

```ts
test('an ok note shows on the row and goes away after 4 s', async () => {
  vi.useFakeTimers();
  await show(dataMsg(), { type: 'note', unitId: own.id, kind: 'ok', text: 'Turned off in project · api' });
  expect(text(`.row[data-id="${own.id}"] .rownote.ok`)).toBe('Turned off in project · api');
  vi.advanceTimersByTime(4000);
  await view.updateComplete;
  expect(q(`.row[data-id="${own.id}"] .rownote`)).toBeNull();
});
test('an error note stays until the next click on that row', async () => {
  await show(dataMsg(), { type: 'note', unitId: own.id, kind: 'error', text: 'Cannot change project settings' });
  expect(q(`.row[data-id="${own.id}"] .rownote.error`)).not.toBeNull();
  await click(`.row[data-id="${own.id}"] [data-scope="local"]`);
  expect(q(`.row[data-id="${own.id}"] .rownote`)).toBeNull();
});
test('a busy row shows "saving…" and its segments are disabled', async () => {
  await show(dataMsg(), { type: 'busy', unitId: own.id, busy: true });
  expect(text(`.row[data-id="${own.id}"] .saving`)).toBe('saving…');
  expect(el(`.row[data-id="${own.id}"] [data-scope="user"]`).hasAttribute('disabled')).toBe(true);
});
```

`app.test.ts`, one more: `'a message that does not parse is reported to the host'`: `view.receive({ type: 'data', units: 'nope' })` posts `{ type: 'dropped', messageType: 'data' }`; `view.receive(42)` posts nothing.

`data-message.test.ts`: `'the webview accepts what the host sends'`. Build units with `buildUnits` (a plugin with details, its parts, an own skill, an own MCP server), then for each of `usage: null`, `usage: { counts: { 'skill:pr': 2 }, partial: true }` with `importedAt` set, and `repo: null`: `expect(parseToWebview(JSON.parse(JSON.stringify(dataMessage(input))))).not.toBeNull()`. Also: the partial case has exactly one note that starts with `Usage: partial, imported `.

`extensions/herd/test/context.test.ts` (extend `Probe` with `contextSend`, and `UnitLike` with `segments`):

```ts
test('a toggle on an own skill changes the row data and stays busy until the reload', async () => {
  await vscode.commands.executeCommand('herd.openContext');
  await until(() => dataOf(probe)?.units.some((u) => u.id === 'skill:own/user/vt-skill') === true, 10_000, 'own skill');
  await probe.contextSend({ type: 'toggle', unitId: 'skill:own/user/vt-skill', scope: 'user' });
  // contextSend resolves after the write and the reload, so the data is already new.
  assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === 'skill:own/user/vt-skill')?.segments.user, 'off');
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run packages/webview-context && pnpm --filter ./extensions/herd run test`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement the webview side**

- `messages.ts`: the `note` message and its parse.
- `app.ts`: `private readonly rowNotes = new Map<string, { kind: 'ok' | 'error'; text: string }>()`. An `ok` note is deleted by a 4000 ms timer; clear the timers in `disconnectedCallback`. A segment click deletes that row's note before it posts. Draw `<span class="rownote ok|error">` on line 1 after the cost, before the control. A busy row draws `<span class="saving">saving…</span>` in the same place.
- `styles.ts`: `.rownote`, `.rownote.error` (uses `--red`), `.saving` (uses `--dim`).

- [ ] **Step 4: Implement the host side**

- `panel.ts` `toggle`: run the write and the reload inside one `whileBusy`, so `busy: false` is sent after the new `data`. Remove the success toast and its Undo. On success: `this.note(unitId, 'ok', \`Turned ${on ? 'on' : 'off'} in ${scope} · ${where}\`)`. On error: `this.note(unitId, 'error', message)` and `showErrorMessage`.
- Every early return in `toggle` gets a reason: no data or no unit gives the note "This row is out of date. Refresh and try again."; a busy unit gives "Wait for the current change to finish".
- Log lines through `deps.log`, one per step, all starting with `toggle <unitId> <scope>:` then `received`, `refused: <reason>`, `wrote on|off`, `failed: <first line>`, `reloaded: before <JSON segments> after <JSON segments>`.
- `data-message.ts`: move the body of `sendData` there without a behaviour change; `sendData` calls it.
- `panel.ts` `handle`: `case 'dropped'` logs `webview dropped a <messageType> message`. `app.ts` `receive` posts `dropped` as the Interfaces block says.
- `register.ts`: `const channel = vscode.window.createOutputChannel('Herd Context')`, pass `log: (line) => { channel.appendLine(\`${new Date().toISOString()} ${line}\`); }`, and dispose the channel with the other disposables.
- `extension.ts`: `contextSend: async (message) => { await CatalogPanel.open?.handle(message); }` on the probe.

- [ ] **Step 5: Add the Review Focus test (two fast clicks)**

In `extensions/herd/test/context.test.ts`:

```ts
test('a second click while the row saves writes nothing', async () => {
  const first = probe.contextSend({ type: 'toggle', unitId: 'skill:own/user/vt-skill', scope: 'user' });
  const second = probe.contextSend({ type: 'toggle', unitId: 'skill:own/user/vt-skill', scope: 'user' });
  await Promise.all([first, second]);
  // One flip, not two: the earlier test left it off, so one flip gives on.
  assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === 'skill:own/user/vt-skill')?.segments.user, 'on');
});
```

- [ ] **Step 6: Run the tests, lint and typecheck**

Run: `pnpm vitest run packages/webview-context extensions/herd/src/context && pnpm --filter ./extensions/herd run test && pnpm lint && pnpm typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/webview-context extensions/herd
git commit -m "feat(herd): a scope click shows saving, the result and errors on the row, and logs each step"
```

- [ ] **Step 8: Owner check in the Extension Development Host (controller, not the implementer)**

Tasks 4 and 5 build on this click path, so the check comes now. The controller asks the owner to press F5 (launch config in `.vscode/launch.json`), open Context, click P on a plugin row and report: does the row show "saving…" and then `P ✕`, and what the "Herd Context" Output channel printed. Read the log like this:

- `reloaded:` shows different segments and the row changed: the old problem was the weak look. Go on.
- `reloaded:` shows different segments and the row did not change, or a `webview dropped` line shows: the fault is between host and webview.
- `reloaded:` shows equal segments: the fault is in the reload.

For the last two, debug with superpowers:systematic-debugging from that log line, and fix it before Task 4 starts.

---

### Task 4: Block one plugin skill

**Files:**
- Modify: `packages/claude-cli/src/settings-edit.ts`, `packages/claude-cli/src/local.ts`, `packages/claude-cli/src/types.ts`, `packages/claude-cli/src/index.ts`
- Modify: `packages/context-model/src/unit.ts`
- Modify: `packages/webview-context/src/messages.ts`, `packages/webview-context/src/app.ts`, `packages/webview-context/src/styles.ts`
- Modify: `extensions/herd/src/context/actions.ts`, `extensions/herd/src/context/panel.ts`
- Test: `packages/claude-cli/src/settings-edit.test.ts`, `packages/claude-cli/src/local.test.ts`, `packages/context-model/src/unit.test.ts`, `packages/webview-context/src/app.test.ts`, `packages/webview-context/src/messages.test.ts`, `extensions/herd/src/context/actions.test.ts`

**Interfaces:**
- Produces: `setDeniedSkill(file: string, name: string, denied: boolean, root: string | null): Error | undefined`. It adds or removes exactly `Skill(<name>)` in `permissions.deny`. `setDeniedAgent` keeps its signature.
- Produces: `ScopeSettings.deniedSkills: readonly string[]` (names from entries that match `^Skill\(([^() *]+)\)$`).
- Produces: `Unit.blocked?: Partial<Record<ScopeName, boolean>>`, set only on a plugin skill part, one key per scope that has a settings file in view. The rule name is `<plugin name>:<part name>`, for example `mattpocock-skills:wizard`. `blocked` does not change `effective`. The rule holds no marketplace, so two installed copies of one plugin name share it: a block on one row shows on both rows. This is Claude Code's rule format, not a choice.
- Produces: `FromWebview` gains `{ readonly type: 'block'; readonly unitId: string; readonly scope: ScopeName }`.
- Produces: `toggleBlock(unit: Unit, scope: ScopeName, deps: ToggleDeps): Promise<{ readonly blocked: boolean } | Error>`.
- Consumes: `CatalogPanel.note`, `whileBusy` with reload, `deps.log` (Task 3); `SCOPE_NAME`, `SCOPE_FILE`, `LETTER` (existing).

- [ ] **Step 1: Write the failing tests**

`settings-edit.test.ts`:

```ts
it('setDeniedSkill adds and removes one exact rule and keeps the others', () => {
  put(file, { permissions: { deny: ['Bash(rm *)', 'Skill(wizard *)', 'Agent(reviewer)'], allow: ['Read'] } });
  expect(setDeniedSkill(file, 'mp:wizard', true, null)).toBeUndefined();
  expect(read(file)).toEqual({ permissions: { deny: ['Bash(rm *)', 'Skill(wizard *)', 'Agent(reviewer)', 'Skill(mp:wizard)'], allow: ['Read'] } });
  expect(setDeniedSkill(file, 'mp:wizard', false, null)).toBeUndefined();
  expect(read(file)).toEqual({ permissions: { deny: ['Bash(rm *)', 'Skill(wizard *)', 'Agent(reviewer)'], allow: ['Read'] } });
});
```

`local.test.ts`: a file with `deny: ['Skill(mp:wizard)', 'Skill(wizard *)', 'Skill(a)b)', 'Agent(x)']` gives `deniedSkills` equal to `['mp:wizard']`.

`unit.test.ts`: with project settings `deniedSkills: ['superpowers:brainstorming']`, the unit `skill:superpowers@claude-plugins-official/brainstorming` has `blocked` equal to `{ user: false, project: true, local: false }` and `effective` equal to `true`. An own skill and a plugin agent have no `blocked`.

`actions.test.ts`:

```ts
it('toggleBlock writes the deny rule for a plugin skill and removes it again', async () => {
  const u = unitOf({ id: 'skill:mp@m/wizard', kind: 'skill', name: 'wizard', plugin: 'mp', marketplace: 'm', switchable: 'plugin-only', blocked: { user: false, project: false, local: false } });
  expect(await toggleBlock(u, 'project', deps())).toEqual({ blocked: true });
  expect(read(projectFile())).toEqual({ permissions: { deny: ['Skill(mp:wizard)'] } });
  expect(await toggleBlock({ ...u, blocked: { user: false, project: true, local: false } }, 'project', deps())).toEqual({ blocked: false });
  expect(calls).toEqual([]);   // no CLI call
});
it('toggleBlock refuses an own skill, a plugin agent, and project scope with no repository', async () => { /* three Error results, nothing written */ });
```

`messages.test.ts`: `parseFromWebview({ type: 'block', unitId: 'x', scope: 'local' })` round-trips; a unit with `blocked: { project: true }` parses; `blocked: { project: 'yes' }` makes the data message `null`.

`app.test.ts`:

```ts
test('a plugin skill row has block segments that post block, with the spec wording', async () => {
  const part = unit({ id: 'skill:caveman@mk/caveman-review', kind: 'skill', name: 'caveman-review', plugin: 'caveman', marketplace: 'mk', switchable: 'plugin-only', blocked: { user: false, project: true, local: false } });
  await show(dataMsg({ units: [caveman, part] }));
  const row = `.row[data-id="${part.id}"]`;
  expect(text(`${row} [data-block="project"]`)).toBe('P ⊘');
  expect(text(`${row} [data-block="user"]`)).toBe('U –');
  expect(el(`${row} [data-block="project"]`).getAttribute('title')).toContain('blocked: Claude cannot run it. It stays listed and still costs context.');
  expect(text(`${row} .tag-blocked`)).toBe('blocked');
  await click(`${row} [data-block="local"]`);
  expect(sent).toContainEqual({ type: 'block', unitId: part.id, scope: 'local' });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run packages/claude-cli packages/context-model packages/webview-context extensions/herd/src/context`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

- `settings-edit.ts`: move the body of `setDeniedAgent` into a private `setDenyRule(file, rule, denied, root)`. `setDeniedAgent` and `setDeniedSkill` call it.
- `local.ts` `readOne`: fill `deniedSkills`; add it to `EMPTY`.
- `unit.ts`: for a `skill` part, `blocked[scope] = scopes[scope].deniedSkills.includes(\`${name}:${partName}\`)` for each scope whose settings are not `null`.
- `actions.ts` `toggleBlock`: refuse unless `unit.kind === 'skill' && unit.plugin !== undefined && unit.blocked !== undefined`; refuse project and local with no repository; flip `unit.blocked[scope]` with `setDeniedSkill(file, \`${unit.plugin}:${unit.name}\`, next, root)`.
- `panel.ts`: `case 'block'` runs `toggleBlock` inside `whileBusy` with reload, like `toggle`. Notes: "Blocked in <scope> · <where>" and "Unblocked in <scope> · <where>". Log lines start with `block <unitId> <scope>:`.
- `app.ts`: a `plugin-only` skill row with `blocked` keeps its switch and adds `<span class="st blk">` with one button per key of `blocked`: text `` `${LETTER[s]} ${blocked ? '⊘' : '–'}` ``, `data-block=${s}`, disabled while busy or with no repository for P and L. Title: `` `${SCOPE_NAME[s]}, ${SCOPE_FILE[s]}: ${blocked ? 'blocked: Claude cannot run it. It stays listed and still costs context. Click: unblock.' : 'not blocked. Click: block. Claude then cannot run it. It stays listed and still costs context.'}` ``. A row with any blocked scope shows `<span class="tag-blocked">blocked</span>` after the name.
- Export `setDeniedSkill` from `packages/claude-cli/src/index.ts`.

- [ ] **Step 4: Run the tests, lint and typecheck**

Run: `pnpm vitest run packages/claude-cli packages/context-model packages/webview-context extensions/herd/src/context && pnpm lint && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Check local scope against the real CLI (scratch folder only)**

In a new empty git folder under the session scratchpad, write `.claude/settings.local.json` with `{ "permissions": { "deny": ["Skill(mattpocock-skills:wizard)"] } }`. Run there:

```bash
claude -p 'Call the Skill tool with skill "mattpocock-skills:wizard". Then answer with one line: "wizard: allowed|denied - <short quote of the result>".' --model haiku --max-turns 3 < /dev/null
```

Expected: `wizard: denied - "Skill execution blocked by permission rules"`. If it says allowed, remove the L block segment (keep P) and say so in the README limits and in the task report.

User scope cannot be checked without a change to the real `~/.claude/settings.json`. Do not make that change. Report it as "user scope not verified"; the controller asks the owner whether to run that one check or to ship P and L only.

- [ ] **Step 6: Commit**

```bash
git add packages extensions/herd/src/context
git commit -m "feat(herd): block one plugin skill per scope with a Skill deny rule"
```

---

### Task 5: Row Undo with a confirm

**Files:**
- Create: `extensions/herd/src/context/undo.ts`, `extensions/herd/src/context/undo.test.ts`
- Modify: `extensions/herd/src/context/actions.ts`, `extensions/herd/src/context/panel.ts`
- Modify: `packages/webview-context/src/messages.ts`, `packages/webview-context/src/app.ts`, `packages/webview-context/src/styles.ts`, `packages/webview-context/src/index.ts`
- Test: `extensions/herd/src/context/undo.test.ts`, `extensions/herd/src/context/actions.test.ts`, `packages/webview-context/src/app.test.ts`, `packages/webview-context/src/messages.test.ts`, `extensions/herd/test/context.test.ts`

**Interfaces:**
- Consumes: `Unit.blocked`, `toggleBlock`, `setDeniedSkill` (Task 4); `CatalogPanel.note`, `handle`, `whileBusy` with reload, `deps.log`, `contextSend` (Task 3); `sameDialogRepo` (existing).
- Produces, in `messages.ts` (exported from `index.ts`):

```ts
/** One scope that Undo will put back. `from` is the value now, `to` the recorded value. */
export interface UndoChange {
  readonly scope: ScopeName;
  readonly what: 'state' | 'block';
  readonly from: string;   // 'on' | 'off' | 'not set' | 'blocked' | 'not blocked'
  readonly to: string;
}
```

- Produces: the `data` message gains `readonly undo: Readonly<Record<string, readonly UndoChange[]>>` (unit id to its changes; rows with no change are absent). A `data` message without `undo` parses as `{}`.
- Produces: `FromWebview` gains `{ readonly type: 'undo'; readonly unitId: string; readonly repo: string | null }`.
- Produces, in `undo.ts`:

```ts
export class RowRecords {
  /** Keeps the scope's value before its first change. A later call for the same row, scope and kind changes nothing. */
  remember(unit: Unit, scope: ScopeName, what: 'state' | 'block', repo: string | null): void;
  /** The scopes whose value now differs from the record. A scope that matches again is forgotten. */
  changes(unit: Unit, repo: string | null): UndoChange[];
  /** Drops every record of a unit, in every repository. */
  forget(unitId: string): void;
}
```

  User scope records are keyed by unit id. Project and local records are keyed by repository and unit id. A `block` record uses the rule name `<plugin>:<skill>` in place of the unit id, so two rows that share one rule share one record.
- Changes: `Toggled.undo` is removed from `actions.ts` with its tests. Nothing calls it once the toast is gone. `Toggled` keeps `on`.
- Produces, in `actions.ts`: `setSegment(unit: Unit, scope: ScopeName, target: 'on' | 'off' | 'unset', deps: ToggleDeps): Promise<Error | undefined>` and `setBlock(unit: Unit, scope: ScopeName, blocked: boolean, deps: ToggleDeps): Promise<Error | undefined>`. `toggle` and `toggleBlock` call them.

- [ ] **Step 1: Write the failing host tests**

`undo.test.ts`:

```ts
it('keeps the first value of a scope and reports the difference', () => {
  const r = new RowRecords();
  r.remember(plugin({ segments: { user: 'on', project: 'unset', local: 'unset' } }), 'project', 'state', '/r');
  r.remember(plugin({ segments: { user: 'on', project: 'off', local: 'unset' } }), 'project', 'state', '/r');
  expect(r.changes(plugin({ segments: { user: 'on', project: 'on', local: 'unset' } }), '/r')).toEqual([{ scope: 'project', what: 'state', from: 'on', to: 'not set' }]);
});
it('a row that matches its record again has no changes, and the record is gone', () => { /* changes() is [] twice, also after a later different value */ });
it('a user scope record shows in every repository; a project record only in its own', () => { /* '/r' and '/other' */ });
it('records a block separately from a state', () => { /* what: 'block', from 'blocked', to 'not blocked' */ });
it('two rows that share one block rule report the same change', () => { /* skill:mp@a/wizard and skill:mp@b/wizard */ });
it('forget drops a unit in every repository', () => { /* remember in '/r' and at user scope, forget, changes() is [] */ });
```

`actions.test.ts`:

```ts
it('setSegment unset removes a plugin entry without the CLI; on and off use the CLI', async () => { /* enabledPlugins key gone, calls empty; then ['plugin','enable','p@m','--scope','project'] */ });
it('setSegment unset removes a skill override and an agent deny entry', async () => {});
it('setSegment refuses a locked segment and a file that does not parse, and writes nothing', async () => {});
```

- [ ] **Step 2: Write the failing webview tests**

```ts
const undoMsg = () => dataMsg({ undo: { [caveman.id]: [{ scope: 'project', what: 'state', from: 'off', to: 'not set' }] } });
test('a changed row shows the undo icon after the segments; other rows do not', async () => {
  await show(undoMsg());
  const row = el(`.row[data-id="${caveman.id}"]`);
  expect(row.querySelector('.st + .undo')?.textContent.trim()).toBe('↶');
  expect(q(`.row[data-id="${own.id}"] .undo`)).toBeNull();
});
test('the undo icon opens a confirm and posts nothing', async () => {
  await show(undoMsg());
  await click(`.row[data-id="${caveman.id}"] .undo`);
  expect(sent.some((m) => m.type === 'undo')).toBe(false);
  expect(text('.confirm.undoing')).toContain('Undo every change to caveman since the panel opened? This is not only the last change.');
  expect(text('.confirm.undoing .change')).toBe('Project: off → not set (.claude/settings.json)');
  expect(qa('.confirm.undoing .acts button').map((b) => b.textContent.trim())).toEqual(['Undo row', 'Cancel']);
});
test('"Undo row" posts undo with the repository; "Cancel" closes and posts nothing', async () => {
  await show(undoMsg());
  await click(`.row[data-id="${caveman.id}"] .undo`);
  await click('.confirm.undoing .go');
  expect(sent).toContainEqual({ type: 'undo', unitId: caveman.id, repo: '/r/api' });
  expect(q('.confirm.undoing')).toBeNull();
});
test('the undo confirm closes when the repository changes or the row has no changes left', async () => {});
```

`messages.test.ts`: `data` with `undo` round-trips; `undo` with `what: 'other'` gives `null`; `data` without `undo` gives `undo: {}`; `parseFromWebview({ type: 'undo', unitId: 'x', repo: null })` round-trips.

- [ ] **Step 3: Run them and see them fail**

Run: `pnpm vitest run packages/webview-context extensions/herd/src/context`
Expected: the new tests FAIL.

- [ ] **Step 4: Implement the host**

- `undo.ts`: `RowRecords` as above. Value words: a `Seg` of `unset` reads "not set"; `locked` is never recorded.
- `actions.ts`: extract `setSegment` and `setBlock` from `toggle` and `toggleBlock`. For a plugin, `unset` is `setEntry(file, ['enabledPlugins', id], undefined, root)`; `on` and `off` are `claude plugin enable|disable`.
- `panel.ts`: one `RowRecords` per panel. `toggle` and `block` call `remember` before the write. `add`, `move` and `clear` call `forget(unitId)` before their write: they change where the plugin is installed, so an older record would remove a live entry. `sendData` adds `undo` for every unit with `changes(unit, repo).length > 0`.
- `panel.ts` `case 'undo'`: refuse with `sameDialogRepo(message.repo, data.repo)`; compute `changes` from the host's own record (never from the message); inside one `whileBusy` with reload, apply each change with `setSegment` or `setBlock` in the order user, project, local; stop at the first error. Checked on Claude Code 2.1.351: `enable` and `disable` at a scope that holds an entry succeed whatever the other scopes say; the CLI refuses only when the scope holds no entry and the effective state already equals the target ("already enabled at project scope"). After a toggle the scope always holds an entry, so a restore to `on` or `off` goes through. A hand edit that removed the entry can still make it fail; the row then shows that error. Success note: "Row restored". Error note: the first line of the error. Log lines start with `undo <unitId>:`.

- [ ] **Step 5: Implement the webview**

- `messages.ts`: `UndoChange`, the `undo` map on `data`, the `undo` message.
- `app.ts`: `private undoMap` from the data message; `private undoing: string | null`. The icon is `<button class="undo" data-act="undo" title="Undo all changes to this row" aria-label="Undo all changes to this row">↶</button>`, drawn right after `.st` (and after `.st.blk` on a plugin skill row). The confirm follows the `renderMove` pattern, class `confirm undoing`, one `<div class="change">` per change: `` `${SCOPE_TITLE[c.scope]}: ${c.from} → ${c.to} (${SCOPE_FILE[c.scope]})` ``. A block change starts with `` `${SCOPE_TITLE[c.scope]} block: ` ``.
- `styles.ts`: `.undo { margin-left:14px; }` plus the button look of `.add`. The 14 px gap is the spacing the owner asked for.

- [ ] **Step 6: Add the Review Focus tests**

`extensions/herd/test/context.test.ts`:

```ts
test('undo restores an own skill to not set, after two toggles', async () => {
  // The earlier tests left vt-skill user segment 'on' after two flips from 'unset'.
  await probe.contextSend({ type: 'undo', unitId: 'skill:own/user/vt-skill', repo: dataOf(probe)?.repo ?? null });
  assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === 'skill:own/user/vt-skill')?.segments.user, 'unset');
});
test('undo for another repository is refused and writes nothing', async () => {
  await probe.contextSend({ type: 'toggle', unitId: 'skill:own/user/vt-skill', scope: 'user' });
  await probe.contextSend({ type: 'undo', unitId: 'skill:own/user/vt-skill', repo: '/not/the/current/repo' });
  assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === 'skill:own/user/vt-skill')?.segments.user, 'off');
});
```

(Extend `dataOf` to return `repo`.)

`undo.test.ts`, one more: `'a record made before Move is gone after forget, so Undo offers nothing'` (remember project `unset`, forget, then `changes()` with project `on` is `[]`).

`actions.test.ts`: `'setSegment after a hand edit writes the recorded value; with a broken file it returns the file error and leaves the file'` (write `skillOverrides.pr: 'name-only'` by hand, then `setSegment(skill(), 'user', 'unset', deps())` returns an Error and the file is unchanged; write `{ not json`, same).

- [ ] **Step 7: Run the tests, lint and typecheck**

Run: `pnpm vitest run packages/webview-context extensions/herd/src/context && pnpm --filter ./extensions/herd run test && pnpm lint && pnpm typecheck`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/webview-context extensions/herd
git commit -m "feat(herd): row undo restores every scope of a row, after a confirm"
```

---

### Task 6: Docs, owner check, full gate

**Files:**
- Modify: `extensions/herd/README.md` (the Context section), `CHANGELOG.md`, `extensions/herd/CHANGELOG.md`

- [ ] **Step 1: Update the docs**

- README, scope paragraph: segments show a letter and an icon (`✓` on, `✕` off, `–` not set). A click shows "saving…", then the result on the row. Replace "A toast names the scope and the repository, and has **Undo**" with the row undo: the `↶` icon, the confirm, and that it restores the whole row to its state before the first change in this panel.
- README, "Read-only items" table: the plugin skills row says they switch only with their plugin, and can be blocked per scope with a `Skill(<plugin>:<skill>)` deny rule. Blocked means Claude cannot run it; it stays listed and still costs context. A block covers every installed copy of that plugin name. Name any scope that Task 4 Step 5 did not verify.
- README: a "Troubleshooting" line: the Output channel "Herd Context" logs each click.
- `CHANGELOG.md` and `extensions/herd/CHANGELOG.md`: a `## Unreleased` section at the top with one line per goal of the spec, the removal of the success toast and its Undo, and: "Part ids now hold the marketplace. A favorite on a plugin part moves to the new id when exactly one part matches." Breaking: none (ids go only to the webview and to stored favorites).

- [ ] **Step 2: Run the full gate**

Run: `pnpm check`
Expected: lint, typecheck, build, unit tests, extension tests and `check:bars` all PASS. Paste the tail of the output in the task report.

- [ ] **Step 3: Owner check of the finished work (controller)**

The controller asks the owner to press F5 and try: a Move button label, a block on one plugin skill, two clicks on one row and then `↶` with its confirm. The click path itself was checked after Task 3.

- [ ] **Step 4: Commit**

```bash
git add extensions/herd/README.md CHANGELOG.md extensions/herd/CHANGELOG.md
git commit -m "docs(herd): Context row feedback, row undo, skill block"
```
