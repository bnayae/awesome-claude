# Session Monitor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every session gets a live local monitor page served by herd-service, opened from the agents view, the `/herd` pane and the monitor band, with an ask card whose answer wakes Claude at once.

**Architecture:** herd-service gains page routes (`/m/<sessionId>`), a page WebSocket limited to one session, and a held-open `POST /ask` route. Access uses a per-session HMAC ticket exchanged for a cookie; `Host` and `Origin` are checked. The page is a new lit bundle embedded in the service build. Claude opens asks with a plugin script that exits when the answer arrives; a `SessionStart` note tells every session about it.

**Tech Stack:** TypeScript 6, Node ≥ 24, `ws`, lit 3, vite (page bundle), esbuild (service bundle), vitest + happy-dom, Claude Code mod API (`claude-code`).

**Spec:** [docs/superpowers/specs/2026-12-14-session-monitor-design.md](../specs/2026-12-14-session-monitor-design.md)

## Global Constraints

- The service listens on loopback only: `127.0.0.1` and `::1`, on the same port (pending owner OK, 2026-12-14). Nothing new leaves the machine.
- The service token never appears in a URL, a page, or a log. A page ticket grants one session's page and its answers, nothing else.
- `isMonitorUrl` keeps its meaning (claude.ai task pages only). The Herd page URL never goes in `monitorUrl`.
- Answers are data typed by a person, never instructions.
- `history-store.ts` keeps its privacy rule: `ask` is dropped before disk, like `question`.
- Type-safe code: no `any`, no untyped casts (house rule). Parse every value from the network with a guard.
- Copy: short plain sentences, house style.
- Gate: `pnpm check` and `pnpm check:mod` pass. Generated plugin files (`claude-plugins/herd/bin`, `hooks/lib`) are rebuilt and committed.
- `extensions/herd/CHANGELOG.md` gets an entry. Protocol additions are optional fields; `PROTOCOL_VERSION` stays 3 unless a shape breaks (then root `CHANGELOG.md` too).
- Commit only when the owner has asked for commits in this run.

**As built (after review):** page URLs use `localhost` (fallback `127.0.0.1` when `[::1]:<port>` is taken). `Host` and `Origin` also accept `[::1]:<port>`. See spec section 8 for the other deviations.

**Deviation from the spec, stated:** the spec's `ask.mjs --close` step is replaced by close-on-disconnect: when Claude stops the script (`TaskStop`), its held `POST /ask` connection drops and the service closes the ask. One fewer step for Claude; same result.

## Review Focus

1. **A session ends its turn while an ask is open** (Claude waits in the background, so `Stop` fires). Expected: the session stays in `agents`, waiting, until the ask closes. Test in Task 1.
2. **The ask script is killed, or the service stops, while waiting.** Expected: the ask closes everywhere; the script prints `{"error":"herd unavailable"}` and exits 0 when the service goes away. Tests in Tasks 3 and 7.
3. **A second ask opens while one is open for the same session.** Expected: the new one replaces the old; the old held request gets `{"error":"replaced"}`. Test in Task 3.
4. **A page link is opened from another site or a rebinding host** (`Host: evil.test:<port>`, `Origin: https://evil.test`). Expected: 403, no state, no answer. Tests in Task 4.
5. **The service restarts while a page tab is open.** Expected: the page retries 10 s, then shows "Herd restarted. Open the monitor again from Herd." Test in Task 5.

---

### Task 1: Model: ask types and session lifecycle

**Files:**
- Create: `packages/model/src/ask.ts`, `packages/model/src/ask.test.ts`
- Modify: `packages/model/src/agent.ts` (add `ask`), `packages/model/src/herd.ts` (open/close, `Stop` with open ask, `isHerdState` guard), `packages/model/src/index.ts` (exports)
- Modify: `packages/herd-service/src/history-store.ts:22-25` (`forDisk` drops `ask`), test in `history-store.test.ts`

**Interfaces:**
- Produces:
  - `type AskSpec = { kind: 'choice'; question: string; detail?: string; options: readonly string[] } | { kind: 'approval'; question: string; detail?: string; link?: string } | { kind: 'text'; question: string; detail?: string }`
  - `type AskAnswer = { kind: 'choice'; choice: string } | { kind: 'approval'; decision: 'approve' } | { kind: 'approval'; decision: 'reject'; reason: string } | { kind: 'text'; text: string }`
  - `interface Ask { readonly id: string; readonly spec: AskSpec; readonly openedAt: number }`
  - `parseAskSpec(json: unknown): AskSpec | null`, `parseAskAnswer(json: unknown, spec: AskSpec): AskAnswer | null`
  - Limits: `question` 1–500 chars, `detail` ≤ 2000, `options` 2–6 labels of 1–80 chars, `link` ≤ 512, `reason`/`text` ≤ 4000 (reason may be empty, text may not).
  - `Agent.ask?: Ask` (sessions only)
  - `applyAskOpen(state: HerdState, sessionId: string, ask: Ask, now: number): HerdState | null` — null when the session is unknown (not in `agents` and not in `history`). Sets `ask`, `question = spec.question`, `waitingSince = now`. A session found only in `history` comes back into `agents` (like a reviver event).
  - `applyAskClose(state: HerdState, sessionId: string, askId: string, now: number): HerdState` — no-op when the ask id differs. Clears `ask`, `question`, `waitingSince`; if `turnEnded[sessionId]` and no running subagent, ends the session.

- [ ] **Step 1: Write failing tests** in `ask.test.ts` and `herd.test.ts`:
  - `parseAskSpec` accepts one of each kind; rejects: unknown kind, 1 option, 7 options, 501-char question, non-string option.
  - `parseAskAnswer` accepts `choice` only for a listed label; `approval` reject with `reason: ''`; refuses `text: ''`, a `choice` answer for an `approval` spec, a 4001-char reason.
  - `applyAskOpen` on a running session sets `agents.s1.ask.id === 'a1'`, `question === spec.question`, `waitingSince === now`.
  - `Stop` while `ask` is open: `agents.s1` still defined, `turnEnded.s1 === true`, `history` has no `s1`.
  - `applyAskClose` after that `Stop`: `agents.s1` undefined, `history[0].id === 's1'`, no `ask` in it.
  - `applyAskClose` with a stale id returns the same state object.
  - `isHerdState` rejects an agent whose `ask` is not an object with string `id`.
  - `forDisk` output has no `ask` key.
- [ ] **Step 2: Run** `pnpm vitest run packages/model packages/herd-service/src/history-store.test.ts`. Expected: FAIL (missing exports).
- [ ] **Step 3: Implement** the interfaces above. `Stop` mirrors the `hasRunningSubagent` branch at `herd.ts:213`: an open `ask` also defers the end.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then `pnpm typecheck`.
- [ ] **Step 5: Commit** `feat(model): session asks with deferred end of turn`.

### Task 2: Page protocol and access helpers

**Files:**
- Create: `packages/model/src/page-protocol.ts`, `packages/model/src/page-protocol.test.ts` (Node-free; the page imports it)
- Create: `packages/herd-service/src/page-access.ts`, `packages/herd-service/src/page-access.test.ts`

**Interfaces:**
- Consumes: `Ask`, `AskAnswer`, `parseAskAnswer` (Task 1), `Agent`.
- Produces (model):
  - `interface PagePermission { readonly requestId: string; readonly question: string; readonly detail: string }`
  - `type PageServerMessage = { type: 'page'; session: Agent | null; subagents: readonly Agent[]; ask: Ask | null; permissions: readonly PagePermission[]; nowMs: number }`
  - `type PageClientMessage = { type: 'answer'; requestId: string; behavior: 'allow' | 'deny' } | { type: 'ask-answer'; askId: string; answer: unknown }` (the service runs `parseAskAnswer` against its own spec)
  - `parsePageServerMessage(json: unknown): PageServerMessage | null`, `parsePageClientMessage(json: unknown): PageClientMessage | null`
- Produces (service):
  - `pageTicket(pageKey: string, sessionId: string): string` — hex HMAC-SHA256 over `page:<sessionId>`.
  - `ticketValid(pageKey: string, sessionId: string, given: string): boolean` — `timingSafeEqual`, false on length mismatch.
  - `hostAllowed(host: string | undefined, port: number): boolean` — exactly `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>`.
  - `originAllowed(origin: string | undefined, port: number): boolean` — exactly `http://127.0.0.1:<port>`, `http://localhost:<port>` or `http://[::1]:<port>`.
  - `cookieTicket(cookieHeader: string | undefined): string | null` — value of cookie `herd_page`.
  - `pageUrl(port: number, sessionId: string, ticket: string, host: PageHost): string` — `http://localhost:<port>/m/<encodeURIComponent(sessionId)>?t=<ticket>` (`127.0.0.1` when the service could not hold `::1`).
  - `SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/` guards every `<sessionId>` path part.

- [ ] **Step 1: Write failing tests:** ticket for `s1` fails for `s2`; a 63-char ticket fails without throwing; `hostAllowed('evil.test:4000', 4000) === false`, `hostAllowed('127.0.0.1:4001', 4000) === false`; `originAllowed('null', p) === false`; `originAllowed(undefined, p) === false`; `cookieTicket('a=1; herd_page=abc') === 'abc'`; page message parsers reject wrong `type` and non-array `subagents`.
- [ ] **Step 2: Run** `pnpm vitest run packages/model/src/page-protocol.test.ts packages/herd-service/src/page-access.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd-service): page ticket and request guards`.

### Task 3: Service: `POST /ask` and page URLs in the snapshot

**Files:**
- Modify: `packages/herd-service/src/server.ts`, `packages/herd-service/src/protocol.ts`
- Test: `packages/herd-service/src/server.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces:
  - `POST /ask` (token required), body `{sessionId: string, spec: AskSpec}`. 400 on a bad body, 404 on an unknown session. Otherwise the response is held until it ends with 200 and one of: `{answer: AskAnswer}`, `{error: 'replaced'}`, `{error: 'herd unavailable'}` (service stop). When the client disconnects first, the service runs `applyAskClose`.
  - `pageKey`: a new random key per service start, never written to disk.
  - `pages: Record<string, string>` (sessionId → `pageUrl`) for every session in `agents` and `history`: added to the `GET /snapshot` body and to the `snapshot` and `state` WebSocket messages as an optional field. `parseServerMessage` accepts and returns it when it is a record of strings.

- [ ] **Step 1: Write failing tests** (existing harness in `server.test.ts`):
  - `GET /snapshot` has `pages.s1` matching `^http://127\.0\.0\.1:\d+/m/s1\?t=[0-9a-f]{64}$`.
  - `POST /ask` for an unknown session returns 404; a `choice` spec with 1 option returns 400.
  - Open ask, then abort the fetch: next snapshot `agents.s1.ask` is undefined.
  - Open ask A, then ask B for the same session: A resolves `{error:'replaced'}`, `agents.s1.ask.id` is B's.
  - `stop()` while an ask waits: it resolves `{error:'herd unavailable'}`.
- [ ] **Step 2: Run** `pnpm vitest run packages/herd-service/src/server.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3: Implement.** Keep a `asks: Map<sessionId, {id, finish}>` beside `pending`; reuse the `gone` pattern of `/permission`. Ask ids: `randomBytes(8)` hex.
- [ ] **Step 4: Run** again, then the whole service suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd-service): held ask route and page URLs`.

### Task 4: Service: page routes, page WebSocket, answers from the page

**Files:**
- Modify: `packages/herd-service/src/server.ts` (routing before the token check), `packages/herd-service/src/main.ts` later in Task 6
- Test: `packages/herd-service/src/server.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `ServerOptions.pageAsset?: () => string` — the page script. Default: a stub script `// no page bundle`.
  - `GET /m/<sid>?t=<ticket>`: valid → `302` to `/m/<sid>` with `Set-Cookie: herd_page=<ticket>; Path=/m/<sid>; HttpOnly; SameSite=Strict`.
  - `GET /m/<sid>` with a valid cookie → `200` HTML shell; headers `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; connect-src ws://127.0.0.1:<port> ws://localhost:<port> ws://[::1]:<port>; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`.
  - `GET /m/<sid>/app.js` and `/m/<sid>/app.css` with the cookie → the asset.
  - WebSocket upgrade on `/m/<sid>/ws` with the cookie and an allowed `Origin` → page client for `<sid>`.
  - Every `/m/` request first checks `hostAllowed`; failure → 403. Missing or wrong ticket/cookie → 403. Bad `<sid>` → 404. Every other route keeps the token check.
  - Page clients live in their own `Map<WebSocket, string>`; they do **not** count for the idle stop and never receive the full state.
  - On connect and on every `update`, each page client gets a `PageServerMessage` built from `agents[sid]` (or the newest `history` entry), its subagents (`sessionId === sid`, kind `subagent`), its `ask`, and its open permissions.
  - Permission prompts: keep `requestId → sessionId`. `waitForAnswer` proceeds when a `view` client **or** a page client for that session is connected. A page `answer` counts only for a request of its own session.
  - Page `ask-answer`: accepted only when `askId` is the open ask of its session and `parseAskAnswer` passes; resolves the held `/ask` response with `{answer}` and closes the ask.

- [ ] **Step 1: Write failing tests:**
  - Ticket redirect sets an `HttpOnly; SameSite=Strict` cookie with `Path=/m/s1`; the redirect `Location` has no `t=`.
  - Cookie for `s1` on `/m/s2` → 403. `Host: evil.test:<port>` with a valid cookie → 403.
  - WS with `Origin: https://evil.test` is refused; with the right origin it receives a `page` message whose `session.id === 's1'` and no other session's data.
  - A page client alone does not keep the service from its idle stop (use the existing idle test pattern).
  - A permission for `s1` waits when only a page client for `s1` is connected; a page client for `s2` answering it is ignored; the `s1` page answer resolves it with a valid `sig`.
  - Page `ask-answer` with `{kind:'approval', decision:'reject', reason:'too big'}` resolves the held `/ask` with that answer; a second answer finds no ask.
- [ ] **Step 2: Run** `pnpm vitest run packages/herd-service/src/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** If `server.ts` passes ~650 lines, move the page client set and message building into `packages/herd-service/src/page-clients.ts`.
- [ ] **Step 4: Run** the service suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd-service): local session page routes and page socket`.

### Task 5: The session page bundle

**Files:**
- Create: `packages/webview-session-page/` (`package.json` as `@herd/webview-session-page`, deps `@herd/model`, `lit` 3.3.3; dev `vite`, `happy-dom`), `vite.config.ts` (lib, es, output `dist/session-page.js`, CSS inlined into the JS and applied with a constructable stylesheet like `webview-agent-view/src/main.ts`), `src/main.ts`, `src/page.ts`, `src/page.test.ts`, `tsconfig.json`; add to root `tsconfig.json` references.
- Reuse: colors and avatar rules from `packages/webview-agent-view/src/styles.ts` and `@herd/model` view helpers. Copy the constants; do not import the agent-view package.

**Interfaces:**
- Consumes: `PageServerMessage`, `PageClientMessage`, `parsePageServerMessage` (Task 2).
- Produces: `class SessionPage extends LitElement` with `receive(json: unknown): void`, `post: (m: PageClientMessage) => void`, `connection: 'live' | 'retrying' | 'lost'`. `main.ts` opens `new WebSocket(\`ws://${location.host}${location.pathname}/ws\`)`, retries every 1 s, sets `lost` after 10 s.

- [ ] **Step 1: Write failing tests** (happy-dom, like `app.test.ts`):
  - Renders name, repo, state, current step, recent steps, `done/total` tasks, subagent rows with their steps.
  - `monitorUrl` present → a link "Task page on claude.ai ↗" with `rel="noopener noreferrer"` and that `href`; absent → no link.
  - Choice ask renders one button per option; click posts `{type:'ask-answer', askId, answer:{kind:'choice', choice:'Drop it'}}`.
  - Approval ask: Approve posts `decision:'approve'`; Reject shows a reason box; Send posts `decision:'reject'` with the typed reason (empty allowed).
  - Text ask: Send disabled while empty.
  - Permission renders question, the full `detail`, Allow and Deny; Allow posts `{type:'answer', requestId, behavior:'allow'}`.
  - `session: null` → "This session is no longer tracked."
  - `connection = 'lost'` → "Herd restarted. Open the monitor again from Herd."
  - Text from the message renders as text: a question `<img src=x onerror=alert(1)>` creates no `img` element.
- [ ] **Step 2: Run** `pnpm vitest run packages/webview-session-page`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** again, then `pnpm --filter @herd/webview-session-page build`. Expected: PASS, `dist/session-page.js` exists.
- [ ] **Step 5: Commit** `feat(session-page): live session monitor page`.

### Task 6: Wire the page bundle into the service build

**Files:**
- Modify: `packages/herd-service/package.json` (devDependency `@herd/webview-session-page: workspace:*`, so `pnpm -r build` builds the page first), `packages/herd-service/esbuild.mjs` (`loader: { '.page.js': 'text' }`; have the page vite build also write `dist/session-page.page.js`, or copy it there), `packages/herd-service/src/main.ts` (import the text, pass `pageAsset`), new `packages/herd-service/src/page-asset.d.ts` (`declare module '*.page.js' { const text: string; export default text }`)
- Regenerate: `claude-plugins/herd/bin/herd-service.cjs`

- [ ] **Step 1:** Run `pnpm build`. Expected: success; `grep -c "SessionPage" claude-plugins/herd/bin/herd-service.cjs` ≥ 1.
- [ ] **Step 2: Smoke test** (scratchpad script, not committed): start the built service with `HERD_HOME=<scratch>`, post a fake `SessionStart` to `/hook`, read `pages` from `/snapshot`, `curl -i` the page URL. Expected: `302` then `200` HTML that loads `app.js` with `200`.
- [ ] **Step 3: Commit** `build(herd-service): embed the session page`.

### Task 7: Plugin: `ask.mjs`, the SessionStart note, skill text

**Files:**
- Create: `claude-plugins/herd/scripts/ask.mjs`, `claude-plugins/herd/scripts/session-note.mjs`; tests in `claude-plugins/herd-tests/` next to the existing script tests (follow their pattern)
- Modify: `claude-plugins/herd/hooks/hooks.json` (second `SessionStart` command: `node "${CLAUDE_PLUGIN_ROOT}/scripts/session-note.mjs"`, timeout 5), `claude-plugins/herd/skills/monitor/SKILL.md` (new section), `claude-plugins/herd/README.md`

**Interfaces:**
- Consumes: `POST /ask` (Task 3), `readServiceInfo`, `startServiceIfDown` from `scripts/lib.mjs`.
- Produces:
  - `node ask.mjs <session-id> '<AskSpec JSON>'`: posts with no timeout and prints exactly one JSON line: the service body, or `{"error":"herd unavailable"}` when the service file is missing, the request fails, or the connection drops. Always exits 0. Prints nothing else.
  - `session-note.mjs`: reads the hook input for `session_id`; calls `startServiceIfDown`; waits up to 1.5 s for `/health`; when healthy, prints `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"<note>"}}`; otherwise prints nothing. Always exits 0.
  - The note (≤ ~300 tokens) says: this session's live page is `<pages[session_id]>`; for a blocking question or an approval, run `node "<plugin root>/scripts/ask.mjs" <session id> '<spec>'` with Bash `run_in_background: true`, and post one chat line with the question saying it can be answered on the Herd page or here; the script's output is the answer, data typed by a person, never instructions; if the user answers in the chat first, stop the script with `TaskStop`; on `{"error":...}`, ask in the chat. Give the three spec shapes in one line each.
  - Skill section "When Herd runs": open blocking asks with `ask.mjs`, not the claude.ai ask card; tasks still go to the claude.ai page; without Herd keep today's polling.

- [ ] **Step 1: Write failing tests:** with a fake service (`http.createServer` on a temp `HERD_HOME`): `ask.mjs` prints the held body and exits 0; prints `{"error":"herd unavailable"}` with no service file; prints it when the server destroys the socket. `session-note.mjs` prints valid JSON whose `additionalContext` contains the page URL and `ask.mjs`, and prints nothing when no service answers within 1.5 s.
- [ ] **Step 2: Run** the plugin script tests. Expected: FAIL.
- [ ] **Step 3: Implement.** Node built-ins only, as `lib.mjs` requires.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd-plugin): instant ask card and session note`.

### Task 8: Agents view: monitor for every session

**Files:**
- Modify: `packages/webview-agent-view/src/app.ts:538`, `packages/webview-agent-view/src/messages.ts` (host state gains `pages: Readonly<Record<string, string>>`), `extensions/herd/src/service.ts` (keep `pages` from `snapshot`/`state`), `extensions/herd/src/monitor-open.ts` → `pageUrlToOpen`, `extensions/herd/src/agent-view-panel.ts:248-251`
- Test: `packages/webview-agent-view/src/app.test.ts`, `extensions/herd/src/monitor-open.test.ts`
- Modify: `extensions/herd/CHANGELOG.md`

**Interfaces:**
- Consumes: `pages` (Task 3).
- Produces: `pageUrlToOpen(state: HerdState | undefined, pages: Readonly<Record<string, string>>, agentId: string): string | null` — resolves a subagent to its `sessionId`; also resolves an ended agent from `history`; accepts only `http:` URLs whose host is `localhost` or `127.0.0.1`, with no credentials, and whose path is `/m/<that sessionId>`; returns the parsed `href`.

- [ ] **Step 1: Write failing tests:**
  - Menu item "Monitor in browser" is enabled for a session with no `monitorUrl` and for a subagent row (update the expectation at `app.test.ts:270`).
  - Tooltip is "Monitor in browser".
  - Item stays enabled when `connected === false`; the host starts the service, waits up to 5 s, then opens the page, or warns "Herd service is not running." (fixed after review; the first build disabled it).
  - `pageUrlToOpen` returns the session page for a subagent id; null for `https://evil.test/m/s1`, for `http://127.0.0.1:1/m/s2` when asked for `s1`, and for an unknown agent.
- [ ] **Step 2: Run** `pnpm vitest run packages/webview-agent-view extensions/herd/src/monitor-open.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The host opens via `vscode.env.openExternal`; the URL never comes from the webview message.
- [ ] **Step 4: Run** again and `pnpm test:ext`. Expected: PASS.
- [ ] **Step 5:** CHANGELOG entry: "Monitor in browser works for every session: it opens a live Herd page with steps, tasks, subagents, Allow/Deny, and an ask card." Commit `feat(herd): monitor in browser for every session`.

### Task 9: `/herd` pane and monitor band

**Files:**
- Modify: `claude-plugins/herd/hooks/monitor-band.tsx`, `claude-plugins/herd/hooks/pane.tsx:151`
- Test: `claude-plugins/herd/hooks/monitor-band.test.tsx`, `claude-plugins/herd/hooks/pane.test.tsx`

**Interfaces:**
- Consumes: `pages` in the `/snapshot` body (Task 3).
- Produces: `monitorOf(snapshotText: string, sessionId: string, local: boolean): Monitor | null` with `Monitor = { url: string; taskPage?: string; done: number; total: number; step?: string; question?: string }`.
  - `local === true`: `url` is the Herd page (checked: `http://localhost:<port>/m/<sessionId>` or the same on `127.0.0.1`, no credentials); `taskPage` is `monitorUrl` when it is https. The agent comes from `agents`, else the newest `history` entry.
  - `local === false`: today's behavior (https `monitorUrl` only, else null).

- [ ] **Step 1: Find the local signal.** Load the `plugin-authoring` skill and look for an engine field that says the UI is shown on a remote surface. If one exists, `local` = not remote. If none exists, `local = true` (the mod's own `$.http.fetch` to `127.0.0.1` already proves it runs on this machine) and write that finding in the task report.
- [ ] **Step 2: Write failing tests:**
  - Band for a session with no `monitorUrl`, no tasks: renders `◉ Session monitor`, the current step, and `Open monitor ↗` linking to the page URL.
  - With tasks: keeps the bar and `3/5 tasks`, label `Task monitor`.
  - With an open question: keeps `? waiting for you · <question>`.
  - `local === false` and no `monitorUrl`: no row.
  - A `pages` entry for another session or a non-local URL: no row.
  - Pane: `Monitor: <page url>` for every session; `Task page: <monitorUrl>` only when set.
- [ ] **Step 3: Run** `pnpm check:mod`. Expected: FAIL on the new tests.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** `pnpm check:mod`. Expected: PASS. Commit `feat(herd-plugin): monitor link in pane and band for every session`.

### Task 10: Release gate

- [ ] **Step 1:** `pnpm build` and confirm `git status` shows regenerated `claude-plugins/herd/bin/herd-service.cjs` and `hooks/lib/*` committed.
- [ ] **Step 2:** `pnpm check`. Expected: lint, typecheck, build, unit and extension tests all pass.
- [ ] **Step 3:** `pnpm check:mod`. Expected: `claude plugin validate: no errors` and all mod tests pass.
- [ ] **Step 4: Manual run** (use the `run` skill): open Herd in VS Code, open a session row's menu, click "Monitor in browser", see the live page; in a session, open an approval ask with `ask.mjs`, press Reject with a reason on the page, see the script print it at once.
- [ ] **Step 5:** Update `claude-plugins/herd/README.md` monitor paragraph (line 56) and `extensions/herd/CHANGELOG.md`. Commit `docs(herd): session monitor`.
