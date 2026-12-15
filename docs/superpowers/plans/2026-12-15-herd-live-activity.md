# Herd live activity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Activity charts that show real work only (with tooltips, agent dots, per-task and per-group charts), a Herd page laid out like the claude.ai task page, a quiet monitor skill, an external-browser monitor button in the chat band, no Sessions/Agents toggle, and a `/herd:demo` command.

**Architecture:** The model (`packages/model`) decides what counts as work and keeps a small per-minute record and per-task minute runs. `sessionSummary` turns that into bars, task bars and groups. The shared lit parts in `packages/webview-agent-view/src/card.ts` draw charts for the sidebar; `packages/webview-session-page` gets a new full-width layout that reuses them. The plugin (`claude-plugins/herd`) gets the band button, the skill text and the demo command.

**Tech Stack:** TypeScript (strict, `exactOptionalPropertyTypes`), lit, vitest, React-like mod UI (`claude-code` engine), pnpm workspace.

**Spec:** `docs/superpowers/specs/2026-12-15-herd-live-activity-design.md`

## Global Constraints

- Type-safe code: no `any`, no `unknown` casts, no `as` escape hatches (house rule).
- No polling, timer or extra hook that costs tokens or adds chat lines.
- Stored data stays small: per-minute records and task runs are capped at `MAX_RUNS` (2000), like the timeline.
- Old stored sessions (no new fields) must still parse and render: time range and "busy" only.
- Old stored UI state with a `mode` field must still load.
- The Herd page URL (with its ticket) never goes into Claude's context or chat.
- Copy, exact: chat line `▸ Monitor running · open it from the Herd band below`; band button `Open monitor ↗`; group header `DESIGN  2 of 2 done` style (`<GROUP>  <done> of <total> done`); fold row `✓ N done tasks`; button `Collapse done tasks` / `Show done tasks`; busy-without-tools tooltip `busy · thinking or writing`; waiting tooltip `waiting on you`.
- Tool kinds: reading (`Read`, `Grep`, `Glob`, `LS`), editing (`Edit`, `Write`, `NotebookEdit`), commands (`Bash`), delegating (`Agent`, `Task`), web (`WebFetch`, `WebSearch`), other (everything else, `mcp__*` included).
- Monitor upkeep (never marks work, never counted): `ArtifactData`, `mcp__claude-artifacts__db_*`, `TaskCreate`, `TaskUpdate`, `TodoWrite`, and `Bash` whose `command` runs one of `ask.mjs`, `task-state.mjs`, `monitor-link.mjs`, `report.mjs`, `session-note.mjs` from a path containing `/herd/` (plugin cache or repo).
- Group separator in task subjects: ` · ` (space, U+00B7, space). First occurrence splits.
- Per test cycle: the touched package's tests, `pnpm lint`, `pnpm typecheck`. Final task: `pnpm check`.

## Review Focus

1. A session that only waits on an ask for 30 minutes: no bars in that span, only the amber strip; KPI "Waited on you" still counts it. (Task 2 test `waiting-only minutes draw no bar height`.)
2. A monitor-heavy minute (only `ArtifactData` and `task-state.mjs` calls): idle, not busy. (Task 1 test `upkeep tools do not mark the minute`.)
3. A subject with ` · ` inside the title part (`Build · Parse a · b`): group "Build", title "Parse a · b". A subject that starts with ` · ` or has an empty group: no group. (Task 2 tests on `splitSubject`.)
4. Parallel tasks running in the same minute both get that minute; a pending or done task gets none. (Task 1 test `marks every running or fixing task`.)
5. Old snapshot without `detail`/`work`: page and sidebar render, tooltip shows time range and "busy". (Task 3 test `bar title without detail`.)

---

### Task 1: Model, real work only, per-minute detail and per-task runs

**Files:**
- Create: `packages/model/src/activity.ts`, `packages/model/src/activity.test.ts`
- Modify: `packages/model/src/timeline.ts`, `packages/model/src/task-list.ts`, `packages/model/src/herd.ts` (the `working()` helper and the `PreToolUse`/`PostToolUse`/`PostToolUseFailure`/`UserPromptSubmit` cases), `packages/model/src/parse-agent.ts`, `packages/model/src/index.ts`
- Test: `packages/model/src/activity.test.ts`, `packages/model/src/herd.test.ts`, `packages/model/src/parse-agent.test.ts`

**Interfaces:**
- Produces (in `activity.ts`):
  - `type ToolKind = 'reading' | 'editing' | 'commands' | 'delegating' | 'web' | 'other'`
  - `const TOOL_KINDS: readonly ToolKind[]` (that order)
  - `function toolKind(toolName: string): ToolKind`
  - `function isUpkeep(toolName: string, toolInput: ToolInput): boolean`
- Produces (in `timeline.ts`):
  - `interface MinuteDetail { readonly minute: number; readonly kinds: Partial<Record<ToolKind, number>>; readonly agents: number }`
  - `Timeline` gains `readonly detail?: readonly MinuteDetail[]` (sorted by minute, capped at `MAX_RUNS`)
  - `function markWork(t: Timeline | undefined, now: number, work: { kind?: ToolKind; agents: number }): Timeline` — marks the minute as working (same run merge as `markWorking`), adds 1 to `kinds[kind]` when `kind` is set, and keeps `agents` as the max seen in that minute.
- Produces (in `task-list.ts`): `SessionTask` gains `readonly work?: readonly MinuteRun[]`; `function markTaskWork(list: readonly SessionTask[], minute: number): SessionTask[]` marks `minute` on every row whose state is `running` or `fixing` (run merge as in `markWorking`, capped at `MAX_RUNS`).
- `parse-agent.ts` reads `timeline.detail` and `taskList[].work`, dropping malformed entries; absent stays absent.

- [ ] **Step 1: Write the failing tests**

```ts
// activity.test.ts
test('tool kinds', () => {
  expect(toolKind('Read')).toBe('reading'); expect(toolKind('Grep')).toBe('reading');
  expect(toolKind('Edit')).toBe('editing'); expect(toolKind('Bash')).toBe('commands');
  expect(toolKind('Agent')).toBe('delegating'); expect(toolKind('WebFetch')).toBe('web');
  expect(toolKind('mcp__x__y')).toBe('other');
});
test('upkeep', () => {
  expect(isUpkeep('ArtifactData', {})).toBe(true);
  expect(isUpkeep('mcp__claude-artifacts__db_write', {})).toBe(true);
  expect(isUpkeep('TaskUpdate', {})).toBe(true);
  expect(isUpkeep('Bash', { command: 'node "/Users/a/.claude/plugins/cache/awesome-claude/herd/1.4.0/scripts/task-state.mjs" s 1 review' })).toBe(true);
  expect(isUpkeep('Bash', { command: 'node scripts/task-state.mjs' })).toBe(false); // not under /herd/
  expect(isUpkeep('Bash', { command: 'pnpm test' })).toBe(false);
  expect(isUpkeep('Read', {})).toBe(false);
});
// herd.test.ts
test('upkeep tools do not mark the minute', /* PreToolUse ArtifactData + Bash task-state.mjs at t: timeline.working stays empty, detail empty */);
test('a real tool marks the minute with its kind', /* PreToolUse Edit twice, Bash once in one minute: detail [{minute, kinds:{editing:2, commands:1}, agents:0}] */);
test('subagent tool use counts agents', /* 2 SubagentStart, one PreToolUse from each: detail agents === 2, kinds counted */);
test('PostToolUse of a task tool no longer marks the minute', /* TaskUpdate PostToolUse only: working empty, taskList updated */);
test('marks every running or fixing task', /* tasks 1 running, 2 fixing, 3 pending, 4 done; PreToolUse Read at minute m: work of 1 and 2 === [[m,m]], 3 and 4 undefined */);
test('prompt marks busy with no kind', /* UserPromptSubmit: working has minute, detail entry kinds {} */);
// parse-agent.test.ts
test('reads detail and task work; old data without them still parses');
```

- [ ] **Step 2: Run tests, expect FAIL** — `pnpm vitest run packages/model` (missing exports).
- [ ] **Step 3: Implement** `activity.ts`, `markWork`, `markTaskWork`, parse support. In `herd.ts` replace `working(agent, now)` with a `work(agent, now, kind | undefined, agents)` helper that calls `markWork` and `markTaskWork(agent.taskList, minuteOf(now))` when a task list exists. `agents` = number of the session's subagents in `state.agents` after the event. `PreToolUse` (session or subagent) calls it only when `!isUpkeep(...)`, with `toolKind(toolName)`. `PostToolUse` no longer marks work. `PostToolUseFailure` marks work with no kind unless upkeep. `UserPromptSubmit` marks work with no kind. Export new names from `index.ts`.
- [ ] **Step 4: Run tests, expect PASS** — `pnpm vitest run packages/model`, then `pnpm lint && pnpm typecheck`.
- [ ] **Step 5: Commit** — `feat(herd-model): activity counts real work, with per-minute detail and per-task runs`

### Task 2: Summary, bars without waiting height, bar detail, task bars and groups

**Files:**
- Modify: `packages/model/src/summary.ts`, `packages/model/src/index.ts`
- Test: `packages/model/src/summary.test.ts`

**Interfaces:**
- Consumes: Task 1 `MinuteDetail`, `SessionTask.work`, `TOOL_KINDS`.
- Produces:
  - `Bar` gains `readonly kinds: Partial<Record<ToolKind, number>>; readonly agents: number; readonly detail: boolean` (`detail` false when no `MinuteDetail` fell in the bar: old data). Kinds summed over the bar's minutes, `agents` max.
  - `barTone(b)` returns `'working' | 'idle'` only; new `function isWaiting(b: Bar): boolean` (`b.waiting > 0`).
  - `barHeight(b)`: idle `0.12`, else `Math.max(0.25, Math.min(1, b.working))`. Waiting adds nothing.
  - `function splitSubject(subject: string): { group?: string; title: string }`
  - `function taskBars(task: SessionTask, s: SessionSummary): readonly Bar[]` — same `minute` axis and `barMinutes` as `s.bars`; `working` from `task.work`; `waiting` 0; `kinds` `{}`; `agents` 0.
  - `interface TaskGroup { readonly name?: string; readonly tasks: readonly SessionTask[]; readonly done: number; readonly total: number; readonly bars: readonly Bar[] }`
  - `SessionSummary` gains `readonly groups: readonly TaskGroup[]` — in order of first appearance; ungrouped tasks form one group with no `name`, placed where its first task appears; group bars use the union of its tasks' `work`.
  - `activityText` (pane) follows the new `barHeight`.

- [ ] **Step 1: Write the failing tests**

```ts
test('waiting-only minutes draw no bar height', /* timeline waiting [[m0,m0+9]], no working: every bar barTone 'idle', barHeight 0.12, isWaiting true */);
test('bar detail sums kinds and keeps max agents', /* 2-min bars, detail {m:{editing:2,agents:1}}, {m+1:{commands:1,agents:3}}: bar kinds {editing:2,commands:1}, agents 3, detail true */);
test('bar without detail', /* working runs only: detail false, kinds {} */);
test('splitSubject', () => {
  expect(splitSubject('Design · Implementation plan')).toEqual({ group: 'Design', title: 'Implementation plan' });
  expect(splitSubject('Build · Parse a · b')).toEqual({ group: 'Build', title: 'Parse a · b' });
  expect(splitSubject('No group here')).toEqual({ title: 'No group here' });
  expect(splitSubject(' · Lead')).toEqual({ title: ' · Lead' });
});
test('groups keep first-appearance order with counts and union bars', /* tasks Setup·a(done), Build·b(running), Setup·c(pending), d: groups [Setup 1/2, Build 0/1, (no name) 0/1] */);
test('task bars share the session axis', /* taskBars(t, s).map(b=>b.minute) equals s.bars.map(b=>b.minute) */);
```

- [ ] **Step 2: Run, expect FAIL** — `pnpm vitest run packages/model/src/summary.test.ts`.
- [ ] **Step 3: Implement** in `summary.ts`; reuse `buildBars`/`overlap`/`mergeRuns`. Fix callers of `barTone` that expected `'waiting'` (grep `barTone`, `b-waiting` across `packages/`, `claude-plugins/`).
- [ ] **Step 4: Run, expect PASS** — model tests, `claude-plugins/herd` tests (`pane.test.tsx` uses `activityText`), lint, typecheck.
- [ ] **Step 5: Commit** — `feat(herd-model): bars show work only; bar detail, task bars and task groups`

### Task 3: Shared chart parts, strip, tooltip, dots, per-task chart in the sidebar

**Files:**
- Modify: `packages/webview-agent-view/src/card.ts` (`activityChart`, `barTitle`, `taskRow`, `CARD_STYLES`)
- Test: `packages/webview-agent-view/src/card.test.ts` (create if missing; else the existing card tests)

**Interfaces:**
- Consumes: Task 2 `Bar`, `isWaiting`, `taskBars`, `TOOL_KINDS`.
- Produces:
  - `function barTitle(b: Bar, barMinutes: number): string` (exported): `HH:MM–HH:MM · busy · editing 2 · commands 1 · 3 subagents`; kinds in `TOOL_KINDS` order, zero kinds left out; `· N subagent(s)` only when `agents > 0`; working with `detail` and no kinds: `· busy · thinking or writing`; working without `detail`: `· busy`; waiting and idle: `HH:MM–HH:MM · waiting on you`; idle: `HH:MM–HH:MM · idle`. Working and waiting: busy text then `· waiting on you`.
  - `activityChart(s, variant, opts?: { bars?: readonly Bar[]; dots?: boolean })` — `bars` overrides `s.bars` (for task and group charts); `dots` default true for session charts. Each bar slot renders the bar, a strip element `.ws` under the baseline when `isWaiting(b)`, and up to 3 `.ad` dots above (`min(agents,3)`), plus a `+` mark when `agents > 3`.
  - New variant `'task'`: 48 px wide, 12 px high, no axis, no dots.
  - `taskRow` renders `activityChart(s, 'task', { bars: taskBars(t, s), dots: false })` right after the title. `taskList` therefore takes the `SessionSummary` instead of `tasks`: `taskList(s: SessionSummary, nowMs: number, ui: TaskListUi)`.

- [ ] **Step 1: Write the failing tests**

```ts
test('bar title with kinds and agents', () => expect(barTitle(bar({ working: 1, kinds: { editing: 2, commands: 1 }, agents: 3, detail: true }), 2)).toBe('12:04–12:06 · busy · editing 2 · commands 1 · 3 subagents'));
test('bar title thinking', /* working, detail true, kinds {} -> '… · busy · thinking or writing' */);
test('bar title without detail', /* -> '… · busy' */);
test('bar title waiting only', /* -> '… · waiting on you' */);
test('waiting bar renders a strip and idle height', /* render activityChart; the slot has .ws and the bar height is 12% */);
test('dots cap at 3 with plus', /* agents 5 -> 3 .ad and one .ad-more */);
test('task row has its own chart', /* taskList renders .achart.task inside the row */);
```

- [ ] **Step 2: Run, expect FAIL** — `pnpm vitest run packages/webview-agent-view`.
- [ ] **Step 3: Implement.** Strip: 2 px, `var(--amber)`, under the bars row. Dots: 3 px circles, `var(--dim)`. Update the sidebar callers of `taskList` (`packages/webview-agent-view/src/app.ts`) and the page (`packages/webview-session-page/src/page.ts`) to the new signature.
- [ ] **Step 4: Run, expect PASS** — webview-agent-view and webview-session-page tests, lint, typecheck.
- [ ] **Step 5: Commit** — `feat(herd-view): waiting strip, bar tooltips, agent dots, per-task chart`

### Task 4: Herd page laid out like the claude.ai task page

**Files:**
- Modify: `packages/webview-session-page/src/page.ts`, `packages/webview-session-page/src/styles.ts`
- Test: `packages/webview-session-page/src/page.test.ts`

**Interfaces:**
- Consumes: Task 2 `SessionSummary.groups`, `splitSubject`, `taskBars`; Task 3 `activityChart`, `stateBar`, `kpiGrid`.
- Produces: `SessionPage` renders, top to bottom: ask card (unchanged), header (`<h1>` session name, sub line `repo · place`, `● Live` / reconnecting state on the right), summary card (`<big>N</big> of M tasks done`, `stateBar`, legend of non-zero states with counts, `Collapse done tasks` toggle button, then `activityChart(s,'full')` and `kpiGrid`), current question line when set, one section per group, subagents (unchanged), `Task page on claude.ai ↗` when `monitorUrl` is set.
  - Group section: header row `<NAME uppercased>  <done> of <total> done` with `activityChart(s,'task',{bars: group.bars, dots:false})` on the right; no header for the unnamed group.
  - Table columns: Task (`#<id>`), What (title from `splitSubject` + task chart), Status (pill with state label and state color), Note (`note`, or `blockedReason` when blocked), Updated (`since` as `MMM D, h:mm A` local). Click on a row toggles the existing drill-down (state flow, time in state, review rounds, blocked reason) in a full-width row under it.
  - Collapse: kept in `localStorage` key `herd-page:collapse-done` (per viewer). On: each group's done rows fold into one `✓ N done tasks` row that expands that group's done rows when clicked.
  - Session without tasks: summary card shows the activity chart and KPIs only, no groups.

- [ ] **Step 1: Write the failing tests**

```ts
test('summary card counts and legend', /* 6 tasks, 4 done 1 running 1 pending: text '4 of 6 tasks done', legend 'Done 4', 'Running 1', 'Pending 1' */);
test('groups from subjects with headers and counts', /* 'Design · Design doc'(done), 'Design · Plan'(done), 'Plan · T1'(running): headers 'DESIGN 2 of 2 done', 'PLAN 0 of 1 done'; row What 'Design doc' */);
test('unnamed group has no header');
test('collapse done folds per group and persists', /* click 'Collapse done tasks'; DESIGN shows one row '✓ 2 done tasks'; localStorage key set to '1'; new element reads it */);
test('blocked row shows its reason in Note');
test('each row and group header has a task chart');
```

- [ ] **Step 2: Run, expect FAIL** — `pnpm vitest run packages/webview-session-page`.
- [ ] **Step 3: Implement.** Styles follow the claude.ai template look (`claude-plugins/herd/skills/monitor/assets/monitor.html`): dark card, rounded borders, uppercase letter-spaced group headings, pill statuses, monospace Updated column, max width 1180 px, table scrolls horizontally under 560 px. Reuse `CARD_STYLES` for charts.
- [ ] **Step 4: Run, expect PASS** — page tests, lint, typecheck; `pnpm build` so `herd-service` bundles the page.
- [ ] **Step 5: Commit** — `feat(herd-page): claude.ai-style layout with groups, collapse and activity per task and group`

### Task 5: Remove the Sessions/Agents toggle

**Files:**
- Modify: `packages/model/src/view.ts`, `packages/model/src/mod-view.ts`, `packages/model/src/index.ts`, `packages/webview-agent-view/src/messages.ts`, `packages/webview-agent-view/src/app.ts`
- Test: `packages/model/src/view.test.ts`, `packages/webview-agent-view/src/app.test.ts`, `packages/webview-agent-view/src/messages.test.ts` (or where `parseUiState` is tested)

**Interfaces:**
- Produces: `ViewMode` and `options.mode` removed; `buildView` always nests subagents under their session (today's `'sessions'` path). `UiState` loses `mode`; `KeyAction` loses `'mode'`; the `s` key does nothing. `parseUiState` accepts and ignores a stored `mode`.

- [ ] **Step 1: Write the failing tests** — `old UI state with mode still loads` (`{mode:'agents', grouping:'repo', …}` parses to a state without `mode`); `no Sessions/Agents segment is rendered`; delete tests of Agents mode.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**, grep `mode` / `ViewMode` / `'agents'` in `packages/` and `extensions/herd/src` for every caller.
- [ ] **Step 4: Run, expect PASS** — model and webview-agent-view tests, lint, typecheck.
- [ ] **Step 5: Commit** — `refactor(herd-view): remove the Sessions/Agents toggle`

### Task 6: Chat band button opens the external browser

**Files:**
- Create: `claude-plugins/herd/hooks/browser.ts`
- Modify: `claude-plugins/herd/hooks/monitor-band.tsx`
- Test: `claude-plugins/herd/hooks/monitor-band.test.tsx`

**Interfaces:**
- Produces: `function browserCommand(platform: NodeJS.Platform, url: string): readonly string[]` — darwin `['open', url]`, win32 `['cmd', '/c', 'start', '""', url]`, else `['xdg-open', url]`. `async function openInBrowser($: EngineInterface, url: string): Promise<void>` — runs it with `$.process.run` (3 s limit); on failure `$.ui.toast('Could not open the browser: <reason>')`.
- The band shows `<Button plain onPress={() => openInBrowser($, m.url)}>Open monitor ↗</Button>` instead of `<Link>`. Use the platform value the mod can read (check `$` for a platform field first; else `process.platform`).

- Owner pick from the band playground (2026-12-15, final): the band's bar shows one cell per task (at most 10; more tasks share cells, worst state wins: waiting > failed > running > done/skipped > pending). Colors: done (succeeded) `#3fb950`, running `#e3b341`, waiting for the user `#f0883e`, failed `#f85149`, skipped or cancelled `#484f58`, pending `#8b949e`. `▰` for filled cells, `▱` (border only, no fill) for pending. Waiting = task `blocked`, or the running task while the session has `question` or `ask`. Mark waiting with `✋` as a small icon above the waiting cell: the band grows to two lines while a task waits, back to one line after the answer (the cell turns back to running). Skipped and cancelled count as finished in `N/M`. Read states from the snapshot's `taskList`; sessions without one keep today's done/total bar. Keep the rest of the band as it looks today: `◉ Task monitor`, `N/M tasks`, `Open monitor ↗`.
  - Consumes from Task 12: `TaskState` has `'skipped'`.
  - Produces: `type BandCell = 'done' | 'running' | 'waiting' | 'failed' | 'skipped' | 'pending'`; `function bandCells(tasks: readonly { state: TaskState }[], waiting: boolean, max = 10): readonly BandCell[]`.
  - Tests: 6 tasks (done, done, running, blocked, failed, pending) → `['done','done','running','waiting','failed','pending']`; with `waiting: true` the running cell is `'waiting'`; 20 tasks fold to 10 cells, worst state wins; `N/M` counts done + skipped; the band renders a `✋` line only when a cell is `'waiting'`.
- [ ] **Step 1: Write the failing tests** — `browserCommand` for the three platforms; `band renders a button that runs the opener with the page URL` (fake `$.process.run` records `['open', url]`).
- [ ] **Step 2: Run, expect FAIL** — `pnpm vitest run claude-plugins/herd`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** — plugin tests, `pnpm check:mod`, lint, typecheck.
- [ ] **Step 5: Commit** — `fix(herd-plugin): the band's monitor button opens the system browser`

### Task 7: Quiet monitor skill, Herd page first

**Files:**
- Modify: `claude-plugins/herd/skills/monitor/SKILL.md`, `claude-plugins/herd/README.md`
- Test: `claude-plugins/herd/skills/monitor/skill.test.ts` (create; vitest reads the markdown)

**Interfaces:** none in code. The skill must say:
- The Herd page is the monitor. Track tasks with `TaskCreate`/`TaskUpdate`; name them `<Group> · <title>`.
- Report only `review`, `fixing`, `blocked`, `failed` (and `skipped`) with `task-state.mjs`; native tools carry pending, running and done.
- Post exactly one chat line at the start: `▸ Monitor running · open it from the Herd band below`. No other monitor lines. Never print the Herd page URL.
- Asks: `ask.mjs` as today, plus one question line.
- The claude.ai page only when the user asks for it: the current setup, row and ask-card sections move under `## Only when asked: the claude.ai page`.

- [ ] **Step 1: Write the failing test** — the file contains the exact chat line; contains ` · ` naming rule; the claude.ai section heading exists and comes after the Herd section; does not contain `/m/`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Rewrite the skill** (keep it under 150 lines; follow `megapowers:writing-agent-instructions` style: imperative, one idea per line).
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(herd-plugin): monitor skill uses the Herd page first and posts one line`

### Task 8: `/herd:demo` command

**Files:**
- Create: `claude-plugins/herd/commands/demo.md`, `claude-plugins/herd/commands/demo.test.ts`
- Modify: `claude-plugins/herd/README.md`

**Interfaces:** none in code. The command (frontmatter `description: Run a short fake job to review the Herd monitor`, `disable-model-invocation: true`) tells Claude, step by step:
1. Post the chat line of Task 7.
2. `TaskCreate` 10 tasks: `Setup · Install deps`, `Setup · Configure env`, `Setup · Seed data`, `Build · Parse input`, `Build · Core logic`, `Build · API layer`, `Build · UI wiring`, `Ship · Docs`, `Ship · Release notes`, `Ship · Publish`.
3. Per group in order, for each task: `TaskUpdate` in_progress, then dispatch one `Agent` with `model: "haiku"` whose prompt is only: run `sleep 15` with Bash three times, then reply `done`. Run the Build tasks two at a time in parallel.
4. Scripted states, reported with `task-state.mjs` from the main session only: `Build · Core logic` goes review → fixing → review → fixing → review → done (2 review rounds); `Build · API layer` goes `blocked` with a Herd ask `{"kind":"choice","question":"Demo: unblock API layer?","options":["Unblock","Fail it"]}` (Unblock → running → done; Fail it → failed); `Ship · Release notes` → `skipped`; `Setup · Seed data` → `failed` with note `demo failure`; every other task → done.
5. No other chat output; end with one line `Demo finished.`

- [ ] **Step 1: Write the failing test** — parses `demo.md`: 10 task names with the three group prefixes (3/4/3); `model: "haiku"`; contains `review`, `fixing`, `blocked`, `failed`, `skipped`; contains the Task 7 chat line; does not contain `/m/`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Write `demo.md`.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(herd-plugin): /herd:demo runs a short fake job for the monitor`

### Task 9: Create the claude.ai page on request (spec goal 10)

**Files:**
- Create: `docs/spikes/S16-page-request-delivery.md` (spike result)
- Modify: `packages/model/src/agent.ts` (`pageRequestedAt?: number`), `packages/model/src/herd.ts`, `packages/model/src/parse-agent.ts`, `packages/model/src/page-protocol.ts` (new client message), `packages/herd-service/src/server.ts` (route), `packages/webview-session-page/src/page.ts`, `packages/webview-agent-view/src/app.ts` + `extensions/herd/src/agent-view-panel.ts` (sidebar row and message), `claude-plugins/herd/hooks/hooks.json` and the hook script that carries the request, `claude-plugins/herd/skills/monitor/SKILL.md` (what Claude does when asked)
- Test: the matching `*.test.ts` files

**Interfaces:**
- Produces: page client message `{ type: 'page-request' }` (the page knows its session); sidebar webview message `{ type: 'page-request', agentId }`; service sets `pageRequestedAt` on the session; `monitor-link.mjs` (setting `monitorUrl`) clears it. Model function `requestPage(state, sessionId, now): HerdState` and the clear inside the existing monitor-link apply.
- Row copy, exact: with `monitorUrl`: `Task page on claude.ai ↗`; without, not requested: button `Create claude.ai page`; requested: `claude.ai page requested · made on the next turn`.
- Delivery to Claude: the hook that runs at the session's next event reads `pageRequestedAt` for its session from the service and, when set, returns hook output that tells Claude: "The user asked for a claude.ai task page for this session. Make it with the herd monitor skill, section 'Only when asked: the claude.ai page', then run monitor-link.mjs." No output when nothing is requested.

- [ ] **Step 1: Spike** which hook event can add text to Claude's context without blocking: check Claude Code hook docs for `additionalContext` on `UserPromptSubmit`, `PostToolUse`, `PreToolUse`, and a `Stop` hook `decision: block` reason. Pick the one that reaches an active session soonest and costs nothing when nothing is requested. Write the result and the exact hook output JSON in the spike file. Ruling recorded there.
- [ ] **Step 2: Write failing tests** — model: `requestPage` sets `pageRequestedAt`; monitor link clears it; page: row shows each of the three copies; page click sends `{type:'page-request'}`; service: page message sets it only for the page's own session; hook script: prints the instruction once when requested and nothing otherwise.
- [ ] **Step 3: Run, expect FAIL.**
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run, expect PASS** — touched packages, `pnpm check:mod`, lint, typecheck.
- [ ] **Step 6: Commit** — `feat(herd): create the claude.ai page on request from the Herd page and sidebar`

### Task 10: Idle sessions stay listed (spec goal 11)

**Files:**
- Modify: `packages/model/src/view.ts` (`lingering`), `packages/model/src/state.ts` or wherever `deriveState` lives (new `idle` state), `packages/webview-agent-view/src/app.ts`, `packages/webview-session-page/src/page.ts` (state label)
- Test: `packages/model/src/view.test.ts`, `packages/model/src/state.test.ts`

**Interfaces:**
- A history session whose id is in `state.pids` (its process is seen by the `claude agents` poll) and that is not archived is listed like a running one, with state `idle`, label `Idle · waiting for your prompt`. It leaves when its id leaves `state.pids` or `SessionEnd` arrives (already drops it). Only the newest history entry per session id counts.
- `idle` sorts after `running`/`near`/`needs-you`, before `shipped`; it does not count as running in the header totals.

- [ ] **Step 1: Write failing tests** — `ended turn with a live process stays listed as idle`; `ended turn without a pid lingers 4 s as today`; `pid gone removes it`; `idle is not counted as running`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** — model, webview tests, lint, typecheck.
- [ ] **Step 5: Commit** — `feat(herd-view): idle sessions stay listed while their process lives`

### Task 11: Release 1.4.0 and full check

**Files:**
- Modify: `claude-plugins/herd/.claude-plugin/plugin.json` (1.4.0), `extensions/herd/package.json` (1.4.0), `packages/claude-cli/src/setup.ts` (`HERD_PLUGIN_VERSION = '1.4.0'`) and its test, `claude-plugins/herd/bin/herd-service.cjs` (rebuilt), `CHANGELOG.md`, `extensions/herd/CHANGELOG.md`, `claude-plugins/herd/README.md`

- [ ] **Step 1:** Bump versions; follow the 1.3.0 release commit (`git show 856426d --stat`) for the file set.
- [ ] **Step 2:** `CHANGELOG.md` entry `## Herd 1.4.0 (extension) and Claude plugin 1.4.0`: what changed for users; breaking for callers: `taskList(tasks, …)` → `taskList(summary, …)`, `barTone` no longer returns `'waiting'`, `UiState.mode` and `ViewMode` removed, `task-state.mjs` is sent only for review/fixing/blocked/failed/skipped by the skill (service still accepts all).
- [ ] **Step 3:** Run `pnpm check`. Expected: lint, typecheck, build, vitest and extension tests all pass. Paste the summary lines.
- [ ] **Step 4: Commit** — `chore(herd): release 1.4.0`
- [ ] **Step 5 (after merge and install, owner-run):** the running service is not replaced on update (protocol stays 3). Stop it with POST `/shutdown` so the 1.4.0 service starts.

### Task 12: Task and group charts span their own active time (owner change, run after Task 5)

**Files:**
- Modify: `packages/model/src/task-list.ts` (`startedAt?`, `endedAt?` on `SessionTask`, set in `moveTo`), `packages/model/src/parse-agent.ts`, `packages/model/src/summary.ts` (`taskBars`, group bars), `packages/webview-agent-view/src/card.ts` (task chart renders nothing for a pending task)
- Test: `task-list.test.ts`, `summary.test.ts`, `parse-agent.test.ts`, `card.test.ts`, `page.test.ts`

**Interfaces:**
- `TaskState` gains `'skipped'` (owner pick): a `skipped` report stores `skipped`, no longer `done`. It is a final state (sets `endedAt`), counts as finished in `taskCounts().done`, and gets its own color/label everywhere a state shows (`#484f58`, label `Skipped`) — sidebar dot, page pill and legend, state bar. Cancelled = skipped.
- `SessionTask.startedAt?: number` — set the first time the task leaves `pending`; never moved later. `SessionTask.endedAt?: number` — set when the task reaches `done` (incl. skipped) or `failed`; cleared when it reopens (review/fixing/running again).
- `taskBars(task, s)`: span `[minuteOf(startedAt), minuteOf(endedAt ?? s.end)]`; bar size from `barMinutesFor(span)` with at most 24 bars; returns `[]` when `startedAt` is unset (pending, or old data without it — old data falls back to its `work` runs' first and last minute when present).
- `TaskGroup.bars`: span from the earliest task `startedAt` to the latest `endedAt`, or now while any task in the group is open; union of its tasks' `work`; at most 24 bars.
- A task chart with no bars renders nothing (no empty line).

- [ ] **Step 1: Write failing tests** — `startedAt set once on first leaving pending`; `endedAt set on done/failed/skipped and cleared on reopen`; `task bars span start to end`; `open task spans to now`; `pending task has no bars and no chart`; `group bars span first start to last end`; `at most 24 bars`; `old task without startedAt uses its work runs`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** — model, webview-agent-view, webview-session-page tests, lint, typecheck, build; re-screenshot the page (`page-dark.png`).
- [ ] **Step 5: Commit** — `feat(herd): task and group charts span their own active time`

### Task 13: Herd page polish from the owner's playground picks (run after Task 12)

Owner pick (2026-12-15), verbatim intent: task chart about 72×14 px, at most 24 bars, right after the task title, with start and end times under it. Group chart about 120 px wide, right after "N of M done", with a small state bar of the group's tasks before it. Collapsing: fold done tasks per group into "✓ N done tasks". Auto-collapse finished groups. After a manual expand there must be a way to collapse again.

**Files:**
- Modify: `packages/webview-session-page/src/page.ts`, `packages/webview-session-page/src/styles.ts`, `packages/webview-agent-view/src/card.ts` (task variant size and time labels)
- Test: `packages/webview-session-page/src/page.test.ts`, `packages/webview-agent-view/src/card.test.ts`

**Interfaces / exact behavior:**
- Task chart on the page: 72×14 px, at most 24 bars (Task 12 caps bars), right after the title; under it a 9.5 px dim line `HH:MM` (start) left and `HH:MM` (end, or `now` while open) right. The sidebar's task chart keeps its Task 3 size (48×12) and shows no time labels: add `opts.times?: boolean` to `activityChart`, page passes `true`.
- Group heading: `▾` caret, `<NAME>`, `N of M done`, a 60×5 px mini state bar of the group's task states, then the group chart (120 px wide, `opts.label` = group name).
- Finished group (every task done, failed or skipped) starts collapsed to its heading (caret `▸`). Clicking the heading toggles any group open/closed; the choice is kept per group in page memory for the session (not localStorage). A finished group the viewer opened stays open until they close it.
- Done fold (when "Collapse done tasks" is on): the group shows one `✓ N done tasks` row; clicking it shows the done rows plus a last row `Hide done tasks` that folds them again.
- The heading is a button for keyboard users (`role="button"`, `aria-expanded`, Enter/Space toggle).

- [ ] **Step 1: Write failing tests** — `finished group starts collapsed and opens on click`; `opened finished group closes again on heading click`; `fold row expands and Hide done tasks folds again`; `group heading has caret, mini state bar and group chart in that order`; `page task chart shows start and end times, sidebar task chart shows none`; `open task shows now as end`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** — page and webview tests, lint, typecheck, build; re-screenshot `page-dark.png` and a collapsed-state PNG.
- [ ] **Step 5: Commit** — `feat(herd-page): collapsible groups, done fold that folds back, chart times`

### Task 14: Task and group bars take the task's status color (owner request, run after Task 12, before Task 13)

Owner (2026-12-15): in the task activity chart, every bar takes the color of the status the task was in at that time, the same colors the status pills and state bar use.

**Files:**
- Modify: `packages/model/src/task-list.ts` (state history), `packages/model/src/parse-agent.ts`, `packages/model/src/summary.ts` (`Bar.state?`), `packages/webview-agent-view/src/card.ts` (bar color class)
- Test: `task-list.test.ts`, `summary.test.ts`, `parse-agent.test.ts`, `card.test.ts`

**Interfaces:**
- `SessionTask.states?: readonly (readonly [minute: number, state: TaskState])[]` — appended on every state change (one entry per change, capped at `MAX_RUNS`); old data without it falls back to the current state for the whole span.
- `Bar.state?: TaskState` — on task bars: the task's state for the most minutes of that bar (ties: the later state). On group bars: the most urgent state among the group's tasks that were active (running/review/fixing/blocked) in that bar, urgency `blocked > fixing > review > running`. Session bars leave it unset and stay blue (*Claude's call*: the session chart mixes many tasks).
- Card: a busy bar with `state` gets class `b-st-<state>` colored like `.st-<state>` (running `var(--run)`, review `var(--review)`, fixing `var(--fixing)`, blocked/failed `var(--red)`, done `var(--green)`, skipped `#484f58`); idle bars stay grey; the waiting strip stays amber under the baseline. Tooltip adds the state label: `HH:MM–HH:MM · In review · busy · editing 2`.

- [ ] **Step 1: Write failing tests** — `state history appends on each change`; `task bar takes its majority state`; `group bar takes the most urgent active state`; `old task without states uses its current state`; `busy task bar renders b-st-review`; `idle bar stays grey`; `tooltip includes state label`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** — model, webview tests, lint, typecheck, build; re-screenshot `page-dark.png`.
- [ ] **Step 5: Commit** — `feat(herd): task and group bars take the status color`

### Task 15: Summary chart on the progress bar line, quieter charts (owner picks from the summary playground, run after Task 13)

Owner picks (2026-12-15, summary playground), verbatim values:

**Files:**
- Modify: `packages/webview-session-page/src/page.ts`, `packages/webview-session-page/src/styles.ts`, `packages/webview-agent-view/src/card.ts`, `packages/webview-agent-view/src/styles.ts`
- Test: `packages/webview-session-page/src/page.test.ts`, `packages/webview-agent-view/src/card.test.ts`

**Exact behavior:**
- All activity charts on the Herd page (summary, group, task): 1.5 px gap between bars; 1.5 px rounded top corners; busy bars at 70% opacity; bar colors keep their status hue mixed 45% toward the card background (`color-mix(in srgb, <status color> 55%, <card bg>)`). Idle bars stay grey. The waiting strip is unchanged.
- Summary row: one line, progress bar 7 px tall taking the free width (`flex: 1`), 18 px gap, then the session chart about 150×15 px, at most 34 bars, bottom-aligned with the bar. No axis line under it: the range (`3h 20m ago – now · 1 bar = 5 min`) goes in the chart's `title` tooltip. The legend stays under the row; the stats row is unchanged. Below 600 px the chart wraps under the bar at full width.
- Group heading: name 14 px, weight 700, letter spacing 0.05em, title case (no `text-transform: uppercase`); mini state bar 72×5 px; group chart 100×12 px.
- Task chart: 84×13 px; times under it unchanged.
- The sidebar card keeps its own chart look (sizes, axis); scope the new bar styling to the Herd page (a page-level class or variant), unless the card's shared style is the only seam: then report it.

- [ ] **Step 1: Write failing tests** — `summary chart sits in the progress row after the bar`; `summary chart has no axis line and carries the range in its title`; `summary chart has at most 34 bars`; `group name is title case at 14px 700`; `page charts use the muted bar style`; `sidebar card keeps its chart and axis`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** — page and webview tests, lint, typecheck, build; re-screenshot `page-dark.png`, `page-collapsed.png` and `page-narrow.png`.
- [ ] **Step 5: Commit** — `feat(herd-page): quieter charts, summary chart on the progress bar line`

### Task 16: Narrow Herd page layout (owner request, run after Task 15)

Owner request (2026-12-15): fix the Herd page at narrow widths. At 560 px the task table is wider than the screen (the Updated column is cut off) and the cost stat is cut short (`4.1 M · ≈ $…`).

**Files:**
- Modify: `packages/webview-session-page/src/page.ts`, `packages/webview-session-page/src/styles.ts`
- Test: `packages/webview-session-page/src/page.test.ts`

**Exact behavior (below 600 px):**
- Task table fits the width with no horizontal scroll: columns are Task, What, Status. The Note shows as a dim second line under the title (with the task chart). Updated is hidden in the row and shown in the row drill.
- Long titles wrap; the task chart and times stay under the title.
- Summary row stays one line (owner pick, 2026-12-15, replaces Task 15's wrap rule): the chart stays at the right of the progress bar at every width. The progress bar shrinks (`flex: 1`, `min-width: 60px`); the chart keeps 150×15.
- Stats row: 3 columns, then wraps. Values wrap instead of being cut (no `text-overflow: ellipsis`). Below 600 px stat values are 13 px (from 15 px) and labels 11 px.
- 600 px and wider: unchanged.

- [ ] **Step 1: Write failing tests** — `narrow table has Task, What and Status columns only`; `narrow row shows the note under the title`; `narrow drill shows the updated time`; `stats values are never truncated`; `narrow summary chart stays on the progress row`; `narrow stat values are 13px`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** (container or media query on the page host; match the existing breakpoint style).
- [ ] **Step 4: Run, expect PASS** — page tests, lint, typecheck, build; re-screenshot `page-narrow.png` (560 px) and `page-dark.png` (1200 px, unchanged).
- [ ] **Step 5: Commit** — `fix(herd-page): narrow layout fits the table and stats`
