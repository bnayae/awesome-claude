# M2: Status Bar and Agent View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Moments 1 to 4 of spec 6.1 work with real agents: the status bar, and the agent view in a VS Code editor tab with the needs-you strip, ribbons, expand, order, filter, the footer badge, and history (spec section 10, M2 "done when").

**Architecture:** The view's rules (order, grouping, ribbon text, counts, avatars) are pure functions in `packages/model`, shared later with the mod (M4). The drawing is a Lit app in `packages/webview-agent-view`, built by Vite into one JS and one CSS file that the extension ships. The extension owns the editor tab (a webview panel), the status bar, the commands and keys, and talks to the fleet service. The webview talks only to the extension through `postMessage`, never to the service.

**Tech Stack:** TypeScript 6.0.3 strict, Lit 3.3.3, Vite 8.3.8 (already in the tree through vitest), happy-dom 21.0.4 for webview tests, `@vscode/test-cli`.

**Spec:** [docs/superpowers/specs/2026-11-26-claude-fleet-design.md](../specs/2026-11-26-claude-fleet-design.md), sections 6, 5.5, 9a. Look and behaviour reference: [docs/design/agent-view-prototype.html](../../design/agent-view-prototype.html); where they differ, the spec wins.

## Global Constraints

- One meaning per term (spec 6.2). States, icons and colours exactly: running `✢ ✳ ✶ ✻ ✽` coral `#d97757`; near done teal `#3fb9a0` (75%+ of tasks, only with a task list); needs you `?` amber `#e2a03f`; quiet `⏸` grey (no step for 25 s, a setting); shipped `✓` green; failed `✕` red.
- Running count = running + near + quiet + needs you. Success % = shipped / (shipped + failed). Today = since local midnight (spec 6.2).
- Compact density is the default: one line per ribbon, the elapsed time is the only number on the line (spec 6.4).
- Motion: loops only for the running spinner and the needs-you bob; numbers roll once (about 0.7 s); a shipped agent shows `✓ shipped` for 4 s at lower opacity, then leaves; respect reduce motion (spec 6.6).
- The extension never opens the view by itself (spec 5.4).
- Allow and Deny act only after the owner proves the interactive permission wait (spec 5.2, S7). Until then they are behind the setting `fleet.experimental.answerFromView` (default `false`); with it off, needs-you ribbons show only "Open chat".
- Open chat: `vscode://anthropic.claude-code/open?session=<id>` only for sessions whose folder is in the current window; else a terminal `claude --resume <id>` in the session's folder (S1). Never build that URI with `prompt=` (S5).
- Stop shows only for background sessions from `claude agents` (spec 6.4, S8). It runs `claude stop <id>`.
- Webview: strict Content-Security-Policy with a nonce, no remote content, VS Code theme colours for text and backgrounds; state colours from 6.2.
- Header choices are remembered per window (spec 6.3). Setup chip and line hide state is remembered across windows (spec 5.5).
- Nothing installs without a click (spec 5.5). TypeScript strict, no `any`, no untyped casts; parse outside data with guards.

## Review Focus

1. A session reported only by `claude agents` (no hooks): its ribbon shows a sensible second part ("busy" or quiet), no current step, no progress, and no Allow/Deny (spec 5.5 "extension only"). Test in Task 1.
2. The service is down or restarts while the view is open: the view shows a calm "Fleet service not connected" line and fills again on reconnect, without losing pinned, expanded, or header choices. Test in Task 4.
3. Many agents (50+) and long names or steps: one line per ribbon with ellipsis, no horizontal scroll, the order stays stable between updates (no jumping when nothing changed). Test in Tasks 1 and 3.
4. The webview gets a malformed or old-shaped message: it ignores it and keeps the last good state. Test in Task 3.
5. Reduce motion is on: no spinner rotation, no bob, no number roll. Test in Task 3.

---

### Task 1: View rules in `packages/model`

**Files:**
- Create: `packages/model/src/view.ts`, `packages/model/src/view.test.ts`
- Modify: `packages/model/src/index.ts`

**Interfaces:**
- Consumes: `Agent`, `deriveState`, `FleetState` (M1).
- Produces:
  - `type ViewMode = 'sessions' | 'agents'`; `type Grouping = 'repo' | 'flat'`; `type Order = 'needs' | 'near' | 'started' | 'active'`; `ORDERS: readonly { id: Order; label: string }[]` with labels "Needs you first", "Near done first", "Started first", "Latest activity".
  - `interface ViewOptions { mode: ViewMode; grouping: Grouping; order: Order; filter: string; pinned: ReadonlySet<string>; settings?: StateSettings }`
  - `interface RibbonModel { agent: Agent; state: AgentState; avatar: Avatar; title: string; session?: string; now: string; elapsed: string; pinned: boolean; subagents: readonly RibbonModel[] }` — `session` is the `↳ <session>` text in Agents mode; `now` is the "what it does now" part (spec 6.4).
  - `interface GroupModel { repo: string; root: string; ribbons: readonly RibbonModel[]; running: number; needsYou: number }`
  - `buildView(state: FleetState, options: ViewOptions, nowMs: number): { groups: readonly GroupModel[]; needsYou: readonly RibbonModel[]; counts: Counts }` — Flat mode returns one group with `repo = ''`.
  - `interface Counts { running: number; needsYou: number; shipped: number; failed: number; successPercent: number | null }`
  - `type Avatar = { kind: 'emoji'; emoji: string } | { kind: 'letter'; letter: string; colour: string }` and `avatarFor(agent: Agent): Avatar` — 🔭 Explore, 🧪 test writer, 🛡️ security review, 👓 code reviewer, 🗺️ Plan, 📝 docs writer, 🤖 other; sessions get the repo's first letter, colour from a fixed palette hashed by repo name.
  - `formatElapsed(ms: number): string` — `42s`, `5m 12s`, `1h 03m`.
  - `nowText(agent: Agent, state: AgentState, nowMs: number): string` — needs you `Waiting 35s · <question>`; quiet `<last step> · no step for 31s` (or `no step for 31s`); shipped `✓ shipped`; failed `✕ <reason>`; running `<current step>` or `busy` when none.

Rules:
- Order `needs` ranks: needs you, failed, quiet, near, running, shipped; ties by `startedAt` ascending, then `id` (stable). `near`: near first, then by task ratio desc. `started`: `startedAt` asc. `active`: `lastStepAt` desc. Pinned always first, in the same order.
- Sessions mode: ribbons are sessions; their subagents go in `subagents`. Agents mode: every running agent is a ribbon; subagents get `session` = their session's name.
- Filter (case-insensitive substring) matches name, repo name, current step, and session name.
- Ribbons include agents that ended in the last 4 s (from `history`, `endedAt` within 4 000 ms) so the view can show `✓ shipped` before they leave (spec 6.6).
- Counts come from `deriveState` over running agents plus `state.today`.

- [ ] **Step 1: Failing tests** for: each order on a fixed set of 6 agents (exact id order); pinned on top in every order; same input twice gives the same order (Review Focus 3); Sessions vs Agents mode (subagent inside vs own ribbon with `↳ session`); By repo groups with counts vs Flat; filter on each field; `nowText` for all six states and the poll-only session (`busy`, no step) (Review Focus 1); a recently shipped agent appears for 4 s then not; `formatElapsed` boundaries (59 s, 60 s, 3 599 s, 3 600 s); `avatarFor` for each listed type, an unknown type, and a session; counts and success % (null when nothing ended).
- [ ] **Step 2: Run** `pnpm vitest run packages/model` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** in `view.ts`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(model): view rules for order, grouping, ribbon text, counts`

### Task 2: Service and protocol additions

**Files:**
- Modify: `packages/model/src/fleet.ts` (+ test) — `FleetState.kinds: Readonly<Record<string, string>>` from the poll (`interactive`, `background`, …).
- Modify: `packages/fleet-service/src/protocol.ts`, `server.ts` (+ tests)

**Interfaces:**
- Produces:
  - Client message `{ type: 'stop', sessionId: string }`. The service runs `claude stop <sessionId>` only when `state.kinds[sessionId] === 'background'`; otherwise it ignores it. Answer `{ type: 'stopped', sessionId, ok: boolean, message?: string }` to that client.
  - Server message `{ type: 'permission-cancel', requestId }` when the hook's HTTP request closes before an answer (fixes deferred minor M1), so a view never offers Allow for a prompt that is gone.
  - `PROTOCOL_VERSION` stays 1 (unreleased; additive messages). CHANGELOG notes the new messages.

- [ ] **Step 1: Failing tests** — poll rows set `kinds`; `stop` for a background session calls `exec('claude', ['stop', id])` and replies `ok: true`; for an interactive session it does not call exec and replies `ok: false`; closing the `/permission` request before an answer broadcasts `permission-cancel` and a late answer is ignored.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `feat(fleet-service): stop background sessions, cancel gone permission prompts`

### Task 3: `packages/webview-agent-view` (Lit + Vite)

**Files:**
- Create: `packages/webview-agent-view/{package.json,tsconfig.json,vite.config.ts,index.html}`
- Create: `src/main.ts` (entry: reads the initial state, listens for messages), `src/messages.ts` (types + `parseHostMessage`), `src/app.ts` (`<fleet-agent-view>`), `src/ribbon.ts`, `src/strip.ts`, `src/footer.ts` (badge with rolling digits, history list), `src/setup-card.ts`, `src/styles.ts`, `src/keys.ts`
- Tests: `src/*.test.ts` with happy-dom (`// @vitest-environment happy-dom`)
- Modify: root `vitest.config.ts` include stays `packages/*/src/**/*.test.ts`.

**Interfaces:**
- Consumes: `buildView`, `ORDERS`, `formatElapsed`, `avatarFor` (Task 1); `FleetState`, `SetupState`.
- Produces (in `messages.ts`, also imported by the extension):
  - Host → view: `{ type: 'state', state: FleetState, setup: SetupState | null, connected: boolean, answerFromView: boolean, nowMs: number }`, `{ type: 'permission', requestId, sessionId, question, detail }`, `{ type: 'permission-cancel', requestId }`, `{ type: 'key', action: KeyAction }`, `{ type: 'focus-agent', id }`.
  - View → host: `{ type: 'ready' }`, `{ type: 'answer', requestId, behavior }`, `{ type: 'open-chat', sessionId }`, `{ type: 'stop', sessionId }`, `{ type: 'ui', ui: UiState }` (header choices, pinned, expanded, so the host stores them per window), `{ type: 'setup-install' }`, `{ type: 'setup-hide' }`, `{ type: 'copy', text }`.
  - `type KeyAction = 'next' | 'prev' | 'expand' | 'pin' | 'allow' | 'deny' | 'order' | 'mode' | 'grouping' | 'filter' | 'escape'`
  - `interface UiState { mode; grouping; order; filter; pinned: string[]; expanded: string[]; collapsedRepos: string[] }`
  - `parseHostMessage(json: unknown): HostMessage | null`, `parseViewMessage(json: unknown): ViewMessage | null`.
- Build output: `dist/agent-view.js` (ES module, Lit bundled) and `dist/agent-view.css`.

Behaviour (spec 6.3–6.6):
- Header: `AGENTS`, Sessions/Agents toggle, By repo/Flat toggle, order button (`⇅ <label>`, cycles), filter (`⌕`), setup chip when not all ready (Task 5 data).
- Needs-you strip at top: one row per waiting agent, name · repo: question, and the buttons. Allow/Deny only when `answerFromView` and a matching `permission` message exists; the full `detail` shows under the question before Allow is enabled. Open chat always.
- Groups with header `[letter] repo ✻ N ? N`, collapsible. Ribbons one line, ellipsis; expanded ribbon fields in the fixed order of 6.4 (Where, Progress, Health, Activity, Cost hidden without tokens, Steps — 6 in the tab, Subagents in Sessions mode, Actions: Pin, Open chat, Stop for background only).
- Footer: badge `agents | N running | N shipped | N ✕` (failed part only when > 0), digits roll once on change; `history ▾` opens a list above the footer (newest first: state, avatar, name, repo, reason, run time, "open").
- Not connected: one calm line "Fleet service not connected. Retrying…" in place of the list; last state stays visible greyed (Review Focus 2).
- Reduce motion: `@media (prefers-reduced-motion: reduce)` stops spinner, bob and roll (Review Focus 5).
- The spinner advances on a single 120 ms timer only while a running ribbon is visible.

- [ ] **Step 1: Failing tests** (happy-dom): renders the strip with a needs-you agent and its question; Allow/Deny absent when `answerFromView` is false, present with a `permission` message when true, gone after `permission-cancel`; clicking a ribbon expands it with the labelled fields in order; order button cycles labels and posts a `ui` message; filter hides non-matching ribbons; footer hides the ✕ part at 0; history lists ended agents newest first; malformed message keeps the last state (Review Focus 4); `connected: false` shows the not-connected line; with `matchMedia('(prefers-reduced-motion: reduce)')` true no element has the spin/bob/roll class (Review Focus 5); 60 agents with 200-char names render one line each with `text-overflow: ellipsis` style set (Review Focus 3).
- [ ] **Step 2: Run** `pnpm vitest run packages/webview-agent-view` — Expected: FAIL.
- [ ] **Step 3: Implement.** Port the prototype's CSS and markup; replace its simulation with `buildView`.
- [ ] **Step 4: Run** — Expected: PASS. `pnpm --filter @fleet/webview-agent-view build` writes both files.
- [ ] **Step 5: Commit** `feat(webview): agent view in Lit`

### Task 4: Extension: editor tab, status bar, commands, openers

**Files:**
- Create: `extensions/claude-fleet/src/agent-view-panel.ts`, `src/status-bar.ts`, `src/openers.ts`, `src/ui-store.ts`
- Modify: `src/extension.ts`, `src/service.ts` (forward permission messages; a second, `view`-role connection only while the panel is open and `fleet.experimental.answerFromView` is on), `package.json` (commands, keybindings with `when: activeWebviewPanelId == 'fleet.agentView'`, settings `fleet.experimental.answerFromView`, `fleet.quietAfterSeconds` default 25, URI handler activation `onUri`), `esbuild.mjs` (copy webview `dist/agent-view.{js,css}` to `dist/webview/`)
- Modify: `scripts/lib/vsix-check.ts` — require `extension/dist/webview/agent-view.js`.
- Test: `extensions/claude-fleet/test/agent-view.test.ts`

**Interfaces:**
- Consumes: Task 3 messages; `FleetConnection` (M1).
- Produces:
  - Command `fleet.openAgentView` ("Fleet: Open agent view"); URI `vscode://fleet-placeholder.claude-fleet/agents` opens it (S5).
  - Commands per key action: `fleet.view.next`, `.prev`, `.expand`, `.pin`, `.allow`, `.deny`, `.order`, `.mode`, `.grouping`, `.filter`, `.escape` (spec 6.8 keys `j k Enter p a d o s g / Esc` bound with the `when` clause).
  - Status bar: `✻ N running`, and when > 0 a second item `? N needs you` with `statusBarItem.warningBackground`. Running click → open view; needs-you click → open view and `focus-agent` the first waiting one (spec 6.1). Hidden when the service never connected.
  - `openChat(agent)`: session folder inside a workspace folder → `vscode.env.openExternal(vscode.Uri.parse('vscode://anthropic.claude-code/open?session=' + id))`; else terminal `claude --resume <id>` with `cwd` = session folder (S1). Never `prompt=`.
  - `UiStore` keeps `UiState` in `workspaceState` (per window).

- [ ] **Step 1: Failing tests** (extension host, fake service through `FLEET_HOME` with a test server emitting one waiting session): `fleet.openAgentView` opens a tab titled "Agents"; the status bar shows `✻ 1 running` and `? 1 needs you`; the URI handler opens the view; the open-chat command for a session outside the workspace creates a terminal named "Claude: <name>" (no URI opened); activation alone opens no tab (existing test).
- [ ] **Step 2: Run** `pnpm test:ext` — Expected: FAIL.
- [ ] **Step 3: Implement.** Panel: `retainContextWhenHidden: true`, `localResourceRoots` = `dist/webview`, CSP `default-src 'none'; style-src ${cspSource}; script-src 'nonce-…'; font-src ${cspSource}`. Post `state` on every service change and every 1 s (for elapsed times) only while visible.
- [ ] **Step 4: Run** `pnpm check` — Expected: PASS. `pnpm package` passes with the new required file.
- [ ] **Step 5: Commit** `feat(extension): agent view tab, status bar, keys, open chat`

### Task 5: Setup chip, missing-parts line, and setup card in the view

**Files:**
- Modify: `packages/webview-agent-view/src/setup-card.ts`, `src/app.ts` (+ tests)
- Modify: `extensions/claude-fleet/src/setup.ts` (shared install routine used by the card and the command), `agent-view-panel.ts`

Behaviour (spec 5.5 steps 2–8):
- Chip `◐ 1/3 ready`, `◕ 2/3 ready`, `✓ ready` (shown for one session, then hidden), no blinking.
- While the reporter is missing: one line at the top of the list — "Showing N sessions from `claude agents`. Install the Claude plugin for live status of every session." with "Set up".
- Card: checklist of the three parts with state, one sentence each, scope ("user level: all Claude Code sessions on this machine"), the exact commands, and an Install button per row. Install posts `setup-install`; the extension asks nothing more (the click is the consent), runs the commands in a terminal, then re-reads setup. The card says running sessions need `/reload-plugins` or a restart, and Claude Desktop a restart.
- Hide: the chip and line have a close button; hidden state is in `globalState`; a later problem (state worse than when hidden) shows them again.

- [ ] **Step 1: Failing tests** — chip text for 1/3, 2/3, 3/3; line shown only while reporter is missing; hide posts `setup-hide` and the chip stays hidden for the same setup; a worse setup shows it again; Install posts `setup-install`.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `feat: setup chip and card in the agent view`

### Task 6: Docs, walkthrough, and the M2 proof

**Files:**
- Modify: `extensions/claude-fleet/package.json` (`contributes.walkthroughs`: open the agent view, move it to its own window, install the Claude plugin, read the states), `extensions/claude-fleet/README.md` (features, the moments, states and terms table from 6.2, keyboard keys, settings, setup chip, privacy), `README.md`, `CHANGELOG.md`, `extensions/claude-fleet/CHANGELOG.md`
- Create: `docs/m2-proof.md`

- [ ] **Step 1:** Write the docs. Screenshots are left for the owner's review session (they must come from the fake source, spec 9a); the README marks where they go.
- [ ] **Step 2: Proof.** In `pnpm dev` (fake source) and with real sessions (a `claude --plugin-dir` session in the sandbox): moment 1 status bar counts; moment 2 strip shows the waiting session; moment 3 expand shows fields; moment 4 history lists the shipped turn. Record what was checked by test vs by the owner in `docs/m2-proof.md`.
- [ ] **Step 3:** `pnpm check` and `pnpm package` green. Commit `docs: agent view docs, walkthrough, M2 proof`.

Owner checks left for the review (cannot run unattended): the visual look against the prototype; the interactive permission wait (S7) — then flip `fleet.experimental.answerFromView` to default `true` in a follow-up.
