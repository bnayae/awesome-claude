# Sidebar: monitor button in the needs-you strip, hand on the waiting session row

Date: 2026-12-21. Size: a small change. Approved by the owner on the Herd page, 2026-12-21.

## Intent

A session that waits for the owner shows in the strip at the top of the sidebar. The strip offers only
**Open chat**. The owner answers from the session monitor page, so the strip must open that page in the
external browser, as the row's Open ▾ menu already does.

The hand `✋` (`GLYPH.waitMark`) marks "waiting for you" on task icons everywhere. The session row in the
sidebar does not carry it. The owner wants the same sign on the session row.

## Goals

1. Each strip row has a compact **Monitor ↗** button before **Open chat**. It opens the session monitor in
   the external browser.
2. A session row that waits for the owner shows `✋` on the top-right corner of its state icon.

## Non-goals

- No change to `AGENT_STATE_GLYPH['needs-you']` (`?`). The page, the band and the pane share this token.
- No change to the **Open chat** button under a waiting row (`answerButtons`).
- No change to the host. `open-monitor` is already parsed and handled.
- No new rule for when a task waits (`taskWaits`, Ruling 27 stays as it is).

## Anti-goals

- The webview must not send a URL. It sends the agent id, and the host finds and checks the page URL.
- The strip must not lose the question text on a narrow sidebar more than one short button costs.

## Approaches

| Approach | Trade-off | Picked |
| --- | --- | --- |
| Add a button to the strip that posts the existing `open-monitor` message; overlay `GLYPH.waitMark` in the sidebar's `icon()` | Webview only. Reuses the host's URL check. One new CSS rule. | Yes |
| Replace **Open chat** in the strip with **Monitor** | Saves width, but removes a way the owner uses today. Not asked for. | No |
| Change the `needs-you` glyph token from `?` to `✋` | One line, but it changes the page, the band and the pane too. Outside the request. | No |

## Design

All in `packages/webview-agent-view`.

- `app.ts`, `stripRow`: a button with `data-act="open-monitor"`, label `Monitor ↗`, title
  `Monitor in browser`. It posts `{ type: 'open-monitor', agentId: r.agent.id }`. Note the id: **Open chat**
  beside it sends `sessionId`.
- `app.ts`, `icon`: when the row's state is `needs-you` (see the review changes below), the icon holds `<i class="wm">` with
  `GLYPH.waitMark`. The tooltip does not change: for a waiting row it already reads
  `Needs you: Claude waits for your answer`, and a test pins that text. `icon` also draws the strip row's icon, so the strip shows
  the hand too.
- `styles.ts`: one rule for `.ico > .wm`, with the look of `.hcard .ic > .wm` (top-right corner, caption
  size, a shadow in the row background so it stays readable over the progress ring).
- `packages/model/src/design-tokens.ts`: the comment on `GLYPH.waitMark` says it marks a waiting task and,
  in the sidebar, a waiting session row. Comment only.
- `extensions/herd/CHANGELOG.md`: one entry.

## Changes after the code review (2026-12-21)

- The hand shows when the row's state is `needs-you`, not when `sessionWaits(agent)` is true. An ended session keeps
  its last `question` in memory, and its idle, shipped or failed row must not carry the hand. The row's `needs you`
  pill still uses the old condition; that is an older defect and is not changed here.
- The strip row wraps. With the new button, the buttons passed the strip's right edge in a sidebar narrower than
  about 290 px (and 375 px with Allow and Deny). The question now keeps 80 px, and the buttons sit in one group
  (`.sb`) that moves to the next line and wraps. At 480 px and wider the row looks as before.
  The owner chose this layout on the Herd page (2026-12-21) over one line with a short question and over an
  icon-only button: below about 370 px the row takes two lines, from 380 px one line.
- `scripts/check-chart-bars.mjs` checks both in Chrome at 300 and 220 px: the strip's four buttons stay inside the
  strip, and the waiting session's row icon has the mark on its top-right corner.

## Tests (written first)

In `packages/webview-agent-view/src/app.test.ts`:

- A click on the strip's `open-monitor` button posts `open-monitor` with the agent id and no `where`.
- The strip still has exactly one `open-chat` button.
- A waiting session row has `.ico .wm`; a session row that does not wait has none.

## Left to the builder

- The exact CSS offsets of the mark on the 18 px `.ico`.
