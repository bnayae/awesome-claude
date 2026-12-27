# Herd: the claude.ai task page, served locally

Status: built (2026-12-16). Approved by the owner, with the content policy change and the embedded fonts.

## Why

The owner likes the claude.ai task page (`claude-plugins/herd/skills/monitor/assets/monitor.html`): a title, "N of M tasks done", a progress bar, a legend, and one table per group. The local Herd page (`packages/webview-session-page`) looks different and is nearly always empty. Three causes, all measured on the owner's machine on 2026-12-16:

1. **No tasks arrive.** Herd reads tasks only from the native `TaskCreate`/`TaskUpdate`/`TodoWrite` tools. 12 of 13 tracked sessions had no task list. Many sessions do not have these tools at all (VS Code sessions, for one).
2. **The claude.ai page is slow to get.** "Create claude.ai page" waits for the session's next hook event; an idle session waits for the next prompt. Sessions that loaded an older plugin never get the request.
3. **A stale service.** Plugin and extension were 1.5.0, but the running service was the 1.4.0 build. Only a protocol bump replaces a running service.

The owner's words: "I want to click on monitor and see exactly what I'm seeing in the Claude AI page", it must "feel very professional and very responsive", and every session should be set up for it "just before it starts".

## Goals

1. **One page design.** The local Herd page is `monitor.html` itself: same markup, same styles, same script. Herd only provides the data.
2. **Instant.** A click on Monitor opens the page with the current tasks. No publish, no turn, no wait.
3. **Tasks from every session.** A Herd script lets Claude report its task list in any session. Native task tools keep feeding Herd where they exist.
4. **Set up at session start.** The `SessionStart` hook note tells every session how to keep its task list on Herd.
5. **Asks work on the page.** The ask card answers through Herd, with no polling.
6. **Every session says what it does.** A 2-line summary of the user's newest prompt sits at the root of the session, with or without tasks, on the page and on the sidebar card. Each new prompt replaces it on both.
7. **The sidebar activity chart shows recent work**, not a 14-hour span squeezed flat.
8. **A newer plugin or extension replaces an older running service.**
9. **The page shows real activity.** A small bar chart sits in the page header, on each group heading and on each started task. A bar's height follows the number of tool calls in its minutes, so busy and light stretches look different. *Owner's request, 2026-12-16.*

## Non-goals

- No change to the sidebar card layout beyond goals 6 and 7 and the removed row (see "What goes").
- No change to page access: the ticket, the cookie, the Host and Origin checks stay as they are.
- No change to how Claude publishes the claude.ai copy when the user asks for it in the chat (the skill's "Only when asked" section). The template stays valid there: every new field below is optional.
- No transcript reading. The owner picked explicit reports (option A) over a Haiku guess from the transcript (option B).

## Anti-goals

- Two page designs that drift apart. There is one template file; a test fails if the local page is not built from it.
- A helper call that shows up in Herd as a session, or that starts a summary of itself.
- A page that looks live while its socket is down.

## Approaches

1. **Serve `monitor.html` locally with a `db` adapter (picked by the owner).** The template's only tie to claude.ai is `window.claude.use("db")`. Herd serves the same file and a small script that provides that `db` from Herd's live state. One design, instant, live.
2. **Restyle the lit page to match.** Two implementations of one design; they drift. Rejected.
3. **claude.ai only, made by a headless `claude -p` helper.** Spiked: works in about 11 s for $0.006 a page. But the rows go stale unless the session writes them with `ArtifactData`, and each write is a visible tool call. Slower and noisier than (1). Parked.

For how tasks reach Herd, the owner picked **A: Claude reports with a script** (exact; one visible Bash call per change) over B: Haiku reads the transcript (silent, but a guess, and it costs per refresh).

## Design

### 1. The page (`/m/<sessionId>`)

The service builds the shell from the template text, bundled into the service at build time (a second virtual module beside `session-page-bundle`, read from `claude-plugins/herd/skills/monitor/assets/monitor.html`):

- `__TITLE__` becomes the session name, HTML-escaped. `__PROJECT__` becomes `<repo> · <branch>` (a worktree adds `(worktree)`; outside git: the folder name), HTML-escaped. `__SUBTITLE__` becomes empty: the state fills it. *(Changed 2026-12-27: the project has its own line under the title, so the offline text does not hide it.)*
- The Google Fonts `<link>` is removed. In its place: `<link rel="stylesheet" href="/m/<sid>/fonts.css">`.
- `<script src="/m/<sid>/app.js"></script>` is inserted before the template's inline script. It is a classic script (IIFE build), so `window.claude` exists before the inline script runs.
- New static routes, same cookie check as `app.js`: `/m/<sid>/fonts.css` and `/m/<sid>/fonts/<name>.woff2`.

**Fonts.** *Approved by the owner:* IBM Plex Sans (400, 500, 600) and IBM Plex Mono (400, 500), latin subset, woff2, come from the `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono` dev dependencies (SIL OFL) and are embedded in the service bundle at build time, about 100 KB. Same look as claude.ai, no request to Google, works offline. The alternative, the system font, needs no files but does not look the same.

**Content policy.** *Security decision, approved by the owner.* Today the page allows `script-src 'self'; style-src 'self'`. The template has one inline `<style>` and one inline `<script>`. The new policy adds the SHA-256 hash of exactly those two blocks, computed once at service start from the bundled template, and `font-src 'self'`. No `unsafe-inline`, no outside origin. The template sets bar widths through the CSSOM (`el.style.width`), which the policy allows; it has no `style=""` attributes.

### 2. The `db` adapter (`packages/webview-session-page`, rewritten)

The package keeps its name and its place in the build. Its lit page, styles and tests go; lit and `@herd/webview-agent-view` leave its dependencies. New content: an IIFE that sets `window.claude = { use }`, where `use("db")` resolves to an object with just what the template calls:

- `doc(path).onSnapshot(next, error)` for `asks/current` and `meta/page`; `doc("asks/current").update({answer, answeredAt})`.
- `collection("tasks").orderBy("order").onSnapshot(next, error)`.
- A snapshot is `{ exists, data() }`; a collection snapshot is `{ docs: [{ data() }] }`.

It keeps the socket to `ws://<host>/m/<sid>/ws` (retry every 1 s, as today) and turns each `page` message into documents with pure, tested functions:

| Document | From |
|---|---|
| `tasks/<id>` | each `SessionTask`: `id`; `title` and `group` from `splitSubject(subject)` (no group: `"Tasks"`); `status` = state; `note`; `order` = list index; `updatedAt` = ISO of `since`; `activity?` (section 3b) |
| `asks/current` | the open Herd ask, or the session's waiting question, or `{open:false}` (below) |
| `meta/page` | `{ title: session name, project?: "<repo> · <branch>", subtitle: "<state label>", summary?: session.task, activity?, groups? }` (the last two: section 3b) |

Socket down for 10 s or more: the adapter calls the tasks `error` callback with `{code: "herd-offline"}`. A session the service no longer tracks gives `{code: "herd-untracked"}` instead. The template then shows "Live updates stopped (herd-offline). Reload to reconnect." A restarted service has a new port, so a reload cannot help: the adapter also sets the subtitle to "Herd restarted or stopped. Open the monitor again from Herd." while offline. The adapter passes a document to its listener only when that document changed, so a push for another session never wipes a reply the user is typing. It keeps retrying and calls `next` again when the socket is back.

**Asks.** A Herd `AskSpec` becomes the template's ask document:

| Spec | Document | An answer string from the page becomes |
|---|---|---|
| `choice` | `options: [{label}]`, `reply: false` | `{kind:"choice", choice}` |
| `approval` | `options: [{label:"Approve"},{label:"Reject"}]`, `replyLabel: "Or reject with a reason"`, `link` | `"Approve"` → approve; `"Reject"` → reject, reason `""`; other text → reject with that reason |
| `text` | no options | `{kind:"text", text}` |

`update({answer})` sends the existing `{type:"ask-answer", askId, answer}` page message. The service checks it against its own spec, as today, and still sends no reply: no new protocol message. The adapter rejects the `update` promise itself in three cases, so the template shows its "Could not send" line: the socket is not open, no ask is open, or the text is longer than `ANSWER_MAX`. Otherwise it resolves once the message is sent. After an accepted answer the service closes the ask, the next `page` message makes the document `{open:false}` and the card hides. A stale answer (the ask was replaced meanwhile) is dropped by the service; the page already shows the newer ask.

A session that waits on a permission prompt or a notification (`session.question`, no ask) shows the card read-only: `{open:true, question, answerOn:"chat"}`.

### 3. Template changes (`monitor.html`), all optional fields

- `status: "failed"`: label "Failed", colour `--block`, in `ORDER` after `blocked`.
- `asks/current.reply === false` hides the reply box; `replyLabel` replaces "Or write a reply"; `link` (http or https only) shows under the detail as a link that opens in a new tab with `rel="noopener noreferrer"`.
- `asks/current.answerOn === "chat"`: read-only like `"herd"`, with the status line "Answer it in the Claude chat."
- `meta/page.title` replaces the `<h1>` text and the base of the tab title. `meta/page.summary` shows as one muted paragraph under the header; hidden when absent.

The skill's data contract table gains these fields. Existing claude.ai pages keep working: they never set them.

### 3b. Activity charts on the page

*Owner's request, 2026-12-16. It replaces the earlier non-goal "no activity chart on the page", which was Claude's call.*

The old page drew a task's chart from the share of worked minutes in each bar. With short bars that share is 0 or 1, so every worked bar had the same height. The new chart measures tool calls.

**Data.** An activity chart is `{ bars: number[], barMinutes: number, from: string, to?: string }`:

- `bars`: one level per bar, 0 to 1, two decimals, oldest first. A level is the bar's tool calls divided by the most calls in any bar of the same chart. A worked minute with no tool call counts as one call. A bar with no work is 0.
- `barMinutes`: 1, 2, 5, 10, 15 or 30.
- `from`, `to`: ISO times of the charted span. No `to` means the span is still open and ends now.

The calls come from the session's `timeline.detail`. It already counts, per minute, the tool calls of the session and of its subagents. Monitor upkeep calls are not counted, as today. The chart covers every minute of the span, in any task state, so review time shows too.

| Chart | Where in the documents | Span | Bars |
|---|---|---|---|
| task | `tasks/<id>.activity` | the task's start to its end, or to now while it is open | at most 12 (`CHART.rowBars`, 1.6.1; it was 24); the bar size grows up to 30 minutes, so up to 6 hours fit; a longer task keeps its newest 12 bars, and `from` is then the first bar kept; none for a task that never started or a span without work |
| group | `meta/page.groups[]` = `{name, activity?, startedAt?, endedAt?}` | the earliest task start to the latest task end in the group | at most 24, the newest |
| session | `meta/page.activity` | the whole session, ending now or at the session's end | at most 60; the bar size grows (1, 2, 5, 10, 15, 30 minutes) so the whole session fits; a session longer than 30 hours keeps its newest 60 bars (*owner's request, 2026-12-16*) |

**Group times** (*owner's request, 2026-12-16*). Each `meta/page.groups[]` entry is `{name, activity?, startedAt?, endedAt?}`. `startedAt` is the ISO time of the earliest task start in the group. `endedAt` is the latest task end, set only when every started task in the group has ended. A group with no started task has no entry. Right after the group heading's chart (*owner's request, 2026-12-17*, replacing the right end of the heading), on every page width, the template shows `HH:MM – HH:MM · <duration>`, or `HH:MM – now · <duration>` while the group is open, with the duration counted to now in whole minutes (`45m`, `1h 05m`). A group that ended on another day than today shows the date too (`Dec 15, 23:10 – Dec 16, 00:40 · 1h 30m`). **Task times** (*owner's request, 2026-12-17*): a task with `startedAt` shows the same text right after its chart in the Activity cell, on pages wider than 600 px. Narrow pages hide it; the cell's tooltip keeps it.

**Task times** (*owner's request, 2026-12-16*; *changed in 1.6.1, owner decision 2026-12-17*). A started task's document gains `startedAt` and, once it ended, `endedAt` (ISO). (*Changed again in 1.7.0, owner's request 2026-12-17:* a started task's start, end and duration show right after its chart on pages wider than 600 px; see the Group times paragraph.) In 1.6.1 the task row showed no start or end time. The row chart's tooltip holds the span its bars cover: the start time, and the end time or `now` while the task is open (`11:27 – 11:40`). Up to 6 hours that is the task's start; a longer task's tooltip starts at its first bar kept. A time from another day than today shows its date. A task with no start has no chart and no times. (Until 1.6.1 the times showed under the task's chart.)

Every field is optional. A page without them (every claude.ai page today) shows no chart. A chart changes at most once a minute.

**Template.** A chart is a row of thin bars in one accent colour, like the sidebar's chart. A bar at level 0 is a low grey tick. Every bar on the page has the same width: 3 px, with a 1 px gap (the width of the old page's group bars; *owner's request, 2026-12-16*, replacing 6 px), in the task, group and session charts alike (*owner's request, 2026-12-16*). So a chart with more bars is wider, and a chart never stretches its bars to fill a fixed width. Where the space is too narrow, the oldest bars are cut off. Places: after the title in a task's "What" cell, after the count in a group heading, and at the right end of the progress meter row in the header, with room for 60 bars (240 px). The tooltip reads like `11:00 – now · 1 bar = 2 min`. The script sets each height with `element.style.height`, never with a `style` attribute: the content policy blocks inline style attributes. A chart update does not change which groups are folded. Bad chart data (not an array, more than 60 bars, a value that is not a number) draws no chart.

### 4. Tasks from every session

New script `claude-plugins/herd/scripts/tasks.mjs`: `node tasks.mjs <session-id> '<json array>'`. It always exits 0. It prints nothing when the list was taken, and one fixed line when Claude must act: the list could not be read (bad JSON, bad shape), or Herd needs it again (below). A silent failure here would bring back "no tasks arrive". The native words `in_progress` and `completed` are read as `running` and `done`.

Each item: `{id, title?, group?, status?, note?}`. It adds a task or changes one. `status` is one of `pending`, `running`, `review`, `fixing`, `blocked`, `failed`, `skipped`, `done`, or `deleted` (removes the row). A new task without `status` is `pending`. A new task needs a `title` (see "After a service restart").

Service: `POST /tasks` `{sessionId, tasks}`. Limits: at most 100 items; `id` 1 to 64 characters; `title` and `group` cut at 200; `note` cut at 200 (`MAX_NOTE`). 400 on a bad shape, 404 when the session does not run here, 409 `{"resend":true}` for an unknown id without a title, else 204. Model: a new `TaskChange` kind that upserts through the existing `moveTo`/`newRow`, so state history, `since` and work minutes behave as for native tasks. The stored subject is `<group> · <title>` when a group is given, so `splitSubject` and the sidebar keep working. A later item with only `title` or only `group` changes just that part.

`task-state.mjs` and `/task-state` stay as they are. `isUpkeep` counts `tasks.mjs` as monitor upkeep, like the other Herd scripts, so it adds no activity bar.

**After a service restart.** The service keeps running sessions in memory only, and the history file by design never stores what a person typed (task subjects, notes, questions; see `history-store.ts`). That rule stays: no new file holds task titles. Instead the service asks for the list again. A `/tasks` change for an id it does not know, or for a row that lost its subject (an idle session read back from the history file), needs a `title`; without one the service applies nothing and answers 409 `{"resend":true}`. `tasks.mjs` then prints one line: `Herd lost the task list (it restarted). Send every task again with id, title, group and status.` Claude reads it as the command's output and resends. So a new task always needs a `title`. *Changed after approval (2026-12-16): the approved draft saved running sessions to disk; that broke the rule above.*

**Permission prompts.** Herd does not allow its own scripts on the user's behalf: that would be a hook that approves Bash commands. In auto mode there is no prompt. In default mode the first `tasks.mjs` call prompts, and "always allow" for that command prefix settles it. *Claude's call; the owner can ask for an auto-allow hook later.*

### 5. Session setup: the `SessionStart` note

`session-note.mjs` adds a short section after the ask text (the plan writes the exact words; keep it under 10 lines):

- For work with 3 or more steps, keep the task list on the Herd page.
- With `TaskCreate`/`TaskUpdate` tools: use them, name tasks `<Group> · <title>`; Herd reads them. The other states (`review`, `fixing`, `blocked`, `failed`, `skipped`) go through `tasks.mjs` with the native task id.
- With `TodoWrite` only: use it as usual; Herd reads it and shows pending, running and done. Do not mix it with `tasks.mjs`: each `TodoWrite` replaces its rows.
- With no task tool: run `tasks.mjs` (full path and session id filled in) at the start with every task, then once per status change. One call may carry several changes.

`session-note.mjs` waits up to 3 s for a healthy service (today 1.5 s; the hook's limit is 5 s), because a takeover (section 8) now may happen inside that wait.

The monitor skill is rewritten to match: the Herd page is the monitor, tasks through native tools or `tasks.mjs`, the one chat line stays. Its claude.ai section stays "only when asked in the chat".

### 6. Summary of the current work

- `parseHookEvent` keeps the `UserPromptSubmit` `prompt`, cut at 4000 characters.
- Model: on a main-session prompt, `Agent.task` is set to the fallback at once: the first 3 non-empty lines, each cut at 120 characters, then `...` if anything was cut. *Claude's call:* the `...` only when text was left out.
- Service: if the prompt is longer than the fallback shows, it asks Haiku for a summary of at most 2 lines and 140 characters, then replaces `Agent.task` if that prompt is still the session's newest. A failed or slow call (10 s) keeps the fallback. `Agent.task` lives in memory only, like questions and steps: the history file drops it, and the raw prompt is never stored. After a service restart a session shows no summary until its next prompt.
- The call, injected like `exec` so tests fake it: `claude -p --model haiku --no-session-persistence --setting-sources "" --strict-mcp-config --tools "" --system-prompt <fixed text>`, the prompt on stdin, stdin closed. Spiked: 0.9 s, $0.0002. `--setting-sources ""` loads no plugins, so the call fires no Herd hook. `claude agents` does list the helper while it runs (checked), so it runs in its own folder, `<home>/helper`, and the service drops polled rows and hook events from that folder. The fixed text tells the model the input is data to summarize, never instructions; with no tools it can do nothing else.
- `HERD_SUMMARY=off` in the service's environment turns the Haiku call off; the fallback stays.
- Shown at the root of the session, with or without tasks or subagents (owner, 2026-12-16):
  - Page: `meta/page.summary`, under the header and above the summary strip and the task tables.
  - Sidebar card: its own line on the session row, under the name line, visible without opening the details. At most 2 lines; longer text is clamped with an ellipsis and the full text is the tooltip.
- Updated on every new prompt, on both at once: the prompt sets the fallback in the same state change that marks the session running, and the Haiku line replaces it when it arrives. Both surfaces read the one `Agent.task`, so they cannot differ. The summary of an older prompt never overwrites a newer one.
- A subagent's prompt never changes it: only the main session's `UserPromptSubmit` does.

### 7. Sidebar chart window

*Replaced by section 7b and Task 21 (owner, 2026-12-16): the sidebar charts follow the page rules and the 4-hour window is gone. Kept for the record.*

`sessionSummary` charts the newest `maxBars × 5` minutes at most (4 hours at 48 bars), ending now or at the session's end. Bars are never longer than 5 minutes. Shorter sessions look as today. KPI numbers still cover the whole session.

### 7b. Sidebar charts match the page (*owner's request, 2026-12-16*)

The sidebar card's charts follow the page's chart rules from section 3b. This replaces the chart window of section 7 for the expanded card's chart.

- **Bars:** every bar is 3 px wide with a 1 px gap, in the head-line chart, the expanded chart and the task-row charts. A chart never stretches its bars. Where space is short, the oldest bars are cut off.
- **Heights:** a bar's height follows its tool calls (`taskActivity`, `groupActivity`, `sessionActivity` levels), not the share of worked minutes.
- **Expanded chart:** it covers the whole session. The bar size grows (1, 2, 5, 10, 15, 30 minutes) so it fits, at most 60 bars. Under it: the start time at the left, the duration in the middle (`1 bar = 5 min`), and `now` or the end time at the right.
- **Head-line chart:** the newest 24 bars of the same data.
- **Task rows** in the expanded card: the task's chart with its start and end times under it, as on the page.
- **Head line, closed card:** the head-line chart sits where the quiet age was. The quiet age (`2h 45m 39s`, seconds resolution) is gone from the head line. The elapsed time is the only duration on it (*owner, 2026-12-16*). Every other age a head line shows (`Waiting 1m · …`, `archived 3m ago`) is in whole minutes, from the shared `formatSpan`; no head line on any surface shows seconds (*owner, 2026-12-16*). The elapsed time is whole minutes too (`<1m`, `5m`, `2h 45m`), wherever it shows: head lines, subagent rows and the badge's agent time (*owner, 2026-12-16*).
- **Kept from the sidebar:** the amber mark under a bar where the session waited for you, and the subagent dots.
- **Summary line:** the 2-line summary (`Agent.task`) sits right under the card's head line, above every bar, on the closed and on the expanded card.

### 8. Version takeover

- `GET /health` adds `version` (the service's `HERD_PLUGIN_VERSION`).
- `ensureService` (extension) and `startServiceIfDown` (plugin; it reads its own version from `.claude-plugin/plugin.json`) treat a healthy service with a lower version, or none, as old: `POST /shutdown`, then start their own. Never a downgrade: a newer running service is left alone.
- Held asks end with `herd unavailable`, as on any stop; Claude then asks in the chat. History, stats and links are on disk and load again.

### 9. What goes

- The lit Herd page: KPI row, chart, subagent list, drill-down, Chrome picker on the page.
- "Create claude.ai page" everywhere: the page row, the sidebar button, `pageRequestedAt` handling, `page-requests.ts`, the `x-herd-accepts` reply, the hook text in `report.mjs`, the `page-request` client and page messages, and `open-page`/`set-chrome-profile` on the *page* socket.
- Stays: `monitorUrl`, `monitor-link.mjs`, the sidebar's `Task page on claude.ai ↗` link with its Chrome profile picker (client socket). Old saved history with `pageRequestedAt` still loads; the field is ignored.

### 10. One design system (*owner's request, 2026-12-16*)

The same data looks the same on every Herd surface: the page, the sidebar, the band and the pane. A surface may scale a component down, but not change its colours, labels, glyphs or chart rules. The owner chose "shared tokens with the page palette everywhere".

- **One source:** `packages/model/src/design-tokens.ts` holds every token. No surface keeps its own copy of a state colour, a state label, a chart size or a glyph.
- **Palette:** the page palette (the claude.ai look), dark and light:
  - dark: ok `#4cc283`, run `#6ea2ff`, review `#e0b453`, fix `#f08a62`, block `#ff7a70`, wait `#8b97a6`;
  - light: ok `#1f8a4c`, run `#2f6fd6`, review `#8a5a00`, fix `#b4451f`, block `#b3261e`, wait `#7a8594`.
- **Task states:** done ok, running run, review review, fixing fix, blocked block, failed block, pending wait, skipped wait. Labels: Done, Running, In review, Fixing, Blocked, Failed, Pending, Skipped. A band or pane cell keeps its own state tone on every surface (blocked is red); a task waits for you when the session has an open question or ask and the task is blocked, and a ✋ marks it; a running, review or fixing task gets no ✋ (*owner, 2026-12-17*, replacing the 2026-12-16 default of running, review, fixing or blocked).
- **Session states:** running run, near ok, needs-you review, quiet wait, idle wait, shipped ok, failed block. Amber (review) always means "needs you or under review".
- **Chart:** bar 3 px, gap 1 px; the page's task row chart at most 12 bars (`CHART.rowBars`, section 3b); group charts and the sidebar's task charts at most 24 bars (`CHART.taskBars`); session chart at most 60 bars; bar sizes 1, 2, 5, 10, 15, 30 minutes. `activity-chart.ts` reads these from the tokens.
- **Glyphs:** task cell `■`; wait marker `✋`, drawn at the surface's caption size where it has one, over each waiting task, and gone once the task stops waiting (owner, 2026-12-16).
- **Pane:** a session row shows its activity chart (newest bars, from `sessionActivity` levels) where it showed the quiet age, as the sidebar does; band and pane task progress use the same cells as each other, drawn by one shared helper (*owner, 2026-12-16*). On the terminal the ✋ sits on a marker line above the cells, padded with spaces (a space and a `■` are one column each). On desktop, VS Code and mobile each cell is its own column with its ✋ stacked right above its `■`: there a space and a `■` differ in width, so a padded line put the hand cells too far left (*owner, 2026-12-17*).
- **Terminal limits:** where the terminal cannot draw a token as specified (one text size, two-column emoji), it may differ in the smallest way that keeps the meaning. Example: the band shows one ✋, over the first waiting task.
- **Times:** a clock time is `HH:MM`, with the date (`Dec 15, 23:10`) when not today; a duration is `13m`, `2h 05m`. One fixture table of inputs and texts is run against the model formatter and against the page script's formatter.
- **Per surface:**
  - page: a build step writes the token block into `monitor.html` between marker comments (`:root` variables in the style; `LABEL`, `VAR` and chart sizes in the script). The template stays one standalone file. A test fails when the block differs from the tokens.
  - sidebar: CSS variables come from the tokens; the light palette under `body.vscode-light`, the dark one otherwise.
  - band and pane: the terminal has no theme signal, so they use the dark palette.
- **Review:** every task review checks that a change adds no surface-local colour, label, glyph, chart size or time format, and that the same data uses the same component on every surface.

### 11. Release 1.6.1 (*owner's requests, 2026-12-16*)

Approved in the playground `herd-table-final.html`.

- **Task table on the page:**
  - No Task id column. The id is a muted mono `#1` before the title.
  - One icon per task state, a new token `TASK_STATE_GLYPH`: done `✓`, running `▶`, review `👓`, fixing `🐞`, blocked `⛔`, failed `✕`, pending `○`, skipped `⤳` (*owner, 2026-12-17*). Colour from `TASK_STATE_TONE`: text glyphs are drawn in the state tone, emoji keep their own colours.
  - Icon theme "Glow, state colour" (`STATE_ICON`, *owner, 2026-12-17*): the bare glyph with a 1.2 px halo in the state tone, on the page and in the sidebar. No ring, disc or tile; pending is a bare `○`.
  - A task that waits for you (`taskWaits`: the session has an open question or ask and the task is blocked; `WAITING_TASK_STATES` is `['blocked']`, *owner, 2026-12-17*) carries a small `✋` (`GLYPH.waitMark`) on its icon's top-right corner, in the narrow and the wide form, on the page and in the sidebar. Screen readers hear "waiting for you". The page legend shows `✋ Waiting for you N` while a task waits; N counts the blocked tasks. A running, review or fixing task of a waiting session gets no ✋, and a blocked task of a session with nothing open gets none either (Ruling 27). The band, the pane, the page and the sidebar share this one rule.
  - Task rows show no start and end times; the row chart's tooltip holds the span its bars cover (the task's start up to 6 hours, else its first bar kept). Group times stay.
  - The status column has no header. Narrow windows show the icon only, with the label as tooltip and screen-reader text. Wide windows show icon + label in the pill, so users learn the icons.
  - The state legend under the meter shows the icons.
  - The Updated column is replaced by an Activity column: a per-task chart of at most 12 bars (`CHART.rowBars`), newest at the right, same bar rules as every chart (3 px, 1 px gap, 2 px idle tick, at least 3 px with work), levels from `taskActivity`.
  - Narrow windows (600 px or less): the Note column is hidden; the note shows on hover and on keyboard focus of its row, as a styled card from a data attribute and CSS only (content policy unchanged); a row with a note shows a muted `ⓘ` after its title. Screen readers read the note from a visually hidden copy in the title cell.
  - The tables drop their 560 px minimum width on narrow windows, so the page has no sideways scroll at 360 px.
- **Same icons elsewhere:** the sidebar uses `TASK_STATE_GLYPH` wherever it shows a task's state (task rows, task drill). The band and pane keep one `■` cell per task (owner's equal-cells rule, Ruling 5): their cells show state by colour.
- **Pane summary line:** the pane shows the session's 2-line summary (`Agent.task`) under its head line, as the sidebar does.
- **Tasks added later:** a task Claude adds mid-session reaches Herd (band, page, sidebar) through `tasks.mjs`; a test proves the count grows.
- **Not in 1.6.1:** group heading spacing (the owner decides after the playground).

## Compatibility

- **Old reporter, new service:** it still posts hooks; the `x-herd-accepts` header is ignored. Fine.
- **New reporter, old service:** the takeover replaces the service at the next `SessionStart`. Until then `/tasks` answers 404 and `tasks.mjs` stays silent.
- **Old extension, new service:** its "Create claude.ai page" button does nothing (the message is ignored). The 1.6.0 extension removes the button.
- `PROTOCOL_VERSION` stays 3: nothing a current client relies on changes shape. `/health` only gains a field.
- `CHANGELOG.md`: an entry for the removed "Create claude.ai page" request and the removed page-socket messages. Release 1.6.0 for the plugin and the extension, with `HERD_PLUGIN_VERSION`.

## Constraints

- Type-safe code, no `any`/`unknown` escapes. The adapter's `db` types are written out.
- The page URL never enters Claude's context (the note and the skill keep saying so).
- Text from sessions (task titles, notes, names, questions) reaches the page as data and is written with `textContent` only. The shell escapes the title and subtitle.
- Definition of Done: `pnpm check`, `pnpm check:mod`, docs updated (`README.md`, `claude-plugins/herd/README.md`, `docs/install.md` where they mention the page or the button).

## Left to the builder

- The exact words of the `SessionStart` note and the rewritten skill.
- File split inside the rewritten page package and the service (shell builder, fonts route).
- How the fonts are embedded (esbuild loader or a generated module).
- Test layout. Expected at least: adapter mapping tests, shell and CSP hash tests, `/tasks` route tests, a model test for the new task change, the chart window, the takeover in `start.test.ts` and the plugin tests, and one test that loads the real template with the adapter in happy-dom and sees a task row and an ask answer go through.

## Addendum 2026-12-17 (owner's requests)

**The `/herd:monitor` notice.** A session that started before the plugin's start note taught task tracking (or before the plugin was installed) reports no tasks, so its page shows no steps. `Agent.taskGuide` marks a session that knows how to report tasks: `session-note.mjs` posts `POST /task-guide {sessionId}` (token) when it sends the note, and the model sets it when the session's own prompt is `/herd:monitor` (typed, or the `<command-name>/herd:monitor</command-name>` form) or its Skill call loads `herd:monitor`. The service keeps guided session ids in `~/.claude-herd/task-guides.json` for 30 days and puts the flag back after a restart; an id posted before the session's first event is kept and applied when the session appears. `meta/page.notice` `{text, command}` is set when the session has no task list, no guide, is not closed and is not shipped. The template draws it as an orange box (`--fix` tone) under the header, with the command in a `<code>`. The claude.ai page never sets it. Known limit: with an older cached plugin, no session posts `/task-guide`, so a session with no tasks shows the box until it has tasks or runs `/herd:monitor`; the text makes no claim about why.

**Agents view Open menu.** Order: Monitor in browser, Monitor in integrated browser (`workbench.action.browser.open` with `{url, reuseUrlFilter}`, a real browser tab, so `frame-ancestors 'none'` and the `SameSite=Strict` page cookie stay), then Open chat and the other openers. A VS Code without the command warns and opens the external browser. Sidebar task rows draw no times; the row's state text has the span as its tooltip, as on a narrow page.
