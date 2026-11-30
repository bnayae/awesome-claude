# M3 Follow-up: First-party Features on the Registries, and Saved History

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Close the spec 8 gap the M3 review found (ruling I7, owner approved the follow-up on 2026-11-30): the service connection is an agent source, Pin and Open chat are agent actions, a "new window" opener exists, Streak and Fastest are badge stats. Also save the history list (spec 5.1).

**Spec:** [design](../specs/2026-11-26-claude-fleet-design.md) sections 5.1, 6.4, 6.5, 8. Builds on [M3 plan](2026-11-30-m3-badge-and-api.md).

## Global Constraints

- First-party features use the same registries as add-ons (spec 8). Built-in ids start with `fleet.` and are reserved (M3 fix I4).
- Agents from the built-in `fleet.service` source keep their ids (no prefix): the service is the primary source, and its ids are Claude session ids that openers and Stop need.
- Badge card order stays as spec 6.5: Shipped, Success %, Streak, Fastest, Agent time, Tokens; add-on rows after.
- Expanded ribbon Actions keep the spec 6.4 order: Pin, Open chat, Stop, then add-on actions.
- Saved files: mode 0600, write by rename, ordered migrations, never overwrite an unreadable or newer file (as `stats.json`).
- No change to API version 1's types.

## Review Focus

1. The service restarts while history exists: history comes back from the file, and a revived session is not shown twice. Test in Task 3.
2. With the `fleet.service` source removed or failing, the view shows other sources' agents and a calm empty state, never a crash. Test in Task 1.
3. Pin toggled from the action keeps working with `p` and the stored UI state. Test in Task 2.

---

### Task 1: The service connection as the built-in agent source `fleet.service`

**Files:** `extensions/claude-fleet/src/registry.ts` (+ test), `builtins.ts`, `core.ts`

- `withSources(meta: FleetState, registries, safe)`: agents come only from sources; sources whose id starts with `fleet.` keep their agent ids; the rest get `<sourceId>:`. `meta` gives history, today, sources, pids, kinds.
- `builtins.ts` registers `fleet.service` (agents = `connection.state.agents`, onDidChange = connection change).
- `isSourceAgent(id)` stays true only for add-on sources.
- [ ] Tests: service agents keep ids; add-on agents prefixed; with `fleet.service` disposed, add-on agents still show and no throw; RED→GREEN. Commit `refactor: the service is the built-in agent source`.

### Task 2: Pin and Open chat as actions; the "new window" opener

**Files:** `builtins.ts`, `agent-view-panel.ts`, `packages/webview-agent-view/src/app.ts`, `messages.ts` (+ tests)

- Actions `fleet.pin` (all agents; run → host message `{ type: 'toggle-pin', id }` to the view) and `fleet.openChat` (sessions and subagents whose session has a default opener; run → `core.openChat`). Order in the view: `fleet.pin`, `fleet.openChat`, `fleet.stop`, then add-ons; the view labels `fleet.pin` "Pin" or "Unpin" from its pinned list.
- Opener `fleet.newWindow` ("new window", priority −5, sessions outside this window's folders): opens the session folder with `vscode.openFolder` and `forceNewWindow`. It is not the default: spike S1's "then open the chat there" is still unproven.
- The needs-you strip keeps its own Open chat button.
- [ ] Tests (webview): built-in action buttons in spec order; Pin label follows pinned state; `toggle-pin` from the host toggles and posts `ui`. Ext test: the API lists `fleet.pin`, `fleet.openChat`, `fleet.newWindow`. RED→GREEN. Commit `feat: Pin, Open chat and new window through the registries`.

### Task 3: Streak and Fastest as badge stats; saved history

**Files:** `builtins.ts`, `registry.ts` (stat rows carry `id`), `webview-agent-view/src/app.ts`; `packages/fleet-service/src/history-store.ts` (+ test), `server.ts` (+ test), `packages/model/src/fleet.ts` (export a history guard)

- Built-in badge stats `fleet.streak` (`🔥 N days`) and `fleet.fastest` (`⚡ 1m 12s`, hidden when none). The card shows Shipped, Success, built-in rows, Agent time, Tokens, add-on rows.
- `history.json` `{ version: 1, history: Agent[] }`, newest first, at most 50, loaded at service start into `state.history`, saved 2 s after a change and on stop. Malformed entries dropped; unreadable or newer files never overwritten (same rules as `stats.json`).
- [ ] Tests: card order with built-in and add-on rows; history round trip, corrupt and newer file; service restart brings history back and a revived session appears once. RED→GREEN. `pnpm check`, `pnpm package` green. Commit `feat: badge stats through the registry; saved history`.
- [ ] Docs: CHANGELOG entries; CONTRIBUTING registry table notes the built-ins.
