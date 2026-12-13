# Herd: one product from Fleet, Context and the task monitor

Date: 2026-12-03. Status: draft for owner approval.
It builds on the Fleet design (2026-11-26) and the Context catalog design (2026-11-30). Where they differ, this document wins.

## 1. Why

The v1.0.0 publish failed at the VS Code Marketplace step (run 46872358594):

> The extension 'claude-fleet' already exists in the Marketplace.

Another publisher holds `matte97p.claude-fleet`, with the exact display name "Fleet for Claude Code". Another holds `lntvan166.claude-context` as well.

The owner wants the work to be available to everyone. They also want one thing to install, not three: the all-agents view, the context catalog, and the single-job monitor, under one name.

The owner chose the name **Herd**. The name search on 2026-12-03 found the herding and fleet names crowded. The closest neighbour is Herdr, a popular multiplexer for coding agents that has its own Claude plugins and `/herdr`. The owner accepted that.

## 2. Decisions the owner made

| Topic | Decision |
|---|---|
| Name | **Herd** |
| Parts | **Agents**: every session. **Context**: what Claude can use. **Monitor**: one job, live. |
| Claude commands | `/herd`: the pane, which was `/fleet`. `/herd:context`: the catalog. `/herd:monitor`: the live task page. |
| Single-session views | Keep both and link them. The hook-fed session detail stays in the agents view and the pane. The task-monitor skill becomes `/herd:monitor`, and the session's row gets an **Open monitor** link to its page. |
| Packaging | Approach A (section 4): one VS Code extension and one Claude plugin, each offering the other. |
| Rename depth | A full rename: IDs, display names, settings, data folder, env vars, packages and code identifiers. Nobody outside this repo depends on the old names. |
| Publishing | It stays as decided on 2026-12-01: publisher `BnayaEshet`, Trusted Publishing (no token), `.github/workflows/publish.yml`, environment `marketplace`, the release channel. |

## 3. Goals, non-goals, anti-goals

**Goals**

- One VS Code Marketplace listing, `BnayaEshet.herd`, that publishes without a name clash.
- One Claude plugin, `herd`, that carries the hooks, the `/herd` pane, `/herd:context` and `/herd:monitor`.
- Everything that Fleet and Context do today keeps working under Herd.
- A session that runs a monitor page shows **Open monitor** in the VS Code agents view and in the `/herd` pane.

**Non-goals (later work)**

- Submitting the `herd` plugin to Anthropic's official plugin marketplace. It is a follow-up after the VS Code release, because it goes through Anthropic's review.
- Open VSX, which is still undecided.
- Any Context features inside Claude, or outside VS Code. `/herd:context` only opens the VS Code tab (section 6.3).
- New features in Agents or Context.

**Anti-goals: a failure even if it builds**

- Text a user can see still says "Fleet": a setting, a command title, a toast, the walkthrough or a README.
- The owner loses data from `~/.claude-fleet`: stats, history or the streak.
- One part stops working alone: the VS Code extension without the plugin, or the plugin without VS Code.
- The old `fleet@fleet-local` plugin and the new `herd` plugin both run on one machine and nobody notices.
- The **Open monitor** link opens any URL a session sends. Only claude.ai artifact links are accepted.

## 4. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| **A** | One VS Code extension with the Agents and Context tabs, plus one Claude plugin. VS Code setup installs the plugin with one click, and the pane offers the extension. | Two installs, each one click from the other. People who use only the terminal or Claude Desktop install only the plugin. | **Picked** |
| B | The VSIX carries the plugin files and registers them as a local Claude marketplace. | VS Code moves the extension to a new folder on every update, which breaks the registered path. Terminal-only users still need another way in. | Dropped |
| C | An extension pack: "Herd" installs "Herd Agents" and "Herd Context". | Two Marketplace names to keep free. It is not one product. | Dropped |

## 5. Names after the rename

| Thing | Before | After |
|---|---|---|
| VS Code extension ID | `BnayaEshet.claude-fleet`, `BnayaEshet.claude-context` | `BnayaEshet.herd` (free on 2026-12-03) |
| Display name | "Fleet for Claude Code", "Context for Claude Code" | **"Herd for Claude Code"** (free on 2026-12-03) |
| Extension folder | `extensions/claude-fleet`, `extensions/claude-context` | `extensions/herd` |
| Claude plugin | `claude-plugins/fleet`, plugin name `fleet` | `claude-plugins/herd`, plugin name `herd` |
| Plugin marketplace (`.claude-plugin/marketplace.json`) | `fleet-local` | `awesome-claude`, so the install ID is `herd@awesome-claude` *(builder's call: the repository's name leaves room for more plugins)* |
| Plugin option | `pluginConfigs.fleet.pane` | `pluginConfigs.herd.pane` |
| Packages | `@fleet/*`; `packages/fleet-service` | `@herd/*`; `packages/herd-service`; the root becomes `herd-monorepo` |
| Settings | `fleet.*` | `herd.*`: `herd.streak`, `herd.quietAfterSeconds`, `herd.experimental.answerFromView`, `herd.marketplaceSource` |
| Commands | `fleet.*` and `context.*` | `herd.*`. Palette category "Herd": "Herd: Open agents", "Herd: Open context", "Herd: Refresh context", "Herd: Check setup", "Herd: Show service state", "Herd: Go to the first agent that needs you", and the "Herd: Agents: …" key commands |
| URI | `vscode://BnayaEshet.claude-fleet/agents` | `vscode://BnayaEshet.herd/agents`, plus a new `vscode://BnayaEshet.herd/context` |
| Data folder | `~/.claude-fleet/` | `~/.claude-herd/` |
| Env vars | `FLEET_HOME`, `FLEET_CLAUDE`, `FLEET_PLUGIN_ID`, `FLEET_MARKETPLACE`, `FLEET_IDLE_STOP_MS`, `FLEET_PERMISSION_WAIT_MS`, `FLEET_FAKE_ROOT`, `FLEET_ID` | The same with `HERD_` |
| Add-on API | `FleetApi`, `extensionDependencies: ["BnayaEshet.claude-fleet"]` | `HerdApi`, `["BnayaEshet.herd"]`. API version 1 stays: nobody outside the repo uses it yet. |
| Output channel, walkthrough, status bar tooltip | "Fleet" | "Herd" |
| Code identifiers | `FleetCore`, `EMPTY_FLEET`, and so on | `HerdCore`, `EMPTY_HERD`, and so on *(builder's call: a mechanical rename keeps grep honest)* |

History stays as written. `docs/` specs, proofs, handoffs, research and spikes, and `CHANGELOG.md` entries before Herd, keep their old names. The root `README.md`, `CONTRIBUTING.md`, every package README, and every manifest change.

## 6. What changes besides names

### 6.1 One VS Code extension

`extensions/herd` holds what `claude-fleet` and `claude-context` hold today:

- **Agents tab:** today's agent view, status bar, setup card, walkthrough, add-on API and service connection.
- **Context tab:** today's catalog panel, loader, actions, store and usage.

The extension activates on startup, as Fleet does now. The Context code and its webview load only when the Context tab opens or `herd.openContext` runs, so startup stays as fast as Fleet's.

Context still gets usage from the service's `GET /usage`, with the one-time import as the fallback. It now shares the extension's own service connection instead of reading `service.json` itself *(builder's call)*.

`example-addon` depends on `BnayaEshet.herd` and uses `HerdApi`.

### 6.2 Claude plugin `herd`

| Part | Was | Now |
|---|---|---|
| Hooks | `fleet` reporter | Same hooks, sent to the Herd service |
| Pane | `/fleet` (mod command `fleet`) | `/herd` (mod command `herd`). The ⧉ button opens `vscode://BnayaEshet.herd/agents` |
| Status line | `✻ 3 running · ? 1` | Unchanged |
| Context | none | `/herd:context` (6.3) |
| Monitor | skill `task-monitor` | Skill folder `monitor`, invoked as `/herd:monitor`. Its description keeps its natural triggers ("live progress page", "task monitor", …), so Claude still offers it without the command |

### 6.3 `/herd:context` in this release

The owner decided on 2026-12-03 that Context lives in VS Code only.

- **VS Code with Herd installed:** `/herd:context` opens the Context tab through `vscode://BnayaEshet.herd/context`, as ⧉ does for agents.
- **VS Code installed, Herd missing:** it says so in one line and shows how to get Herd, the same text as the pane's ⧉ in that case. Nothing installs without the user's press.
- **No VS Code:** it says in one line that the Context view needs VS Code. There is no summary, no catalog and no `claude plugin` command.

### 6.4 Monitor link

1. When the monitor page is published, the skill runs `node "${CLAUDE_PLUGIN_ROOT}/scripts/monitor-link.mjs" <session-id> <url>`. The script reads `~/.claude-herd/service.json` and calls a new service route, `POST /monitor`, with `{sessionId, url}`. It does nothing if no service runs, like the hooks.
2. The service accepts only `https://claude.ai/` URLs with an artifact path, and refuses everything else. It stores the URL on the session. The URL appears in the snapshot as the agent's `monitorUrl`, and it ends with the session.
3. In the VS Code agents view, an expanded ribbon with a `monitorUrl` shows **Open monitor**, which calls `vscode.env.openExternal`. In the `/herd` pane, the detail of that agent shows the link.
4. A later session that reuses the page (skill step 5) reports it again.

*Builder to verify:* how the skill learns its session ID. The first choice is the `${CLAUDE_SESSION_ID}` substitution in skill content. If Claude Code does not offer it, fall back to a `PostToolUse` hook on the Artifact publish that reports the URL with the hook's `session_id`. Write down which was used.

### 6.5 Moving from Fleet on the owner's machine

- **Data folder:** on first start, if `~/.claude-herd` is missing and `~/.claude-fleet` exists, the service moves it in one rename, keeping `stats.json`, `history.json`, `agents/` and `service.json` (with a fresh token). It never deletes, and it never merges two existing folders.
- **Settings:** once, on first activation, every `fleet.*` value in user settings is copied to `herd.*`, if that key has no value yet. The old keys stay where they are.
- **Old plugin:** setup detects `fleet@fleet-local` and shows "Remove the old Fleet plugin" with the exact `claude plugin uninstall` command. Nothing is removed without a click.
- **Old extensions:** the README tells the owner to uninstall the local `claude-fleet` and `claude-context` builds, which were never on the Marketplace.

### 6.6 Release

- `scripts/release-check.ts`: `PUBLISHED = ['herd']`.
- `publish.yml`: the artifact and `vsce publish` use `dist/herd-*.vsix`. The Trusted Publishing policy names the publisher, repository, workflow and environment, not the extension, so it needs no change. *Builder to verify on the Marketplace page before tagging.*
- **Version:** Herd launches as **v1.0.0**. The owner decided this on 2026-12-03, choosing to delete the old releases.
  - **Before the Herd tag:** delete the GitHub releases and tags `v1.0.0` (the old Fleet and Context VSIX files) and `v0.1.0` (pre-release), on GitHub and locally. Neither ever reached the Marketplace.
  - **Then:** set every published manifest (`extensions/herd`, `claude-plugins/herd/.claude-plugin/plugin.json`) to `1.0.0`, and tag `v1.0.0` on the commit that holds Herd.
- **Changelog:** one Herd changelog at `extensions/herd/CHANGELOG.md`. Its first entry says that Herd joins Fleet and Context, and that neither was published under its old name.

## 7. Constraints

- Only documented Claude Code interfaces, as before. Nothing leaves the machine except what the user publishes as a monitor page.
- The service listens on `127.0.0.1` only, with an owner-only token file.
- `engines.vscode` stays `^1.148.0` (current stable on 2026-12-03 is 1.149.0).
- `pnpm check` and `pnpm check:mod` pass. The generated plugin files (`bin`, `hooks/lib`) are rebuilt and committed.
- Existing tests move with their code, and their IDs are renamed. New tests cover:
  - the URL guard on `POST /monitor`;
  - the data folder move;
  - the one-time settings copy;
  - the old-plugin detection;
  - `vscode://…/context`.

## 8. What is left to the builder

- The order of work, and how to split it into commits.
- The internal layout of `extensions/herd/src`, for example `agents/` and `context/`.
- The exact copy of new strings, kept in the house style (short, plain sentences).
- Icon: reuse the Fleet icon until the owner gives a Herd one.

## 9. Owner answers (2026-12-03)

- **Q1. `/herd:context` outside VS Code:** ignore it. It only opens the VS Code Context tab (6.3).
- **Q2. Version and the old releases:** delete the old releases and tags `v1.0.0` and `v0.1.0`, and launch Herd as v1.0.0 (6.6).
