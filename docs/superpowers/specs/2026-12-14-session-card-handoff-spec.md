## Handoff Spec: Herd session card, "One line" layout

Companion to [the design](2026-12-14-session-card-big-picture-design.md). The design says what data exists and where it comes from; this spec says how the card looks and behaves. The owner chose the layout in the playground (`One line`, 300 px sidebar).

### Overview

A session card in the Herd agents sidebar, the Herd page and the `/herd` pane. At a glance the owner sees three things: how far a multi-task session is, whether it is alive, and whether it waits for them. Tool-level detail (tool-call count, recent tool steps, prompt text) leaves the first view. One task's detail is behind a click.

Why "one line": the sidebar lists many sessions at once. A dense row keeps several sessions on screen and still shows progress and liveness for each.

### Layout

Collapsed card (the default for every session in the list):

```
┌ 300 px ─────────────────────────────────────────┐
│ [A] System of record operations plan  needs you 3h 23m │  head (unchanged, plus state pill)
│ lqc-implementation-loop · LQC-system-of-… · 50% done   │  sub line
│ [██████████▓▓▒░░░░] 5/10  ▂▅▇▇▃▁▅▇█▇▆▅▂▁▃▅▇█▇▅▂▁▁▃▅    │  one-line row
└─────────────────────────────────────────────────┘
```

Expanded card (click the head, as today): the same three lines, then the KPI grid, then the task list.

```
│ Waited on you  Subagents   Tokens · cost        │
│ 20 m           1           4.1 M · ≈ $18        │
│ Commits        Last done                        │
│ 12             26 m ago                         │
│ ● Task 6: capabilities          in review · 9m  │
│ ● Task 7: fake providers         running · 4m  │
│ ● Task 8: lint gate              blocked · 2m  │
│ ○ Task 9: docs                        pending  │
│ ✓ 5 done tasks                                 │
```

- One-line row: a flex row. The state bar takes the free width (`flex: 1`, at least 80 px). The `done/total` text sits at its natural width. The activity chart is fixed at 70 px and shows the last 24 bars.
- The full activity chart (all bars up to 48, with an axis "3h 23m ago · 1 bar = 5 min · now") shows only in the expanded card and on the Herd page.
- KPI grid: 3 equal columns (`minmax(0, 1fr)`), label above value.
- Card padding and the gap between lines follow the current session row. Do not add new outer spacing.

### Design Tokens Used

Reuse the sidebar's tokens from `packages/webview-agent-view/src/styles.ts`. New tokens are marked *new*. Keep the same names in the Herd page styles (`packages/webview-session-page/src/styles.ts`).

| Token | Value | Usage |
|-------|-------|-------|
| `--green` | #3fb950 | Task state done |
| `--run` | #d97757 | Task state running (matches the running pill today) |
| `--review` *new* | #c586c0 | Task state in review |
| `--fixing` *new* | #ce9178 | Task state fixing |
| `--red` | #f85149 | Task states blocked and failed (blocked = solid, failed = solid with a 1 px `--hi` inner line so the two differ without color) |
| `--pending` *new* | `var(--dim)` at 60% opacity | Task state pending, empty bar track |
| `--act` *new* | `var(--focus)` (#3794ff) | Activity bar: working |
| `--amber` | #e2a03f | Activity bar: waiting for you; "needs you" pill |
| `--idle` *new* | `var(--line)` | Activity bar: idle |
| `--dim` | descriptionForeground | Sub line, KPI labels, times |
| `--hi` | editor foreground | KPI values, `done/total` |
| font | `--vscode-font-size` (13 px) | Head and task titles |
| font small | 11 px | Sub line, KPI labels, `done/total`, task times |

The owner asked for blue working bars. The sidebar's running color is orange (`--run`), so working activity uses `--act`, not `--run`. Running tasks keep `--run`.

### Components

| Component | Variant | Props | Notes |
|-----------|---------|-------|-------|
| `StateBar` | full / empty | `counts`, `total` | Segments in this order: done, running, review, fixing, blocked, failed, pending. Width = count / total. Height 8 px, radius 4 px. Empty (total 0): not rendered. |
| `DoneTotal` | — | `done`, `total` | Text `5/10`. Hidden when total is 0. |
| `ActivityChart` | mini / full | `bars`, `barMinutes`, `durationMs` | Bar height: idle 12%, else max(25%, busy share). Color: `--amber` when waiting minutes > working minutes in the bar, else `--act` if busy, else `--idle`. Mini: last 24 bars, 70×14 px, no axis. Full: all bars (≤ 48), 28 px high, axis below. |
| `KpiGrid` | — | `kpis` | The six KPIs in this order: completion % (in the sub line, not the grid), waited on you, subagents, tokens · cost, commits, last done. A KPI with no value shows `—`. |
| `TaskRow` | open / done-fold | `task`, `selected` | Dot in state color, title (ellipsis), `state · time in state`. Done tasks are folded into one `✓ N done tasks` row. |
| `TaskDrill` | — | `task` | Opens under its row. Contents listed in Interactions. |

### States and Interactions

| Element | State | Behavior |
|---------|-------|----------|
| Session head | Click | Expands or collapses the card (unchanged behavior). |
| State pill | needs you | Shows while the session has a question or an open ask. `--amber` text on a dark amber background. |
| State bar segment | Hover | Tooltip `3 in review`. |
| Activity bar | Hover | Tooltip `14:05–14:10 · 80% busy · waiting 0 m`. |
| Task row | Hover | `--hover` background. |
| Task row | Click | Opens its drill-down; a second click closes it. One drill-down open at a time. |
| Task drill-down | Open | A 4-step flow strip (pending → running → review → done), filled up to the current step in the step's color; `fixing` fills the review step in `--fixing`. Below it: `<state> for <time>`, `Review rounds: N`, `Blocked: <reason>` (only when blocked), `Commits: N` (or `—`). |
| `✓ N done tasks` | Click | Expands the done tasks in place; the line becomes `Hide done tasks`. |
| Card | Session ended | Same layout; activity stops at the end time; the pill shows the ended state as today. |

### Responsive Behavior

| Width | Changes |
|-------|---------|
| ≥ 360 px | As drawn. |
| 300–359 px (target) | As drawn. Branch in the sub line truncates first. |
| < 300 px | Mini activity chart hides; the state bar and `done/total` stay. KPI grid drops to 2 columns. |
| Herd page (wide) | Full activity chart always shown; KPI grid 6 columns in one row; task list as in the expanded card. |
| `/herd` pane (terminal) | Text form: `▰▰▰▰▰▱▱▱▱▱ 5/10  ▂▅▇▇▃▁▅▇█▇` with state colors from the pane's theme; no drill-down; KPIs on one line: `waited 20m · 1 subagent · 4.1M tok · 12 commits · last done 26m ago`. |

### Edge Cases

- **No task list (chat session):** no state bar and no `done/total`; the one-line row shows only the activity chart, left-aligned. The card is no taller than today.
- **No activity data (session from before this release):** no one-line row at all.
- **One task:** state bar is one segment; `1/1` or `0/1`.
- **100+ tasks:** the bar stays proportional; segments under 1 px still render at 1 px so a state is never invisible. Task list shows open tasks, at most 20, then `+ N more`.
- **Long titles:** ellipsis on one line; full title in the row's tooltip.
- **Day-long session:** bars grow to 30 minutes; at most 48 bars in the full chart.
- **Unknown model or tokens:** `Tokens · cost` shows tokens only, or `—`.
- **Loading (service connecting):** the card keeps its last data; no skeleton.
- **Service offline:** the existing offline notice; cards keep their last data.

### Animation / Motion

| Element | Trigger | Animation | Duration | Easing |
|---------|---------|-----------|----------|--------|
| State bar segments | Counts change | Width transition | 200 ms | ease-out |
| Newest activity bar | New minute | None: bars update in place | — | — |
| Task drill-down | Open / close | None (instant), so the list does not jump | — | — |

All motion is off under `prefers-reduced-motion`.

### Accessibility Notes

- **Focus order:** session head, then (expanded) each task row in order, then the done-fold line.
- **Keyboard:** Enter or Space on a task row toggles its drill-down. Escape closes an open drill-down and returns focus to its row.
- **State bar:** `role="img"` with `aria-label="5 done, 1 running, 1 in review, 1 blocked, 2 pending, of 10 tasks"`.
- **Activity chart:** `role="img"` with `aria-label="Activity over 3 hours 23 minutes: 85% working, 20 minutes waiting for you"`.
- **Color is never the only signal:** the drill-down and the tooltips name each state; blocked and failed differ by the inner line.
- **Needs you:** the existing live region announces when a session starts waiting; do not announce bar or count changes.
