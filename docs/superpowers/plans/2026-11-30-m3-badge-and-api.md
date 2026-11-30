# M3: Badge Card, Public API, and Example Add-on Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Moment 5 works (the badge card with today's stats and "Copy badge as Markdown"), the extension exposes a versioned public API, and an example add-on registers an opener and an action through it in CI (spec section 10, M3 "done when").

**Architecture:** Day statistics are pure functions in `packages/model`; the fleet service keeps them per day in a small JSON file with ordered migrations (spec 5.1). The public API types live in `packages/api`. The extension implements five registries (`agentSources`, `sessionOpeners`, `agentActions`, `avatars`, `badgeStats`) and moves its own Open chat, Stop, and avatars onto them, so first-party features use the same path as add-ons (spec 8). The extension sends the registered actions, openers, avatars and extra stats to the webview; the webview posts back which one the user picked. `extensions/example-addon` proves the API in CI.

**Tech Stack:** TypeScript 6.0.3 strict, Lit 3.3.3, `@vscode/test-cli` with two extension development paths (spike S4).

**Spec:** [docs/superpowers/specs/2026-11-26-claude-fleet-design.md](../specs/2026-11-26-claude-fleet-design.md), sections 5.1, 6.5, 8, 9, 9a, 13.

## Global Constraints

- Badge card fields exactly: Shipped, Success %, Streak (days in a row with at least one shipped agent), Fastest (shortest shipped run today), Agent time (sum of run times today), Tokens (only when known), and "Copy badge as Markdown" (spec 6.5).
- The Markdown is a shields.io badge URL. Nothing is sent anywhere unless the user pastes it (spec 6.5). The view never loads the badge image.
- Today = since local midnight (spec 6.2).
- Open decision spec 13.2 (streak: calendar days or working days) is left to the owner: a setting `fleet.streak` with `calendar` (default) and `workdays` (Monday to Friday; weekends neither break nor add). The owner can flip the default.
- The API returns a versioned object from `activate()`. Every registration returns a `Disposable`. Breaking changes raise the major version and get a `CHANGELOG.md` entry (spec 8).
- First-party features use the same registries as outside add-ons (spec 8).
- No publishing: `packages/api` stays private with the placeholder scope until the product name is final (spec 3, 13.1).
- Persisted files go through ordered migrations, each a pure function from version N to N+1 (spec 5.1, research principle 11). Write by rename; never lose the file on a parse error (keep a `.bad` copy).
- TypeScript strict, no `any`, no untyped casts; outside data parsed with guards.

## Review Focus

1. A day with no shipped agent breaks the streak; today with nothing shipped yet does not (the streak counts through yesterday). With `workdays`, a weekend gap does not break it. Test in Task 1.
2. The stats file is missing, empty, corrupt, or from a newer version: the service starts with empty stats (keeping a `.bad` copy for corrupt), never crashes, and never overwrites a newer-version file. Test in Task 2.
3. An add-on's callback throws or never returns (opener, action, avatar, badge stat, agent source): the view keeps working, the error is logged once with the add-on's id, and other registrations still run. Test in Task 4.
4. An add-on disposes a registration while the view is open: its button or stat disappears on the next update. Test in Task 4.
5. Midnight passes while VS Code stays open: today's card resets and the streak moves correctly. Test in Tasks 1 and 2.

---

### Task 1: Day stats, streak, and badge Markdown in `packages/model`

**Files:**
- Create: `packages/model/src/stats.ts`, `packages/model/src/stats.test.ts`
- Modify: `packages/model/src/fleet.ts` (+ test): `today` gains `fastestMs?: number` and `agentMs: number`, updated when a session turn or subagent ships or fails; reset at local midnight like the counts.
- Modify: `packages/model/src/index.ts`

**Interfaces:**
- Produces:
  - `interface DayStats { shipped: number; failed: number; fastestMs?: number; agentMs: number }`
  - `type DayKey = string` — local date `YYYY-MM-DD` (zero-padded). `dayKey(ms: number): DayKey`. (`fleet.ts` switches its `today.day` to this format.)
  - `type StreakMode = 'calendar' | 'workdays'`
  - `streak(days: Readonly<Record<DayKey, DayStats>>, today: DayKey, mode: StreakMode): number`
  - `interface BadgeStats { shipped: number; successPercent: number | null; streak: number; fastestMs?: number; agentMs: number; tokens?: number }`
  - `badgeStats(state: FleetState, days: Readonly<Record<DayKey, DayStats>>, nowMs: number, mode: StreakMode): BadgeStats`
  - `badgeMarkdown(stats: BadgeStats): string` → `![agents](https://img.shields.io/badge/agents-<N>%20shipped%20%C2%B7%20<P>%25-d97757)`; without a success % → `…-<N>%20shipped-d97757)`.

- [ ] **Step 1: Failing tests** — `dayKey` pads; streak: 3 consecutive days → 3; gap yesterday → 1 if today shipped, 0 if not; today 0 shipped but yesterday and before shipped → counts through yesterday; `workdays`: Fri shipped, Sat/Sun empty, Mon shipped → 2, and an empty Wednesday breaks it; `badgeStats` combines `state.today` (today's values) with `days` (earlier days); fastest is the minimum shipped run; agent time sums ended runs today; `today` resets after midnight in `fleet.ts`; `badgeMarkdown` exact strings for 12 shipped/92 % and 0 shipped/null.
- [ ] **Step 2: Run** `pnpm vitest run packages/model` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(model): day stats, streak, badge markdown`

### Task 2: Stats file in the fleet service

**Files:**
- Create: `packages/fleet-service/src/stats-store.ts`, `stats-store.test.ts`
- Modify: `packages/fleet-service/src/server.ts` (+ test), `protocol.ts`

**Interfaces:**
- Produces:
  - File `$FLEET_HOME/stats.json`: `{ version: 1, days: Record<DayKey, DayStats> }`, mode `0600`, written by rename.
  - `STATS_VERSION = 1`; `MIGRATIONS: readonly ((data: JsonRecord) => JsonRecord)[]` (index i migrates version i to i+1; empty for now, with a test that runs a fake migration).
  - `loadStats(home: string, log: (line: string) => void): { days: Record<DayKey, DayStats>; writable: boolean }` — missing or empty → `{}`; corrupt → copy to `stats.json.bad`, `{}`; newer version → `{}` and `writable: false` (never overwrite).
  - `saveStats(home, days): void`
  - Server: loads at start, merges `state.today` into `days[today.day]` on every change of `today` (debounced 2 s), keeps the last 400 days. Snapshot gains `days`; a new server message `{ type: 'stats', days }` on change. Protocol stays 2 (additive; unreleased).

- [ ] **Step 1: Failing tests** — round trip; missing file; empty file; corrupt file makes `.bad` and starts empty; newer version not overwritten; a fake migration from v0 runs in order; file mode `0600`; server: after a shipped turn the stats file holds today's entry and clients get a `stats` message; after a restart the snapshot carries yesterday's days (Review Focus 2, 5).
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `feat(fleet-service): stats file with migrations`

### Task 3: `packages/api` — public types

**Files:**
- Create: `packages/api/{package.json,tsconfig.json,src/index.ts,README.md}`, `packages/api/src/index.test.ts` (type-level tests with `expectTypeOf`)

**Interfaces:**
- Produces (`@fleet/api`, re-exporting `Agent`, `AgentState` from `@fleet/model` as types):
  - `API_VERSION = 1` (major only; breaking changes raise it).
  - `interface Disposable { dispose(): void }`
  - `interface FleetApi { readonly version: 1; readonly agentSources: Registry<AgentSource>; readonly sessionOpeners: Registry<SessionOpener>; readonly agentActions: Registry<AgentAction>; readonly avatars: Registry<AvatarProvider>; readonly badgeStats: Registry<BadgeStatProvider>; agents(): readonly Agent[]; onDidChangeAgents(listener: () => void): Disposable }`
  - `interface Registry<T> { register(item: T): Disposable; list(): readonly T[] }`
  - `interface AgentSource { id: string; agents(): readonly Agent[]; onDidChange(listener: () => void): Disposable }`
  - `interface SessionOpener { id: string; label: string; priority?: number; canOpen(agent: Agent): boolean; open(agent: Agent): void | Promise<void> }` — highest priority that can open is the default "Open chat"; the others show as "Open in <label>".
  - `interface AgentAction { id: string; label: string; danger?: boolean; when(agent: Agent): boolean; run(agent: Agent): void | Promise<void> }`
  - `interface AvatarProvider { id: string; avatar(agent: Agent): string | undefined }` (an emoji; first non-undefined wins, add-ons before built-ins)
  - `interface BadgeStatProvider { id: string; label: string; value(stats: BadgeStats): string | undefined }`

- [ ] **Step 1: Failing type tests** for the shapes above and `API_VERSION === 1`.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `feat(api): public types for Fleet add-ons`

### Task 4: Registries in the extension; first-party features on them

**Files:**
- Create: `extensions/claude-fleet/src/registry.ts` (+ `registry.test.ts`, pure), `src/api.ts`, `src/builtins.ts`
- Modify: `src/extension.ts` (return `FleetApi` plus the internal test probe under `_test`), `src/agent-view-panel.ts`, `src/openers.ts`, `src/status-bar.ts`
- Modify: `packages/webview-agent-view/src/messages.ts` — state message gains `extras: { actions: Record<agentId, { id, label, danger }[]>, openers: Record<agentId, { id, label }[]>, avatars: Record<agentId, string>, stats: { label, value }[] }`; new view messages `{ type: 'action', agentId, actionId }` and `{ type: 'open-with', agentId, openerId }`.
- Test: `extensions/claude-fleet/test/api.test.ts`

**Interfaces:**
- Consumes: Task 3 types.
- Produces:
  - `class Registry<T extends { id: string }>`: `register` (duplicate id replaces, returns `Disposable`), `list()`, `onDidChange`; `safeCall<R>(owner: string, fn: () => R, fallback: R, log): R` — catches, logs once per owner+id, returns fallback (Review Focus 3). Async callbacks (`open`, `run`) are awaited with a 10 s limit and logged on failure.
  - Built-ins registered through the API: openers `fleet.officialChat` (priority 100, this window's folders) and `fleet.terminal` (priority 0, always); actions `fleet.stop` (background sessions, danger); avatars `fleet.builtin` (the 6.4 set, after add-ons); badge stat none.
  - `agentSources`: agents from sources are merged into the state the view and the status bar get (ids prefixed `<sourceId>:` to avoid clashes).

- [ ] **Step 1: Failing tests** — registry: register/list/dispose, duplicate id replaces, change events; `safeCall` returns fallback and logs once when the callback throws (Review Focus 3); ext host: `activate()` returns `version: 1` and the five registries; a registered action shows up in the panel's extras for a matching agent and goes away after `dispose()` (Review Focus 4); a throwing avatar provider does not stop the built-in avatar.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS). `pnpm check` green.
- [ ] **Step 5: Commit** `feat(extension): public API with registries; built-ins on them`

### Task 5: Badge card and registry extras in the view

**Files:**
- Modify: `packages/webview-agent-view/src/app.ts`, `src/footer` part of `app.ts`, `styles.ts` (+ tests)

Behaviour:
- Click the badge → a card above the footer: Shipped, Success %, Streak (`🔥 N days`), Fastest (`⚡ 1m 12s`), Agent time, Tokens (hidden when unknown), the add-on stats rows, the Markdown in a code box, and "Copy badge as Markdown" (posts `copy`). `Esc` or a second click closes it.
- The view gets `badge: BadgeStats` in the state message (computed by the host with `badgeStats`).
- Expanded ribbon Actions: registered actions from `extras.actions` (danger ones in red), and "Open in <label>" for non-default openers. Open chat posts `open-chat` (the host picks the default opener).
- Avatars from `extras.avatars` replace the built-in emoji.

- [ ] **Step 1: Failing tests** — card fields and values from a fixed `BadgeStats`; tokens row absent without tokens; copy posts the exact Markdown; add-on stat row shows; an extra action button posts `action`; "Open in X" posts `open-with`; avatar override renders.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `feat(webview): badge card, add-on actions, openers, avatars`

### Task 6: `extensions/example-addon` and CI

**Files:**
- Create: `extensions/example-addon/{package.json,tsconfig*.json,esbuild.mjs,.vscode-test.mjs,.vscodeignore,README.md,CHANGELOG.md,LICENSE,src/extension.ts,test/addon.test.ts}`
- Modify: `.github/workflows/ci.yml` only if needed (the `pnpm check` already runs every extension's tests), `scripts/package.ts` (skip packaging the example add-on: `"private": true` plus a `fleet.example: true` field, or package it too — choose packaging it, it is cheap and proves the VSIX check).

**Interfaces:**
- Consumes: `@fleet/api` types only (no runtime import of the extension's code).
- Produces: `extensionDependencies: ["fleet-placeholder.claude-fleet"]`; on activate gets the API from `vscode.extensions.getExtension(...).exports`, checks `version === 1`, registers opener `example.revealFolder` ("Reveal folder", reveals `agent.place.path` in the OS) and action `example.copySessionId` ("Copy session id").

- [ ] **Step 1: Failing test** (`.vscode-test.mjs` loads both extension paths, spike S4): the API lists `example.revealFolder` and `example.copySessionId`; running the action copies the session id to the clipboard; deactivating disposes both.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS). `pnpm check` and `pnpm package` green (two VSIX files).
- [ ] **Step 5: Commit** `feat: example add-on proves the public API`

### Task 7: Docs and the M3 proof

**Files:**
- Modify: `CONTRIBUTING.md` (how to add a feature through the API, with `example-addon` as the template), `extensions/claude-fleet/README.md` (badge card, `fleet.streak`, the API in short), `packages/api/README.md`, `CHANGELOG.md`, `extensions/claude-fleet/CHANGELOG.md`
- Create: `docs/m3-proof.md`

- [ ] **Step 1:** Docs.
- [ ] **Step 2:** `pnpm check`, `pnpm package` green; proof lists the tests per "done when" item, and the owner checks (the card's look, the streak default).
- [ ] **Step 3:** Commit `docs: API guide, badge card, M3 proof`.
