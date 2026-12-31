# Update Notice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each Herd view tells when a newer Herd plugin or VS Code extension is out, and helps to get it with one press.

**Architecture:** The service checks two public files once a day (`update-check.ts`), compares them with what is installed, and holds one `UpdateNotice`. The snapshot, a new client message and the page message carry it. Views draw it and send only "update" or "close". The service runs the two fixed update commands (`update-run.ts`).

**Tech Stack:** TypeScript, Vitest, Node `fetch`, Lit (sidebar), the mod's TSX (pane), plain HTML and JavaScript (`monitor.html`).

**Spec:** `docs/superpowers/specs/2026-12-31-herd-update-notice-design.md`

**Start:** after the plan `2026-12-31-herd-rule-from-question.md`, on a new branch `feat/herd-update-notice` from its final commit. Both change `monitor.html`, `page-protocol.ts`, `page-clients.ts` and `server.ts`.

## Global Constraints

- Type-safe code: no `any`, no `unknown` past a parser, no untyped casts.
- Nothing updates without a press. A view sends no command, no version and no id.
- The two commands, in this order, with fixed arguments: `claude plugin marketplace update awesome-claude`, `claude plugin update herd@awesome-claude`. No shell. At most 2 minutes each.
- Plugin source: `https://raw.githubusercontent.com/bnayae/awesome-claude/main/claude-plugins/herd/.claude-plugin/plugin.json`
- Extension source: `https://bnayaeshet.gallery.vsassets.io/_apis/public/gallery/publisher/BnayaEshet/extension/herd/latest/assetbyname/Microsoft.VisualStudio.Code.Manifest`
- A fetch sends no version, id, name or project, and only a generic user agent. Limits: 10 seconds, 64 KB, and a version that matches `^\d{1,5}\.\d{1,5}\.\d{1,5}$`.
- One check a day, also after a restart. A failure counts as that day's check.
- Off with `HERD_UPDATE_CHECK=off`, or when `DISABLE_UPDATES`, `DISABLE_AUTOUPDATER` or `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set and is not `0` or `false`. Off means no fetch, no notice and no run.
- All new message fields are optional: an older view or service shows no notice. `PROTOCOL_VERSION` stays 5.
- No test uses the network. No version change, no push, no release.
- Run `check-test-env` before you blame code for a failing test. On a busy machine use `--maxWorkers=3`.

## Review Focus

1. A plugin from a local folder, or a build newer than the published one: no notice (Task 1).
2. The same plugin installed twice, for the user and for a project, with different versions: the user's row counts, else commands only (Task 1).
3. A press in two views at the same moment: one run, and both show it (Task 2).
4. The update replaces the running service in the middle of the run: the new service reads the versions fresh and shows no stuck `Updating…` (Task 2).
5. A long version pair at 420 px and in a narrow terminal: no cut button (Tasks 3 and 4).

---

### Task 1: Know which version is out

**Files:**
- Create: `packages/model/src/update-notice.ts` and test; `packages/herd-service/src/update-check.ts` and test; `packages/herd-service/src/update-store.ts` and test
- Modify: `packages/herd-service/src/kill-switch.ts` and test, `packages/model/src/index.ts`

**Interfaces (produces):**

```ts
// model
export interface UpdatePart { readonly installed: string; readonly latest: string }
export interface UpdateNotice {
  readonly plugin?: UpdatePart & { readonly canRun: boolean };   // false: commands only
  readonly extension?: UpdatePart;
  readonly run?: 'running' | 'failed' | { readonly updatedTo: string };
}
export const UPDATE_COMMANDS: readonly (readonly string[])[];     // the two above
export const EXTENSION_PAGE = 'vscode:extension/BnayaEshet.herd';
export const EXTENSION_WEB = 'https://marketplace.visualstudio.com/items?itemName=BnayaEshet.herd';
export const CHANGELOG_URL = 'https://github.com/bnayae/awesome-claude/blob/main/CHANGELOG.md';
export function isVersion(text: string): boolean;
export function isNewer(latest: string, installed: string): boolean;  // false when one is no plain version
export function parseUpdateNotice(json: unknown): UpdateNotice | undefined;

// herd-service
export interface Latest { readonly plugin?: string; readonly extension?: string }
export type FetchText = (url: string, limits: { readonly timeoutMs: number; readonly maxBytes: number }) => Promise<string | Error>;
export function readLatest(fetchText: FetchText): Promise<Latest>;     // never throws; a bad part is left out
export const fetchText: FetchText;
export interface UpdateRecord { readonly checkedAt?: number; readonly latest: Latest; readonly closed: Latest }
export function loadUpdates(home: string, log: (line: string) => void): UpdateRecord;
export function saveUpdates(home: string, record: UpdateRecord, log: (line: string) => void): void;
export function noticeOf(record: UpdateRecord, plugins: readonly InstalledPlugin[] | Error, extension: string | undefined): UpdateNotice | undefined;
export function updateCheckEnabled(env: Env): boolean;                 // in kill-switch.ts
```

`UPDATE_COMMANDS` replaces the literals of the `outdated` case in `packages/claude-cli/src/setup.ts`. Use the existing `compareVersions` logic by moving it to the model; `claude-cli` exports it on.

- [ ] **Step 1: Write the failing tests**
  - `isNewer`: 1.11.0 over 1.10.0 and 1.10.0 over 1.9.9 are true; equal, older, `1.11.0-beta`, `''` and `<b>1.0.0</b>` are false.
  - `readLatest`: both parts; one bad JSON, one bad version, an Error or a non-200 answer leaves only that part out.
  - `fetchText`, against a local test server: stops at 64 KB and at the time limit, follows no redirect to another host, sends no cookie and no Herd version.
  - `noticeOf`: a part only when it is newer; none for a missing, disabled or unknown plugin; `canRun` only for scope `user`; the user's row wins over a project row; a closed version gives no part, and a newer one does; no extension version gives no extension part; nothing to show gives undefined.
  - Store: file `updates.json`, version 1; a bad file starts empty; a restart keeps `checkedAt` and `closed`.
  - `updateCheckEnabled`: each of the four variables, and `0` and `false`.
- [ ] **Step 2:** Run `pnpm vitest run packages/model packages/herd-service/src/update-check.test.ts packages/herd-service/src/update-store.test.ts packages/herd-service/src/kill-switch.test.ts packages/claude-cli`. Expected: the new tests fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command and `pnpm typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(herd): find out when a new version is out`.

### Task 2: The service holds the notice and runs the update

**Files:**
- Create: `packages/herd-service/src/updates.ts` and test
- Modify: `server.ts`, `main.ts`, `protocol.ts`, `client.ts`, `page-clients.ts` in `packages/herd-service/src`; `packages/model/src/page-protocol.ts`; `packages/model/src/mod-view.ts`; their tests

**Interfaces:**
- Consumes: Task 1.
- Produces:

```ts
export interface Updates {
  notice(): UpdateNotice | undefined;
  /** Called at each setup refresh, with the list that was read there. Starts a check when one is due. */
  plugins(list: readonly InstalledPlugin[] | Error): void;
  extension(version: string): void;
  run(): Promise<void>;       // one at a time; does nothing when `canRun` is false
  close(): void;              // hides the shown versions
  stop(): void;
}
export function createUpdates(deps: { readonly home: string; readonly now: () => number; readonly fetchText: FetchText; readonly exec: Exec; readonly changed: () => void; readonly log: (line: string) => void }): Updates;
```

- `ServerMessage`: `snapshot` gains `update?: UpdateNotice`, and a new message `{type:'update', update: UpdateNotice | null}`. `GET /snapshot` carries `update` for the pane.
- `ClientMessage`: `hello` gains `extension?: string`; new `{type:'update-run'}` and `{type:'update-close'}`. HTTP for the mod: `POST /update/run` and `POST /update/close`, with the service token.
- `PageServerMessage` gains `update?: UpdateNotice`; `PageClientMessage` gains the same two messages. An extra key refuses them.
- `server.ts` gets `updates` as an option; absent when the check is off, and the routes then answer 404.

- [ ] **Step 1: Write the failing tests**
  - A check at the start when none is recorded or the last is older than 24 hours, else none; one more after 24 hours of running; one at a time.
  - Run: both commands in order with exactly these arguments and `timeoutMs: 120_000`; the first fails: the second does not run and the state is `failed`; both pass and the version is newer: `updatedTo`; both pass and the version is the same: `failed`; two presses: one run; a press with `canRun: false` or with no notice: no command.
  - `failed` and `updatedTo` stay until ✕ or the next run. They are not stored, so a restart shows none.
  - Close: hidden in the snapshot, the page message and after a restart.
  - Protocol: `hello` with and without `extension`, and with a bad one, which is ignored; each new message; an older snapshot without `update`.
  - Page socket and HTTP routes: run and close; no token gives 401; off gives 404.
  - Errors of a command go to the log as an exit code, without its output.
- [ ] **Step 2:** Run `pnpm vitest run packages/herd-service packages/model --maxWorkers=3`. Expected: the new tests fail.
- [ ] **Step 3:** Implement. The `exec` in `main.ts` drops its options today: pass them on, or the 2 minutes never apply. The installed version is read again with `listPlugins` right after the run.
- [ ] **Step 4:** Run the same command and `pnpm typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(herd): the service updates the plugin on a press`.

### Task 3: The notice on the Herd page

**Files:**
- Modify: `db.ts`, `documents.ts` in `packages/webview-session-page/src`, `claude-plugins/herd/skills/monitor/assets/monitor.html`, and their tests

**Interfaces:**
- Consumes: the page messages of Task 2.
- Produces: `db.doc('meta/update')` with the notice, and `run()` and `close()`. A db without it shows nothing, so the claude.ai page does not change.

**Exact texts, for all views:**

| Where | Text |
| :- | :- |
| Title | `Herd 1.11.0 is available`; with two different new versions: `Herd updates are available` |
| Rows | `Claude plugin` / `VS Code extension`, then `1.10.0 → 1.11.0` |
| Buttons | `Update`, `Copy commands`, `Open in VS Code`, `Marketplace ↗`, `What's new ↗`, ✕ (`aria-label="Close"`) |
| While it runs | `Updating…` |
| Done | `Updated to 1.11.0. Type /reload-plugins in each open session. Restart Claude Desktop.` |
| Failed | `The update did not work. Run the commands in a terminal.` with the commands |
| Commands only | `Run these commands in the project where the plugin is installed.` |
| Auto-update | `Get plugin updates by itself: /plugin, Marketplaces, awesome-claude, turn on auto-update.` |
| Copied | `Copied.` / `Press Ctrl+C or ⌘C to copy it.` |

- [ ] **Step 1: Write the failing tests:** plugin only, extension only, both with equal and with different versions, none; commands only; a double click sends one `update-run`; no answer in 5 seconds lets the button work again; each run state; ✕; copy and a refused clipboard; a version with markup shows nothing; the notice is a polite region, does not take the focus, and does not change the page title; links have `rel="noopener noreferrer"`.
- [ ] **Step 2:** Run `pnpm vitest run packages/webview-session-page`. Expected: the new tests fail.
- [ ] **Step 3:** Implement under the title, with existing tokens and quiet colors.
- [ ] **Step 4:** Run the same command, `pnpm typecheck`, eslint on the package and `pnpm check:bars`. Expected: pass. Take and look at screenshots in light, dark and at 420 px.
- [ ] **Step 5:** Commit `feat(herd): the page tells about a new version`.

### Task 4: The notice in the sidebar and in Claude

**Files:**
- Create: `packages/webview-agent-view/src/update-notice.ts` and test, `claude-plugins/herd/hooks/update-notice.tsx` and test
- Modify: `app.ts`, `messages.ts`, `styles.ts` in `packages/webview-agent-view/src`; `agent-view-panel.ts`, `service.ts`, `extension.ts` in `extensions/herd/src`; `pane.tsx`, `pane-app.tsx`, `auto-pane-view.tsx`, `monitor-band.tsx`, `connection.ts` in `claude-plugins/herd/hooks`

**Interfaces:**
- Consumes: the messages and routes of Task 2, the texts of Task 3.
- The extension sends its own `packageJSON.version` in `hello`.

- [ ] **Step 1: Write the failing tests**
  - Sidebar: the same cases as on the page. While the setup card shows the plugin as `outdated`, the notice has no plugin row. A webview message names an action, never an address or a command.
  - `Open in VS Code` runs `workbench.extensions.action.showExtensionsWithIds` with the fixed id; when that fails, it opens `EXTENSION_WEB`.
  - Pane on `terminal`, `desktop` and `vscode`: the rows, **Update**, **Copy commands**, ✕, each run state, an older service with no `update`.
  - `/herd:auto` header and the status line: `↑ 1.11.0` when a plugin or extension is behind, nothing else, and nothing after ✕.
- [ ] **Step 2:** Run `pnpm vitest run packages/webview-agent-view extensions/herd` and `pnpm check:mod`. Expected: the new tests fail.
- [ ] **Step 3:** Implement. Pane buttons call the service only after `verify`, as the other calls do.
- [ ] **Step 4:** Run the same commands, `pnpm typecheck` and eslint. Expected: pass. Take and look at screenshots of the sidebar in light, dark and narrow.
- [ ] **Step 5:** Commit `feat(herd): the sidebar and the panes tell about a new version`.

### Task 5: Docs, bundles and a real run

**Files:**
- Modify: `CHANGELOG.md`, `README.md`, `docs/install.md`, `claude-plugins/herd/README.md`, `extensions/herd/README.md`
- Rebuild: `claude-plugins/herd/bin/herd-service.cjs`, `claude-plugins/herd/hooks/lib/herd-view.js`

- [ ] **Step 1:** Write the docs: the notice, the update button, how to turn on auto-update, `HERD_UPDATE_CHECK=off`, and the two daily downloads in each text that lists what leaves the machine ("four things" becomes five).
- [ ] **Step 2:** Run `pnpm build`, `pnpm check` and `pnpm check:mod`. Expected: all pass.
- [ ] **Step 3: Real run** with a temporary Claude home and a temporary Herd home. The owner's own plugins stay untouched: check that before and after. Install version 1.10.0 of the plugin from the real marketplace, and start the built service. While 1.10.0 is the newest version, the real sources give no notice: record that. For the update itself, install the plugin from a copy of the repository at `v1.9.0` that is used as the marketplace `awesome-claude`, move that copy to `v1.10.0`, see the notice from the real source, press **Update** on the page, and read the new version in `claude plugin list --json`.
- [ ] **Step 4:** Commit `docs(herd): the notice for a new version`.

After Task 5: the whole-branch review on the most capable model, with a security view on the run of the commands and on the two fetches.
