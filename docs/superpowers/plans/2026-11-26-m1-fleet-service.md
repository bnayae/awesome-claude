# M1: Fleet Service, Reporter, and "Extension Only" Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real Claude Code sessions on this machine appear in the fleet service's state, with and without the reporter plugin (spec section 10, M1 "done when").

**Architecture:** A local Node service (`packages/fleet-service`) keeps the fleet model in memory. It gets live events from the reporter plugin's `command` hooks over HTTP, and polls `claude agents --json --all` for sessions the hooks do not report. Clients (the extension now, the mod in M4) connect over a WebSocket and get a snapshot, then changes. The model rules are pure functions in `packages/model`. The extension starts the service if needed, keeps a client, and offers "Fleet: Check setup".

**Tech Stack:** Node 24, TypeScript 6.0.3 strict, `ws` 8.22.1, esbuild, vitest, `@vscode/test-cli`.

**Spec:** [docs/superpowers/specs/2026-11-26-claude-fleet-design.md](../specs/2026-11-26-claude-fleet-design.md). Spike results: [docs/spikes/README.md](../../spikes/README.md).

## Global Constraints

- Only documented Claude Code interfaces: hooks, `claude agents --json --all`, `claude plugin ... --json`, the `vscode://anthropic.claude-code/...` URI (spec 3).
- Run the user's own `claude` command. No login inside Fleet (spec 3).
- TypeScript strict. No `any`, no `unknown` escapes, no untyped casts. Parse outside JSON with type guards (spec 3, owner rule).
- `node:path` and argument arrays for processes. Unix-only calls stay inside one small module (spec 3).
- Service listens on `127.0.0.1` only, on a free port. Port and a random token go to a file with mode `0600`. Every request carries the token (spec 5.1).
- Service stops itself after 10 minutes with no clients and no live sessions (spec 5.1).
- Hooks are `command` type. A hook never blocks or slows the session: short timeout, no output, exit code 0 on any error (spec 5.2, S2).
- One exception: the `PermissionRequest` hook may wait for an Allow or Deny from a view, at most 120 s by default, a setting. If the service is down or no view client is connected, it exits at once. Late answers are dropped (spec 5.2, S7 owner decision).
- The service is started detached (own process group, `unref`), never as a child that dies with its parent (S6).
- Nothing installs without a user click (spec 5.5).
- Placeholder IDs: publisher `fleet-placeholder`, extension `claude-fleet`, plugin `fleet`, command prefix `fleet.` (spec 3).
- `deriveState` stays the only state rule. The service stores facts, never a state (spec 7).

## Review Focus

1. Hook events arrive out of order or for an unknown session (for example `PreToolUse` before `SessionStart`, after a service restart): the service creates the session from the event instead of dropping it. Test in Task 2.
2. The service is not running when a hook fires: the reporter exits 0 in well under one second and prints nothing. Test in Task 5.
3. A second service start while one runs (extension and reporter race): exactly one service keeps listening, and both clients find it through the port file. Test in Task 4.
4. `claude` is not on PATH or prints non-JSON: polling logs one line and keeps the hook data; setup shows "unknown", not a crash. Test in Tasks 3 and 4.
5. A session reported by both hooks and `claude agents`: it appears once, keyed by `sessionId`, and hook data wins over poll data. Test in Task 2.

---

### Task 1: Model, fleet state, and hook event parsing

`packages/model` gains the fleet state and the parser for hook input. All pure, so the service, extension, and mod share them.

**Files:**
- Create: `packages/model/src/hook-event.ts`, `packages/model/src/hook-event.test.ts`
- Create: `packages/model/src/guards.ts` (small `isRecord`, `str`, `num` helpers)
- Modify: `packages/model/src/index.ts` (exports)

**Interfaces:**
- Produces:
  - `type HookEvent` = discriminated union on `event` for: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUseFailure`, `PermissionRequest`, `PermissionDenied`, `Notification`, `SubagentStart`, `SubagentStop`, `TaskCreated`, `TaskCompleted`, `Stop`, `StopFailure`, `SessionEnd`. Common fields: `sessionId`, `cwd`, optional `agentId`, `agentType`. Event fields from the hooks docs: `toolName`, `toolInput` (as `Readonly<Record<string, string | number | boolean | null>>`, other values dropped), `source`, `sessionTitle`, `message`, `notificationType`, `error`, `reason`, `taskId`, `lastAssistantMessage`.
  - `parseHookEvent(input: unknown): HookEvent | null` — `unknown` only at this boundary, narrowed by guards.
  - `summarizeTool(toolName: string, toolInput): string` — e.g. `Bash: pnpm test` (first 60 chars), `Edit: src/a.ts` (basename of `file_path`).

- [ ] **Step 1: Failing tests** — `parseHookEvent` returns `null` for non-objects, missing `session_id`, unknown `hook_event_name`; maps snake_case to the typed event for each of the 14 events (one case each, from real payload shapes); `summarizeTool('Bash', {command: 'pnpm test --watch'})` → `'Bash: pnpm test --watch'`; `summarizeTool('Edit', {file_path: '/a/b/c.ts'})` → `'Edit: c.ts'`; long commands cut at 60 chars with `…`.
- [ ] **Step 2: Run** `pnpm vitest run packages/model` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** with guards, no casts.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(model): parse hook input into typed events`

### Task 2: Fleet reducer

**Files:**
- Create: `packages/model/src/fleet.ts`, `packages/model/src/fleet.test.ts`

**Interfaces:**
- Consumes: `HookEvent` (Task 1), `Agent` (M0).
- Produces:
  - `interface FleetState { readonly agents: Readonly<Record<string, Agent>>; readonly history: readonly Agent[]; readonly today: { readonly shipped: number; readonly failed: number }; readonly sources: Readonly<Record<string, 'hook' | 'poll'>> }`
  - `EMPTY_FLEET: FleetState`
  - `type Place = { repo: Agent['repo']; place: Agent['place'] }` and `type PlaceResolver = (cwd: string) => Place` (sync, cached by caller; the git lookup lives in Task 3).
  - `applyHookEvent(state: FleetState, event: HookEvent, now: number, resolve: PlaceResolver): FleetState`
  - `applyAgentsPoll(state: FleetState, polled: readonly PolledAgent[], now: number, resolve: PlaceResolver): FleetState`, with `interface PolledAgent { sessionId: string; cwd: string; name: string; status: 'busy' | 'idle' | string; startedAt: number; pid: number; kind: string }`
  - `pruneStale(state: FleetState, now: number, alive: (pid: number) => boolean): FleetState` — removes sessions quiet ≥ 10 min whose process is gone (spec 5.2).

Rules (spec 5.2 table, plus calls below):
- Unknown session on any event: create it (Review Focus 1). `name` = `sessionTitle` ?? basename of `cwd`.
- `UserPromptSubmit`: if the session is in history (ended turn), move it back to `agents`, clear `endedAt`.
- `PreToolUse`: `currentStep = summarizeTool`, `lastStepAt = now`, `toolCalls + 1`, push to `recentSteps` (cap 6), clear `question`/`waitingSince`. With `agentId`: apply to the subagent `<sessionId>/<agentId>` instead, and still bump the session's `lastStepAt`.
- `PostToolUseFailure`: `errors + 1`.
- `PermissionRequest`: `question = 'Allow <summarizeTool>?'`, `waitingSince = now`. `Notification` with `notificationType` `permission_prompt`, `elicitation_dialog` or `agent_needs_input`: `question = message`. `idle_prompt`: no change.
- `PermissionDenied`: clear question.
- `SubagentStart`: create agent `kind: 'subagent'`, `id = <sessionId>/<agentId>`, `name = agentType`. `SubagentStop`: `endedAt = now`, move to history, `today.shipped + 1`.
- `TaskCreated`: session `tasks.total + 1`. `TaskCompleted`: `tasks.done + 1`.
- `Stop`: if no subagent of the session runs, `endedAt = now`, move to history, `today.shipped + 1`.
- `StopFailure`: `endedAt`, `failReason = error`, history, `today.failed + 1`.
- `SessionEnd`: remove the session and its subagents from `agents`; no count.
- Poll: add sessions not present; set `sources[id] = 'poll'`. For a session with `sources[id] === 'hook'`, the poll updates nothing (Review Focus 5). A polled session that disappears from the next poll and has source `poll` is removed.
- `history` keeps the newest 50. `today` resets when `now` crosses local midnight (spec 14: "today" since local midnight).

- [ ] **Step 1: Failing tests**, one per rule above, plus: `PreToolUse` for an unknown session creates it; same session from poll then hook appears once with source `hook`; a `Stop` while a subagent runs keeps the session in `agents`; `today` resets after midnight; history capped at 50.
- [ ] **Step 2: Run** `pnpm vitest run packages/model` — Expected: FAIL.
- [ ] **Step 3: Implement** as pure functions returning new objects.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(model): fleet reducer for hook events and agents poll`

### Task 3: `packages/claude-cli` and `packages/git`

**Files:**
- Create: `packages/claude-cli/{package.json,tsconfig.json,src/index.ts,src/agents.ts,src/plugins.ts,src/setup.ts,src/run.ts}` with tests next to each.
- Create: `packages/git/{package.json,tsconfig.json,src/index.ts,src/place.ts,src/place.test.ts}`
- Modify: root `tsconfig.json` references, `vitest.config.ts` (already globs `packages/*`).

**Interfaces:**
- Produces (`@fleet/claude-cli`):
  - `type Exec = (file: string, args: readonly string[]) => Promise<{ stdout: string }>`
  - `parseAgentsList(json: unknown): PolledAgent[]` (drops malformed rows)
  - `parsePluginList(json: unknown): InstalledPlugin[]` with `{ id: string; version: string; scope: string; enabled: boolean }`
  - `parseMarketplaceList(json: unknown): Marketplace[]` with `{ name: string; source: string }`
  - `listAgents(exec: Exec): Promise<PolledAgent[] | Error>`; `listPlugins`, `listMarketplaces` likewise. Never throw: return `Error` on spawn failure or bad JSON (Review Focus 4).
  - `type PartState = 'missing' | 'disabled' | 'outdated' | 'ready' | 'unknown'`
  - `interface SetupState { readonly extension: PartState; readonly reporter: PartState; readonly mod: PartState }`
  - `computeSetup(plugins: InstalledPlugin[] | Error, expectedVersion: string): SetupState` — plugin id `fleet@fleet-local`. Reporter and mod share the plugin (spec 5.3); mod pane option is M4, so `mod` mirrors `reporter` in M1. `extension` is always `ready` when computed inside the extension.
  - `installCommands(): readonly (readonly string[])[]` — `['claude','plugin','marketplace','add',<repo url or path>]`, `['claude','plugin','install','fleet@fleet-local']`.
- Produces (`@fleet/git`):
  - `type GitRun = (args: readonly string[], cwd: string) => string | null` (sync; `null` on failure)
  - `resolvePlace(cwd: string, run: GitRun): Place` — `git rev-parse --show-toplevel`, `--git-common-dir`, `branch --show-current`. Worktree when common dir is not `<toplevel>/.git`. Repo name = basename of the main repo root. Outside git: repo = basename of `cwd`, place = `{ kind: 'branch', name: '', path: cwd }`.

- [ ] **Step 1: Failing tests** — parse the real samples (`claude agents` row from spike S9; `claude plugin list` row); bad JSON → `Error`; exec rejecting → `Error`; `computeSetup` for missing, disabled, older version, ready, `Error` → `unknown`; `resolvePlace` for a main checkout, a linked worktree, and no git, using a real temp repo created in the test.
- [ ] **Step 2: Run** `pnpm vitest run packages/claude-cli packages/git` — Expected: FAIL.
- [ ] **Step 3: Implement.** `run.ts` holds the one `execFile` wrapper.
- [ ] **Step 4: Run** — Expected: PASS. `pnpm typecheck` clean.
- [ ] **Step 5: Commit** `feat: claude-cli and git packages`

### Task 4: Fleet service

**Files:**
- Create: `packages/fleet-service/{package.json,tsconfig.json,esbuild.mjs}`
- Create: `src/protocol.ts`, `src/discovery.ts`, `src/server.ts`, `src/main.ts`, `src/client.ts`, `src/start.ts`, tests `src/*.test.ts`
- Modify: root `package.json` build script to build packages with a `build` script too.

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `PROTOCOL_VERSION = 1`
  - Messages server→client: `{ type: 'snapshot', protocol, state: FleetState, setup: SetupState | null }`, `{ type: 'state', state: FleetState }`, `{ type: 'permission', requestId, sessionId, question }`. Client→server: `{ type: 'hello', protocol, role: 'view' | 'mod' }`, `{ type: 'answer', requestId, behavior: 'allow' | 'deny' }`. Full state on each change is fine at M1 size (call: diffs later if needed). `parseClientMessage(json: unknown)`.
  - `fleetHome(env: NodeJS.ProcessEnv): string` — `$FLEET_HOME` or `~/.claude-fleet`.
  - `interface ServiceInfo { port: number; token: string; pid: number; protocol: number }`; `writeServiceInfo(home, info)` (mode `0600`, atomic rename), `readServiceInfo(home): ServiceInfo | null`.
  - `startServer(options: { home: string; exec: Exec; gitRun: GitRun; pollMs: number; idleStopMs: number; permissionWaitMs: number; now?: () => number }): Promise<{ port: number; stop: () => Promise<void> }>`
  - HTTP, token in header `x-fleet-token`:
    - `GET /health` → `{ protocol, pid }`
    - `POST /hook` body = raw hook JSON → 204. Unparsable → 204 (never an error to the hook).
    - `POST /permission` → waits until a view answers or `permissionWaitMs` passes. Returns `{ behavior }` or `{}`. Returns `{}` at once when no `view` client is connected.
    - `POST /shutdown` → stops (used by a newer client, spec 5.1).
  - Single instance (Review Focus 3): on start, if `readServiceInfo` points to a live service with the same or newer protocol, exit 0. Bind first, then write the file.
  - `ensureService(home, serviceScript: string): Promise<ServiceInfo>` in `start.ts` — health-check the port file; if dead, `spawn(process.execPath, [serviceScript], { detached: true, stdio: 'ignore' }).unref()` and wait up to 5 s for a healthy file. If the running protocol is older, `POST /shutdown` first.
  - `connect(info, role, onMessage): FleetClient` in `client.ts` with `answer(requestId, behavior)` and `close()`.
  - `main.ts`: reads env, real `execFile` exec, polls every 3 s, idle stop 10 min, `--fake` adds the fake source (Task 7).

- [ ] **Step 1: Failing tests** (real server on port 0, temp `FLEET_HOME`, fake `exec`):
  - service file has mode `0600` and the token; request without token → 401;
  - `POST /hook` with `SessionStart` then a client `hello` → snapshot contains the session;
  - a poll result appears in the next `state` message;
  - `exec` returning `Error` → state still has hook data (Review Focus 4);
  - `/permission` with no view client returns `{}` in < 100 ms; with a view client, an `answer` returns `{ behavior: 'allow' }`; a second answer for the same request is ignored; timeout returns `{}`;
  - idle stop fires after `idleStopMs` with no clients and no agents;
  - `ensureService` called twice in parallel → one pid in the service file, both get the same port (Review Focus 3).
- [ ] **Step 2: Run** `pnpm vitest run packages/fleet-service` — Expected: FAIL.
- [ ] **Step 3: Implement.** `ws` 8.22.1 for the server and client. esbuild bundles `src/main.ts` to `dist/fleet-service.js` (cjs, node24, `ws` inlined).
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(fleet-service): local service with hooks, poll, websocket, permission wait`

### Task 5: Reporter plugin `claude-plugins/fleet`

**Files:**
- Create: `claude-plugins/fleet/.claude-plugin/plugin.json` (`name: fleet`, version `0.0.1`)
- Create: `claude-plugins/fleet/hooks/hooks.json` — one `command` hook per event in Task 1: `node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs"`, `timeout: 5`. `PermissionRequest`: `node ".../scripts/permission.mjs"`, `timeout: 130`.
- Create: `claude-plugins/fleet/scripts/report.mjs`, `scripts/permission.mjs`, `scripts/lib.mjs` (plain JS, Node built-ins only, JSDoc types checked by `tsc` with `checkJs`)
- Create: `.claude-plugin/marketplace.json` at repo root: marketplace `fleet-local`, plugin `fleet` at `./claude-plugins/fleet`.
- Create: `claude-plugins/fleet/README.md`
- Test: `claude-plugins/fleet/scripts/report.test.ts` (vitest; add `claude-plugins/*/scripts/**/*.test.ts` to the vitest include)

Behavior:
- `report.mjs`: read stdin, read the service file from `fleetHome`, `POST /hook` with `AbortSignal.timeout(800)`, exit 0 always, print nothing. On `SessionStart` with no live service and a bundled `bin/fleet-service.js` present: start it detached, do not wait.
- `permission.mjs`: `POST /permission` with timeout = `FLEET_PERMISSION_WAIT_MS` (default 120000) + 2 s. If `{ behavior }` comes back, print `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":...}}}` (deny adds `"message":"Denied from Fleet"`). Otherwise print nothing, exit 0.
- `bin/fleet-service.js` is a build output copied from Task 4, git-ignored in M1. Ruling: commit it at the first release.

- [ ] **Step 1: Failing tests** — spawn `report.mjs` with `FLEET_HOME` pointing at an empty dir: exits 0, no stdout, under 1000 ms (Review Focus 2); with a live test server: the server receives the event; `permission.mjs` against a server that answers allow prints the exact JSON; against no server prints nothing and exits 0.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** `claude plugin validate claude-plugins/fleet` passes.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(plugin): fleet reporter hooks and local marketplace`

### Task 6: Extension: service client and "Fleet: Check setup"

**Files:**
- Modify: `extensions/claude-fleet/package.json` (commands `fleet.checkSetup` "Fleet: Check setup", `fleet.showState` "Fleet: Show service state"; dependencies `@fleet/fleet-service`, `@fleet/claude-cli` as devDependencies since bundled)
- Modify: `extensions/claude-fleet/esbuild.mjs` — also copy `packages/fleet-service/dist/fleet-service.js` to `dist/fleet-service.js`.
- Create: `extensions/claude-fleet/src/service.ts`, `src/setup.ts`
- Modify: `extensions/claude-fleet/src/extension.ts`
- Modify: `scripts/lib/vsix-check.ts` — require `extension/dist/fleet-service.js`.
- Test: `extensions/claude-fleet/test/service.test.ts`

Behavior:
- On activation: `ensureService(fleetHome, dist/fleet-service.js)`, connect as `view`, log "Fleet service on port N, M agents" to the "Fleet" output channel. Failures log one line; the extension still activates.
- `fleet.showState`: writes the current agents (name, repo, place, `deriveState`, source) to the output channel and shows it.
- `fleet.checkSetup`: QuickPick with three rows (extension, reporter, mod) and their `PartState`. Picking a row that is not ready asks a modal "Run: <commands>?" and, on yes, runs `installCommands()` in a VS Code terminal so the user sees the output. Ruling: the panel setup card and chip are M2 (they live in the agent view); M1 ships the state and this command.

- [ ] **Step 1: Failing test** (extension host, `FLEET_HOME` in temp dir): after activation the service file exists and `/health` answers; command `fleet.showState` is registered; `fleet.checkSetup` is registered.
- [ ] **Step 2: Run** `pnpm test:ext` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check` — Expected: PASS. `pnpm package` passes with the new required file.
- [ ] **Step 5: Commit** `feat(extension): start the fleet service, show state, check setup`

### Task 7: Fake source, `pnpm dev`, docs, and the M1 proof

**Files:**
- Create: `packages/fleet-service/src/fake-source.ts` + test — emits hook events for 3 sessions in `api`, `web`, `infra` with subagents, one needing you, one near done, cycling every few seconds, in the sandbox repos (spec 9: fake source for dev).
- Modify: `scripts/dev.ts` — build the service, set `FLEET_HOME=<repo>/.dev/fleet-home` for the dev window, start the service with `--fake`, print the `claude --plugin-dir claude-plugins/fleet` line to load the reporter.
- Modify: `README.md`, `CONTRIBUTING.md`, `extensions/claude-fleet/README.md`, `CHANGELOG.md`.
- Create: `docs/m1-proof.md` — the end-to-end evidence.

- [ ] **Step 1: Failing test** for the fake source: after N ticks it has produced a needs-you session and a near session.
- [ ] **Step 2–4:** implement, run, pass.
- [ ] **Step 5: End-to-end proof (M1 done when).**
  - Without the reporter: start the built service with a temp `FLEET_HOME`; connect a client; Expected: this machine's running sessions from `claude agents` are in the snapshot.
  - With the reporter: `claude -p "reply ok" --model haiku --plugin-dir claude-plugins/fleet` with the same `FLEET_HOME`; Expected: the session appears with source `hook`, then moves to history with `today.shipped` = 1.
  - Record commands and output in `docs/m1-proof.md`.
- [ ] **Step 6:** `pnpm check` and `pnpm package` green. Commit `feat: fake source, dev wiring, docs, M1 proof`.

Owner check left for later (cannot run unattended): the interactive `PermissionRequest` proof (spec 5.2: dialog still works, late answer dropped, bounded wait). M2 shows Allow and Deny only after it.
