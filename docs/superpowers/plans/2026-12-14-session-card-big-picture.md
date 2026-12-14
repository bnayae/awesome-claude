# Herd session card, big picture first: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Herd session card (sidebar, Herd page, `/herd` pane) leads with task states, `done/total`, an activity chart and six KPIs, drawn from one tested summary function.

**Architecture:** The service keeps raw facts on each session `Agent` (task rows, activity minute runs, commit count). One pure function in `packages/model`, `sessionSummary(agent, subagents, nowMs)`, turns them into the summary. Each surface calls it with its own `nowMs` and only draws the result. The facts ride inside the `Agent` objects that `state`, `snapshot` and `page` messages already carry, so no message changes shape and `PROTOCOL_VERSION` stays 3.

**Tech Stack:** TypeScript 6, pnpm workspaces, vitest 5 (happy-dom for webviews, `claude-code/testing` for the pane), lit, Node built-ins only in plugin scripts.

**Spec:** [design](../specs/2026-12-14-session-card-big-picture-design.md) and [handoff spec](../specs/2026-12-14-session-card-handoff-spec.md). Read both.

**Monitor page:** https://claude.ai/artifact/9kJVzX374zFK7LjVSbQnCZ (slug `46d4e045-73ff-4f70-9054-7f6f6ea2a34a`; row ids `t0`..`t9`).

## Global Constraints

- Anti-goal, verbatim: "No polling loop that costs tokens or adds chat noise. Activity comes from events the service already gets." Commits: "refreshed when the session's step changes, at most once a minute, never on a timer."
- At most 48 bars; bar size is the smallest of 1, 2, 5, 10, 15, 30 minutes that fits, else 30.
- State order and colors: done `--green` #3fb950, running `--run` #d97757, review `--review` #c586c0, fixing `--fixing` #ce9178, blocked and failed `--red` #f85149 (failed has a 1 px `--hi` inner line), pending `--pending` (`var(--dim)` at 60%).
- Activity colors: working `--act` (#3794ff), waiting `--amber` #e2a03f, idle `--idle` (`var(--line)`).
- No change to asks, Allow/Deny, page access, or subagent ribbons.
- Type safety: no `any`, no `unknown` casts. Parse outside data with the guards in `packages/model/src/guards.ts`.
- `PROTOCOL_VERSION` stays 3. Old history files load with the new fields missing. No `HISTORY_VERSION` bump.
- Release: plugin and extension at 1.3.0. Add a `CHANGELOG.md` entry.
- All motion off under `prefers-reduced-motion`.

## Decisions this plan makes (owner may overrule at review)

1. **Summary built on each surface, not sent.** The design says the service builds the summary and sends it. That works too: the agents poll (`server.ts:494`) already pushes state on every poll. This plan instead sends the raw facts on `Agent` and every surface calls the same pure function. Reason: the summary is a pure function of `Agent` and `nowMs`, so no new field goes into the `state`, `snapshot` and `page` messages or their parsers. The rule still lives in one tested place. Overruling this reshapes Tasks 2, 4, 6, 7 and 8.
2. **Task ids.** Native ids (`1`, `todo-0`) and monitor-skill ids (`tasks/<id>`) are one id space only if the skill passes the native id. The skill must call `task-state.mjs` with the native task id (the `TaskCreate` id) when the task has one. A report with an id the list lacks makes a new row, as the design says.
3. **Merge: newest wins.** The design's "Shape" says a skill report wins while the native state is not `completed`; builder answer 3 says the newest event wins. This plan follows builder answer 3.
4. **One task counter.** When a session has `taskList`, `agent.tasks` (`{done,total}`, used by `deriveState` "near" and the ring) is derived from it. The old `TaskCreated`/`TaskCompleted` counting runs only while `taskList` is absent.
5. **Text on disk.** `forDisk` keeps typed or asked text out of `history.json`. Saved task rows keep id, state and times, and drop `subject`, `note` and `blockedReason`. A history card shows `Task <id>`.
6. **Skill `skipped`** (a monitor-skill status) maps to `done`.
7. **Per-task commits** have no data source. The drill-down shows `Commits: —`.
8. **Tokens** are set by no source today. The KPI shows `—` until one exists. The price table is still built and tested.
9. **Head line keeps "what it does now"** (`r.now`, the page's `.now`, the pane ribbon). Goal 8 removes the tool-call count, the step list and prompt text from the body only.
10. **Subagent count** comes from the herd state (agents with the same `sessionId`), not from `RibbonModel.subagents`, which is empty outside Sessions mode.

## Review Focus

1. A session idle for 10 minutes: its bars still advance to "now" on every surface, with no new event.
2. A `TaskCreate`/`TaskUpdate`/`TodoWrite` call from a subagent (`agentId` set): the session's task list does not change.
3. A wait that started by an ask (`applyAskOpen`) and ended by `applyAskClose` or session end: counted in "waited on you".
4. A service restart: task rows, activity runs and commits survive; an old `history.json` without them still loads.
5. 100+ tasks: every non-zero state segment renders at least 1 px; the open list stops at 20 with `+ N more`.

---

### Task 1: Task rows and the merge rule (model)

**Files:**

- Create: `packages/model/src/task-list.ts`, `packages/model/src/task-list.test.ts`
- Modify: `packages/model/src/agent.ts`, `packages/model/src/index.ts`

**Interfaces:**

- Produces:
  - `type TaskState = 'done' | 'running' | 'review' | 'fixing' | 'blocked' | 'failed' | 'pending'`
  - `const TASK_STATES: readonly TaskState[]` in bar order: done, running, review, fixing, blocked, failed, pending.
  - `interface SessionTask { id: string; subject?: string; state: TaskState; since: number; doneAt?: number; reviewRounds: number; note?: string; blockedReason?: string }`
  - `type TaskChange = { kind: 'native'; id: string; status: 'pending' | 'in_progress' | 'completed' | 'deleted'; subject?: string } | { kind: 'todos'; todos: readonly { content: string; status: 'pending' | 'in_progress' | 'completed' }[] } | { kind: 'report'; id: string; state: TaskState | 'skipped'; note?: string }`
  - `applyTaskChange(list: readonly SessionTask[], change: TaskChange, now: number): SessionTask[]`
  - `taskCounts(list: readonly SessionTask[]): { done: number; total: number }`
  - New optional `Agent` field: `taskList?: readonly SessionTask[]`.

- [ ] **Step 1: Write failing tests** in `task-list.test.ts`:
  - `native create then update`: `pending` → `in_progress` gives state `running`, `since` = event time.
  - `native completed sets done and doneAt`.
  - `deleted removes the row`.
  - `todos replace only todo rows`: ids `todo-0`, `todo-1`… ; rows from `native`/`report` stay.
  - `report for unknown id creates the row`: subject = note, else `Task <id>`.
  - `newest wins`: native `in_progress` after report `review` gives `running`.
  - `review rounds`: `review`→`fixing` adds 1; `done`→`review` adds 1 and clears `doneAt`; `running`→`review` adds 0.
  - `blocked keeps the note as blockedReason`; leaving `blocked` clears it.
  - `skipped counts as done`.
  - `report id unknown to the native list`: native `1` and report `7` give 2 rows; report `1` updates the native row.
  - `same state again keeps since`.
  - `taskCounts`: 2 done of 5.

- [ ] **Step 2: Run** `pnpm vitest run packages/model/src/task-list.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `task-list.ts`. Map native `pending`→`pending`, `in_progress`→`running`, `completed`→`done`. Keep list order by first appearance.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd-model): session task rows and merge rule`.

### Task 2: Activity runs, bar size and the summary (model)

**Files:**

- Create: `packages/model/src/timeline.ts`, `packages/model/src/summary.ts`, `packages/model/src/price.ts`, and a `.test.ts` for each
- Modify: `packages/model/src/agent.ts`, `packages/model/src/index.ts`

**Interfaces:**

- Consumes: Task 1 types.
- Produces:
  - `type MinuteRun = readonly [first: number, last: number]` (epoch minutes, inclusive).
  - `interface Timeline { working: readonly MinuteRun[]; waiting: readonly MinuteRun[] }`; new optional `Agent` fields `timeline?: Timeline`, `commits?: number`.
  - `markWorking(t: Timeline | undefined, now: number): Timeline` (extends the last run when the minute is the same or next, else adds one; keeps at most 2000 runs, drops oldest).
  - `addWaiting(t: Timeline | undefined, from: number, to: number): Timeline`.
  - `barMinutesFor(durationMs: number): 1 | 2 | 5 | 10 | 15 | 30`.
  - `interface Bar { minute: number; working: number; waiting: number }` (shares 0..1 of the bar's minutes).
  - `barTone(b: Bar): 'working' | 'waiting' | 'idle'` (waiting when waiting > working, working when working > 0, else idle).
  - `barHeight(b: Bar): number` (0.12 when idle, else max(0.25, working + waiting capped at 1)).
  - `estimateCost(model: string | undefined, tokens: number | undefined): number | undefined`.
  - `interface SessionSummary { counts: Record<TaskState, number>; total: number; done: number; pct: number; tasks: readonly SessionTask[]; bars: readonly Bar[]; barMinutes: number; durationMs: number; kpis: { waitedMs: number; subagents: number; tokens?: number; cost?: number; commits?: number; lastDoneAt?: number } }`
  - `sessionSummary(agent: Agent, subagents: readonly Agent[], nowMs: number): SessionSummary | null` (null when the agent has neither `taskList` nor `timeline`).
  - `formatTokens(n: number): string` (`4.1 M`, `830 k`).

- [ ] **Step 1: Write failing tests:**
  - `barMinutesFor`: 47 min → 1; 49 min → 2; 3 h 23 min → 5; 24 h → 30; 48 h → 30.
  - `markWorking` same minute keeps 1 run; next minute extends; a gap of 2 minutes opens a new run; 2001 runs keep 2000.
  - Summary bars run from `startedAt` to `endedAt ?? nowMs`, never more than 48.
  - **Idle advance:** an agent with one working minute at start, `nowMs` 10 minutes later: 11 bars, last 10 `idle`.
  - **Open wait:** `waitingSince` set and no closed run: waiting minutes count up to `nowMs`, and `kpis.waitedMs` includes them.
  - `barTone`: `{working:0.2, waiting:0.6}` → waiting; `{0.8, 0}` → working; `{0,0}` → idle. `barHeight` idle 0.12, `{0.1,0}` → 0.25.
  - Tasks in summary: open first in list order, then done; `pct` = round(done/total·100); total 0 → pct 0.
  - `kpis.subagents` = subagents passed; `lastDoneAt` = newest `doneAt`; `commits` from agent.
  - `estimateCost`: unknown model → undefined; undefined tokens → undefined; one known family gives a positive number.
  - `sessionSummary` returns null for an agent with no `taskList` and no `timeline`.

- [ ] **Step 2: Run** `pnpm vitest run packages/model/src/timeline.test.ts packages/model/src/summary.test.ts packages/model/src/price.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Take per-family input prices from the `claude-api` skill (load it), not from memory. One blended rate per family (opus, sonnet, haiku), matched by substring of `model`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd-model): activity timeline and session summary`.

### Task 3: Hook events feed the facts (model)

**Files:**

- Modify: `packages/model/src/hook-event.ts`, `packages/model/src/herd.ts`, `packages/model/src/parse-agent.ts`, their tests
- Create: `packages/model/src/fixtures/post-tool-use-*.json` (TaskCreate, TaskUpdate, TodoWrite)

**Interfaces:**

- Consumes: `applyTaskChange`, `taskCounts`, `markWorking`, `addWaiting`.
- Produces:
  - `HookEvent` member `(ToolBase & { event: 'PostToolUse'; taskChange?: TaskChange })`. Parsed from `tool_input` and `tool_response` only for `TaskCreate`, `TaskUpdate`, `TodoWrite`.
  - `applyTaskReport(state: HerdState, sessionId: string, taskId: string, taskState: TaskState | 'skipped', note: string | undefined, now: number): HerdState | null` (null when the session is not running).
  - `applyCommits(state: HerdState, sessionId: string, commits: number): HerdState`.

- [ ] **Step 1: Capture real fixtures.** Add a temporary `PostToolUse` hook (in a scratch settings file, not the plugin) that writes stdin to the scratchpad. Run `TaskCreate`, `TaskUpdate` and `TodoWrite` once. Save the three files, with paths and ids made neutral, as fixtures. In the same run, capture `TaskCreated` stdin and note whether it already carries the id and subject. Remove the temporary hook. Do not take the `tool_response` shape from docs or from `createdId` (that reads the mod API result, not hook stdin).
- [ ] **Step 2: Write failing tests:**
  - `parseHookEvent` on each fixture gives the right `taskChange`; a `PostToolUse` for `Bash` has no `taskChange`.
  - `applyHookEvent` with a `PostToolUse` task change updates `taskList` and sets `tasks` from `taskCounts`.
  - **Subagent:** the same event with `agentId` leaves `taskList` unchanged.
  - `TaskCreated` while `taskList` is set does not change `tasks`; without `taskList` it counts as today.
  - `PostToolUse` does not add to `toolCalls` and does not revive an ended session.
  - `PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `PostToolUseFailure` mark the **session's** timeline working, also when the event has an `agentId` (subagent work keeps the session busy).
  - **Waits:** a `PermissionRequest` then `PreToolUse` 3 min later adds a waiting run of those minutes. `applyAskOpen` then `applyAskClose` does the same. A session that ends while waiting closes the run at `endedAt`.
  - `applyTaskReport` on an unknown session → null; on a history-only session → null.
  - `parseAgent` keeps valid `taskList`, `timeline`, `commits`; drops a malformed row or run, keeps the rest; an object without them parses as before.

- [ ] **Step 3: Run** `pnpm vitest run packages/model`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement.** Close a wait in one helper used wherever `question` is cleared or the agent ends (`clearQuestion`, `settleQuestion`, `end`, `applyAskClose`). Native task events never create a session they would not create today.
- [ ] **Step 5: Run** `pnpm vitest run packages/model`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(herd-model): task tools and waits feed the session facts`.

### Task 4: Service route, commits and saved history

**Files:**

- Modify: `packages/herd-service/src/server.ts`, `packages/herd-service/src/history-store.ts`, `packages/git/src/place.ts`, their tests

**Interfaces:**

- Consumes: `applyTaskReport`, `applyCommits`.
- Produces:
  - `POST /task-state` with token header, body `{ sessionId, taskId, state, note? }`. 204 on success, 400 bad body or state, 404 unknown session. `note` cut to 200 characters.
  - `countBranchCommits(cwd: string, run: GitRun): number | null` in `packages/git`: base from `git symbolic-ref --short refs/remotes/origin/HEAD`, else `main`; then `git rev-list --count <base>..HEAD`.

- [ ] **Step 1: Write failing tests:**
  - `/task-state` without token → 401; bad state → 400; unknown session → 404; good → 204 and the next `state` broadcast has the row.
  - Commits: a fake `GitRun` counts calls. Steps within one minute run git once; a step 61 s later runs it again; no step, no call. The count lands on `agent.commits`.
  - `countBranchCommits` with no `origin/HEAD` uses `main`; git failure → null.
  - History: saved and reloaded session keeps `taskList` (no `subject`, `note`, `blockedReason`), `timeline`, `commits`. An old file without them loads.
- [ ] **Step 2: Run** `pnpm vitest run packages/herd-service packages/git`. Expected: FAIL.
- [ ] **Step 3: Implement.** Commits refresh inside `emit` when `currentStep` changed, throttled per session in a `Map<string, number>` of last-run times.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd-service): task-state route, branch commits, saved facts`.

### Task 5: Plugin hook and skill report

**Files:**

- Modify: `claude-plugins/herd/hooks/hooks.json`, `claude-plugins/herd/skills/monitor/SKILL.md`, `claude-plugins/herd/hooks/lib/herd-view.js` (rebuilt)
- Create: `claude-plugins/herd/scripts/task-state.mjs`

- [ ] **Step 1:** Add `PostToolUse` with `"matcher": "TaskCreate|TaskUpdate|TodoWrite"` running `report.mjs`, timeout 5.
- [ ] **Step 2:** Write `task-state.mjs <session> <taskId> <state> [note]`, modeled on `monitor-link.mjs`: posts to `/task-state` with `post(…, 800)`, prints nothing, always exits 0.
- [ ] **Step 3:** In `SKILL.md` "Updating rows", add: after each status write, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/task-state.mjs" "${CLAUDE_SESSION_ID}" "<id>" "<status>" "<note>"`. Same "prints nothing, never fails the job" wording as step 2b.
  Pass the native task id (from `TaskCreate`) when the task has one, else the monitor row id.
- [ ] **Step 4:** Run `pnpm build`. It regenerates `claude-plugins/herd/bin/herd-service.cjs` (from `packages/herd-service/esbuild.mjs`) and `hooks/lib/herd-view.js`. Both are committed; CI fails when stale.
- [ ] **Step 5: Verify against the built bundle.** Start `node claude-plugins/herd/bin/herd-service.cjs` with `HERD_HOME` in the scratchpad. Post a `SessionStart` hook, run `task-state.mjs` for that session, and see the row in `GET /snapshot`. Stop the service; run the script again: exit code 0, no output. Run `pnpm check:mod`. Expected: clean.
- [ ] **Step 6: Commit** `feat(herd-plugin): report task tools and monitor states to Herd`.

### Task 6: Sidebar card

**Files:**

- Modify: `packages/webview-agent-view/src/app.ts`, `packages/webview-agent-view/src/styles.ts`, `packages/webview-agent-view/src/app.test.ts`
- Create: `packages/webview-agent-view/src/card.ts` (lit parts: `stateBar`, `activityChart`, `kpiGrid`, `taskList`), `card.test.ts`

**Interfaces:**

- Consumes: `sessionSummary`, `barTone`, `barHeight`, `TASK_STATES`, `formatTokens`, `formatElapsed`.

- [ ] **Step 1: Write failing tests** (session ribbons only; subagent ribbons unchanged):
  - Collapsed session: sub line `repo · place · 50% done`; one-line row with `.sbar` (7 segments max, `role="img"`, `aria-label="5 done, 1 running, 1 in review, 1 blocked, 2 pending, of 10 tasks"`), `5/10`, mini chart of 24 bars.
  - No task list: no `.sbar`, no `done/total`, chart left-aligned. No `taskList` and no `timeline`: no row.
  - 100 tasks, 1 blocked: blocked segment has `min-width: 1px`.
  - Expanded: KPI grid with labels `Waited on you`, `Subagents`, `Tokens · cost`, `Commits`, `Last done`; missing value shows `—`. No `⚙` chip, no `.tl` step lines.
  - Task list: open rows first, at most 20 then `+ N more`; `✓ 3 done tasks` toggles to `Hide done tasks`.
  - Task row click opens one drill-down (flow strip 4 steps, `Review rounds: 1`, `Blocked: <reason>` only when blocked, `Commits: —`); second click closes; Enter/Space toggle; Escape closes and focuses the row.
  - Full chart in expanded card with axis `3h 23m ago · 1 bar = 5 min · now`.
  - Bars advance: same state, `nowMs` +10 min gives 10 more idle bars.
  - Head shows the `needs you` pill while `question` or `ask` is set; head keeps `r.now`.
  - Task row text `in review · 9m` (state · time in state); title tooltip is the full title.
  - Drill-down `review for 9m`; `fixing` fills the review step with class `st-fixing`.
  - Activity chart `role="img"`, `aria-label="Activity over 3 hours 23 minutes: 85% working, 20 minutes waiting for you"`.
  - KPI `Subagents` counts subagents of the session in Agents mode too.
- [ ] **Step 2: Run** `pnpm vitest run packages/webview-agent-view`. Expected: FAIL.
- [ ] **Step 3: Implement.** Tokens from the Global Constraints. Width rules: state bar `flex:1; min-width:80px`, mini chart 70×14 px; below 300 px hide the mini chart and use 2 KPI columns (container query). Segment width transition 200 ms ease-out, off under reduced motion. Tooltips per the handoff spec.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd-view): big-picture session card in the sidebar`.

### Task 7: Herd page card

**Files:**

- Modify: `packages/webview-session-page/src/page.ts`, `styles.ts`, `page.test.ts`

- [ ] **Step 1: Write failing tests:** the card shows the state bar, `done/total`, full chart (always), KPI grid in 6 columns, task list with drill-down, using `m.subagents` and `m.nowMs`. The meta line no longer shows `tool calls`; no `.steps` list. The ask card and monitor link are unchanged. Mirror Task 6's pill, task-row, drill-down and `aria-label` tests. Idle advance: a second `page` message with `nowMs` +10 min gives 10 more bars.
- [ ] **Step 2: Run** `pnpm vitest run packages/webview-session-page`. Expected: FAIL.
- [ ] **Step 3: Implement** with the same class names and tokens as Task 6. Copy the parts; the page is a separate bundle with its own CSP (`style-src 'self'`), so no inline styles.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd-page): big-picture session card`.

### Task 8: `/herd` pane text form

**Files:**

- Modify: `claude-plugins/herd/hooks/pane.tsx`, `pane.test.tsx`; `packages/model/src/summary.ts` (add the text helpers) and its test

**Interfaces:**

- Produces: `stateBarText(s: SessionSummary, cells: number): string` (`▰`/`▱`), `activityText(s: SessionSummary, cells: number): string` (`▁▂▃▄▅▆▇█`), `kpiLine(s: SessionSummary, nowMs: number): string`.

- [ ] **Step 1: Write failing tests:**
  - `stateBarText` 5/10 in 10 cells → `▰▰▰▰▰▱▱▱▱▱`.
  - `kpiLine` → `waited 20m · 1 subagent · 4.1M tok · 12 commits · last done 26m ago`; unknown parts left out.
  - Pane expanded session shows the row and the KPI line; no `Health … tool calls` and no `Steps` line. A session without summary shows no row.
  - Idle advance: the same snapshot drawn 10 minutes later shows more activity cells.
- [ ] **Step 2: Run** `pnpm vitest run packages/model/src/summary.test.ts claude-plugins/herd/hooks/pane.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Fit cells to `bodyColumns`. Run `pnpm build` to regenerate `hooks/lib/herd-view.js`. Add the new exports the pane uses to the hand-kept `hooks/lib/herd-view.d.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd-plugin): big-picture row in the /herd pane`.

### Task 9: Release 1.3.0 and full check

**Files:**

- Modify: `claude-plugins/herd/.claude-plugin/plugin.json`, `extensions/herd/package.json`, `CHANGELOG.md`, `claude-plugins/herd/README.md`

- [ ] **Step 1:** Set `plugin.json` (1.2.3) and `extensions/herd/package.json` (1.2.1) to `1.3.0`. Run `pnpm build` so `bin/herd-service.cjs` carries the new version. Add a `CHANGELOG.md` entry: new card, new `PostToolUse` hook, `task-state.mjs`, `/task-state` route. State: no breaking change; protocol stays 3.
- [ ] **Step 2:** Document `task-state.mjs` and the card in the plugin README.
- [ ] **Step 3: Run** `pnpm check`. Expected: lint, typecheck, build, unit and extension tests all pass.
- [ ] **Step 4: Run** `pnpm check:mod`. Expected: clean (bundled lib not stale).
- [ ] **Step 5: Commit** `chore(herd): release 1.3.0`.
