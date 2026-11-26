# Feature research and monorepo recommendation

Date: 2026-11-26. Status: research only. Nothing is built yet.

This document answers four questions:

1. What can a third-party VS Code extension do with Claude Code on supported interfaces?
2. What do users want, measured by public signal?
3. Which features should we build, and in which order?
4. How should the monorepo be structured?

## 1. Summary

- The official extension (`anthropic.claude-code`) already has a session list, status filters, an agent map, and dialogs for plugins, skills, MCP, and memory. VS Code also ships its own Agents window. Rebuilding the chat has low value.
- The real gap is the fleet level: many repos and many worktrees from one master workspace. VS Code states that multi-root agent sessions are "not yet supported" (microsoft/vscode#311148).
- The official extension has no extension API. A VS Code extension must be built beside it.
- Mods are the one supported way to add panes, commands, and status inside Claude's own interface. One mod runs in the terminal, in Desktop, in the VS Code chat panel, and on mobile.
- Every core feature has a documented interface: hooks, `claude agents --json`, `claude plugin ... --json`, the Agent SDK session functions, and plain `git worktree`.
- Recommendation: build a companion "fleet shell". It owns repos, worktrees, status, notifications, review, and plugin management. It hands the conversation to the official extension or to a terminal. Keep a seam so that an own chat view can be added later.

This recommendation is a subset of the request. The request asks for all Claude Code functions of Claude Desktop inside VS Code. Section 4 shows which Desktop functions are covered, which come later, and which are left out.

## 2. Reading of the request

These points were unclear in the request. This is how they are read here. Correct them if wrong.

| Term in request | Reading |
|---|---|
| "mods" | Claude Code mods: JS/TS plugins that add panes, commands, and status to Claude's own interface. |
| "Claude app" | Claude Desktop, "Code" tab. |
| "Kelso" | Cursor and Kilo Code. Both were researched. It may also mean Kiro, which was not researched. |
| "in Fit" | In VS Code. |

## 3. What is technically possible

Rows marked "Documented" come from `code.claude.com/docs` pages fetched on 2026-11-26. See section 13 for the pages.

| Need | Interface | Stability |
|---|---|---|
| Live status of every session on the machine | Hooks with `type: "http"` post `session_id`, `cwd`, `hook_event_name` to a localhost server. Events include `SessionStart`, `Notification`, `PermissionRequest`, `Stop`, `SubagentStop`, `WorktreeCreate`, `WorktreeRemove`, `SessionEnd`. | Documented |
| List background sessions | `claude agents --json --all`, plus `claude logs`, `attach`, `stop`, `respawn`, `rm` | Documented, research preview |
| List and read past sessions | Agent SDK: `listSessions({ dir, includeWorktrees })`, `getSessionMessages`, `getSessionInfo`, `renameSession`, `tagSession`, `forkSession` | Documented |
| Start a session | `claude -p --output-format stream-json`, `claude --bg`, or SDK `query()` | Documented |
| Worktrees | `claude -w <name>` creates `.claude/worktrees/<name>`. `git worktree add` for an existing branch. `.worktreeinclude` copies ignored files. | Documented |
| Plugins and marketplaces | `claude plugin install/uninstall/enable/disable/update/list --json`, `claude plugin marketplace add/list/remove/update --json` | Documented |
| Skills and subagents | Files in `~/.claude/skills`, `.claude/skills`, `~/.claude/agents`, `.claude/agents`, and plugin folders | Documented |
| Open the official chat | URI `vscode://anthropic.claude-code/open?prompt=&session=` and command `claude-vscode.sidebar.open` | Documented |
| Add user interface inside Claude's own window | Mods. See below. | Documented |
| Call into the official extension from another extension | No extension API exists | Not possible |

Do not depend on these. The documentation calls them internal or unstable:

- The format of `~/.claude/projects/**/*.jsonl` transcripts.
- `~/.claude/jobs/*/state.json`, `~/.claude/daemon/roster.json`, `~/.claude/sessions/*`.
- The format of `installed_plugins.json`.
- The IDE lock file in `~/.claude/ide/`.
- ACP. The request anthropics/claude-code#6686 (437 votes) was closed as not planned.

### Mods

A mod is a plugin with a hooks module. It runs inside each Claude Code session. This was read from the mod API reference that ships with Claude Code 2.1.332 on this machine. It was not tested.

- A mod can open a pane, add a row above the prompt, set a status line entry, show a toast, send a native notification, and register a slash command.
- A mod sees events such as `session.start`, `prompt.submit`, `tool.call`, and `turn.step`.
- The API has `$.session.info`, `$.session.usage`, `$.vcs.status`, `$.vcs.isolate`, `$.agent.list`, `$.process.spawn`, and network access.
- Each render event names its surface: `terminal`, `desktop`, `vscode`, or `mobile`.

What this means for the project:

- A mod is the way to support Desktop and the VS Code chat panel with one piece of code.
- A mod can report session status and usage from inside the session. This is a second path beside hooks.
- A mod cannot show a view across sessions by itself. It lives inside one session. The fleet view still needs the VS Code extension and a small local service.

### Risk: authentication terms

The Agent SDK overview says: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products."

- If the extension embeds the SDK and runs agents itself, it needs API key authentication.
- If the extension starts the user's own installed `claude` command, the user's own login is used by their own tool. The sentence above does not address this case. This reading is not verified. Check the terms before any public release.

The recommended design starts the user's own `claude` command. It does not offer a login.

### Risk: product name

The repository name is close to Anthropic's product name "Claude Code for VS Code". The SDK branding rules restrict use of the name "Claude Code". Choose a neutral name before publishing to the Marketplace. This does not block development.

## 4. Parity: Desktop against the official VS Code extension

Source: `code.claude.com/docs/en/desktop` and `/vs-code`. The Desktop page was read to 200,000 of 231,000 characters.

Desktop has these. The official VS Code extension does not, or only in part. The last column shows where each one lands in this plan.

| # | Desktop function | Plan |
|---|---|---|
| 1 | Worktree switch at session start, and a choice between worktree and branch | F3, P0 |
| 2 | Multi-repo sessions and "Add folder" | F1 and F2, P0 |
| 3 | Operating system notifications when a session finishes | F5, P0 |
| 4 | A graphical "Customize / Plugins" sidebar | F10, P1 |
| 5 | Comments on single diff lines | F11, P1 |
| 6 | PR auto-fix and "merge when ready" | F14, P1 for PR state. Auto-fix and merge come later. |
| 7 | SSH and WSL targets | F20, P2 |
| 8 | Dev server preview from `.claude/launch.json` | F21, P2 |
| 9 | Browser pane with a screenshot verification loop | F26, P3 |
| 10 | Cloud sessions that continue after the app closes | Not planned. See "Do not build". |

The VS Code extension has these and Desktop does not: checkpoints and `/fork`, status filters, the agent map, `/memory` and instruction dialogs, `/usage` with per-skill cost, voice dictation, and "Fix with Claude Code" quick fixes. The plan keeps them by handing the conversation to the official extension.

## 5. What users want

Method: GitHub issue search on `anthropics/claude-code` sorted by votes, the Marketplace gallery API, the latest 100 of 865 reviews of the official extension, GitHub stars, and Hacker News. Reddit and X could not be sampled.

Strongest open demand:

| Demand | Signal |
|---|---|
| Session-level diff review | #33932 with 227 votes, plus 73 and 95 on related issues. Top complaint in reviews. |
| Usage, quota, and context always visible | About 188,000 installs across 18 third-party extensions. `ccusage` has 19,601 stars. Anthropic closed the request as not planned. |
| Parallel sessions with a worktree each | Stars: vibe-kanban 28,826, opcode 22,467, Paradev 16,708, claude-squad 8,870. Issues with 89, 74, 38, 34, and 33 votes. |
| Notifications that name the session | #57230 with 57 votes. About 76,000 installs of notifier extensions. Hacker News thread with 132 points. |
| Reliable session management | 115, 52, 51, and 21 votes. About 77,000 installs of history extensions. |
| Multi-root working directory choice | #36949 with 67 votes, #12808 with 51. |
| Per-skill and per-plugin switches | #14920 with 103 votes, #18949 with 74. |

What users dislike. Avoid these:

- Automatic worktree creation without asking (110 and 79 votes).
- Automatic attachment of the open file (275 and 102 votes).
- Panels that take focus or open at startup (62 votes).
- Tools that delete a worktree with unsaved work (Cursor forum reports).
- Frequent forced updates and restarts.
- Closed source and forced login.

Signal that is weak:

- Demand for multi-agent management inside VS Code is low in issues (33 and 21 votes). It shows mostly in the stars of standalone tools.
- Several tools in this space ended in 2026 (Roo Code, Crystal, Vibe Kanban). Some dates are not verified.

## 6. Design principles

Each principle is taken from a product that proves it.

1. Wrap the agent, do not replace it. (Zed, Claude Code agent view)
2. Use one status vocabulary: Working, Needs input, Ready for review, Completed, Failed, Stopped. (Claude Code)
3. Sort by "needs me", not by time. (VS Code Inbox)
4. Isolation is an explicit choice at session start: worktree or branch. Never create a worktree silently.
5. Never delete work silently. Remove only clean worktrees. Ask for the rest. (Claude Code)
6. Keep the worktree setup contract in the repository: setup script, files to copy, port range. (Conductor, Kilo, Cursor)
7. Describe the multi-repo workspace in one file that lives in git. (Warp)
8. Every action is a command with a key binding. One searchable menu is the single entry point. (Omarchy, cmux)
9. Name commands `<group>.<verb>`. Menu items are thin wrappers over commands. (Omarchy)
10. Ship working defaults. Keep a user layer that merges over the defaults. (Omarchy)
11. Change stored state only through ordered migrations that run once. (Omarchy)
12. Show the install scope and the destination before any write. (Kilo Marketplace)
13. Use native VS Code controls first: TreeView, QuickPick, StatusBar. Use a webview only where a rich view is required. (VS Code UX guidelines)
14. Stay quiet: no focus stealing, no startup popup.
15. Expose the extension's own actions as commands and later as MCP tools, so that agents can manage agents. (Warp)

## 7. Feature list

How to read the tables:

- Signal: Strong, Medium, or Weak public demand, with the numbers. "Ask" means the request names it and no public signal was measured.
- Exists today: what the official extension (Ext), the VS Code Agents window (AW), or Desktop (Desk) already does.
- Effort: S is days, M is one to two weeks, L is more.

Priority follows the stated need first: one master workspace over many repos and worktrees. The two strongest community items, diff review and usage display, are in P1 because they build on the P0 shell.

### P0: core shell

| ID | Feature | Signal | Exists today | Interface | Effort |
|---|---|---|---|---|---|
| F1 | Fleet view: all sessions across repos and worktrees, grouped by repo then worktree, sorted by "needs me" | Medium. Strong in stars of standalone tools, weak in VS Code issues (33, 21). Multi-root: 67, 51. | Ext: list for one window. AW: one workspace, multi-root not supported. Desk: sidebar. | http hooks, `claude agents --json`, SDK `listSessions` | M |
| F2 | Workspace manifest: one file in git that lists target repos, base branch, isolation mode, setup script, files to copy | Ask. Prior art: Warp, Conductor, Kilo. | None | Own file format | M |
| F3 | Session launcher: choose repo, then "new worktree" or "branch", then base branch | Medium. 89, 74, 38, 34, 33 votes. | Desk: yes. AW: yes, for the open workspace. Ext: "Open worktree" button only. | `git worktree add`, `claude -w` | M |
| F4 | Safe cleanup: archive a session and remove its worktree only when clean | Medium. Data-loss reports on the Cursor forum. | Claude Code removes clean worktrees on exit. | `git worktree remove`, `git status` | S |
| F5 | Attention notifications that name the session, plus a status bar counter | Strong. 57 votes, about 76,000 installs, HN 132 points. | Desk: yes. Ext: tab dots only. | `Notification`, `PermissionRequest`, `Stop` hooks | S |
| F6 | Open a session: in the official chat, in a terminal, or in a new window on the worktree | Ask | Not applicable | URI handler, `claude attach`, `code <folder>` | S |
| F7 | Extension API: registries for session sources, session openers, session actions, tree decorations | Ask (open for extension) | Ext has no API | `activate()` exports | M |
| F8 | Command menu: one QuickPick with every action | Ask (usability). Prior art: Omarchy. | None | VS Code commands | S |
| F9 | Status reporter: a Claude Code plugin in this repo that reports session events to the extension | Needed by F1 and F5 | None | Plugin hooks, or a mod | S |

### P1: first add-ons

| ID | Feature | Signal | Exists today | Interface | Effort |
|---|---|---|---|---|---|
| F10 | Plugin, marketplace, and skill manager: one tree over all scopes and all repos, install, enable, disable, update, per-skill switch | Medium. 165, 103, 74 votes. | Ext: `/plugins` and `/skills` dialogs. Desk: Customize sidebar. AW: agent plugins. | `claude plugin ... --json` | M |
| F11 | Session review: diff of worktree against base branch in the native diff editor, with line comments sent back to the agent | Strong. 227, 73, 95 votes. Top review complaint. | Ext: `/diff` and per-change accept or reject. Desk: line comments. | `git diff`, VS Code diff editor, `claude --resume` | L |
| F12 | Usage and context in the status bar | Strong. About 188,000 installs. Anthropic will not build it. | Ext: `/usage` dialog only. | Mod API `$.session.usage` (seen, not tested). SDK result messages. | M |
| F13 | Session management: rename, tag, archive, search | Medium. 115, 52, 51 votes. About 77,000 installs. | Ext: partial. Reviews report lost history. | SDK `renameSession`, `tagSession` | M |
| F14 | PR state on the session row, and "create PR". Later: auto-fix and merge when ready. | Weak. Not measured in issues. | Desk: yes. Kilo: PR badges. | `gh` CLI | M |
| F15 | Fleet mod: a pane and a status entry inside Claude's own interface, in Desktop, the VS Code chat panel, and the terminal | Ask (mods and Claude app) | None | Mod API | M |

### P2: later

| ID | Feature | Signal | Note |
|---|---|---|---|
| F16 | Worktree setup contract: setup script, `.worktreeinclude`, port range per worktree | Weak. Prior art: Conductor, Kilo, Cursor. | Extends F2 |
| F17 | Subagent definition browser and editor | Not measured | Ext shows running subagents, not definitions |
| F18 | MCP server and CLI for the extension's own actions | Weak. Prior art: Warp, cmux. | Agents manage agents |
| F19 | Cost and outcome record per session | Weak. Prior art: Warp. | Needs F12 |
| F20 | Remote hosts: verify that the extension works over Remote SSH, WSL, and containers | Not measured | VS Code Remote covers the transport |
| F21 | Dev server preview per worktree | Weak | Desktop parity. Large effort. |
| F22 | Board view with stages (webview) | Weak inside VS Code | Strong only for standalone tools |

### P3: needs a separate decision

| ID | Feature | Signal | Why it waits |
|---|---|---|---|
| F23 | Own chat view on the Agent SDK | Medium. 596,000 installs of a third-party chat. | Needs API key authentication. Duplicates the official extension. |
| F24 | Account and profile switching | Medium. #55621 with 88 votes. | No supported interface found. |
| F25 | Phone access | Medium. happy has 24,842 stars. | Official Remote Control exists. Add only a shortcut. |
| F26 | Browser pane with screenshot verification | Medium. #57034 with 55 votes. | Large effort. The official path is a Chrome extension. |

### Do not build

- Cloud sessions. They run on Anthropic's service. No third-party interface was found. The official extension can already resume them.
- ACP integration. Anthropic closed the request.
- VS Code chat participants. Deprecated.
- Copilot handoffs. Announced for removal.
- Any core feature that reads transcript files directly.
- Automatic worktree creation without a question.

## 8. Approaches

### A. Companion fleet shell

The extension has no chat of its own. It owns repos, worktrees, status, notifications, review, and plugin management. A click on a session opens the official chat, a terminal, or a new window.

- Good: uses only documented interfaces. Uses the user's own `claude` login. Fills the real gap. Smallest effort.
- Bad: the conversation experience belongs to Anthropic.
- Bad: the hand-off to the official chat is not tested. The official extension cannot choose a working directory in a multi-root window (#36949, #12808). The URI may fail for a session whose folder is outside the current window. The fallback is a terminal attached to the session, or a new VS Code window on the worktree folder.

### B. Full client

The extension has its own chat webview on the Agent SDK.

- Good: full control of the experience. Desktop parity is possible in one window. No dependence on the hand-off.
- Bad: API key only under current terms. Rebuilds what the official extension has. Large effort. High maintenance with each Claude Code release.

### C. Companion now, chat later (recommended)

Same as A. The core API includes a "session opener" registry. The official chat, the terminal, and "new window" are the first three openers. An own chat view can be added later as an add-on without a change to the core.

It costs almost nothing more than A and keeps B open.

### Support for Desktop and mods

This is an open decision. Two levels are possible:

1. Report only. The status reporter (F9) runs in every session, so sessions started in Desktop appear in the VS Code fleet view. Whether hooks fire for Desktop sessions is not tested.
2. Report and show. The fleet mod (F15) also draws a pane and a status entry inside Desktop and inside the VS Code chat panel.

Level 1 is part of P0. Level 2 is F15 in P1.

## 9. Monorepo structure

The folder split `extensions/*` and `packages/*` follows `microsoft/vscode-containers` and `vuejs/language-tools`. The core-plus-add-on pattern follows `forcedotcom/salesforcedx-vscode`, which ships each feature as its own extension. Bundling the first-party features into one VSIX is a choice made in this document. No reference repository was found that does exactly this.

```
extensions/
  claude-fleet/          the product extension (working name)
  example-addon/         small add-on that uses the public API; proves the seam
packages/
  api/                   public types and getApi() helper; published to npm
  core/                  registries, session model, status state machine
  claude-cli/            typed wrapper for `claude agents`, `claude plugin`, spawn
  git/                   worktree and branch operations
  feature-fleet/         F1, F5, F6
  feature-launcher/      F2, F3, F4
  feature-plugins/       F10
  shared/                pure helpers
claude-plugins/
  fleet-reporter/        Claude Code plugin that reports session events (F9)
  fleet-mod/             mod with a pane and a status entry (F15)
.claude-plugin/
  marketplace.json       makes this repo a plugin marketplace
scripts/
  dev.mjs                watch build, then launch an isolated dev host
sandbox/                 sample multi-repo workspace that the dev host opens
docs/
```

How the open/closed rule is met:

- `packages/api` defines the registries. The extension returns this API from `activate()`.
- First-party features are packages. They register through the same API that outside add-ons use. They are bundled into one VSIX, so the user installs one extension.
- An outside add-on is a separate extension. It declares `extensionDependencies` on the core and registers in its own `activate()`.
- `example-addon` is built and tested in CI. It fails when the public API breaks.

Other ways that were considered:

- One extension per feature from the first day (the Salesforce way). This proves the seam but gives the user many installs and forces API versioning too early.
- One extension with no public API. Fastest, but outside contributors cannot extend it. This fails the stated goal.

### Tooling

| Topic | Choice | Reason |
|---|---|---|
| Package manager | pnpm workspaces | Requested. Used by the reference repos. |
| Extension bundler | esbuild | The official bundling guide documents it. |
| Webview bundler | Vite, added only when a webview is needed | Used by the large AI extensions. |
| Packaging | Bundle everything, then `vsce package --no-dependencies` | `vsce` does not support pnpm (issue #421 closed as not planned). |
| Task runner | Plain `pnpm -r` and `--filter`, plus `tsc -b` project references | Add turbo only when builds are slow. |
| Unit tests | vitest | For code that does not import `vscode`. |
| Integration tests | `@vscode/test-cli` | Official. |
| End-to-end tests | Playwright, a small number | Used by GitLens and Salesforce. |
| Versions | changesets for normal releases | Marketplace pre-release uses odd minor numbers, not semver tags. |
| Publishing | Build one VSIX, publish with `vsce` and `ovsx` | Open VSX serves Cursor, Windsurf, and VSCodium. |

### Developer workflow

```
pnpm install
pnpm dev          # watch build, then open an isolated VS Code window with the extension loaded
pnpm dev --only <feature>
pnpm test         # vitest + vscode-test
pnpm check        # lint + typecheck + build + test
pnpm package      # VSIX files in dist/
```

`pnpm dev` starts VS Code with its own `--user-data-dir` and `--extensions-dir` inside `.dev/`. Without this, a running VS Code window ignores `--extensionDevelopmentPath`. The flag can be repeated to load several extensions.

## 10. Official Anthropic plugins for this repository

All are in the `claude-plugins-official` marketplace.

| Plugin | Use here | When |
|---|---|---|
| `plugin-dev` | Build the `fleet-reporter` plugin and the marketplace manifest | With F9 |
| `skill-creator` | Write project skills, for example "add a feature package" | After the scaffold |
| `agent-sdk-dev` | Check Agent SDK usage in `packages/claude-cli` | With F1 |
| `typescript-lsp` | Code navigation for the agent | From the first day |
| `claude-code-setup` | Recommend hooks, skills, and subagents for this code base. Read-only. | After the scaffold. It needs code to analyse. |
| `claude-md-management` | Keep `CLAUDE.md` current | After the scaffold |
| `hookify` | Turn repeated mistakes into hooks | As needed |
| `pr-review-toolkit`, `security-guidance` | Review before merge | From the first PR |
| `theme-examples` | Reference code for mods (F15) | With F15 |

The built-in `plugin-authoring` skill covers mod development.

## 11. Spikes before the design is final

Each spike is a small throwaway test. The result can change the design.

| # | Question | If the answer is no |
|---|---|---|
| S1 | Does `vscode://anthropic.claude-code/open?session=` open a session whose folder is outside the current window? | The default opener becomes a terminal or a new window. Approach B gains weight. |
| S2 | Can a plugin ship a hook that posts to localhost with `type: "http"`? The local `plugin-dev` documentation shows only `command` and `prompt` hooks. | Use a `command` hook that posts to localhost, or use a mod. |
| S3 | Do hooks from a user-level plugin fire for sessions started in Desktop and in the official extension? | Desktop sessions are missing from the fleet view until F15 exists. |
| S4 | Do two development extensions with an `extensionDependencies` link load in one dev host, and how does reload behave after a rebuild? | Change `scripts/dev.mjs`, or test the add-on from a packaged VSIX. |

## 12. Limits of this research

- Reddit and X were not sampled. Community themes come from GitHub, the Marketplace, and Hacker News.
- The "exists today" judgements rest on one documentation page per product. Three rows conflict with open issues: session delete, message timestamps, and message queue.
- The changelog has no dates, so "recent" features could not be dated.
- The CLI column of the parity check is mostly not verified.
- The authentication reading in section 3 is not verified against the full terms.
- The mod API was read from local reference files. No mod was run.
- Kiro was not researched.
- No user feedback was found for the VS Code Agents window or the Kilo Agent Manager. Only vendor documentation was read.

## 13. Sources

All were fetched on 2026-11-26 unless noted.

Claude Code documentation (`https://code.claude.com/docs/en/`):
`agent-sdk/overview`, `agent-sdk/typescript`, `agent-sdk/permissions`, `agent-sdk/user-input`, `headless`, `cli-reference`, `hooks`, `sessions`, `agent-view`, `worktrees`, `vs-code`, `desktop`, `interactive-mode`, `remote-control`, `claude-directory`, `plugins/cli-reference`, `plugins/manifest-reference`, `plugins/marketplace-reference`, `plugins/mods/overview`.

Local files, Claude Code 2.1.332:
- Mod API reference and types in the bundled `plugin-authoring` skill.
- `claude-plugins-official` marketplace manifest and plugin READMEs.

Claude Code repository:
- https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md
- Issues at `https://github.com/anthropics/claude-code/issues/<number>`: 6686, 33932, 29388, 31888, 24726, 20944, 26904, 13514, 14920, 18949, 20697, 23622, 27282, 31969, 26725, 69554, 36949, 12808, 55621, 57230, 57034, 32726, 21236, 12513, 31059.
- https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code

VS Code:
- https://code.visualstudio.com/api/working-with-extensions/bundling-extension
- https://code.visualstudio.com/api/working-with-extensions/testing-extension
- https://code.visualstudio.com/api/working-with-extensions/publishing-extension
- https://code.visualstudio.com/api/ux-guidelines/webviews
- https://code.visualstudio.com/api/ux-guidelines/sidebars
- https://code.visualstudio.com/api/extension-guides/webview
- https://code.visualstudio.com/api/extension-guides/ai/chat
- https://code.visualstudio.com/api/extension-guides/ai/ai-extensibility-overview
- https://code.visualstudio.com/api/references/activation-events
- https://code.visualstudio.com/api/references/extension-manifest
- https://code.visualstudio.com/docs/agents/run/agents-window
- https://code.visualstudio.com/docs/agents/run/sessions/organize-sessions
- https://github.com/microsoft/vscode/blob/main/src/vs/platform/environment/node/argv.ts
- https://github.com/microsoft/vscode/issues/311148
- https://github.com/microsoft/vscode-vsce/issues/421
- https://github.com/microsoft/vscode-vsce/blob/main/README.md
- https://github.com/microsoft/vscode-test-cli/blob/main/src/config.cts
- https://github.com/microsoft/vscode-webview-ui-toolkit/issues/561
- https://github.com/eclipse/openvsx/blob/HEAD/cli/src/main.ts
- https://pnpm.io/cli/deploy

Reference repositories:
- https://github.com/microsoft/vscode-containers
- https://github.com/vuejs/language-tools
- https://github.com/forcedotcom/salesforcedx-vscode
- https://github.com/gitkraken/vscode-gitlens (`scripts/dev-launch.mjs`, `.vscode/launch.json`)
- https://github.com/Kilo-Org/kilocode (`packages/kilo-vscode/script/launch.ts`)
- https://github.com/vitest-dev/vscode
- https://github.com/vscode-elements/elements

Prior art:
- https://omarchy.org/ and https://github.com/omacom/omarchy (`docs/menu.md`, `agents/skills/migrations.md`)
- https://www.warp.dev/blog/open-infrastructure-for-building-a-software-factory
- https://cursor.com/docs/configuration/worktrees and https://cursor.com/docs/cloud-agent
- https://kilo.ai/docs/automate/agent-manager and https://kilo.ai/docs/customize/marketplace
- https://docs.cline.bot/usage/kanban.md
- https://docs.github.com/en/copilot/concepts/agents/coding-agent/agent-management
- https://zed.dev/docs/ai/external-agents and https://zed.dev/blog/claude-code-via-acp
- https://www.conductor.build/docs/reference/scripts
- https://github.com/smtg-ai/claude-squad, https://github.com/BloopAI/vibe-kanban, https://github.com/kbwo/ccmanager, https://github.com/superset-sh/superset, https://github.com/slopus/happy, https://github.com/getAsterisk/opcode, https://github.com/stravu/crystal, https://github.com/imbue-ai/sculptor, https://cmux.com/

Community threads:
- https://news.ycombinator.com/item?id=46459365
- https://news.ycombinator.com/item?id=47390397
- https://news.ycombinator.com/item?id=47218318
- https://news.ycombinator.com/item?id=48899529
- https://forum.cursor.com/t/cursor-removes-active-worktree-directories-and-then-closes-crashes-unexpectedly/160768

## 14. Open decisions

1. Approach A, B, or C from section 8.
2. Desktop and mods support: level 1 only, or level 2 as well, and in which phase.
3. A neutral product name.
4. Whether P1 starts with the plugin manager (F10) or with session review (F11).
