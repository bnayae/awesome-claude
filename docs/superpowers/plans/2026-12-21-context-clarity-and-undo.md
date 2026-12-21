# Context Clarity and Row Undo Implementation Plan

> **Status (2026-12-21):** done and merged to `main`. Tasks 10 (`CLAUDE_CONFIG_DIR` support) and the wider `Skill` rules were added after this plan; see spec sections 11 and 12. The branch below no longer exists.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Revision 2, 2026-12-21.** Tasks 1 to 3 are done and stay below as the record. The owner then changed the scope controls (design revision 2), so the old Tasks 4 to 6 are replaced by Tasks 4 to 9.

**Goal:** Each scope of a Context row has a dropdown with On, Off and Not set, every item explains itself, Move and Clear are gone, a row can be undone as a whole after a confirm, one plugin skill can be blocked per scope, and every row has a unique id.

**Architecture:** The webview (`packages/webview-context`) stays a dumb view: it posts a unit id, a scope and a target value, and draws what the host sends. One pure function in `packages/context-model` decides which of the three items of a scope can be picked and why not. The webview draws the menu from it and the host refuses with it. The host (`extensions/herd/src/context`) owns every write, the per-row undo records and the log. Every write is a direct, atomic settings edit through `packages/claude-cli/src/settings-edit.ts`. Herd no longer runs `claude plugin enable|disable` (owner decision). `claude plugin install` for "+ Add" stays.

**Tech Stack:** TypeScript (strict), Node 24, pnpm workspace, vitest, happy-dom, lit, VS Code extension API, `@vscode/test-cli`.

**Spec:** `docs/superpowers/specs/2026-12-21-context-clarity-and-undo-design.md`. Read it first; this plan argues from it.

## Global Constraints

- Work on branch `herd-context-clarity-undo`. Do not commit on `main`. Do not push.
- Type-safe code: no `any`, no `unknown` escape hatches, no untyped casts. Parse outside data with the guards in `@herd/model` (`isRecord`, `str`, `bool`, `num`).
- Text from settings files and plugin names is data. The webview writes it through lit templates only. No `unsafeHTML`, no inline styles: CSS lives in `packages/webview-context/src/styles.ts`.
- The host trusts only what it computed. From the webview it accepts a unit id, a scope, a target value and a repository. It never accepts a file path, a rule text or an undo list.
- Every settings write goes through `edit()` in `settings-edit.ts` (atomic rename, refuses a file that does not parse, refuses a symlink that leaves the repository).
- Tests never run the real `claude` CLI and never touch the real home. Use the fake `exec` and temp folders that the existing tests use. A manual check with the real CLI sets both `HOME` and `CLAUDE_CONFIG_DIR` to scratch folders.
- UI copy, exact values from the spec:
  - Scope button, collapsed: `U ✓`, `P ✕`, `L`. Expanded: `User ✓`, `Project ✕`, `Local`. "Not set" shows no icon. A `▾` follows the label.
  - Menu items, in this order: "On" (`✓`), "Off" (`✕`), "Not set" (no icon). For a plugin skill the second item is "Blocked" (`⊘`), never "Off".
  - Info icon `ⓘ`. The Undo control is a drawn curved arrow (inline SVG) plus the text "Undo row", shown as a quiet link that turns amber on hover, 22px after the scope buttons. Undo tooltip "Undo all changes to this row since the panel opened." Confirm buttons "Undo row" and "Cancel".
  - Block wording: "Claude cannot run this skill. It stays listed and still costs context."
- Scope reach words: User "everywhere", Project "for this repository, for everyone", Local "for this repository, just for you". Files: `~/.claude/settings.json`, `.claude/settings.json`, `.claude/settings.local.json`.
- Local wins over Project, and Project wins over User.
- Each task ends green on: its own tests, `pnpm lint`, `pnpm typecheck`. Then run `pnpm build`; if `git status` shows a changed generated file under `claude-plugins/herd`, commit it with the task.
- Commit messages follow the repo style (`feat(webview-context): …`) and end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Writing style for docs, comments and UI copy: short sentences, plain words, no em dashes.

## Review Focus

Each line names an input the spec implies and the task whose tests pin it.

1. A second pick on a row that is still saving: it writes nothing and the row says to wait. Done in Task 3; Task 6 keeps the test with the new message.
2. A `set` message for an item the menu shows as disabled (agent On, no repository, a file that does not parse): the host refuses, writes nothing, logs it and shows the reason on the row. Task 5.
3. An existing deny rule in wildcard form (`Skill(wizard *)`) or for another tool (`Bash(rm *)`): it is not shown as a block, and a block or unblock keeps it. Task 7.
4. A settings file changed by hand between a pick and Undo (another value, or the file no longer parses): Undo writes the recorded value, or lists the scope as "cannot restore" and leaves the file. It never writes a broken file. Task 8.
5. Undo confirmed after the repository picker changed: the host refuses with "The repository changed; open the dialog again" and writes nothing. Task 8.
6. A scope whose stronger scope already has a value (Project set while Local is off): the pick still writes, and the tooltip says which scope wins. Tasks 5 and 6.

---

### Task 1: Unique part ids (done)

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

### Task 2: Move buttons in words, segment icons (done; Move is removed again in Task 4)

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

### Task 3: Click feedback on the row, and a log (done)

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

### Task 4: Remove Move and Clear

**Files:**
- Modify: `packages/webview-context/src/app.ts`, `packages/webview-context/src/messages.ts`, `packages/webview-context/src/styles.ts`, `packages/webview-context/src/index.ts`
- Modify: `extensions/herd/src/context/panel.ts`, `extensions/herd/src/context/actions.ts`
- Test: `packages/webview-context/src/app.test.ts`, `packages/webview-context/src/messages.test.ts`, `extensions/herd/src/context/actions.test.ts`

**Interfaces:**
- Removes from `messages.ts`: `Place`, `ClearPlace`, `PlaceRef`; the `places` case of `ToWebview`; the `move`, `places` and `clear` cases of `FromWebview`; their parsers and exports.
- Removes from `app.ts`: `renderMove`, `renderClear`, the `moving` and `clearing` state, the two buttons in `renderDetail`, and helpers only they use.
- Removes from `panel.ts`: `move`, `findPlaces`, `clear`, the `clearable` field and their `handle` cases.
- Removes from `actions.ts`: `movePlugin`, `places`, `clearPlaces`, `ClearablePlaces` and helpers only they use. `addPlugin`, `pluginTarget` and `sameDialogRepo` stay.
- Keeps: "+ Add" and its confirm, unchanged.

- [ ] **Step 1: Write the failing tests**

`app.test.ts`:

```ts
test('the expanded row has no Move and no Clear button', async () => {
  await show(dataMsg({ units: [caveman] }));
  await click(`.row[data-id="${caveman.id}"] .tgl`);
  expect(q('[data-act="move"]')).toBeNull();
  expect(q('[data-act="clear"]')).toBeNull();
});
```

`messages.test.ts`: `parseFromWebview` gives `null` for `{ type: 'move', unitId: 'x', from: 'user', to: 'project', repo: null }`, for `{ type: 'places', unitId: 'x' }` and for `{ type: 'clear', unitId: 'x', places: [] }`. `parseToWebview` gives `null` for `{ type: 'places', unitId: 'x', places: [], notes: [] }`.

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run packages/webview-context`
Expected: the new tests FAIL.

- [ ] **Step 3: Remove the code and the tests that covered it**

Delete what the Interfaces block lists. Delete the tests of Move and Clear in `app.test.ts`, `messages.test.ts` and `actions.test.ts`. Then search for leftovers: `grep -rn "move\|clear\|places" packages/webview-context/src extensions/herd/src/context` must show no reference to the removed names (`clearNote` and unrelated words stay). Remove CSS that only the two dialogs used (`.places`, `.place`, `.moving`, `.clearing`).

- [ ] **Step 4: Run the tests, lint and typecheck**

Run: `pnpm vitest run packages/webview-context extensions/herd/src/context && pnpm --filter ./extensions/herd run test && pnpm lint && pnpm typecheck`
Expected: PASS. Lint reports no unused export or import.

- [ ] **Step 5: Commit**

```bash
git add packages/webview-context extensions/herd
git commit -m "feat(herd): remove Move and Clear from the Context tab"
```

---

### Task 5: Scope options, the `set` message and direct writes (host side)

**Files:**
- Create: `packages/context-model/src/options.ts`, `packages/context-model/src/options.test.ts`
- Modify: `packages/context-model/src/index.ts`
- Modify: `packages/webview-context/src/messages.ts`
- Modify: `extensions/herd/src/context/actions.ts`, `extensions/herd/src/context/panel.ts`, `extensions/herd/src/context/data-message.ts`
- Test: `packages/context-model/src/options.test.ts`, `packages/webview-context/src/messages.test.ts`, `extensions/herd/src/context/actions.test.ts`, `extensions/herd/src/context/data-message.test.ts`, `extensions/herd/test/context.test.ts`

**Interfaces:**
- Produces, in `options.ts` (exported from the package index):

```ts
export type Target = 'on' | 'off' | 'unset';
/** Why an item cannot be picked. */
export type Refusal = 'saving' | 'read-only' | 'plugin-only' | 'not-installed' | 'no-repo' | 'file-error' | 'locked' | 'agent-on' | 'skill-on' | 'not-verified';
export interface ScopeOption {
  readonly target: Target;
  /** The scope holds this value now. A current item is not picked again. */
  readonly current: boolean;
  readonly refusal?: Refusal;
}
export interface OptionContext {
  readonly hasRepo: boolean;
  readonly busy: boolean;
  /** Why this scope's settings file cannot be changed: it does not parse, or it is not writable. */
  readonly fileError?: string;
}
/** The three items of one scope, always in the order on, off, unset. */
export function scopeOptions(unit: Unit, scope: ScopeName, ctx: OptionContext): readonly [ScopeOption, ScopeOption, ScopeOption];
/** What an item does, and for a refused item why. Plain sentences for the tooltip and the row note. */
export function describeOption(unit: Unit, scope: ScopeName, option: ScopeOption, ctx: OptionContext): { readonly does: string; readonly why?: string };
/** The stronger scope that holds on or off, if any: local for project, local or project for user. */
export function winner(unit: Unit, scope: ScopeName): ScopeName | undefined;
```

- Refusal order, first match wins for all three items: `saving` (ctx.busy), `read-only` (`switchable === 'read-only'`), `plugin-only` (`switchable === 'plugin-only'`), `not-installed`, `no-repo` (scope is not user and `!ctx.hasRepo`), `file-error`, `locked` (the scope's segment is `locked`). Then for the On item only: `agent-on` (an own agent). `skill-on` and `not-verified` are produced from Task 7 on.
- `why` texts: saving "Saving."; read-only the unit's `readOnlyReason`; plugin-only "It turns on and off with its plugin."; not-installed `Not installed. Use "+ Add".`; no-repo "Choose a repository first."; file-error the `fileError` text; locked "The file holds a value Herd does not change."; agent-on `Claude Code has no setting that forces an agent on. "Not set" removes the block.`.
- `does` texts (name is `unit.name`, reach and file from Global Constraints):
  - Plugin and own skill, On or Off: `Turns <name> on|off <reach>. Writes <file>.`
  - Plugin, Not set: `Removes the entry from <file>. The other scopes then decide. With no entry in any scope a plugin is off.`
  - Own skill, Not set: `Removes the entry from <file>. The other scopes then decide. With no entry the skill is on.`
  - Own agent, Off: `Turns <name> off <reach>. Adds Agent(<name>) to permissions.deny in <file>.` Not set: `Removes Agent(<name>) from permissions.deny in <file>.` On: `Would force <name> on <reach>.`
  - Plugin or own skill, On or Off, when `winner` gives a scope: add ` <Winner> is set to <on|off> and wins in this repository.`
  - A current item adds ` This is the current value.`
- Produces: `FromWebview` gains `{ readonly type: 'set'; readonly unitId: string; readonly scope: ScopeName; readonly target: Target }`. `toggle` stays until Task 6.
- Produces: the `data` message gains `readonly scopeErrors: Partial<Record<ScopeName, string>>`. A `data` message without it parses as `{}`.
- Produces, in `actions.ts`: `setSegment(unit: Unit, scope: ScopeName, target: Target, deps: ToggleDeps): Error | undefined` and `scopeErrors(home: string, repo: string | null): Partial<Record<ScopeName, string>>` (the body of today's private `settingsRefusal`, for each scope in view).
- Writes of `setSegment`: plugin `setEntry(file, ['enabledPlugins', id], true | false | undefined, root)`; own skill `setSkillOverride(file, name, 'on' | 'off' | undefined, root)`; own agent `setDeniedAgent(file, name, target === 'off', root)`. No `exec` call.
- `setSegment` refuses with `describeOption(...).why` when `scopeOptions` gives a refusal for the target. A current target is not an error: it writes nothing and returns `undefined`.

- [ ] **Step 1: Write the failing tests**

`options.test.ts` (use the unit helpers of `unit.test.ts`):

```ts
const ctx = { hasRepo: true, busy: false };
it('a plugin can take every value, and the current one is marked', () => {
  const o = scopeOptions(plugin({ segments: { user: 'on', project: 'unset', local: 'unset' } }), 'user', ctx);
  expect(o.map((x) => [x.target, x.current, x.refusal])).toEqual([['on', true, undefined], ['off', false, undefined], ['unset', false, undefined]]);
});
it('no repository refuses project and local, not user', () => {
  const u = plugin({ segments: { user: 'on' } });
  expect(scopeOptions(u, 'project', { hasRepo: false, busy: false }).map((x) => x.refusal)).toEqual(['no-repo', 'no-repo', 'no-repo']);
  expect(scopeOptions(u, 'user', { hasRepo: false, busy: false }).map((x) => x.refusal)).toEqual([undefined, undefined, undefined]);
});
it('an own agent refuses On only', () => {
  expect(scopeOptions(agent({ segments: { user: 'unset' } }), 'user', ctx).map((x) => x.refusal)).toEqual(['agent-on', undefined, undefined]);
});
it('saving, read-only, plugin-only, a file error and a locked value refuse all three, in that order of priority', () => { /* five cases; saving wins over read-only */ });
it('describes a plugin Off on project, and names the scope that wins', () => {
  const u = plugin({ name: 'hookify', segments: { user: 'on', project: 'unset', local: 'off' } });
  const [, off] = scopeOptions(u, 'project', ctx);
  expect(describeOption(u, 'project', off, ctx)).toEqual({ does: 'Turns hookify off for this repository, for everyone. Writes .claude/settings.json. Local is set to off and wins in this repository.' });
});
it('describes Not set for a plugin, and the reason of a refused item', () => {
  /* does: 'Removes the entry from ~/.claude/settings.json. The other scopes then decide. With no entry in any scope a plugin is off.' */
  /* agent On: why 'Claude Code has no setting that forces an agent on. "Not set" removes the block.' */
});
it('winner: local for project, local then project for user, none for local', () => {});
```

`actions.test.ts`:

```ts
it('setSegment writes a plugin entry itself for on, off and unset, with no CLI call', () => {
  expect(setSegment(plugin(), 'project', 'off', deps())).toBeUndefined();
  expect(read(projectFile())).toEqual({ enabledPlugins: { 'p@m': false } });
  expect(setSegment(plugin({ segments: { user: 'on', project: 'off', local: 'unset' } }), 'project', 'on', deps())).toBeUndefined();
  expect(read(projectFile())).toEqual({ enabledPlugins: { 'p@m': true } });
  expect(setSegment(plugin({ segments: { user: 'on', project: 'on', local: 'unset' } }), 'project', 'unset', deps())).toBeUndefined();
  expect(read(projectFile())).toEqual({ enabledPlugins: {} });
  expect(calls).toEqual([]);
});
it('setSegment writes a project entry while local already decides', () => { /* user on, local off: project on is written */ });
it('setSegment sets and removes a skill override and an agent deny rule', () => {});
it('setSegment refuses agent On, no repository, a locked value and a file that does not parse, and writes nothing', () => { /* four Errors with the why text; files unchanged */ });
it('scopeErrors names a file that does not parse and a file that is not writable', () => {});
```

`messages.test.ts`: `parseFromWebview({ type: 'set', unitId: 'x', scope: 'local', target: 'unset' })` round-trips; `target: 'maybe'` gives `null`; `data` with `scopeErrors: { project: 'bad json' }` round-trips; without it gives `scopeErrors: {}`; with `scopeErrors: { project: 3 }` gives `null`.

`data-message.test.ts`: `dataMessage` passes `scopeErrors` through.

`extensions/herd/test/context.test.ts`:

```ts
test('set writes the target value and the data shows it', async () => {
  await probe.contextSend({ type: 'set', unitId: 'skill:own/user/vt-skill', scope: 'user', target: 'off' });
  assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === 'skill:own/user/vt-skill')?.segments.user, 'off');
  await probe.contextSend({ type: 'set', unitId: 'skill:own/user/vt-skill', scope: 'user', target: 'unset' });
  assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === 'skill:own/user/vt-skill')?.segments.user, 'unset');
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run packages/context-model packages/webview-context extensions/herd/src/context`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

- `options.ts` as in Interfaces. No import from the webview or the host.
- `messages.ts`: the `set` message and `scopeErrors`.
- `actions.ts`: `setSegment` and `scopeErrors`. `toggle` stays for now and keeps its own path.
- `data-message.ts`: `DataInput.scopeErrors`, passed through.
- `panel.ts`: `case 'set'` runs `private async set(unitId, scope, target)`. It follows `toggle`: find the unit in `latest`, log `set <unitId> <scope> <target>: received`, refuse through `setSegment`'s Error with a row note and a log line `refused: <why>`, else write and reload inside one `whileBusy`. Ok note: `<Scope title>: on|off|not set`. Log `wrote` and `reloaded: before … after …` as `toggle` does. `sendData` adds `scopeErrors(home, repo)`.

- [ ] **Step 4: Run the tests, lint and typecheck**

Run: `pnpm vitest run packages/context-model packages/webview-context extensions/herd/src/context && pnpm --filter ./extensions/herd run test && pnpm lint && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages extensions/herd
git commit -m "feat(herd): set a scope to on, off or not set with direct settings writes"
```

---

### Task 6: Scope dropdown in the row and in the expanded row, tooltips on every button

**Files:**
- Modify: `packages/webview-context/src/app.ts`, `packages/webview-context/src/styles.ts`, `packages/webview-context/src/messages.ts`
- Modify: `extensions/herd/src/context/panel.ts`, `extensions/herd/src/context/actions.ts`
- Test: `packages/webview-context/src/app.test.ts`, `packages/webview-context/src/messages.test.ts`, `extensions/herd/src/context/actions.test.ts`, `extensions/herd/test/context.test.ts`

**Interfaces:**
- Consumes: `scopeOptions`, `describeOption`, `Target`, the `set` message, `scopeErrors` on the data message (Task 5).
- Removes: the `toggle` message, `CatalogPanel.toggle`, `toggle`, `Toggled` and `WriteTracker.isLatest` in `actions.ts`, with their tests. Extension-host tests that post `toggle` post `set`.
- Markup the tests rely on:
  - Scope button: `<button class="<seg>" data-scope="<scope>" aria-haspopup="menu" aria-expanded="true|false" title="…">`. Text `U ✓ ▾`, `P ✕ ▾`, `L ▾`. In the expanded row the same button has `data-where="detail"` and text `User ✓ ▾`, `Project ✕ ▾`, `Local ▾`.
  - Menu: `<div class="smenu" role="menu">` right after its button, with three `<div class="mi" role="menuitemradio" data-target="on|off|unset" aria-checked aria-disabled tabindex="0" aria-label="…">`. Each holds `<span class="ic">`, `<span class="lb">` and `<span class="info" tabindex="0" data-tip="…">ⓘ</span>`. The current item also holds `<span class="tag">current</span>` after its label; there is no check mark. Only `.info` carries `data-tip`, so one bubble shows, never two. The item's `aria-label` is its label plus the same text.
  - `data-tip` is `does`, plus ` Not available: <why>` for a refused item. CSS draws it as a bubble only when the pointer or the focus is on the ⓘ itself (`.info:hover::after, .info:focus::after { content: attr(data-tip) }`), so it shows at once and without script. This is the owner's choice from the playground.
- The button's `title`: `<Scope title>: on|off|not set. Applies <reach>. Click to change.`
- Menu state lives in the view: `private menu: { unitId: string; scope: ScopeName; where: 'row' | 'detail' } | null`. One menu at a time. It closes on a pick, on Escape, on a click outside, and when new data arrives for another repository.

- [ ] **Step 1: Write the failing tests**

`app.test.ts`:

```ts
test('scope buttons show an icon for on and off, and none for not set', async () => {
  await show(dataMsg({ units: [unit({ id: 'plugin:a@m', segments: { user: 'on', project: 'off', local: 'unset' } })] }));
  expect(qa('.row .st button').map((b) => b.textContent.trim())).toEqual(['U ✓ ▾', 'P ✕ ▾', 'L ▾']);
});
test('a click on a scope button opens the menu and posts nothing', async () => {
  await show(dataMsg({ units: [caveman] }));
  await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
  expect(sent.some((m) => m.type === 'set')).toBe(false);
  expect(qa('.smenu .mi .lb').map((x) => x.textContent.trim())).toEqual(['On', 'Off', 'Not set']);
  expect(qa('.smenu .mi .info').length).toBe(3);
  expect(qa('.smenu .mi .tag').map((x) => x.closest('.mi')?.getAttribute('data-target'))).toEqual(['unset']);   // caveman has no project entry
});
test('a pick posts set with the target and closes the menu', async () => {
  await show(dataMsg({ units: [caveman] }));
  await click(`.row[data-id="${caveman.id}"] [data-scope="project"]`);
  await click('.smenu .mi[data-target="off"]');
  expect(sent).toContainEqual({ type: 'set', unitId: caveman.id, scope: 'project', target: 'off' });
  expect(q('.smenu')).toBeNull();
});
test('the current item and a refused item post nothing; the refused one says why', async () => {
  /* own agent, user scope: On has aria-disabled="true" and data-tip ending with
     'Not available: Claude Code has no setting that forces an agent on. "Not set" removes the block.' (read from its .info)
     a click on it and on the current item posts nothing */
});
test('with no repository the P and L menus open with three refused items', async () => { /* data-tip ends 'Not available: Choose a repository first.' */ });
test('a scope with a file error refuses its three items with the error text', async () => { /* scopeErrors: { project: '… does not parse' } */ });
test('Escape and a click outside close the menu; a second menu closes the first', async () => {});
test('Enter on a focused item picks it', async () => {});
test('the expanded row shows User, Project and Local controls that open the same menu', async () => {
  await show(dataMsg({ units: [caveman] }));
  await click(`.row[data-id="${caveman.id}"] .tgl`);
  expect(qa('.detail [data-where="detail"]').map((b) => b.textContent.replace(/\s+/g, ' ').trim())).toEqual(['User ✓ ▾', 'Project ▾', 'Local ▾']);
  expect(qa('.detail .sline .file').map((x) => x.textContent)).toEqual(['~/.claude/settings.json', '.claude/settings.json', '.claude/settings.local.json']);
  await click('.detail [data-scope="local"]');
  await click('.smenu .mi[data-target="on"]');
  expect(sent).toContainEqual({ type: 'set', unitId: caveman.id, scope: 'local', target: 'on' });
});
test('every button and menu item has a tooltip', async () => {
  /* show data with: a plugin, an own skill, an own agent, a not installed plugin, usage null, more rows than the limit;
     expand a row, open a scope menu, open the + Add confirm, open the sort menu and a picker;
     every `button`, `[role="button"]` and `.mi` has a non-empty `title`, or for `.mi` a non-empty `data-tip` on its `.info` */
});
```

`messages.test.ts`: `parseFromWebview({ type: 'toggle', unitId: 'x', scope: 'user' })` gives `null`.

`extensions/herd/test/context.test.ts`: the two tests of Task 3 post `set` with a target. The test "a second click while saving writes nothing" keeps its meaning.

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run packages/webview-context`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement the webview**

- `SEG_ICON.unset` becomes `''`. Add `'⊘'` only in Task 7.
- `renderControl` draws the scope buttons through one `private renderScope(u: Unit, s: ScopeName, where: 'row' | 'detail'): TemplateResult`. It keeps today's rule for which scopes show (segments in view, plus P and L with no repository for kinds that can have them). A button is never `disabled`: the menu always opens. A row whose three items are all refused gets class `dis` on the button.
- `renderDetail`: replace the scopes table with one `<div class="sline">` per scope: `renderScope(u, s, 'detail')` and `<span class="file">`.
- The option context: `{ hasRepo: this.repo !== null, busy: this.busy.has(u.id), fileError: this.scopeErrors[s] }`.
- A pick calls `this.clearNote(u.id)`, posts `set`, closes the menu.
- Keyboard: Enter and Space on a focused `.mi` pick it. Escape closes the menu and returns focus to its button.
- Give every other button a `title` that says what it does: sort, each filter chip and picker, "Any …", favorites header, star ("Add to favorites" or "Remove from favorites"), "+ Add", the Add confirm's scope choices, "Install" and "Cancel", "Add folder…", "Refresh", "Import usage", "Show more".
- `styles.ts`: remove `overflow:hidden` from `.st` and round the first and last button instead. With it the menu would be clipped, and happy-dom cannot show that. `.seg` wrapper with `position:relative`; `.smenu` after the existing `.menu` look; `.mi`, `.mi[aria-disabled="true"]`, `.info`; the `[data-tip]` bubble, opening to the left of the item; `.sline`.

- [ ] **Step 4: Remove `toggle`**

Delete the `toggle` message and its parser case, `CatalogPanel.toggle`, and `toggle`, `Toggled` and `WriteTracker.isLatest` in `actions.ts` with their tests. Update the comment on `setSegment` so it stands alone. `grep -rn "'toggle'" packages/webview-context/src extensions/herd/src/context extensions/herd/test` shows nothing.

- [ ] **Step 5: Run the tests, lint and typecheck**

Run: `pnpm vitest run packages/webview-context extensions/herd/src/context && pnpm --filter ./extensions/herd run test && pnpm lint && pnpm typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/webview-context extensions/herd
git commit -m "feat(webview-context): scope dropdown with On, Off and Not set, info on every item"
```

- [ ] **Step 7: Owner check (controller, not the implementer)**

The controller asks the owner to run `pnpm dev`, open "Herd: Open Context", pick a value on Project or Local (not User), and paste the "Herd Context" Output lines. The cause of the first report is still not confirmed. No automated test checks the look of the menu or the bubble, so this check is the only proof of it.

Look values come from the owner's playground answer of 2026-12-21: ▾ on the button, bubble tooltip on the ⓘ only, a "current" tag, icon-only expanded row with the file path.

---

### Task 7: Block one plugin skill

**Files:**
- Modify: `packages/claude-cli/src/settings-edit.ts`, `packages/claude-cli/src/local.ts`, `packages/claude-cli/src/types.ts`, `packages/claude-cli/src/index.ts`
- Modify: `packages/context-model/src/unit.ts`, `packages/context-model/src/options.ts`
- Modify: `packages/webview-context/src/messages.ts`, `packages/webview-context/src/app.ts`, `packages/webview-context/src/styles.ts`
- Modify: `extensions/herd/src/context/actions.ts`
- Test: `packages/claude-cli/src/settings-edit.test.ts`, `packages/claude-cli/src/local.test.ts`, `packages/context-model/src/unit.test.ts`, `packages/context-model/src/options.test.ts`, `packages/webview-context/src/app.test.ts`, `packages/webview-context/src/messages.test.ts`, `extensions/herd/src/context/actions.test.ts`

**Interfaces:**
- Produces: `setDeniedSkill(file: string, name: string, denied: boolean, root: string | null): Error | undefined`. It adds or removes exactly `Skill(<name>)` in `permissions.deny`. `setDeniedAgent` keeps its signature.
- Produces: `ScopeSettings.deniedSkills: readonly string[]` (names from entries that match `^Skill\(([^() *]+)\)$`).
- Produces: `Unit.block?: Partial<Record<ScopeName, 'off' | 'unset'>>`, set only on a skill part of a plugin, one key per scope whose settings are in view. `off` means the scope holds the rule. The rule name is `<plugin name>:<part name>`, for example `mattpocock-skills:wizard`. The rule holds no marketplace, so two installed copies of one plugin name share it. `block` does not change `segments`, `effective` or `switchable`.
- Changes `options.ts`: for a unit with `block`, `scopeOptions` reads the scope's value from `unit.block`, and the On item gets refusal `skill-on`. The `read-only`, `plugin-only`, `not-installed` and `locked` checks do not apply to it. `why`: "A plugin skill turns on with its plugin. Here it can only be blocked." `does`: Off `Claude cannot run this skill <reach>. It stays listed and still costs context. Adds Skill(<plugin>:<name>) to permissions.deny in <file>.`; Not set `Removes the block from <file>.`; On `Would force <name> on <reach>.`
- Changes `setSegment`: for a unit with `block`, target `off` is `setDeniedSkill(file, '<plugin>:<name>', true, root)` and `unset` removes the rule.
- Webview: a plugin skill row with `block` shows the scope buttons of Task 6 in place of "only with its plugin". The second item reads "Blocked" with icon `⊘`. A blocked scope button reads `P ⊘ ▾`. A row with any blocked scope shows `<span class="tag-blocked" title="Claude cannot run this skill. It stays listed and still costs context.">blocked</span>` after the name, unless its plugin is off. The row keeps a small "with its plugin: <plugin>" link that still jumps to the plugin row.
- Plugin agents and MCP parts keep "only with its plugin" as today. They show no scope buttons.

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

`unit.test.ts`: with project settings `deniedSkills: ['superpowers:brainstorming']`, the unit `skill:superpowers@claude-plugins-official/brainstorming` has `block` equal to `{ user: 'unset', project: 'off', local: 'unset' }`, and its `effective`, `segments` and `switchable` are what they were. An own skill and a plugin agent have no `block`.

`options.test.ts`: a unit with `block: { user: 'unset', project: 'off' }` gives on project `[['on', false, 'skill-on'], ['off', true, undefined], ['unset', false, undefined]]`; `describeOption` of its Off item contains "It stays listed and still costs context." and "Skill(mp:wizard)".

`actions.test.ts`: `setSegment` on a plugin skill writes `{ permissions: { deny: ['Skill(mp:wizard)'] } }` for `off` and removes it for `unset`; `on` is an Error with the `skill-on` text; an own skill is still written to `skillOverrides`.

`messages.test.ts`: a unit with `block: { project: 'off' }` parses; `block: { project: 'on' }` makes the data message `null`.

`app.test.ts`:

```ts
test('a plugin skill row has block controls with the spec wording', async () => {
  const part = unit({ id: 'skill:caveman@mk/caveman-review', kind: 'skill', name: 'caveman-review', plugin: 'caveman', marketplace: 'mk', switchable: 'plugin-only', block: { user: 'unset', project: 'off', local: 'unset' } });
  await show(dataMsg({ units: [caveman, part] }));
  const row = `.row[data-id="${part.id}"]`;
  expect(qa(`${row} .st button`).map((b) => b.textContent.trim())).toEqual(['U ▾', 'P ⊘ ▾', 'L ▾']);
  expect(text(`${row} .tag-blocked`)).toBe('blocked');
  await click(`${row} [data-scope="local"]`);
  expect(qa('.smenu .mi .lb').map((x) => x.textContent.trim())).toEqual(['On', 'Blocked', 'Not set']);
  expect(el('.smenu .mi[data-target="on"]').getAttribute('aria-disabled')).toBe('true');
  await click('.smenu .mi[data-target="off"]');
  expect(sent).toContainEqual({ type: 'set', unitId: part.id, scope: 'local', target: 'off' });
});
test('a plugin agent row keeps "only with its plugin" and has no scope buttons', async () => {});
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run packages/claude-cli packages/context-model packages/webview-context extensions/herd/src/context`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

- `settings-edit.ts`: move the body of `setDeniedAgent` into a private `setDenyRule(file, rule, denied, root)`. `setDeniedAgent` and `setDeniedSkill` call it. Export `setDeniedSkill` from the package index.
- `local.ts` `readOne`: fill `deniedSkills`; add it to `EMPTY`.
- `unit.ts`: for a `skill` part, `block[scope]` is `off` when `scopes[scope].deniedSkills` holds `<name>:<partName>`, else `unset`, for each scope whose settings are not `null`.
- `options.ts`, `actions.ts`, `messages.ts`, `app.ts`, `styles.ts` as in Interfaces.

- [ ] **Step 4: Run the tests, lint and typecheck**

Run: `pnpm vitest run packages/claude-cli packages/context-model packages/webview-context extensions/herd/src/context && pnpm lint && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Check Local and User scope against the real CLI (scratch folders only)**

Local: in a new empty git folder under the session scratchpad, write `.claude/settings.local.json` with `{ "permissions": { "deny": ["Skill(mattpocock-skills:wizard)"] } }`. Run there:

```bash
claude -p 'Call the Skill tool with skill "mattpocock-skills:wizard". Then answer with one line: "wizard: allowed|denied - <short quote of the result>".' --model haiku --max-turns 3 < /dev/null
```

Expected: `wizard: denied - "Skill execution blocked by permission rules"`.

User: do not change the real `~/.claude/settings.json`. Build a scratch config folder: copy `~/.claude/settings.json`, `plugins/installed_plugins.json`, `plugins/known_marketplaces.json` and the `mattpocock-skills` cache folder into it, with the paths inside the two JSON files pointed at the copy. Add the rule to the copy's `settings.json`. Run the same command from a folder with no `.claude` folder, with `CLAUDE_CONFIG_DIR` set to the copy and `HOME` set to a scratch folder. `--settings <file>` is not a test of User scope: it is another settings layer. If the run cannot sign in, report "user scope not verified".

A scope that answers "allowed", or that could not be verified, goes into a constant `UNVERIFIED_BLOCK_SCOPES: readonly ScopeName[]` in `options.ts`. For a scope in that list the Blocked item of a unit with `block` gets refusal `not-verified`, with `why` "Herd has not verified that a block works at this scope." Add one test for it. The task report names the scope. The controller tells the owner.

- [ ] **Step 6: Commit**

```bash
git add packages extensions/herd/src/context
git commit -m "feat(herd): block one plugin skill per scope with a Skill deny rule"
```

---

### Task 8: Row Undo with a confirm

**Files:**
- Create: `extensions/herd/src/context/undo.ts`, `extensions/herd/src/context/undo.test.ts`
- Modify: `extensions/herd/src/context/panel.ts`, `extensions/herd/src/context/data-message.ts`
- Modify: `packages/webview-context/src/messages.ts`, `packages/webview-context/src/app.ts`, `packages/webview-context/src/styles.ts`, `packages/webview-context/src/index.ts`
- Test: `extensions/herd/src/context/undo.test.ts`, `extensions/herd/src/context/data-message.test.ts`, `packages/webview-context/src/app.test.ts`, `packages/webview-context/src/messages.test.ts`, `extensions/herd/test/context.test.ts`

**Interfaces:**
- Consumes: `setSegment`, `scopeOptions`, `describeOption`, `Target`, `Unit.block` (Tasks 5 and 7); `CatalogPanel.note`, `handle`, `whileBusy` with reload, `deps.log`, `contextSend` (Task 3); `sameDialogRepo` (existing).
- Produces, in `messages.ts` (exported from `index.ts`):

```ts
/** One scope that Undo will put back. `from` is the value now, `to` the recorded value. */
export interface UndoChange {
  readonly scope: ScopeName;
  readonly from: Target;
  readonly to: Target;
  /** Set when the scope cannot be written now. Undo skips it. */
  readonly cannot?: string;
}
```

- Produces: the `data` message gains `readonly undo: Readonly<Record<string, readonly UndoChange[]>>` (unit id to its changes; rows with no change are absent). A `data` message without `undo` parses as `{}`.
- Produces: `FromWebview` gains `{ readonly type: 'undo'; readonly unitId: string; readonly repo: string | null }`.
- Produces, in `undo.ts`:

```ts
export class RowRecords {
  /** Keeps the scope's value before its first change. A later call for the same row and scope changes nothing. */
  remember(unit: Unit, scope: ScopeName, repo: string | null): void;
  /** The scopes whose value now differs from the record. A scope that matches again is forgotten. */
  changes(unit: Unit, repo: string | null): { readonly scope: ScopeName; readonly from: Target; readonly to: Target }[];
  /** Drops every record of a unit, in every repository. */
  forget(unit: Unit): void;
}
```

  The value of a scope is `unit.block[scope]` for a unit with `block`, else `unit.segments[scope]`. A `locked` value is never recorded. User scope records are keyed by row. Project and local records are keyed by repository and row. The row key is the unit id, except for a unit with `block`: there it is the rule name `<plugin>:<skill>`, so two rows that share one rule share one record.
- Words in the confirm: `on`, `off`, `not set`; for a unit with `block`, `blocked` in place of `off`.

- [ ] **Step 1: Write the failing host tests**

`undo.test.ts`:

```ts
it('keeps the first value of a scope and reports the difference', () => {
  const r = new RowRecords();
  r.remember(plugin({ segments: { user: 'on', project: 'unset', local: 'unset' } }), 'project', '/r');
  r.remember(plugin({ segments: { user: 'on', project: 'off', local: 'unset' } }), 'project', '/r');
  expect(r.changes(plugin({ segments: { user: 'on', project: 'on', local: 'unset' } }), '/r')).toEqual([{ scope: 'project', from: 'on', to: 'unset' }]);
});
it('a row that matches its record again has no changes, and the record is gone', () => { /* changes() is [] twice, also after a later different value */ });
it('a user scope record shows in every repository; a project record only in its own', () => { /* '/r' and '/other' */ });
it('records a block from unit.block, and two rows that share one rule report the same change', () => { /* skill:mp@a/wizard and skill:mp@b/wizard */ });
it('forget drops a unit in every repository', () => { /* remember in '/r' and at user scope, forget, changes() is [] */ });
it('a record made before + Add is gone after forget, so Undo offers nothing', () => {});
```

- [ ] **Step 2: Write the failing webview tests**

```ts
const undoMsg = () => dataMsg({ undo: { [caveman.id]: [{ scope: 'project', from: 'off', to: 'unset' }] } });
test('a changed row shows the undo icon after the scope buttons; other rows do not', async () => {
  await show(undoMsg());
  const row = el(`.row[data-id="${caveman.id}"]`);
  expect(row.querySelector('.st + .undo')?.textContent.trim()).toBe('Undo row');
  expect(row.querySelector('.undo svg')).not.toBeNull();
  expect(row.querySelector('.undo')?.getAttribute('title')).toBe('Undo all changes to this row since the panel opened.');
  expect(q(`.row[data-id="${own.id}"] .undo`)).toBeNull();
});
test('the undo icon opens a confirm and posts nothing', async () => {
  await show(undoMsg());
  await click(`.row[data-id="${caveman.id}"] .undo`);
  expect(sent.some((m) => m.type === 'undo')).toBe(false);
  expect(text('.confirm.undoing')).toContain('This undoes every change to caveman since the panel opened, not only the last one.');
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
test('a change that cannot be restored shows its reason, and "Undo row" is disabled when none can', async () => {
  /* undo: [{ scope: 'project', from: 'off', to: 'unset', cannot: 'Choose a repository first.' }]
     line: 'Project: off → not set (.claude/settings.json). Cannot restore: Choose a repository first.' */
});
test('the undo confirm closes when the repository changes or the row has no changes left', async () => {});
test('a blocked skill reads "blocked" in the confirm, not "off"', async () => {});
```

`messages.test.ts`: `data` with `undo` round-trips; `undo` with `to: 'other'` gives `null`; `data` without `undo` gives `undo: {}`; `parseFromWebview({ type: 'undo', unitId: 'x', repo: null })` round-trips.

- [ ] **Step 3: Run them and see them fail**

Run: `pnpm vitest run packages/webview-context extensions/herd/src/context`
Expected: the new tests FAIL.

- [ ] **Step 4: Implement the host**

- `undo.ts`: `RowRecords` as above.
- `panel.ts`: one `RowRecords` per panel. It lives as long as the panel: Refresh and a change of repository keep it. `set` calls `remember` after `setSegment` accepts the target and before the reload. `add` calls `forget` before its write.
- `sendData` adds `undo`: for every unit with `changes(unit, repo).length > 0`, each change plus `cannot` when `scopeOptions` refuses the recorded value now (`describeOption(...).why`).
- `case 'undo'`: refuse with `sameDialogRepo(message.repo, data.repo)`. Compute the changes from the host's own record and the latest data, never from the message. Inside one `whileBusy` with reload, call `setSegment` for each change without `cannot`, in the order user, project, local. Do not stop at an error: collect it. Ok note: "Row restored". With errors: an error note `Could not restore <Scope titles>: <first line of the first error>`; the records of the failed scopes stay. Log lines start with `undo <unitId>:`.

- [ ] **Step 5: Implement the webview**

- `messages.ts`: `UndoChange`, the `undo` map on `data`, the `undo` message.
- `app.ts`: `private undoMap` from the data message; `private undoing: string | null`. The control is `<button class="undo" data-act="undo" title="Undo all changes to this row since the panel opened." aria-label="…">`, holding an inline icon and the text "Undo row", drawn right after `.st`. The icon is `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>`, drawn with `stroke: currentColor`, no fill, in a lit `svg` or `html` template. The owner picked this arrow in the playground. The confirm follows the "+ Add" confirm pattern, class `confirm undoing`: the sentence "This undoes every change to <name> since the panel opened, not only the last one.", then one `<div class="change">` per change: `` `${SCOPE_TITLE[c.scope]}: ${from} → ${to} (${SCOPE_FILE[c.scope]})` ``, plus `. Cannot restore: <reason>` when `cannot` is set. Buttons "Undo row" (`title` "Writes these values back to their files.") and "Cancel" (`title` "Closes this box. Changes nothing.").
- `styles.ts`: `.undo { margin-left:22px; }`. The gap is the owner's value. The look is the owner's pick, a quiet link: no border, no background, dim text colour, 13px icon with a 2px round stroke. On hover and on keyboard focus it turns amber and the text is underlined.

- [ ] **Step 6: Add the extension-host tests**

`extensions/herd/test/context.test.ts`:

```ts
test('undo restores an own skill to its first value, after two picks', async () => {
  const id = 'skill:own/user/vt-skill';
  const before = dataOf(probe)?.units.find((u) => u.id === id)?.segments.user;
  await probe.contextSend({ type: 'set', unitId: id, scope: 'user', target: before === 'off' ? 'on' : 'off' });
  await probe.contextSend({ type: 'set', unitId: id, scope: 'user', target: before === 'unset' ? 'on' : 'unset' });
  await probe.contextSend({ type: 'undo', unitId: id, repo: dataOf(probe)?.repo ?? null });
  assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === id)?.segments.user, before);
});
test('undo for another repository is refused and writes nothing', async () => {
  const id = 'skill:own/user/vt-skill';
  await probe.contextSend({ type: 'set', unitId: id, scope: 'user', target: 'off' });
  await probe.contextSend({ type: 'undo', unitId: id, repo: '/not/the/current/repo' });
  assert.strictEqual(dataOf(probe)?.units.find((u) => u.id === id)?.segments.user, 'off');
});
```

(Extend `dataOf` to return `repo`.)

`actions.test.ts`: `'setSegment after a hand edit writes the recorded value; with a broken file it returns the file error and leaves the file'` (write `{ not json` by hand, then `setSegment(skill(), 'user', 'unset', deps())` returns an Error and the file is unchanged).

- [ ] **Step 7: Run the tests, lint and typecheck**

Run: `pnpm vitest run packages/webview-context extensions/herd/src/context && pnpm --filter ./extensions/herd run test && pnpm lint && pnpm typecheck`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/webview-context extensions/herd
git commit -m "feat(herd): row undo restores every scope of a row, after a confirm"
```

---

### Task 9: Docs, full gate, owner check

**Files:**
- Modify: `extensions/herd/README.md` (the Context section), `CHANGELOG.md`, `extensions/herd/CHANGELOG.md`

- [ ] **Step 1: Update the docs**

- README, scope paragraph: each scope is a button with a letter and an icon (`✓` on, `✕` off, none for not set). A click opens a menu with On, Off and Not set. Each item has an `ⓘ` that says what it does. An item that cannot be picked is greyed and says why. A pick shows "saving…", then the result on the row. The expanded row shows the same controls as User, Project and Local.
- README: Herd writes the settings files itself. It does not run `claude plugin enable` or `disable`. "Not set" removes the entry and does not uninstall.
- README: replace "A toast names the scope and the repository, and has **Undo**" with the row undo: the `↶` icon, the confirm, and that it restores the whole row to its state before the first change in this panel.
- README: remove the Move and Clear lines of the "Add, Move, Clear" section. Rename it "Add". Say how to uninstall: `claude plugin uninstall`.
- README, "Read-only items" table: plugin skills can be blocked per scope with a `Skill(<plugin>:<skill>)` deny rule. Blocked means Claude cannot run it; it stays listed and still costs context. A block covers every installed copy of that plugin name. Name any scope that Task 7 Step 5 did not verify.
- README: a "Troubleshooting" line: the Output channel "Herd Context" logs each pick.
- `CHANGELOG.md` and `extensions/herd/CHANGELOG.md`: a `## Unreleased` section at the top with one line per goal of the spec, and: "Removed: Move and Clear from other places. Removed: the success toast and its Undo." "Part ids now hold the marketplace. A favorite on a plugin part moves to the new id when exactly one part matches." Breaking for callers: none (messages and ids go only to the webview and to stored favorites).

- [ ] **Step 2: Run the full gate**

Run: `pnpm check`
Expected: lint, typecheck, build, unit tests, extension tests and `check:bars` all PASS. Paste the tail of the output in the task report.

- [ ] **Step 3: Commit**

```bash
git add extensions/herd/README.md CHANGELOG.md extensions/herd/CHANGELOG.md
git commit -m "docs(herd): Context scope dropdowns, row undo, skill block"
```

- [ ] **Step 4: Owner check of the finished work (controller)**

The controller asks the owner to run `pnpm dev` and try: a menu on Project, a disabled item's `ⓘ`, the expanded row, a block on one plugin skill, two picks on one row and then `↶` with its confirm.
