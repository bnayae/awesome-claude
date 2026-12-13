# Contributing to Herd

## Layout

```
extensions/      VS Code extensions (one folder each)
  herd/          the Herd extension (Agents and Context tabs)
  example-addon/ template add-on: one opener, one action, through the API
packages/        shared TypeScript packages
  model/         Agent type, state rules, hook event parsing, herd reducer
  claude-cli/    typed runners for `claude agents` and `claude plugin`
  git/           repository, worktree, and branch of a folder
  herd-service/  the local service: hooks in, WebSocket out
  api/           public types for add-ons (API version 1)
  context-model/ Context catalog rules and settings writes
  webview-agent-view/ the agent view (Lit, built by Vite)
  webview-context/ the Context view
claude-plugins/  Claude Code plugins
  herd/          the plugin `herd@awesome-claude`: hooks, the `/herd` mod, `/herd:context`, the `monitor` skill
.claude-plugin/  this repository as a plugin marketplace (`awesome-claude`)
scripts/         dev and packaging scripts, run by Node directly
docs/            research, design, plans, spikes
```

The folder names and what each part holds are in the [Herd design, sections 5 and 6](docs/superpowers/specs/2026-12-03-herd-design.md).

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Builds the packages, watch-builds the extensions, starts a Herd service with the fake source (three lively sessions in the sandbox), and opens a separate VS Code window with the extensions loaded, on a sandbox workspace of three small git repositories in `.dev/sandbox`. Your normal VS Code window is not touched. After a rebuild, run "Developer: Reload Window" in the dev window. It prints the command that connects a real Claude session to the dev service. |
| `pnpm dev --only <folder>` | Same, for one extension folder under `extensions/`. |
| `pnpm test` | Unit tests (vitest). |
| `pnpm test:ext` | Extension tests inside a downloaded VS Code. |
| `pnpm check` | Lint, typecheck, build, unit tests, extension tests. |
| `pnpm package` | VSIX files in `dist/`, with a content check. |
| `pnpm check:mod` | The Herd mod's gate: `claude plugin validate` (fails on any type error) and `claude plugin test`. Needs `claude`. |

To debug with breakpoints, use the "Run Herd" launch configuration in VS Code (F5).

## Definition of done

- `pnpm check` is green.
- When `claude-plugins/herd` changed: `pnpm check:mod` is green (the mod's type check and tests; it needs the `claude` command, so CI cannot run it).
- Docs that describe the changed behaviour are updated in the same change.
- A change that breaks a public API adds an entry to `CHANGELOG.md` that says what broke and what a caller must change.

## Add a feature through the API

Herd's own Open chat, Stop, and avatars go through the same public API as outside add-ons ([Fleet design, section 8](docs/superpowers/specs/2026-11-26-claude-fleet-design.md)). To add a feature, prefer a registration over a change inside the extension:

| Registry | Add | Shows as |
|---|---|---|
| `sessionOpeners` | a place to open a session | "Open chat" (highest `priority` that `canOpen`), or "Open in <label>" |
| `agentActions` | a button for agents where `when` is true | expanded ribbon, Actions row (`danger: true` shows red) |
| `avatars` | an emoji for an agent | ribbon avatar (add-ons are asked before the built-in set) |
| `badgeStats` | a row in the badge card | badge card |
| `agentSources` | agents Herd cannot see itself | ribbons, status bar, counts (ids get `<sourceId>:` in front) |

Herd's own items are on these registries too: the source `herd.service`, the openers `herd.officialChat`, `herd.newWindow`, `herd.terminal`, the actions `herd.pin`, `herd.openChat`, `herd.stop`, the avatar set `herd.builtin`, and the badge stats `herd.streak`, `herd.fastest`. Read `extensions/herd/src/builtins.ts` as a second example.

Start from [`extensions/example-addon`](extensions/example-addon):

1. Copy the folder and rename the package and the ids.
2. Keep `"extensionDependencies": ["BnayaEshet.herd"]`.
3. In `activate`, get the API from Herd's `activate()` result and check `version === 1` (`API_VERSION` from `@herd/api`).
4. Push every `register(...)` result to `context.subscriptions`.
5. Test with both extension paths in `.vscode-test.mjs` and `skipExtensionDependencies: true`.

Add-on code runs inside Herd's view updates, and only when the agents, the registrations, or today's numbers change. A callback that throws, or an async one (`open`, `run`) that takes over 10 seconds, is logged once in the "Herd" output channel and skipped. Synchronous code that never returns (`when`, `canOpen`, `avatar`, `value`, `agents`) cannot be stopped: it blocks the window, so keep those callbacks short. Ids that start with `herd.` are Herd's own; registering one is ignored. A breaking API change raises `API_VERSION` and adds a `CHANGELOG.md` entry.

Extensions that ship files beyond `dist/extension.js` list them in `package.json` under `herd.vsixRequires`, so `pnpm package` checks them.

## Herd service files

The service writes `service.json` (port, request token, answer key, pid), `stats.json` (daily numbers), and `history.json` (the history list) to `$HERD_HOME`, default `~/.claude-herd`, with mode `0600`. Tests and `pnpm dev` set `HERD_HOME` to a separate folder. `HERD_CLAUDE` replaces the `claude` command (tests use `false`).

## Rules

- TypeScript strict. No `any`, no untyped casts.
- Use `node:path` for paths and argument arrays for processes, so Windows support stays possible.
- Use only documented Claude Code interfaces. The design lists the ones that are off limits.
