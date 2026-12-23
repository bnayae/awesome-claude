# Herd Pane on App Surfaces: Sidebar Look Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On Claude Desktop and in the VS Code chat panel, the `/herd` pane shows each agent as the VS Code sidebar does: state icon with ring, chart, sub line, state bar, and an expanded card with KPIs and the task list. Read-only.

**Architecture:** The pane keeps one frame (header, group headings, footer). The needs-you strip, the ribbon and the expanded card get a second version for app surfaces in a new file, `pane-app.tsx`. Drawings and card rules are pure functions in `packages/model`, so the sidebar and the pane use the same numbers and words.

**Tech Stack:** TypeScript (strict), Claude Code mod API (`claude-code`, `claude-code/testing`), vitest, esbuild, pnpm workspace.

**Spec:** `docs/superpowers/specs/2026-12-23-herd-desktop-pane-parity-design.md`

## Global Constraints

- App surfaces are `desktop`, `vscode` and any other surface whose element table has `Svg`. The `terminal` surface keeps today's tree.
- Every terminal case in `claude-plugins/herd/hooks/pane.test.tsx` keeps its body and its assertions, word for word.
- On app surfaces the pane never draws a monitor address as text. The address carries the `t=` token.
- The pane never acts on another session: no stop, no answer, no permission.
- No colour, glyph or label is written in the pane. Each comes from `packages/model` (`PALETTE`, `AGENT_STATE_GLYPH`, `TASK_STATE_GLYPH`, `GLYPH`, `CHART`, the word constants).
- The pane uses `PALETTE.dark`, as today. If the builder finds a light or dark signal on the surface, it may use it (spec, "Left to the builder").
- A `Button` holds only strings and `Text`.
- An `Svg` source is at most 131072 characters and needs an `alt` text.
- Strict TypeScript: no `any`, no casts.
- The mod imports model code only through `claude-plugins/herd/hooks/lib/herd-view.js`. `pnpm build` regenerates it and `claude-plugins/herd/bin/herd-service.cjs`. Both are committed with the task that changes them.
- Gates: each task that touches code passes `pnpm lint`, `pnpm typecheck`, `pnpm build` and the tests that cover its change; `pnpm check:bars` too when it touches the sidebar; `pnpm check:mod` too when it touches the mod or its generated lib. The full `pnpm check` and `pnpm check:mod` pass after Task 4 and in Task 9.
- Commits go to the feature branch only. Nothing is pushed without the owner's word.

## Before Task 1

State on 2026-12-23, by the owner's choice ("start now, branch from `fix/herd-desktop`"):

- The work is on branch `feat/herd-pane-parity`, in the worktree `.claude/worktrees/feat-herd-pane-parity`. It was cut from `fix/herd-desktop`, which holds the detection fix. The fix is not on `main` yet.
- `main` (`9906d00`) is merged into the branch. It holds the other session's change to `packages/model`: it adds `AGENTS_HEADING` and renames nothing this plan uses.
- When the fix lands on `main`, merge `main` into this branch again before the last task.

## Known from the spike (2026-12-23, surface-free part)

- After `if (e.surface === 'terminal') return …`, `$.ui.resolve(e)` gives `Box`, `Text`, `Button`, `Svg`, `Link`, `Progress` with no cast. `claude plugin validate` reports no type error.
- The test kit keeps `Svg` and `Link` as nodes: `ui.find({ type: 'Svg' })` returns `{ type, props: { source, alt, width, height } }`, and `ui.find({ type: 'Link' })` returns `props: { href, label }`.
- The test kit expands `Progress` into `Box`es and `Text`: `ui.find({ type: 'Progress' })` is `undefined`. Test a `Progress` by its label and value text.

## Known from the spike (2026-12-23, the owner's look)

- **`GLYPH_IN_SVG = false`.** The owner saw the test pane in the VS Code chat panel and chose: "Row 2 is better: glyph as text after the ring". The icon drawing holds only the ring. The pane draws the state glyph as `Text` after it.
- What the pane draws for the state icon, in this order: the icon `Svg` (always, also with no ring: its fixed box keeps the names in one column, and its `alt` text says the state), then the state glyph as `Text` in the state's tone, then `GLYPH.waitMark` as `Text` for a needs-you session. `stateIconSvg` keeps its `glyphInside` parameter, so the choice is one constant in `pane-app.tsx`.
- **Not seen in Claude Desktop.** A test mod written in a session loads only in that session. Nobody has seen an `Svg` in Claude Desktop yet. The first look there is Task 9.
- **The opener works from Claude Desktop.** The owner pressed "Open monitor ↗" on the band in Claude Desktop (plugin 1.9.0) and answered on the Herd page: "Yes: the page opened in my browser". Tasks 6 and 8 reuse that opener unchanged.

## Changes to this plan during the work (2026-12-23)

Found by reading the code before Task 1. Each keeps the design; the task text below already holds them.

- Task 1: the track colour is `INK.line` (`'#333'`), not `INK.ringTrack`. The sidebar's `--line` variable feeds the ring's track and the idle chart bar, so one token serves both.
- Task 1: the alt text rule is the sidebar's `stateTitle` (`app.ts`). It moves into the model. It is not written a second time.
- Tasks 1 and 2 also change the two generated files, because both hold `INK` and `CHART`. Each task commits them.
- Task 2: `chartCssVars()` keeps its output. It also feeds the task page (`monitor.html`), which this work does not touch. The sidebar's CSS reads the new sizes directly.
- Task 2: no `CHART.dotPx`. The sidebar's dot is `CHART.barPx` wide. The task adds tokens for the dot band and the wait mark instead.
- Task 3: the sidebar's state bar keeps its exact widths. Whole percents are for the pane's `Box`es.
- Task 2 (found while building it): the drawing shows one dot over a bar with subagents, not up to three. In the sidebar the dots sit in a slot one bar wide with hidden overflow, so one dot shows and the rest wrap out of sight. Three dots in the drawing would spill onto the bars beside it.
- Task 2: the dot colour is a new token `INK.dim` (`'#8a8a8a'`), the fallback of the sidebar's `--dim` colour.
- Tasks 3 and 4: the words of a row are literals in the sidebar's code today (`+ N more`, `Hide done tasks`, `needs you`, `Monitor ↗`, `Nothing reported yet.`, the chip glyphs). The pane may write no label, so they move into the model: the task list's lines in Task 3, the row's words in Task 4. The sidebar reads them from there.
- Gates (the owner's choice, 2026-12-23): each task runs lint, typecheck, build and the tests that cover its change, plus `check:bars` when it touches the sidebar and `check:mod` when it touches the mod or its generated lib. The full `pnpm check` and `pnpm check:mod` run after Task 4 and in Task 9.
- Task 5 (found while building it): `AppPane` holds no `$`. `claude plugin validate` refuses `$` put in an object. An act on `$` comes in as a function: `setUi` now, and `open` in Task 6, which Task 8 uses too.
- Task 5: the state bar on app surfaces is thin, `height` 0.3 of a cell. That is the engine's own rule for a level bar on a graphical surface, and the sidebar's bar is 8 px. The terminal keeps one cell.
- Task 7 (found while building it): the pane read the snapshot with `parseAgent`, which drops `description`, `link` and `shellJobs` (in memory only, never saved). Without them no agent is under its task, and a tagged agent counts as "working with no task". A new reader, `parseSnapshotAgent`, keeps them. Only app surfaces use it; the terminal keeps `parseAgent`, so its tree is the same. The terminal pane has the same gap: a follow-up for the owner, not part of this work.
- Task 7 (found after Task 6): the task list is its own file, `pane-app-tasks.tsx`. `pane-app.tsx` holds the row and the card and is 231 lines after Task 6.
- Task 5: the engine completes every element table with every element name, so `'Svg' in table` is true on each surface at run time. The surface name decides the ribbon. The table check stays as a type guard.

## Review Focus

1. A session with no tasks: no ring, no sub line, no state bar, no task list. Its card still shows the chart and the KPI grid. (Tasks 1, 5, 6)
2. A session with no activity yet: `activityChartSvg` returns `null` and the pane draws no `Svg` for the chart. (Tasks 2, 5)
3. One task of several hundred in a state: its part of the state bar is still at least 1 percent, and the parts sum to 100. (Task 3)
4. A `ui` value stored by an older mod has no `doneOpen`: every done fold reads as closed, and the pane draws. (Task 7)
5. A surface the mod does not know, without `Svg` in its table: the pane draws today's ribbon. (Task 5)

---

### Task 0: Spike on the real surfaces

**Files:**
- Create (throwaway, outside the repo): a mod with one pane, written with the `plugin-authoring` skill.

**Interfaces:**
- Produces: two facts, written into this plan under "Known from the spike": `GLYPH_IN_SVG` (`true` or `false`) and whether `openInBrowser` opens a page from Claude Desktop.

- [x] **Step 1: Draw the test pane.** It shows, side by side, a 20 px ring with the glyph inside as SVG `<text>`, for each of `✻ ? ⏸ ✓ ✕`, and one with `✋` on its top-right corner. Under them: a 24-bar chart as one `Svg`, and a button that runs what `openInBrowser` in `claude-plugins/herd/hooks/browser.ts` runs for a page (`open <address>` on macOS), with `https://claude.ai`.
- [x] **Step 2 (VS Code chat panel only, see "Known from the spike"): The owner opens it in Claude Desktop and in the VS Code chat panel**, and says whether each glyph is sharp, centred and in its colour, and whether the button opened the page.
- [x] **Step 3: Record the result here.** Glyphs fine on both surfaces: `GLYPH_IN_SVG = true`. Otherwise `false`: the icon drawing holds only the ring, and the pane draws the glyph as `Text` after it. If the button did not open the page from Claude Desktop, stop: the opener gets its own fix first, outside this plan.
- [x] **Step 4: Delete the throwaway mod.**

### Task 1: The state icon drawing

**Files:**
- Modify: `packages/model/src/design-tokens.ts` (add `RING`)
- Create: `packages/model/src/pane-drawings.ts`
- Modify: `packages/model/src/index.ts` (export the new names)
- Modify: `packages/webview-agent-view/src/app.ts` (`icon()` reads `RING`, no literal 8, 20 or 50.3; `stateTitle` moves to the model and is imported)
- Modify: `packages/webview-agent-view/src/styles.ts` (the `--line` fallback reads `INK.line`; the `.ring` rules read `RING.stroke`; the CSS text they give stays the same, byte for byte)
- Modify: `claude-plugins/herd/hooks/lib/herd-view.d.ts` (the `INK` declaration gains `line`)
- Regenerate and commit: `claude-plugins/herd/hooks/lib/herd-view.js`, `claude-plugins/herd/bin/herd-service.cjs` (both hold `INK`)
- Test: `packages/model/src/pane-drawings.test.ts`

**Interfaces:**
- Produces:

```ts
// design-tokens.ts
export const RING = { box: 20, radius: 8, stroke: 2, length: 50.3 } as const;
// added to INK: the fallback of the sidebar's --line colour. It draws the ring's track and (Task 2) an idle chart bar.
line: '#333',
/** The state icon's tooltip and alt text: the label, then what it means (`Idle: turn ended, waiting for your prompt`). Moved from the sidebar's `stateTitle`. */
export function agentStateTitle(state: AgentState): string;

// pane-drawings.ts
export interface Drawing { readonly source: string; readonly alt: string; readonly width: number; readonly height: number }
export function stateIconSvg(
  state: AgentState,
  tasks: { readonly done: number; readonly total: number } | undefined,
  palette: Palette,
  glyphInside: boolean,
): Drawing;
```

- [ ] **Step 1: Write the failing tests**

```ts
test('a running session with tasks has a ring for the share done', () => {
  const d = stateIconSvg('running', { done: 3, total: 10 }, PALETTE.dark, true);
  expect(d.width).toBe(RING.box);
  expect(d.source).toContain(`stroke-dasharray="${(0.3 * RING.length).toFixed(1)} ${String(RING.length)}"`);
  expect(d.source).toContain(PALETTE.dark[AGENT_STATE_TONE.running]);
  expect(d.source).toContain(AGENT_STATE_GLYPH.running);
  expect(d.alt).toBe('Running, 3 of 10 tasks done');
});
test.each(['needs-you', 'idle', 'shipped', 'failed'] as const)('%s has no ring', (state) => {
  expect(stateIconSvg(state, { done: 3, total: 10 }, PALETTE.dark, true).source).not.toContain('stroke-dasharray');
});
test('no tasks: no ring', () => {
  expect(stateIconSvg('running', undefined, PALETTE.dark, true).source).not.toContain('stroke-dasharray');
  expect(stateIconSvg('running', { done: 0, total: 0 }, PALETTE.dark, true).source).not.toContain('stroke-dasharray');
});
test('needs-you carries the wait mark', () => {
  expect(stateIconSvg('needs-you', undefined, PALETTE.dark, true).source).toContain(GLYPH.waitMark);
});
test('glyphInside false: the drawing holds no text', () => {
  expect(stateIconSvg('running', { done: 3, total: 10 }, PALETTE.dark, false).source).not.toContain('<text');
});
test('the alt text of a state with a hint is "Label: hint"', () => {
  expect(stateIconSvg('idle', undefined, PALETTE.dark, true).alt).toBe(`${AGENT_STATE_LABEL.idle}: ${AGENT_STATE_HINT.idle}`);
});
```

- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/model/src/pane-drawings.test.ts`. Expected: FAIL, `stateIconSvg` is not exported.
- [ ] **Step 3: Implement.** The ring shows for `running`, `near` and `quiet` with `total > 0`, as `icon()` in `app.ts` does. The track uses `INK.line`, the fill the state's tone from `palette`. A drawing cannot read the sidebar's CSS, so what `.ring`, `.rt` and `.rf` give in `styles.ts` goes into the SVG itself: the turn of -90 degrees, `stroke-width` from `RING.stroke`, the round line cap. The alt text is `agentStateTitle(state)`, then `, d of t tasks done` when the ring shows. With `glyphInside` false and no ring, the drawing is an empty box of `RING.box`: it still has its alt text.
- [ ] **Step 4: Make the sidebar read `RING`, `INK.line` and `agentStateTitle`.** `pnpm exec vitest run packages/webview-agent-view` stays green with no edit to a test.
- [ ] **Step 5: Run the gates and commit.** `git commit -m "feat(model): state icon drawing for the Herd pane"`

### Task 2: The activity chart drawing

**Files:**
- Modify: `packages/model/src/design-tokens.ts` (`CHART.miniPx` 14 and `CHART.fullPx` 28: the heights the sidebar's CSS gives `.achart.mini .bars` and `.achart.full .bars`, border box, so each holds the band under the bars and the dot band. Also one token each for the dot band above the bars (4), the wait mark's height (2), its gap under the bar (1), and the most dots over one bar (3, `MAX_DOTS` in `card.ts` today). No `dotPx`: a dot is `CHART.barPx` wide, as `.ad` says.)
- Modify: `packages/webview-agent-view/src/card.ts` (`CARD_STYLES` and the dot limit read the new tokens; no such number stays a literal there. `chartCssVars()` keeps its output: it also feeds the task page, which stays untouched.)
- Regenerate and commit: `claude-plugins/herd/hooks/lib/herd-view.js`, `claude-plugins/herd/bin/herd-service.cjs` (both hold `CHART`)
- Modify: `packages/model/src/pane-drawings.ts`
- Test: `packages/model/src/pane-drawings.test.ts`

**Interfaces:**
- Consumes: `Drawing` (Task 1); `ActivityLevels`, `BarMarks`, `CHART`, `chartLabel`, `formatClock`, `CHART_TEXT` (model).
- Produces:

```ts
export function activityChartSvg(
  chart: ActivityLevels | undefined,
  variant: 'mini' | 'full',
  marks: readonly BarMarks[] | undefined,
  nowMs: number,
  palette: Palette,
): Drawing | null;
```

- [ ] **Step 1: Write the failing tests**

```ts
const chart = (bars: number[]): ActivityLevels => ({ bars, barMinutes: 2, fromMs: 0 });
test('no chart or no bars: null', () => {
  expect(activityChartSvg(undefined, 'mini', undefined, 0, PALETTE.dark)).toBeNull();
  expect(activityChartSvg(chart([]), 'mini', undefined, 0, PALETTE.dark)).toBeNull();
});
test('mini keeps the newest CHART.taskBars bars; full keeps all', () => {
  const bars = Array.from({ length: 40 }, () => 1);
  const width = (n: number): number => n * CHART.barPx + (n - 1) * CHART.gapPx;
  expect(activityChartSvg(chart(bars), 'mini', undefined, 0, PALETTE.dark)?.width).toBe(width(CHART.taskBars));
  expect(activityChartSvg(chart(bars), 'full', undefined, 0, PALETTE.dark)?.width).toBe(width(40));
});
test('an idle bar is CHART.idlePx tall; a worked bar is at least CHART.minBarPx', () => {
  const d = activityChartSvg(chart([0, 0.01]), 'mini', undefined, 0, PALETTE.dark);
  expect(d?.source).toContain(`height="${String(CHART.idlePx)}"`);
  expect(d?.source).toContain(`height="${String(CHART.minBarPx)}"`);
});
test('a waiting bar carries the review tone; a bar with subagents carries one dot', () => {
  const marks: BarMarks[] = [{ waiting: true, agents: 0 }, { waiting: false, agents: 5 }];
  const d = activityChartSvg(chart([1, 1]), 'mini', marks, 0, PALETTE.dark);
  expect(d?.source).toContain(PALETTE.dark.review);
  // The sidebar's slot is one bar wide: of the dots it holds, one shows. The drawing shows that one.
  expect(d?.source.match(/<circle/g)?.length).toBe(1);
});
test('the alt text is the sidebar chart label', () => {
  const c = chart([1, 1]);
  expect(activityChartSvg(c, 'full', undefined, 600_000, PALETTE.dark)?.alt).toBe(chartLabel(formatClock(0, 600_000), CHART_TEXT.open, 2));
});
test('a full session chart stays under the Svg limit', () => {
  const bars = Array.from({ length: CHART.sessionBars }, () => 1);
  const marks = bars.map(() => ({ waiting: true, agents: 9 }));
  expect(activityChartSvg(chart(bars), 'full', marks, 0, PALETTE.dark)?.source.length).toBeLessThan(131072);
});
```

- [ ] **Step 2: Run them.** Expected: FAIL, `activityChartSvg` is not exported.
- [ ] **Step 3: Implement.** One `<rect>` for each bar, from the bottom. A worked bar has the `run` tone. An idle bar has `INK.line`: the sidebar's rule is `--idle: var(--line)`. With `marks` given, the drawing always keeps the dot band above the bars, as the sidebar's `.achart.dots` does, so the bars keep one scale.
- [ ] **Step 4: Run the gates and commit.** `git commit -m "feat(model): activity chart drawing for the Herd pane"`

### Task 3: Card rules move into the model

**Files:**
- Create: `packages/model/src/card-rules.ts`
- Modify: `packages/model/src/index.ts`
- Modify: `packages/webview-agent-view/src/card.ts` (`kpiGrid`, `stateBar`, `taskList`, `agentRow` call the rules; their own copies go)
- Test: `packages/model/src/card-rules.test.ts`

**Interfaces:**
- Produces:

```ts
export const OPEN_ROWS = 20;
export function kpiCells(kpis: SessionSummary['kpis'], nowMs: number): readonly (readonly [label: string, value: string])[];
export function stateBarParts(counts: Readonly<Record<TaskState, number>>, total: number): readonly { readonly state: TaskState; readonly count: number; readonly percent: number }[];
export interface TaskRowModel { readonly task: SessionTask; readonly title: string; readonly time: string; readonly waiting: boolean; readonly agents: readonly PictureAgent[] }
export interface TaskListModel {
  readonly milestone: { readonly name: string; readonly done: number; readonly total: number } | undefined;
  readonly open: readonly TaskRowModel[];   // at most OPEN_ROWS
  readonly more: number;                    // open tasks past OPEN_ROWS
  readonly lone: number;                    // agents working with no task
  readonly done: readonly TaskRowModel[];
}
export function taskListModel(s: SessionSummary, nowMs: number, sessionWaiting: boolean): TaskListModel;
export function agentSpan(a: PictureAgent, nowMs: number): string;
// The words of the list's lines. They are literals in `taskList` in `card.ts` today.
/** `+ 5 more`. */
export function moreTasksLine(more: number): string;
/** `✓ 4 done tasks` (`✓ 1 done task`), or `Hide done tasks` while the fold is open. */
export function doneFoldLine(done: number, open: boolean): string;
/** `2 working with no task`. */
export function noTaskLine(lone: number): string;
/** `2/3 done`: the count in the milestone header. */
export function milestoneCount(done: number, total: number): string;
```

- [ ] **Step 1: Write the failing tests**

```ts
const ZERO_COUNTS: Record<TaskState, number> = { done: 0, review: 0, fixing: 0, running: 0, blocked: 0, failed: 0, pending: 0, skipped: 0 };
test('kpiCells: four cells, a dash for a missing value', () => {
  expect(kpiCells({ waitedMs: 180_000, subagents: 0 }, 0)).toEqual([
    ['Waited on you', formatSpan(180_000)], ['Tokens · cost', '—'], ['Commits', '—'], ['Last done', '—'],
  ]);
  expect(kpiCells({ waitedMs: 0, subagents: 0, tokens: 182_400, cost: 1.2, commits: 2, lastDoneAt: 0 }, 240_000)[1]).toEqual(['Tokens · cost', `${formatTokens(182_400)} · ≈ $1.20`]);
});
test('stateBarParts: states in TASK_STATE_ORDER, whole percents that sum to 100, each at least 1', () => {
  const counts = { ...ZERO_COUNTS, done: 299, running: 1 };
  const parts = stateBarParts(counts, 300);
  expect(parts.map((p) => p.state)).toEqual(['done', 'running']);
  expect(parts.every((p) => Number.isInteger(p.percent) && p.percent >= 1)).toBe(true);
  expect(parts.reduce((sum, p) => sum + p.percent, 0)).toBe(100);
  expect(stateBarParts(ZERO_COUNTS, 0)).toEqual([]);
});
test('taskListModel: open tasks first, the limit, the fold, a done task with a running agent stays open', () => { /* 25 open tasks -> open.length 20, more 5; 3 done -> done.length 3; a done task with a running agent is in open */ });
test('taskListModel: the time of a pending task is "pending"; of another, "state · span"', () => { /* 'pending' and `running · ${formatSpan(300_000)}` */ });
test('taskListModel: the milestone only with named milestones', () => { /* undefined without names */ });
test('the lines of the list', () => {
  expect(moreTasksLine(5)).toBe('+ 5 more');
  expect(doneFoldLine(4, false)).toBe(`${TASK_STATE_GLYPH.done} 4 done tasks`);
  expect(doneFoldLine(1, false)).toBe(`${TASK_STATE_GLYPH.done} 1 done task`);
  expect(doneFoldLine(4, true)).toBe('Hide done tasks');
  expect(noTaskLine(2)).toBe(`2 ${NO_TASK_LINE_WORD}`);
  expect(milestoneCount(2, 3)).toBe(`2/3 ${DONE_WORD}`);
});
```

- [ ] **Step 2: Run them.** Expected: FAIL, the module does not exist.
- [ ] **Step 3: Implement** by moving the logic out of `card.ts` (`kpiGrid`, `stateBar`, `taskList`, `taskRow`'s `time`, `agentRow`'s span). `stateBarParts` rounds down, gives each shown state at least 1, and takes the difference from the largest part. The sidebar's `stateBar` takes the shown states and their counts from `stateBarParts` and keeps its own exact widths (`count / total`): the sidebar's look does not change.
- [ ] **Step 4: Make `card.ts` call the rules.** The sidebar's own tests stay green with no edit: `pnpm exec vitest run packages/webview-agent-view`.
- [ ] **Step 5: Run the gates and commit.** `git commit -m "refactor(model): card rules shared by the sidebar and the pane"`

### Task 4: The mod can import the new names

**Files:**
- Modify: `packages/model/src/design-tokens.ts`, `packages/model/src/index.ts` (the row's words, below)
- Modify: `packages/webview-agent-view/src/app.ts`, `packages/webview-agent-view/src/profile-picker.ts` (they read the words from the model; `PAGE_LINK_TEXT` goes), `packages/model/src/herd.ts`, `packages/model/src/view.ts` (their `'Claude is waiting for you'` literal reads `ROW_WORDS.waiting`)
- Test: `packages/model/src/design-tokens.test.ts`
- Modify: `packages/model/src/mod-entry.ts`
- Modify: `claude-plugins/herd/hooks/lib/herd-view.d.ts`
- Regenerate: `claude-plugins/herd/hooks/lib/herd-view.js`, `claude-plugins/herd/bin/herd-service.cjs`
- Test: `claude-plugins/herd-tests/src/herd-view-types.test.ts` (existing; it fails when the two differ)

**Interfaces:**
- Produces, in the model:

```ts
/** Words of an agent row that the sidebar and the pane both show. */
export const ROW_WORDS = {
  needsYou: 'needs you',                 // the strip's label and the row's pill (app.ts)
  waiting: 'Claude is waiting for you',  // a needs-you row with no question (app.ts, herd.ts, view.ts)
  monitor: 'Monitor ↗',                  // the strip's button (app.ts)
  taskPage: 'Task page on claude.ai ↗',  // PAGE_LINK_TEXT in profile-picker.ts today
  nothing: 'Nothing reported yet.',      // an open card with nothing (app.ts)
} as const;
/** The glyph before each chip of the expanded card (`details` in app.ts). */
export const CHIP_GLYPH = { worktree: '⎇', branch: '⑂', errors: '⚠', tokens: '◔' } as const;
/** `40% done`: the end of the line under the head line (`subLine` in app.ts). */
export function pctDoneText(pct: number): string;
/** `name · repo: question`: a needs-you strip row (`stripRow` in app.ts). Without a question: `ROW_WORDS.waiting`. */
export function needsYouLine(a: Pick<Agent, 'name' | 'repo' | 'question'>): string;
```

- Produces, importable from `./lib/herd-view.js`: `stateIconSvg`, `activityChartSvg`, `sessionMarks`, `kpiCells`, `stateBarParts`, `taskListModel`, `agentSpan`, `moreTasksLine`, `doneFoldLine`, `noTaskLine`, `milestoneCount`, `OPEN_ROWS`, `ROW_WORDS`, `CHIP_GLYPH`, `pctDoneText`, `needsYouLine`, `isMonitorUrl`, `AGENT_KIND_BADGE`, `GUESSED_WORD`, `DONE_WORD`, `NO_TASK_LINE_WORD`, `PICTURE_AGENT_STATE`, `AGENT_STATE_LABEL`, `barSizeText`, `formatClock`, `CHART_TEXT`, and the types `Drawing`, `TaskListModel`, `TaskRowModel`, `PictureAgent`.

- [ ] **Step 0: The row's words move into the model.** Tests first, in `design-tokens.test.ts`:

```ts
test('the words of a row', () => {
  expect(ROW_WORDS).toEqual({ needsYou: 'needs you', waiting: 'Claude is waiting for you', monitor: 'Monitor ↗', taskPage: 'Task page on claude.ai ↗', nothing: 'Nothing reported yet.' });
  expect(CHIP_GLYPH).toEqual({ worktree: '⎇', branch: '⑂', errors: '⚠', tokens: '◔' });
  expect(pctDoneText(40)).toBe(`40% ${DONE_WORD}`);
});
test('needsYouLine: name, repo and the question; the waiting words without one', () => {
  expect(needsYouLine({ name: 'fix', repo: { name: 'api' }, question: 'Which scope?' })).toBe('fix · api: Which scope?');
  expect(needsYouLine({ name: 'fix', repo: { name: 'api' } })).toBe(`fix · api: ${ROW_WORDS.waiting}`);
});
```

Run them: FAIL, the names are not exported. Then add them, and make `app.ts`, `profile-picker.ts`, `herd.ts` and `view.ts` read them. Every text the sidebar shows stays the same. `pnpm exec vitest run packages/webview-agent-view packages/model` stays green with no edit to an existing test (an import of `PAGE_LINK_TEXT` in a test may follow the move).
- [ ] **Step 1: Add the names to `mod-entry.ts`, run `pnpm build`.** Expected: `herd-view-types.test.ts` now FAILS, naming each export the `.d.ts` lacks.
- [ ] **Step 2: Declare them in `herd-view.d.ts`.** Expected: the test passes.
- [ ] **Step 3: Run the gates and commit** the entry, the `.d.ts` and both generated files. `git commit -m "build(herd): the mod can import the drawings and the card rules"`

### Task 5: The app ribbon: head line and the lines under it

**Files:**
- Create: `claude-plugins/herd/hooks/pane-app.tsx`
- Modify: `claude-plugins/herd/hooks/pane.tsx` (pick the ribbon by surface; export what `pane-app.tsx` needs; new header comment)
- Modify: `claude-plugins/herd/hooks/pane.test.tsx` (split the surface loop)
- Test: `claude-plugins/herd/hooks/pane-app.test.tsx`

**Interfaces:**
- Consumes: Task 4's names; `GLYPH_IN_SVG` from Task 0.
- Produces:

```ts
// pane-app.tsx
export type AppTable = Pick<ElementTable<'desktop'>, 'Box' | 'Text' | 'Button' | 'Svg' | 'Link' | 'Progress'>
export interface AppPane {
  readonly table: AppTable
  readonly ui: HerdModUi
  readonly snapshot: string
  readonly agents: readonly Agent[]
  readonly now: number
  readonly setUi: (change: (u: HerdModUi) => HerdModUi) => Promise<void>
}
export function appRibbon(p: AppPane, r: ModRibbon): RenderElement
```

```ts
// pane.tsx
/** The new ribbon is for a surface that is not the terminal and whose table has `Svg`. */
export function usesAppRibbon(surface: string, table: object): boolean
```

A `/* … */` after a test name in Tasks 5 to 8 lists that test's assertions. Fixtures follow the ones in `pane.test.tsx`.

- [ ] **Step 1: Split the loop in `pane.test.tsx`.** For each test in the loop at line 60 that fixes the head line, the chart or the detail text, keep the test for `['terminal']` with its body unchanged. The cases for `desktop` and `vscode` of those tests are deleted here and replaced by Step 2. Tests that fix the header, the group headings, the footer and the not-connected lines keep all three surfaces. Run `pnpm check:mod`: green.
- [ ] **Step 2: Write the failing tests** in `pane-app.test.tsx`, each for `desktop` and `vscode`, with the fixtures `agent`, `snapshot` and `stateFrom` copied from `pane.test.tsx`:

```tsx
test(`${surface}: the head line has the state icon and the mini chart as drawings`, /* two Svg: alt 'Running, 1 of 2 tasks done' with width 20; alt starts with the chart label */)
test(`${surface}: what the agent does now is not in the code font, and is not cut by the chart`, /* the Text 'Edit: a.ts' has no mono prop */)
test(`${surface}: a session that waits shows the "needs you" pill`, /* Text 'needs you' in PALETTE.dark.review */)
test(`${surface}: a session with tasks shows "api · main · 50% done" and the state bar with 1/2`, /* Text; two Boxes with width '50%' and backgroundColor PALETTE.dark[TASK_STATE_TONE.done] and [TASK_STATE_TONE.running]; Text '1/2' */)
test(`${surface}: a session with no tasks has no ring, no sub line and no state bar`, /* icon source has no stroke-dasharray; no Text matching /% done/ */)
test(`${surface}: a session with no activity draws no chart`, /* exactly one Svg: the icon */)
test(`${surface}: the summary shows under the head line, two lines at most`, /* Text with the task text, no manual wrapping: one Text, wrap 'wrap' */)
test('usesAppRibbon: not the terminal, and only with Svg in the table', () => {
  expect(usesAppRibbon('desktop', { Box: 1, Svg: 1 })).toBe(true)
  expect(usesAppRibbon('terminal', { Box: 1, Svg: 1 })).toBe(false)
  expect(usesAppRibbon('kiosk', { Box: 1, Text: 1 })).toBe(false)
})
```

- [ ] **Step 3: Run them.** `pnpm check:mod`. Expected: the new tests FAIL (no `Svg` in the tree).
- [ ] **Step 4: Implement `appRibbon`** (head line: icon `Svg` and the glyph after it as "Known from the spike" says, avatar, name `Button` that toggles `expanded`, now text with `flexShrink`, pill, mini chart `Svg` with `flexShrink={0}` built from `sessionActivity` and `sessionMarks`, elapsed; then summary, sub line, state bar) and the pick in `pane.tsx`. The state bar is a row of `Box`es from `stateBarParts`, widths `${percent}%`.
- [ ] **Step 5: Run the gates and commit.** `git commit -m "feat(herd): the pane's agent row looks like the sidebar on app surfaces"`

### Task 6: The expanded card

**Files:**
- Modify: `claude-plugins/herd/hooks/pane-app.tsx`
- Modify: `claude-plugins/herd/hooks/pane.tsx` (only the `open` function of `AppPane`)
- Test: `claude-plugins/herd/hooks/pane-app.test.tsx`

**Interfaces:**
- Consumes: `AppPane`, `appRibbon` (Task 5); `openInBrowser($, url)` from `./browser`; `pageUrlOf(snapshot, sessionId)` from `./monitor-band`.
- Produces: `AppPane` gains `readonly open: (url: string) => Promise<void>`. `pane.tsx` builds it as `(url) => openInBrowser($, url)`, the way it builds `setUi`. `pane-app.tsx` never holds `$`: the engine refuses `$` put in an object.
- Produces: `appRibbon` draws the card when `p.ui.expanded` holds the agent's id. Button keys: `monitor:<agent id>`.

- [ ] **Step 1: Write the failing tests** (each for `desktop` and `vscode`):

```tsx
test(`${surface}: the open card shows the chips`, /* Texts '⑂ main', '⚠ 2', '◔ 182,400' */)
test(`${surface}: the open card shows the full chart with its start, bar size and end`, /* a third Svg; Texts formatClock(start), barSizeText(n), 'now' */)
test(`${surface}: the open card shows the four KPI cells`, /* Texts 'Waited on you', 'Tokens · cost', 'Commits', 'Last done' and their values from kpiCells */)
test(`${surface}: Monitor ↗ opens the session's page and draws no address`, /* ui.press({ key: 'monitor:Docs' }) -> process.run argv ends with page('Docs'); no Text matches /t=|localhost/ */)
test(`${surface}: the task page is a link to claude.ai`, /* Link props { href: monitorUrl, label: 'Task page on claude.ai ↗' }; none without monitorUrl */)
test(`${surface}: subagent rows show their icon and avatar`, /* one Svg for each subagent row */)
test(`${surface}: an open card with nothing says "Nothing reported yet."`)
test(`${surface}: a session with no tasks still shows the chart and the KPI cells, and no task list`)
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The KPI grid is two rows of two cells from `kpiCells`. The Monitor button shows only when `pageUrlOf` gives a page.
- [ ] **Step 4: Run the gates and commit.** `git commit -m "feat(herd): the pane's expanded card on app surfaces"`

### Task 7: The task list

**Files:**
- Modify: `claude-plugins/herd/types/index.d.ts` (`HerdModUi.doneOpen?: readonly string[]`, optional, so the stored shape `ui-1` stays)
- Create: `claude-plugins/herd/hooks/pane-app-tasks.tsx` (the task list, one file for one part of the card)
- Modify: `packages/model/src/parse-agent.ts` and its test (`parseSnapshotAgent`), `packages/model/src/mod-entry.ts`, `packages/model/src/index.ts`, `claude-plugins/herd/hooks/lib/herd-view.d.ts`, and the generated files
- Modify: `claude-plugins/herd/hooks/pane.tsx` (app surfaces read the snapshot with `parseSnapshotAgent`; the terminal keeps `parseAgent`)
- Modify: `claude-plugins/herd/hooks/pane-app.tsx` (the card calls the task list after the KPI cells, as the sidebar does)
- Test: `claude-plugins/herd/hooks/pane-app.test.tsx`

**Interfaces:**
- Consumes: `taskListModel`, `agentSpan`, word constants (Task 4); `AppPane` (Tasks 5 and 6).
- Produces: `export function parseSnapshotAgent(value: unknown): Agent | null` in the model: `parseAgent` plus the three fields that live only in memory and that the service's snapshot holds: `description`, `link` and `shellJobs`, each checked. `parseAgent` does not change: it reads saved files, where these fields are never saved.
- Produces: `export function appTaskList(p: AppPane, a: ModRibbon['agent'], summary: SessionSummary): RenderElement | null` in `pane-app-tasks.tsx`. It gives `null` for a session with no tasks.
- Produces: button key `done:<session id>` toggles the session's id in `ui.doneOpen`.

- [ ] **Step 1: Write the failing tests** (each for `desktop` and `vscode`):

```tsx
test(`${surface}: a task row shows its state glyph in its tone, its title and "running · 5m"`)
test(`${surface}: a waiting task carries the wait mark`)
test(`${surface}: an agent under its task shows the kind badge, its label, "guessed" and its span`)
test(`${surface}: more than 20 open tasks end with "+ N more"`)
test(`${surface}: agents with no task show "N working with no task"`)
test(`${surface}: the milestone header shows only with named milestones`)
test(`${surface}: done tasks fold into "✓ 2 done tasks"; a press shows them and "Hide done tasks"`, /* ui.press({ key: 'done:S' }) */)
test(`${surface}: a stored ui with no doneOpen draws the fold closed`, /* stateFrom({ ui: { order: 'needs', expanded: ['S'] } }) */)
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** from `taskListModel`. No drill-down and no chart on a task row.
- [ ] **Step 4: Run the gates and commit.** `git commit -m "feat(herd): the task list in the pane's card on app surfaces"`

### Task 8: The needs-you strip, and no address anywhere

**Files:**
- Modify: `claude-plugins/herd/hooks/pane-app.tsx`, `claude-plugins/herd/hooks/pane.tsx`
- Test: `claude-plugins/herd/hooks/pane-app.test.tsx`

**Interfaces:**
- Consumes: `AppPane.open` (Task 6). The strip's Monitor button calls `p.open(url)`.
- Produces: `export function appStrip(p: AppPane, rows: readonly ModRibbon[]): RenderElement`. Button keys: `strip-monitor:<agent id>`.

- [ ] **Step 1: Write the failing tests** (each for `desktop` and `vscode`):

```tsx
test(`${surface}: a strip row reads "needs you", then "name · repo: question", and ends with Monitor ↗`)
test(`${surface}: the strip's Monitor ↗ opens that session's page`)
test(`${surface}: no text in the whole pane holds a monitor address`, /* every agent expanded; no Text matches /t=|https?:\/\/(localhost|127\.)/; every Link href starts with 'https://' */)
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `appStrip`** and use it in `pane.tsx` for app surfaces. The terminal strip stays.
- [ ] **Step 4: Run the gates and commit.** `git commit -m "feat(herd): the needs-you strip on app surfaces opens the monitor"`

### Task 9: Docs and the final check

**Files:**
- Modify: `CHANGELOG.md` (`## Unreleased`, `New:`), `claude-plugins/herd/README.md` (what the pane shows on Claude Desktop and in the VS Code chat panel), the header comment of `claude-plugins/herd/hooks/pane.tsx`

- [ ] **Step 1: Write the changelog entry and the README lines.** The changelog says: `Breaking: none.` The pane's stored `ui` value gains an optional `doneOpen`.
- [ ] **Step 2: Run `pnpm check` and `pnpm check:mod`.** Expected: both exit 0, and `git status` shows no generated file left changed.
- [ ] **Step 3: The owner opens the pane in Claude Desktop and in the VS Code chat panel** and compares it with the sidebar.
- [ ] **Step 4: Commit.** `git commit -m "docs(herd): the pane on app surfaces"`
