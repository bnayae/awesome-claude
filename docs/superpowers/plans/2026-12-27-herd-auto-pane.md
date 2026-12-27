# Herd `/herd:auto` Pane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pane in Claude, opened with `/herd:auto`, where the owner lists, adds, edits, moves, deletes, enables and trusts automation rules.

**Architecture:** Pure functions in `packages/model` work out each rule's status and apply a list of changes to raw JSON. A new service module reads, checks, trusts and writes the three rule files, behind three token-protected routes. The pane in `claude-plugins/herd/hooks` only draws the service's answer and sends requests.

**Tech Stack:** TypeScript (strict), Node 24, Vitest, the Claude Code mod API (`claude-code`), esbuild, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-27-herd-auto-pane-design.md`. Read it first. Phase 1's spec, `2026-12-23-herd-auto-continue-design.md`, sections 1, 1b and 5, still binds.

## Global Constraints

- No `any`, no casts, no non-null assertions. JSON from outside is `unknown`, narrowed with `packages/model/src/guards.ts`.
- `when` and `note`: at most 300 characters (`RULE_TEXT_MAX`), no hidden characters (`validText`). Id: `^[a-z0-9][a-z0-9_-]{0,63}$`, without case, written in lowercase.
- At most 50 changes in one call.
- Error messages and logs hold paths and codes, never rule text or file text.
- Rule text, ids and paths are drawn with `Text`, never `Markdown`.
- The judge, the `Stop` hook, the hard limits and `pane.tsx` do not change.
- With the engine off, the judge and the session page's Trust box still get nothing.
- Tests write only to temporary folders. They never touch the real `~/.claude` or `~/.claude-herd`.
- After a change in `packages/model` or `packages/herd-service`, run `pnpm build` and commit `claude-plugins/herd/bin/herd-service.cjs` and `claude-plugins/herd/hooks/lib/herd-view.js` with it.
- Per task: the named tests, `pnpm typecheck`, and `pnpm exec eslint` on the changed files. For files in `claude-plugins/herd/hooks`, use `pnpm check:mod` in place of ESLint, which ignores them.
- Before blaming code for a test failure, run the `check-test-env` skill.
- Commit messages end with the attribution line that the session gives.

## Review Focus

1. Text pasted into `when` with a newline at the end: it is trimmed and saved. A newline in the middle is refused with a message about that field. (Task 3)
2. An id typed as `Plan-Gate`: it is saved as `plan-gate`, and collides with an existing `plan-gate`. (Task 3)
3. A rule file of 0 bytes: shown as a bad file, not as missing, and never overwritten. (Task 5)
4. The session's folder was deleted (a removed worktree): a clear error, no crash, and no folder is created. (Task 5)
5. Save pressed twice quickly: one request goes out. (Task 9)

## File Structure

| File | Responsibility |
| --- | --- |
| `packages/model/src/auto-rules.ts` (modify) | Parse and merge; now also the status of every rule |
| `packages/model/src/auto-rules-edit.ts` (new) | Apply changes to raw JSON; find rules that become active |
| `packages/model/src/auto-rules-api.ts` (new) | Types and parsers of the three routes |
| `packages/herd-service/src/auto-trust-store.ts` (modify) | `trustAhead`, for bytes about to be written |
| `packages/herd-service/src/rule-file-writer.ts` (new) | Safe paths, temporary files, replace and roll back |
| `packages/herd-service/src/auto-rules-admin.ts` (new) | List, change and trust, built from the parts above |
| `packages/herd-service/src/auto-log.ts` (modify) | Read the newest log entries |
| `packages/herd-service/src/server.ts`, `main.ts` (modify) | Routes and wiring |
| `claude-plugins/herd/commands/auto.md` (new) | The command's name and fallback text |
| `claude-plugins/herd/hooks/auto-client.ts` (new) | Calls to the three routes |
| `claude-plugins/herd/hooks/auto-pane.tsx` (new) | Command hook, state and actions |
| `claude-plugins/herd/hooks/auto-pane-view.tsx` (new) | Draws the list, the form and the questions |

---

### Task 1: Two checks in real sessions

Nothing from this task is committed to the product. Tasks 2 to 7 do not wait for part A. Tasks 8 to 10 do.

**Files:**
- Create (throwaway, outside the repo): a probe plugin and a test project in the session's scratch folder

- [ ] **Step 1: Build the probe plugin.** A plugin `herd-probe` with `commands/auto.md` (front matter `description` and `disable-model-invocation: true`, body `PROBE FALLBACK`) and a hooks module. Its `command.run` hook has no matcher. For a command whose name ends in `auto`, it opens a pane that shows the exact `e.command` it got, one `Input` and one `Select`, and returns `{ text: 'PROBE PANE OPENED' }`. Every other command goes to `next(e)`. Add a `.claude-plugin/marketplace.json`, so it installs in every surface.
- [ ] **Step 2: Validate it.** Run: `claude plugin validate <probe folder>`. Expected: no errors.
- [ ] **Step 3: Owner checkpoint.** Give the owner the install commands and ask them to run `/herd-probe:auto` in the terminal, Claude Desktop and the VS Code chat panel. For each they report: did the pane open, which command name it shows, did Claude answer (a model turn), and do the text box and the picker work. Then give them the uninstall commands.
- [ ] **Step 4: Record the result** in this plan, under "Results". If any surface fails, the command becomes `/herd-auto`, made with `$.command.register`. Tell the owner, and use that name in Tasks 8 to 11.
- [ ] **Step 5: Check the loop cap.** In a temporary git project (use its real path), write `.claude/herd-auto.json` with one enabled rule: `Claude asks for approval to go on to the next step of the counting plan`. Set `HERD_HOME` to a temporary folder that holds an `auto-trust.json` (version 1) with that file's SHA-256. Run `claude -p --plugin-dir claude-plugins/herd` there, with a prompt that asks Claude to count from 1 to 10, one number per turn, and to end each turn by asking for approval to go on to the next step of the counting plan.
  Expected: `auto-log.jsonl` in the temporary `HERD_HOME` has exactly 5 lines, and the session ends after its sixth question. Stop only the service that this run started.
- [ ] **Step 6: Record the result** under "Results". More than 5 lines is a phase 1 bug: stop, and use superpowers:systematic-debugging. Fewer than 5 because the judge said `WAITING` or Claude did not ask is not a cap failure: change the prompt and run again.

---

### Task 2: One function for merge and status

**Files:**
- Modify: `packages/model/src/auto-rules.ts`, `packages/model/src/index.ts`
- Test: `packages/model/src/auto-rules.test.ts`

**Interfaces:**
- Produces:

```ts
export type AutoRuleStatus = 'on' | 'off' | 'untrusted' | 'overridden' | 'turned-off';
export interface ScopedRuleFile { readonly scope: AutoScope; readonly trusted: boolean; readonly rules: readonly AutoRule[] }
export interface RuleWithStatus { readonly scope: AutoScope; readonly rule: AutoRule; readonly status: AutoRuleStatus; readonly by?: AutoScope }
/** Every rule of every file, in scope order then file order. `on` is exactly what the judge may use. */
export function ruleStatuses(files: readonly ScopedRuleFile[]): readonly RuleWithStatus[];
export function validText(text: string): boolean;         // was private
export function validRuleId(id: string): boolean;
/** Index of the raw record that phase 1 uses for this id: the first, but a disable entry beats an enabled one. -1 for none. */
export function usedRecordIndex(records: readonly unknown[], id: string): number;
```

- `mergeAutoRules` keeps its signature and is now built on `ruleStatuses`, with every file as trusted.

- [ ] **Step 1: Write the failing tests** (`rule(id, enabled)` builds an `AutoRule`)

```ts
const statusOf = (files: readonly ScopedRuleFile[]) => ruleStatuses(files).map((r) => [r.scope, r.rule.id, r.status, r.by]);

test('a narrower enabled rule overrides, a narrower off entry turns off', () => {
  expect(statusOf([
    { scope: 'user', trusted: true, rules: [rule('a', true), rule('b', true)] },
    { scope: 'local', trusted: true, rules: [rule('a', true), rule('b', false)] },
  ])).toEqual([
    ['user', 'a', 'overridden', 'local'], ['user', 'b', 'turned-off', 'local'],
    ['local', 'a', 'on', undefined], ['local', 'b', 'off', undefined],
  ]);
});
test('an untrusted file overrides nothing, but its off entries still apply', () => {
  expect(statusOf([
    { scope: 'user', trusted: true, rules: [rule('a', true), rule('b', true)] },
    { scope: 'project', trusted: false, rules: [rule('a', true), rule('b', false)] },
  ])).toEqual([
    ['user', 'a', 'on', undefined], ['user', 'b', 'turned-off', 'project'],
    ['project', 'a', 'untrusted', undefined], ['project', 'b', 'off', undefined],
  ]);
});
test('by names the scope that wins', () => {
  const files = (['user', 'project', 'local'] as const).map((scope) => ({ scope, trusted: true, rules: [rule('a', true)] }));
  expect(ruleStatuses(files).map((r) => r.by)).toEqual(['local', 'local', undefined]);
});
test('usedRecordIndex: the first record, except an off entry wins; case does not matter', () => {
  const on = { id: 'A', when: 'x', action: 'approve', enabled: true };
  expect(usedRecordIndex([on, { ...on, when: 'y' }], 'a')).toBe(0);
  expect(usedRecordIndex([on, { id: 'a', enabled: false }], 'a')).toBe(1);
  expect(usedRecordIndex([{ ...on, action: 'pick' }], 'a')).toBe(-1);
});
```

- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/model/src/auto-rules.test.ts`. Expected: FAIL, `ruleStatuses` is not exported.
- [ ] **Step 3: Implement.** `parseAutoRuleFile` uses the same choice as `usedRecordIndex`, so the two cannot differ. Export the new names from `index.ts`.
- [ ] **Step 4: Run the model tests and the phase 1 store tests.** `pnpm exec vitest run packages/model packages/herd-service/src/auto-rules-store.test.ts`. Expected: PASS, with no old test changed.
- [ ] **Step 5: Commit** `feat(herd): status of every automation rule`

---

### Task 3: Apply a list of changes to raw JSON

**Files:**
- Create: `packages/model/src/auto-rules-edit.ts`, `packages/model/src/auto-rules-edit.test.ts`
- Modify: `packages/model/src/index.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces:

```ts
export interface RulePatch { readonly id?: string; readonly when?: string; readonly enabled?: boolean; readonly note?: string | null }
export type AutoRuleChange =
  | { readonly kind: 'add'; readonly scope: AutoScope; readonly rule: { readonly id: string; readonly when: string; readonly enabled: boolean; readonly note?: string } }
  | { readonly kind: 'edit'; readonly scope: AutoScope; readonly id: string; readonly set: RulePatch }
  | { readonly kind: 'delete'; readonly scope: AutoScope; readonly id: string }
  | { readonly kind: 'move'; readonly scope: AutoScope; readonly id: string; readonly to: AutoScope; readonly set?: RulePatch };
export interface RuleRef { readonly scope: AutoScope; readonly id: string }
export type EditCode = 'duplicate-id' | 'not-found' | 'bad-id' | 'bad-when' | 'bad-note' | 'incomplete-rule' | 'unreadable-twin';
/** One raw rule file per scope; null when the file is missing. */
export type RawRuleFiles = Readonly<Record<AutoScope, JsonRecord | null>>;
export type EditResult =
  | { readonly ok: true; readonly files: RawRuleFiles; readonly touched: readonly AutoScope[] }
  | { readonly ok: false; readonly code: EditCode; readonly change: number };
export function touchedScopes(changes: readonly AutoRuleChange[]): readonly AutoScope[];
export function applyRuleChanges(files: RawRuleFiles, changes: readonly AutoRuleChange[], nowIso: string): EditResult;
/** Rules that are `on` after and were not `on` before, and that no change meant to turn on. A change exempts only the ref it writes: an add always; an edit or a move only with `set.enabled === true`, or when the rule it reads was `on` before; a delete never. The changes are followed in order, so a ref counts only while the same rule holds it. */
export function newlyActive(before: readonly RuleWithStatus[], after: readonly RuleWithStatus[], changes: readonly AutoRuleChange[]): readonly RuleRef[];
/** Records that phase 1 cannot read: `parseAutoRuleFile` drops them for more than being a duplicate. */
export function unreadableCount(file: JsonRecord): number;
/** True when the used record of this id would be a valid rule if it were turned on. */
export function isComplete(file: JsonRecord, id: string): boolean;
```

- [ ] **Step 1: Write the failing tests.** Use `NOW = '2026-12-27T10:00:00.000Z'`, and helpers `file(...records)` (`{ version: 1, rules }`) and `only(scope, file)` (the other two are null). One test for each line, with these exact expectations:

| Test | Expectation |
| --- | --- |
| add to a missing file | the file is `{ version: 1, rules: [{ id, when, action: 'approve', enabled, createdAt: NOW, updatedAt: NOW }] }` |
| add with id `Plan-Gate`, `when` `'  the plan \n'` | saved as `plan-gate` and `the plan` |
| add `Plan-Gate` where `plan-gate` exists | `duplicate-id`, `change: 0` |
| add where an unreadable record (`action: 'pick'`, enabled) has the id | `duplicate-id` |
| `when` `'a\nb'`; 301 characters; one with U+200B | `bad-when` |
| `when` empty with `enabled: true` / `false` | `incomplete-rule` / ok |
| edit one field of a record with `x: 1`, in a file with top-level `y: 2` | `x`, `y`, `createdAt` and every other record are unchanged; `updatedAt` is `NOW` |
| edit with `note: null` | the record has no `note` key |
| edit the id to one in use; to its own id in another case | `duplicate-id`; ok |
| edit, delete or move an unknown id | `not-found` |
| turn on `{ id: 'x', enabled: false }` | `incomplete-rule` |
| add a note to `{ id: 'x', enabled: false }` | ok; no `when` key is added |
| turn on an off `action: 'pick'` record | `incomplete-rule`; `action` is not rewritten |
| edit where two readable records have the id | one is left: the one `usedRecordIndex` names, with the edit |
| delete where two readable records have the id | none is left |
| edit, delete and move where an unreadable record has the same id as a readable one | `unreadable-twin` |
| move with `set: { enabled: false }` | gone from the source, off in the target, unknown fields and `createdAt` kept |
| move to a scope that has the id | `duplicate-id` |
| two moves in opposite directions | both applied; `touched` has both scopes |
| changes `[good add, delete of an unknown id]` | `not-found`, `change: 1`; the input objects are not mutated |
| `newlyActive`: delete a local off entry over an enabled project rule | `[{ scope: 'project', id }]` |
| `newlyActive`: turn on the rule that the change names | `[]` |
| `newlyActive`: rename a local rule that overrode a user rule | `[{ scope: 'user', id: <old id> }]` |

- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/model/src/auto-rules-edit.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Each change works on the result of the one before. After the last one, parse each touched file with `parseAutoRuleFile`, and check that each changed rule reads back with its id, on/off value and set fields. If one does not, answer `incomplete-rule` for that change.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): apply a list of rule changes, all or nothing`

---

### Task 4: The types and parsers of the routes

**Files:**
- Create: `packages/model/src/auto-rules-api.ts`, `packages/model/src/auto-rules-api.test.ts`
- Modify: `packages/model/src/index.ts`, `packages/model/src/mod-entry.ts`, `claude-plugins/herd/hooks/lib/herd-view.d.ts`

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces: `AutoRulesView`, `AutoFileView`, `AutoRuleView` and `AutoLogView`, exactly as in the spec, section 3, and:

```ts
export type AutoChangeCode = EditCode | 'stale' | 'untrusted' | 'bad-file' | 'activates' | 'trust-not-saved' | 'write-failed' | 'partial-write' | 'unsafe-path';
export const AUTO_CHANGES_MAX = 50;
export interface AutoListRequest { readonly cwd: string }
export interface AutoChangeRequest {
  readonly cwd: string;
  readonly expected: Readonly<Partial<Record<AutoScope, string | null>>>;
  readonly changes: readonly AutoRuleChange[];
  readonly accept?: readonly RuleRef[];
}
export interface AutoTrustRequest { readonly cwd: string; readonly scope: 'project' | 'local'; readonly hash: string }
export type AutoChangeAnswer =
  | { readonly ok: true; readonly view: AutoRulesView }
  | { readonly ok: false; readonly code: AutoChangeCode; readonly message: string; readonly view: AutoRulesView;
      readonly change?: number; readonly activates?: readonly RuleRef[]; readonly paths?: readonly string[] };
export function parseAutoListRequest(json: unknown): AutoListRequest | null;
export function parseAutoChangeRequest(json: unknown): AutoChangeRequest | null;
export function parseAutoTrustRequest(json: unknown): AutoTrustRequest | null;
export function parseAutoRulesView(json: unknown): AutoRulesView | null;
export function parseAutoChangeAnswer(json: unknown): AutoChangeAnswer | null;
/** Text that is safe to draw: each hidden character becomes U+FFFD. For paths, which no rule check covers. */
export function drawableText(text: string): string;
```

- [ ] **Step 1: Write the failing tests:**
  - Each request parser returns the request for a good value. It returns null for: a relative or empty `cwd`; an unknown scope or kind; a hash that is not 64 lowercase hex characters; 0 changes; 51 changes; a patch field of the wrong type; an `expected` that does not name every scope that `touchedScopes(changes)` names; `scope: 'user'` in a trust request.
  - An unknown key in a patch gives null, so `set: { action: 'pick' }` is refused.
  - `parseAutoChangeAnswer` reads back an `ok` answer and one refusal with `activates`. It returns null for an unknown `code` and for a rule with a bad `status`.
  - `drawableText('/r/\u202Eabc')` is `'/r/\uFFFDabc'`.
- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/model/src/auto-rules-api.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Export the two answer parsers, `drawableText`, `RULE_TEXT_MAX`, `AUTO_SCOPES` and the types the pane needs from `mod-entry.ts`, and declare the same in `herd-view.d.ts`.
- [ ] **Step 4: Build and test.** `pnpm build && pnpm exec vitest run packages/model claude-plugins/herd-tests/src/herd-view-types.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): the contract of the automation rule routes`, with the rebuilt files

---

### Task 5: Read the rules for the pane

**Files:**
- Create: `packages/herd-service/src/auto-rules-admin.ts`, `packages/herd-service/src/auto-rules-admin.test.ts`
- Modify: `packages/herd-service/src/auto-log.ts`, `packages/herd-service/src/auto-log.test.ts`

**Interfaces:**
- Consumes: Tasks 2 to 4; `rulePaths`, `resolvePlace`, `createTrustStore`, `hashFile`.
- Produces:

```ts
export interface RuleAdmin {
  /** null when `cwd` is not an existing folder. */
  list(cwd: string): AutoRulesView | null;
  change(request: AutoChangeRequest): AutoChangeAnswer | null;   // Task 6
  trust(request: AutoTrustRequest): AutoChangeAnswer | null;
}
export function createRuleAdmin(options: {
  readonly userFile: string; readonly home: string; readonly engineOn: boolean;
  readonly gitRun: GitRun; readonly trust: TrustStore; readonly log: (line: string) => void;
  readonly now: () => number; readonly rename?: (from: string, to: string) => void;  // tests make it fail
}): RuleAdmin;
// auto-log.ts: newest first; a missing file gives []; a broken line is skipped
export function readAutoLog(home: string, limit: number): readonly AutoLogEntry[];
```

- [ ] **Step 1: Write the failing tests** with the temporary-folder helpers of `auto-rules-store.test.ts`:
  - No files: three `missing` files with `hash: null`, `trusted: true` and no rules.
  - `cwd` in a subfolder of the git root: `root` is the top level, and the paths are under it.
  - An untrusted project file with an on rule and an off rule: `trusted: false`, both rules listed, statuses `untrusted` and `off`. After `trust` with the shown hash, the first is `on`.
  - `trust` with an old hash: `stale`, and nothing is saved. On a missing file: `stale`. On a bad file: `bad-file`.
  - A 0-byte file, bad JSON and `version: 2`: `state: 'bad'`, with a hash and no rules. A folder in place of the file: `bad` with `hash: null`.
  - One unreadable record beside a good one: `unreadable: 1`. An off entry with no `when`: `complete: false`.
  - `gitIgnored` is true when `check-ignore` answers `''`, false when it answers null, and absent outside git.
  - A `cwd` that does not exist gives null, and no folder is created.
  - `recent` has at most 10 entries, newest first, without `sessionId`.
- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/herd-service/src/auto-rules-admin.test.ts packages/herd-service/src/auto-log.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `list`, `trust` and `readAutoLog`.** Read bytes directly, not through `createRuleReader`'s cache. For `gitIgnored`, run `git check-ignore -q -- <path>` through `gitRun` in the root.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): list and trust automation rules in the service`

---

### Task 6: Write the rule files safely

**Files:**
- Create: `packages/herd-service/src/rule-file-writer.ts`, `packages/herd-service/src/rule-file-writer.test.ts`
- Modify: `packages/herd-service/src/auto-trust-store.ts` and its test, `packages/herd-service/src/auto-rules-admin.ts` and its test, `packages/herd-service/src/auto-rules-store.ts` and its test

**Interfaces:**
- Produces:

```ts
// TrustStore gains:
/**
 * Trusts bytes that are about to be written, in one save. Only the change route calls it, and only for a file that was
 * trusted or missing. Returns a function that puts the old record back, or null when the save failed.
 */
trustAhead(files: readonly { readonly path: string; readonly hash: string }[]): (() => void) | null;

// rule-file-writer.ts
/** The file to write: a user file's link target; null when a project or local path is not safe (spec, section 4). */
export function safeTarget(scope: AutoScope, file: string, root: string): string | null;
export interface PlannedWrite { readonly scope: AutoScope; readonly target: string; readonly bytes: Buffer; readonly before: Buffer | null }
export type WriteResult = { readonly ok: true } | { readonly ok: false; readonly code: 'trust-not-saved' | 'write-failed' } | { readonly ok: false; readonly code: 'partial-write'; readonly paths: readonly string[] };
export function writeRuleFiles(writes: readonly PlannedWrite[], saveTrust: () => (() => void) | null, rename?: (from: string, to: string) => void): WriteResult;
```

- [ ] **Step 1: Write the failing tests for the trust store and the writer:**
  - `trustAhead` trusts two paths with one save. The function it returns restores the old hashes, and removes a path that had none. It returns null when `auto-trust.json` cannot be written. `trust()` still refuses a hash that is not on disk.
  - New files: a project file has mode `0644`, user and local files have `0600`. An existing file keeps its mode (`0640`).
  - The order: when `saveTrust` runs, the old bytes are still in place and the temporary file exists.
  - `saveTrust` returns null: `trust-not-saved`, the old bytes are unchanged, no temporary file is left.
  - The second rename throws: `write-failed`, the first file has its old bytes (or is gone, if it was missing), the trust undo ran once, no temporary file is left.
  - The second rename and the rollback both throw: `partial-write`, with the paths that hold new bytes.
  - `safeTarget`: a user link gives its target; a project or local link gives null; `.claude` linked outside the root gives null; `.claude` linked to another folder inside the root is allowed; a missing `.claude` is allowed.
- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/herd-service/src/rule-file-writer.test.ts packages/herd-service/src/auto-trust-store.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement both.** Temporary files are in the target's folder, with random names, opened with the `wx` flag. The rollback uses the same `rename`.
- [ ] **Step 4: Write the failing tests for `RuleAdmin.change`:**
  - A change to a trusted project file: the file has 2-space JSON and a final newline, it is still trusted, and `createRuleReader` gives the new rule.
  - A first rule in a missing local file: the file exists and is trusted.
  - An untrusted project file: `untrusted`, and its bytes and the trust record do not change. The same for a move into it.
  - Two calls with the same `expected`: the second gets `stale`, with the fresh view.
  - A bad file: `bad-file`, and its bytes do not change.
  - A linked project file: `unsafe-path`.
  - Deleting a local off entry over a project rule: `activates` with that rule, and no write. With `accept` naming it: ok. With `accept` naming another rule: `activates`.
  - A refused change passes on `code` and `change` from `applyRuleChanges`.
  - No log line and no `message` contains the rule's `when` text.
  - In the reader's test: a file replaced by one of the same size and time is read again.
- [ ] **Step 5: Run them.** Expected: FAIL.
- [ ] **Step 6: Implement `change`**, in the order of the spec's section 3, steps 1 to 7. It is synchronous from the first read to the last rename. Add the inode (`ino`) to the reader's cache check, so a replaced file is always read again.
- [ ] **Step 7: Run all service tests for rules.** `pnpm exec vitest run packages/herd-service/src/auto-rules-admin.test.ts packages/herd-service/src/auto-rules-store.test.ts packages/herd-service/src/rule-file-writer.test.ts packages/herd-service/src/auto-trust-store.test.ts`. Expected: PASS.
- [ ] **Step 8: Commit** `feat(herd): change automation rule files, keeping trust`

---

### Task 7: The routes

**Files:**
- Modify: `packages/herd-service/src/server.ts`, `packages/herd-service/src/main.ts`, `packages/herd-service/src/index.ts`
- Test: `packages/herd-service/src/server.test.ts`

**Interfaces:**
- Consumes: `RuleAdmin`, and the request parsers of Task 4.
- Produces: `ServerOptions.ruleAdmin?: RuleAdmin`; `POST /auto-rules/list`, `/auto-rules/change` and `/auto-rules/trust`.

- [ ] **Step 1: Write the failing tests** (a fake `RuleAdmin`, except where noted):
  - Each route: 401 without the token; 400 for a body the parser refuses, or when the admin gives null; 404 with no `ruleAdmin`; 200 with the admin's answer. A refused change is also 200, with `ok: false`.
  - A throw in the admin gives 500, and the log line does not hold the error's text.
  - After `ok: true` from change or trust, an open session page gets a new message with a fresh `untrusted` list, inside the 5 seconds of `UNTRUSTED_REFRESH_MS`.
  - With a real `createRuleAdmin` and `engineOn: false`, and no `readRules`: list and change work, and `/auto` answers `{}`.
- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/herd-service/src/server.test.ts -t "auto-rules"`. Expected: FAIL with 404.
- [ ] **Step 3: Implement.** On success, clear `untrustedSeen` and call `pages.push()`, which sends to every open page. In `main.ts`, always create the trust store and the admin. `judgeAuto`, `readRules` and `trustRules` stay behind `autoEnabled(process.env)`, as today.
- [ ] **Step 4: Run the service tests, then build.** `pnpm exec vitest run packages/herd-service && pnpm build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): routes for the automation rules`, with the rebuilt service

---

### Task 8: Open the pane and show the rules

Needs the result of Task 1, part A. The names below assume that `/herd:auto` works.

**Files:**
- Create: `claude-plugins/herd/commands/auto.md`, `claude-plugins/herd/hooks/auto-client.ts`, `claude-plugins/herd/hooks/auto-pane.tsx`, `claude-plugins/herd/hooks/auto-pane-view.tsx`, `claude-plugins/herd/hooks/auto-pane.test.tsx`
- Modify: `claude-plugins/herd/hooks/mod.tsx`, `claude-plugins/herd/types/index.d.ts`, `claude-plugins/herd/.claude-plugin/plugin.json` (the `pane` option's description names both commands)

**Interfaces:**
- Consumes: `readServiceInfo`, `verify`, `askToStop` (`connection.ts`); the parsers in `lib/herd-view.js`; `paneEnabled` (`pane.tsx`).
- Produces:

```ts
// auto-client.ts
export type AutoCall<T> = { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'old' } | { readonly kind: 'down'; readonly reason: string };
export function listRules($: EngineInterface): Promise<AutoCall<AutoRulesView>>;
export function changeRules($: EngineInterface, request: Omit<AutoChangeRequest, 'cwd'>): Promise<AutoCall<AutoChangeAnswer>>;
export function trustRules($: EngineInterface, request: Omit<AutoTrustRequest, 'cwd'>): Promise<AutoCall<AutoChangeAnswer>>;
// auto-pane.tsx
export function registerAutoPane(on: On, options: PluginOptions): void;
// types/index.d.ts, state keys `autoUi` (Shaped) and `autoView` (the last AutoRulesView as text, '' before the first load)
export type HerdAutoDraft = { readonly from?: { readonly scope: 'user' | 'project' | 'local'; readonly id: string }; readonly scope: 'user' | 'project' | 'local'; readonly id: string; readonly when: string; readonly note: string; readonly enabled: boolean };
export type HerdAutoUi = {
  readonly busy: boolean;
  readonly problem?: { readonly kind: 'old' | 'down' | 'refused'; readonly text: string };
  readonly draft?: HerdAutoDraft;                                         // set: the form is shown
  readonly deleting?: { readonly scope: 'user' | 'project' | 'local'; readonly id: string };
  readonly confirm?: { readonly request: string; readonly rules: readonly { readonly scope: string; readonly id: string }[] };
};
```

- [ ] **Step 1: Write the failing tests.** Mock `http.fetch` with a real proof, as `mod.test.tsx` does. Run on `terminal`, `desktop` and `vscode`:
  - The command opens pane `herd-auto` with the title `Automation rules`, asks for the list with the session's `cwd`, and does not call `next`.
  - The list shows the three scope headings, each rule's id, `when`, `note` and status words, `overridden by local`, `turned off by local`, `no text` and `No rules.`
  - An untrusted file shows its rules and `Trust this file`, and no Edit, Delete or Turn off button for them. A bad file shows its path and no Add for that scope.
  - The lines for unreadable records, a local file that git does not ignore, and the engine off (naming `HERD_AUTO` and `HERD_SUMMARY`).
  - Recent auto-approvals, newest first, and the folder name of each root.
  - `Trust this file` sends the scope and the hash in the view. `Refresh` asks for the list again.
  - A service that fails the proof gets no `/auto-rules` request, and the pane shows the reason.
  - A 404 shows `Restart Herd service`. Nothing is sent to `/shutdown` before the press. The press sends one, and sets `paneOpened`, so the poll loop starts the bundled service sooner.
  - With the option `pane: false`, the command goes to `next`.
  - A root with U+202E in it is drawn with U+FFFD.
- [ ] **Step 2: Run them.** `claude plugin test claude-plugins/herd`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** `auto.md` has `disable-model-invocation: true`, and a body that names the three rule files and asks for one short line saying that the pane needs the Herd mod. State refs stay in `auto-pane.tsx`, as the engine's scan needs. `auto-pane-view.tsx` takes the element table, the view, the `ui` value and callbacks. It holds no `$`.
- [ ] **Step 4: Run the gate.** `pnpm check:mod`. Expected: no type error, all tests pass.
- [ ] **Step 5: Commit** `feat(herd): /herd:auto lists the automation rules`

---

### Task 9: Add, edit, move, turn on and off

**Files:**
- Modify: `claude-plugins/herd/hooks/auto-pane.tsx`, `claude-plugins/herd/hooks/auto-pane-view.tsx`, `claude-plugins/herd/hooks/auto-pane.test.tsx`

**Interfaces:**
- Consumes: Task 8.
- Produces: `save(change: AutoRuleChange)` inside `auto-pane.tsx`. It sends one change, with the `expected` hashes of the scopes it touches, taken from the shown view. Task 10 uses it.

- [ ] **Step 1: Write the failing tests:**
  - `Add rule` shows the form: a scope `Select` (starts at `user`), `Input`s for id, when and note, an on/off button, Save and Cancel. The project scope says that the file is shared through git. Untrusted and bad scopes are not offered.
  - Save on a new rule sends exactly one `add`, with `expected` for that scope only. On `ok`, the list is shown with the new view.
  - Edit fills the form, and sends an `edit` whose `set` holds only the changed fields. A cleared note is sent as `null`. With no change, Save sends nothing and returns to the list.
  - Edit with another scope sends a `move` with the changed fields in `set`, and `expected` for both scopes.
  - `Turn off` and `Turn on` send an `edit` with only `enabled`. `Turn on` for a rule with `complete: false` opens the form instead.
  - Save pressed twice before the answer: one request.
  - Each refusal (`bad-when`, `duplicate-id`, `stale`) shows a message next to the form, and the typed text stays. After `stale`, the next Save uses the hashes of the fresh view.
  - The service stops during a save: the pane shows the reason, the draft stays, and `busy` is false again.
  - Cancel drops the draft and sends nothing.
- [ ] **Step 2: Run them.** `claude plugin test claude-plugins/herd`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Each `onInput` writes the draft to `autoUi`. The `busy` check and its set happen in one `update`, so two presses cannot both pass.
- [ ] **Step 4: Run the gate.** `pnpm check:mod`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): add and edit automation rules in the pane`

---

### Task 10: The two questions

**Files:**
- Modify: the same three files as Task 9

- [ ] **Step 1: Write the failing tests:**
  - Delete asks in place: `Delete "plan-gate" from Local?`, with `Delete` and `Keep`. Nothing is sent before the second press. `Keep` closes the question.
  - An `activates` answer shows each rule's scope, id and `when` (from the answer's view), with `Save and turn on` and `Cancel`.
  - `Save and turn on` sends the same change again, with `accept` equal to the listed rules, and the hashes of the fresh view.
  - A second `activates` with another rule asks again. It is never accepted by itself.
  - `Cancel` goes back to the form with its draft, or to the list after a delete or a turn off.
  - `partial-write` shows its paths, and `trust-not-saved` says that nothing was changed.
- [ ] **Step 2: Run them.** `claude plugin test claude-plugins/herd`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.** `pnpm check:mod`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): ask before a delete and before another rule turns on`

---

### Task 11: Docs, real use and the full check

**Files:**
- Modify: `claude-plugins/herd/README.md` ("Automation rules"), `CHANGELOG.md` ("Unreleased")

- [ ] **Step 1: Write the docs.** The README covers `/herd:auto`, what a save does to trust, that Turn off on a project rule edits the shared file (and that a local off rule with the same id turns it off for you only), the question before another rule turns on, and the restart button. The changelog entry goes under "New", and "Breaking" stays `none`.
- [ ] **Step 2: Try it for real.** With a temporary `HERD_HOME` and a temporary project, send the three routes to the built service: list, add to project, delete, and a stale save. Check the files on disk. Use the project and local scopes only, as the user file is the owner's real one.
- [ ] **Step 3: Run the full check.** `pnpm check && pnpm check:mod`, with no worktree under `.claude/worktrees`. Expected: both exit 0, and `git status` shows no generated file left to commit.
- [ ] **Step 4: Security review.** A fresh reviewer reads the diff of Tasks 3 to 7 against the spec's "Security", section 3 and section 4. Fix the real findings, and run Step 3 again.
- [ ] **Step 5: Commit** `docs(herd): the /herd:auto pane`
- [ ] **Step 6: Owner checkpoint.** The owner opens `/herd:auto` and adds, edits and deletes one rule. Merge and push only when the owner asks.

## Results

- Task 1, part A (the command on three surfaces), 2026-12-27:
  - VS Code: the pane opened, the hook got the name `herd-probe:auto`, and the text box and the picker were drawn.
    Typing and picking are not confirmed yet.
  - Terminal and Claude Desktop: not run yet.
- Task 1, part B (the loop cap), 2026-12-27: works. A real `claude -p` session with the real `Stop` hook and service got
  exactly 5 auto-approvals and ended at its sixth question. The judge's answer was fixed to `MATCH` for this run, because
  the live judge matched only 4 of 12 trial gates, too few to get 5 in a row. Phase 1's live judge test passes (11 of 11).
- Seen in the same run: Claude did not take the hook's approval as the owner's and asked again each time. The test
  prompt said "never go on without an approval", which may be the cause. Not part of this plan.
