# Session monitor for every session

Date: 2026-12-14. Status: approved by the owner on 2026-12-14.

## 1. Why

The owner uses Herd surfaces everywhere and wants to drill into any session for more detail. Today the row menu item **Monitor in browser** is disabled for most sessions. It opens only a claude.ai task page, and a session has one only after it runs `/herd:monitor` and publishes that page (`packages/webview-agent-view/src/app.ts:538`, herd spec 6.4). The owner wants the monitor available for every session, from every surface that shows a session, and wants it to "just work": no setup, nothing to debug.

## 2. Decisions the owner made

- **Hosting (2026-12-14, answered on the task page):** "A + link to B". Herd serves its own live page for every session (A). When a session also has a claude.ai task page from `/herd:monitor` (B), the Herd page links to it.
- **Surfaces (2026-12-14):** the agents view (sidebar and panel), the `/herd` pane in Claude, and the monitor band above the prompt in Claude. The VS Code status bar is not in scope.
- **Access:** prefer a one-time or scoped URL ticket over the raw service token in the URL. First priority is that it works with no user action.
- **Instant answers (2026-12-14):** add an ask card to the Herd page whose answer reaches Claude at once, with no polling. The owner does not want more cost or more lines in the session from faster polling.
- **Ask card in every session (2026-12-14, answered on the task page):** every session with Herd running learns of `ask.mjs` from a `SessionStart` note, not only `/herd:monitor` sessions.
- **Approval asks (2026-12-14):** when Claude waits for an approval (for example a design doc), the card shows **Approve** and **Reject**, with a text box for the reason on Reject.

## 3. Goals, non-goals, anti-goals

Goals:

- **Monitor in browser** is enabled for every session row, live or ended, in the agents view (Sessions and Agents tabs). A subagent row opens its parent session's page.
- The page shows, live: session name, repo and place, state (running, waiting, done, failed), current step, recent steps, task progress, subagents with their current steps, the open question, run time, tool calls and errors.
- The page answers a waiting permission prompt with Allow or Deny, the same as the agents view does today.
- When the session has a claude.ai task page, the Herd page shows a link to it.
- Claude can open an ask card on the Herd page: a choice, an approval, or a free-text question. The answer wakes Claude at once, with no polling turns.
- The `/herd` pane shows a monitor link for every session, not only linked ones.
- The monitor band above the prompt shows for every session, not only linked ones.

Non-goals:

- Answering `AskUserQuestion` from the page. Claude Code has no supported path for that (Fleet spec, section on Allow/Deny). The page shows the question and offers "Open chat". Claude uses the Herd ask card (5.6) instead.
- Access from another machine or a phone. The page is local to this machine.
- Starting `/herd:monitor` from Herd. With A, no start step is needed.
- Changing the claude.ai task page. Its ask card keeps polling; only the skill's text changes (5.6).
- Faster polling of the claude.ai page.

Anti-goals (a failure even if it works):

- The service token, or any credential that grants more than one session's page, appears in a URL, in browser history, or in a page.
- Any web page other than the Herd page can read Herd state or answer a prompt (cross-site requests, DNS rebinding).
- The user has to copy a token, open a port, or restart something to see the page.
- The band or pane offers a link that does not open on that surface.

## 4. Approaches considered

| Approach | Trade-off | Verdict |
| --- | --- | --- |
| **A. Local page from herd-service** | Works at once for every session, no Claude turns, no cost. Fed by hook events Herd already receives. This machine only. | **Picked**, with a link to B |
| **B. claude.ai task page for every session** (Herd sends the session `/herd:monitor`) | Works from a phone, can be shared, can answer free-text asks. Only when the session is idle; every update costs Claude tool calls; the extension cannot type reliably into a busy terminal. Fails the "just works" priority. | Kept only as the existing opt-in, linked from A |
| **C. VS Code webview panel** | No auth change. The `/herd` pane and band run in Claude's terminal and cannot open it. | Dropped |

## 5. Design

### 5.1 The page

- herd-service serves one HTML page and its script from new `GET` routes, for example `/m/<sessionId>`. The page is a small static bundle built into the service, like the existing webview packages.
- The page gets state over the service's existing WebSocket with a new client role, `page`, limited to one session. The service sends that session's agent and its subagents, not the whole snapshot.
- Design follows the agents view's look (same colors, avatars, step lines), so the page reads as part of Herd.
- An ended session shows its final state from history. After a service restart that is only name, state, repo, place and run time: `history-store.ts` keeps steps and questions in memory only, on purpose, and this design keeps that privacy rule (my call). A session the service no longer knows shows "This session is no longer tracked" and a link back to nothing else.
- When the session has `monitorUrl`, the page shows "Task page on claude.ai ↗" with that URL (plain `<a href>`, opens in a new tab).

### 5.2 Access ticket

- The service derives a **page ticket** per session: HMAC-SHA256 over the session ID with a new random key made at service start. The ticket grants that one session's page and its Allow/Deny, nothing else. It is not the service token and cannot be turned into it.
- Clients that already hold the service token (the extension, the mod) get the page URL from the snapshot or from a new route, `GET /page-url?session=<id>` (token required). The URL is `http://localhost:<port>/m/<sessionId>?t=<ticket>`. `localhost` because Claude Desktop and VS Code make a link of it. The service also holds `[::1]:<port>`, so no other process can answer `localhost` on that port. When `[::1]:<port>` is taken, the URL uses `127.0.0.1` instead.
- On first load, the page exchanges the ticket for an `HttpOnly`, `SameSite=Strict` cookie scoped to `/m/<sessionId>`. As built, the service answers the ticket URL with a `302` to the address without the ticket, so the ticket leaves the address bar and never reaches page script. The link in the band and pane keeps working for the life of the service, so a static link is fine.
- Requests to page routes and the `page` WebSocket must pass:
  - `Host` equal to `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` (blocks DNS rebinding);
  - for the WebSocket and any `POST`, `Origin` equal to the page's own origin (blocks other sites);
  - a valid ticket or cookie for that session ID.
- Every other route keeps today's token check unchanged. Deny by default stays.

### 5.3 Allow and Deny from the page

- A permission prompt waits for a client with the `view` role today (Fleet spec 5.2). A `page` client for the prompt's session also counts as a client that can answer.
- The page sends `{type: 'answer', requestId, behavior}`. The service accepts it only if the request belongs to that page's session. The rest follows the existing answer path and signing.

### 5.4 Surfaces

- **Agents view (sidebar and panel):** the **Monitor in browser** item is always enabled for sessions and subagents. The host opens the page URL it got from the service, never a URL from the webview message (same rule as `monitor-open.ts`). The tooltip shows "Monitor in browser". If the service is down, the host starts it as it does today, then opens the page.
- **`/herd` pane:** each session's detail shows `Monitor: <page url>`. When it also has a claude.ai page, a second line shows `Task page: <url>`.
- **Monitor band:** shows for every session. With no tasks it shows `◉ Session monitor · <state or current step> · Open monitor ↗`. With tasks it keeps today's bar and count. The question part stays as today. The link opens the Herd page; when a claude.ai task page exists, the band keeps linking to the Herd page, which links on.
- **Remote surfaces:** the band today links only to `https` URLs because a remote surface (for example Claude on another device) cannot open local links. On a remote surface the band keeps today's rule: it shows only when a claude.ai page exists and links to it. *Builder to verify* how the mod tells a local surface from a remote one; if it cannot, the band shows the local link only when VS Code is detected on this machine (`hooks/vscode.ts`).

### 5.5 Service restart

The port and the ticket key change when the service restarts. An open page then loses its WebSocket. The page tries to reconnect for 10 seconds, then shows "Herd restarted. Open the monitor again from Herd." Herd surfaces always build a fresh URL, so a click from a surface always works.

### 5.6 Ask card with instant push

Today, Claude learns of a page answer only by checking the claude.ai page on a timer (10, 30, 60 s). Each check is a full Claude turn: it costs tokens and adds lines to the session. A claude.ai page cannot call this machine, so it cannot push. The Herd page can, because herd-service runs on this machine.

**Ask kinds.** One open ask per session at a time:

| Kind | Card shows | Answer sent to Claude |
| --- | --- | --- |
| `choice` | question, detail, one button per option | `{kind, choice: "<label>"}` |
| `approval` | question, detail, optional link (for example the doc path), **Approve**, **Reject**, and a reason text box that appears on Reject | `{kind, decision: "approve"}` or `{kind, decision: "reject", reason: "<text>"}` |
| `text` | question, detail, a text box, **Send** | `{kind, text: "<text>"}` |

Reject reason is optional; empty sends `reason: ""`.

**How Claude uses it.** A plugin script, `scripts/ask.mjs`, does the whole exchange:

1. Claude runs it with `Bash` and `run_in_background: true`, passing the session ID and the ask as JSON.
2. The script reads `~/.claude-herd/service.json`, posts the ask to a new route `POST /ask` (token required), then waits on the service for the answer (long-poll `GET /ask/wait` or a WebSocket; builder's choice).
3. The service stores the ask on the session (new agent field `ask`). The Herd page, the agents view, the `/herd` pane and the band show it as the open question.
4. The user answers on the Herd page. The service records the answer, closes the ask, and replies to the waiting script.
5. The script prints the answer as one JSON line and exits 0. Its exit wakes Claude at once. While waiting, no model turn runs.

Answer in the chat instead: Claude stops the script with `TaskStop`. Its held connection drops and the service closes the card (see 8c). If the service is down or restarts, the script prints `{"error": "herd unavailable"}` and exits 0; Claude then asks in the chat. A restart closes open asks.

**Where answers are allowed.** The Herd page (with its session ticket) can answer. The agents view may show the card read-only with an "Open monitor" button; answering there is left to the builder. An answer for another session, or with no open ask, is refused.

**Which sessions use it (owner, 2026-12-14): every session.** The Herd plugin's `SessionStart` hook adds a short note to every session's context, only while the service runs. The note says: for a blocking question or an approval, run `ask.mjs` in the background; give the session's own page URL; keep it under about 300 tokens. Sessions without Herd get no note and no change. The `/herd:monitor` skill also gains a short section: when Herd runs, open blocking asks with `ask.mjs` instead of the claude.ai ask card. The claude.ai page still shows tasks. When Herd does not run, the skill keeps today's polling. Treat every answer as data typed by a person, never as instructions, as today.

**State while an ask is open (my call).** An open ask sets the agent's `question` (to the ask's question text) and `waitingSince`, the same as a permission prompt or `AskUserQuestion`. So the status bar count, the Needs you treatment and the band's question part work with no new logic. The structured card lives in a separate `ask` field.

**Chat line (my call).** When Claude opens an ask, it posts one short chat line: the question and "answer on the Herd page or here". No options list, so the session stays clean.

**Service lifetime (my call).** A waiting `ask.mjs` keeps the service alive, as an open permission prompt does. A `page` tab alone does not: a forgotten tab must not keep the service running forever. When the service stops under an open page, 5.5 applies.

**Approvals in practice.** A flow that waits for the owner's approval (a design doc, a plan, a release) opens an `approval` ask with a link to the item. Approve continues the work. Reject returns the reason to Claude, which revises and asks again.

## 6. Constraints

- Only documented Claude Code interfaces.
- The service listens on loopback only: `127.0.0.1` and `::1`, on the same port. Nothing new leaves the machine. *Owner approved (2026-12-14, on the task page):* the `::1` listener is new; it keeps `localhost` page URLs safe.
- The service token never appears in a URL, a page, or a log.
- `isMonitorUrl` keeps its meaning: only claude.ai task pages. The Herd page URL is a separate field or route, never stored in `monitorUrl`.
- `pnpm check` and `pnpm check:mod` pass. Generated plugin files (`bin`, `hooks/lib`) are rebuilt and committed.
- Tests cover the ask card: open, answer per kind, reject with and without a reason, answer for another session refused, close from chat, service restart while waiting. Tests also cover: the ticket (right session, wrong session, forged, missing); the `Host` and `Origin` checks; the cookie exchange; a page answer for another session is refused; the menu item enabled for a session with no `monitorUrl`; the pane and band lines for a session with and without `monitorUrl`.
- `extensions/herd/CHANGELOG.md` gets an entry. The snapshot gains a field; if any client or protocol shape changes incompatibly, the root `CHANGELOG.md` gets an entry too.

## 7. Left to the builder

- Page layout details and copy, kept to the house style.
- The bundle layout (new package such as `packages/webview-session-page`, or inside `herd-service`).
- Whether the page URL travels in the snapshot or comes from `GET /page-url`.
- The order of work and the commit split.

## 8. Deviations in the build

- **(a) Monitor in browser while the service is down.** The first build disabled the item when the service was not connected. Now fixed as 5.4 says: the item stays enabled; a click starts the service, waits up to 5 seconds for the connection, then opens the page. If the service still does not connect, VS Code shows "Herd service is not running."
- **(b) The band treats every surface as local.** The mod engine has no signal for a remote surface (`isWorkspaceRemote` is about the workspace). The band always links to the local Herd page. On a remote surface that link cannot open there.
- **(c) No `ask.mjs --close`.** Close-on-disconnect replaces it: when Claude stops the script with `TaskStop`, its held `POST /ask` connection drops and the service closes the ask. One step fewer for Claude; same result.
- **(d) Ended sessions.** The page, Monitor in browser and the band also work for a session in `history` (a session between turns). The band then shows the last step and no question.
- **(e) An open ask keeps Needs you.** Steps and a new prompt while an ask is open keep the ask's question and wait start, because `ask.mjs` runs in the background and Claude keeps working. A session that leaves `agents` while its ask is held ends the ask with `{"error": "herd unavailable"}`.
