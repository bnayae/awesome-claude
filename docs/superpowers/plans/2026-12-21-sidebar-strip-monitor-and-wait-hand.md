# Sidebar Strip Monitor Button and Wait Hand Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The needs-you strip opens the session monitor in the external browser, and a waiting session row shows the hand `✋` on its state icon.

**Architecture:** Webview only, in `packages/webview-agent-view`. The strip button posts the existing `open-monitor` message; the host already finds and checks the page URL. The hand is an overlay drawn by the sidebar's `icon()`, so no shared token changes.

**Tech Stack:** TypeScript, Lit 3, Vitest with happy-dom, pnpm workspace.

**Spec:** `docs/superpowers/specs/2026-12-21-sidebar-strip-monitor-and-wait-hand-design.md`

> **As built (2026-12-21):** three points differ from the steps below. The spec's section "Changes after the code review"
> has the reasons. (1) Task 2 does not add `· waiting for you` to the tooltip; the tooltip is unchanged. (2) The hand
> shows when the row's state is `needs-you`, not when `sessionWaits` is true. (3) The strip row wraps, its buttons sit
> in a `.sb` group, and `scripts/check-chart-bars.mjs` checks the strip and the row hand in Chrome.

## Global Constraints

- Do not change `AGENT_STATE_GLYPH['needs-you']` (`?`). The page, the band and the pane share it.
- Do not change `answerButtons` (the **Open chat** button under a waiting row).
- Do not change the host (`extensions/herd/src`) or `messages.ts`. `open-monitor` is already parsed and handled.
- Do not change `taskWaits` or `WAITING_TASK_STATES` (Ruling 27).
- The webview never sends a URL. The button sends `agentId`, not `sessionId`.
- Button copy, exact: label `Monitor ↗`, title `Monitor in browser`, `data-act="open-monitor"`.
- The working tree holds unrelated changes (`extensions/herd/src/context/*`, `packages/claude-cli/*`, `packages/context-model/*`). Do not edit or stage them.
- Commit only when the owner asks. The commit steps below give the message to use then.
- No `any`, no `unknown`, no untyped casts.

## Review Focus

1. A narrow sidebar with Allow, Deny, Monitor and Open chat in one strip row: the buttons must stay inside the strip and the question text may shrink to nothing. happy-dom has no layout, so check this by eye (Task 1, Step 5).
2. An agent whose `id` differs from its `sessionId`: Monitor must send the agent id. Pinned by the Task 1 test (`agent('a1', { sessionId: 's1' })`).
3. A missing CSS rule would draw the hand inline, next to `?`, at 11 px. Pinned by the Task 2 style assertion.
4. The hand over the progress ring: `needs-you` draws no ring today (`icon()` draws it for running, near and quiet only), and an ask sets `question`, so a waiting row is `needs-you`. The mark still gets a shadow in the row background in case that rule changes.
5. Two quick clicks on Monitor open the page twice. The Open ▾ menu item behaves the same. Left as it is.

---

### Task 1: Monitor button in the needs-you strip

**Files:**
- Modify: `packages/webview-agent-view/src/app.ts` (`stripRow`, about line 469)
- Modify: `extensions/herd/CHANGELOG.md` (`## Unreleased`)
- Test: `packages/webview-agent-view/src/app.test.ts` (`describe('needs-you strip')`)

**Interfaces:**
- Consumes: `ViewMessage` member `{ type: 'open-monitor'; agentId: string; where?: 'integrated' }` from `messages.ts`.
- Produces: nothing for Task 2.

- [ ] **Step 1: Write the failing test**, inside `describe('needs-you strip')`:

```ts
  test('Monitor opens the session monitor in the external browser; Open chat stays', async () => {
    await show(stateMsg(herd([agent('a1', { sessionId: 's1', question: 'Which font?', waitingSince: NOW - 35_000 })])));
    expect(text('.strip [data-act=open-monitor]')).toBe('Monitor ↗');
    expect(q('.strip [data-act=open-monitor]')?.getAttribute('title')).toBe('Monitor in browser');
    click('.strip [data-act=open-monitor]');
    expect(sent.filter((m) => m.type === 'open-monitor')).toStrictEqual([{ type: 'open-monitor', agentId: 'a1' }]);
    expect(qa('.strip [data-act=open-chat]')).toHaveLength(1);
  });
```

- [ ] **Step 2: Run it and see it fail**

Run: `pnpm vitest run packages/webview-agent-view/src/app.test.ts -t "Monitor opens the session monitor"`
Expected: FAIL, the label is `''` (no such button).

- [ ] **Step 3: Add the button in `stripRow`**, directly before the `open-chat` button, class `btn`, with the copy from Global Constraints. It posts `{ type: 'open-monitor', agentId: r.agent.id }`.

- [ ] **Step 4: Run the file's tests**

Run: `pnpm vitest run packages/webview-agent-view/src/app.test.ts`
Expected: PASS, every test.

- [ ] **Step 5: Add the changelog line** under `## Unreleased` in `extensions/herd/CHANGELOG.md`:

`- Sidebar: each row of the needs-you strip has a Monitor ↗ button before Open chat. It opens the session monitor in your browser.`

- [ ] **Step 6: Commit (on the owner's request)**

```bash
git add packages/webview-agent-view/src/app.ts packages/webview-agent-view/src/app.test.ts extensions/herd/CHANGELOG.md
git commit -m "feat(herd-view): Monitor button in the needs-you strip"
```

### Task 2: The hand on a waiting session row

**Files:**
- Modify: `packages/webview-agent-view/src/app.ts` (`icon`, about line 480; the `@herd/model` import on line 1)
- Modify: `packages/webview-agent-view/src/styles.ts` (after the `.ico .g` rule, about line 80)
- Modify: `packages/model/src/design-tokens.ts` (comments on `GLYPH` and `WAIT_LABEL`, about lines 175 to 179)
- Modify: `extensions/herd/CHANGELOG.md` (`## Unreleased`)
- Test: `packages/webview-agent-view/src/app.test.ts` (`describe('needs-you strip')`; add `GLYPH` to its `@herd/model` import)

**Interfaces:**
- Consumes: `sessionWaits(agent: Pick<Agent, 'question' | 'ask'>): boolean` (already imported in `app.ts`), `GLYPH.waitMark` and `WAIT_LABEL` from `@herd/model`.
- Produces: nothing.

- [ ] **Step 1: Write the failing test**, inside `describe('needs-you strip')`:

```ts
  test('a waiting session row carries the hand on its state icon; a row that does not wait has none', async () => {
    await show(stateMsg(herd([waiting, agent('r')])));
    expect(text('.rib[data-id="w"] .ico .wm')).toBe(GLYPH.waitMark);
    expect(text('.rib[data-id="w"] .ico .g')).toBe(AGENT_STATE_GLYPH['needs-you']);
    expect(q('.rib[data-id="w"] .ico')?.getAttribute('title')).toContain('· waiting for you');
    expect(qa('.rib[data-id="r"] .ico .wm')).toHaveLength(0);
    expect(q('.rib[data-id="r"] .ico')?.getAttribute('title')).not.toContain('waiting for you');
    expect(qa('.strip .ico .wm')).toHaveLength(1);
    expect(STYLES).toContain('.ico > .wm');
  });
```

- [ ] **Step 2: Run it and see it fail**

Run: `pnpm vitest run packages/webview-agent-view/src/app.test.ts -t "carries the hand"`
Expected: FAIL, the mark text is `''`.

- [ ] **Step 3: Draw the mark in `icon(r)`.** When `sessionWaits(r.agent)`: add `<i class="wm">${GLYPH.waitMark}</i>` after the `.g` span, and make the title `${stateTitle(r.state)} · ${WAIT_LABEL.toLowerCase()}`. Otherwise the output is as today.

- [ ] **Step 4: Add the style rule** in `styles.ts`, after `.ico .g`:

```css
.ico > .wm { position:absolute; right:-4px; top:-4px; font-style:normal; font-size:8px; line-height:1; filter:drop-shadow(0 0 1px var(--rib)) drop-shadow(0 0 1px var(--rib)); }
```

Check that `--rib` is defined for the sidebar (it is used by `.hcard .ic > .wm` in `card.ts`). If it is not set outside `.hcard`, use the variable the strip and ribbon backgrounds use.

- [ ] **Step 5: Update the token comments** in `design-tokens.ts`: `GLYPH.waitMark` sits over each task that waits for you and, in the sidebar, on the state icon of a session row that waits for you. `WAIT_LABEL` is also the end of that row icon's tooltip (lower case).

- [ ] **Step 6: Run the tests of both packages**

Run: `pnpm vitest run packages/webview-agent-view packages/model`
Expected: PASS, every test. If a test counts `.wm` without a `.trow` scope, read it before changing anything: the plan expects none.

- [ ] **Step 7: Add the changelog line** under `## Unreleased`:

`- Sidebar: a session that waits for you has a small ✋ on the corner of its row's state icon, and on its icon in the needs-you strip.`

- [ ] **Step 8: Commit (on the owner's request)**

```bash
git add packages/webview-agent-view/src/app.ts packages/webview-agent-view/src/app.test.ts packages/webview-agent-view/src/styles.ts packages/model/src/design-tokens.ts extensions/herd/CHANGELOG.md
git commit -m "feat(herd-view): the waiting hand on a waiting session row"
```

### Task 3: Broad check

- [ ] **Step 1:** Run `pnpm lint && pnpm typecheck` from the repo root. Expected: no errors in the touched files.
- [ ] **Step 2:** Run `pnpm gen:tokens`, then `git status --short`. Expected: no generated file changes (only comments changed in `design-tokens.ts`). If one does, read the diff before keeping it.
- [ ] **Step 3:** Run `pnpm check`. Expected: PASS. Failures in the unrelated dirty files (`context`, `claude-cli`, `context-model`) are reported, not fixed here.
