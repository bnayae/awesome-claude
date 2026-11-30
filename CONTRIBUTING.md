# Contributing to Fleet

## Layout

```
extensions/      VS Code extensions (one folder each)
  claude-fleet/  the Fleet extension
  example-addon/ template add-on: one opener, one action, through the API
packages/        shared TypeScript packages
  model/         Agent type, state rules, hook event parsing, fleet reducer
  claude-cli/    typed runners for `claude agents` and `claude plugin`
  git/           repository, worktree, and branch of a folder
  fleet-service/ the local service: hooks in, WebSocket out
  api/           public types for add-ons (API version 1)
  webview-agent-view/ the agent view (Lit, built by Vite)
claude-plugins/  Claude Code plugins
  fleet/         reporter hooks (mod from M4)
.claude-plugin/  this repository as a plugin marketplace (`fleet-local`)
scripts/         dev and packaging scripts, run by Node directly
docs/            research, design, plans, spikes
```

The full target layout is in the [design, section 9](docs/superpowers/specs/2026-11-26-claude-fleet-design.md).

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Builds the packages, watch-builds the extensions, starts a Fleet service with the fake source (three lively sessions in the sandbox), and opens a separate VS Code window with the extensions loaded, on a sandbox workspace of three small git repositories in `.dev/sandbox`. Your normal VS Code window is not touched. After a rebuild, run "Developer: Reload Window" in the dev window. It prints the command that connects a real Claude session to the dev service. |
| `pnpm dev --only <folder>` | Same, for one extension folder under `extensions/`. |
| `pnpm test` | Unit tests (vitest). |
| `pnpm test:ext` | Extension tests inside a downloaded VS Code. |
| `pnpm check` | Lint, typecheck, build, unit tests, extension tests. |
| `pnpm package` | VSIX files in `dist/`, with a content check. |
| `pnpm check:mod` | The Fleet mod's gate: `claude plugin validate` (fails on any type error) and `claude plugin test`. Needs `claude`. |

To debug with breakpoints, use the "Run Fleet" launch configuration in VS Code (F5).

## Definition of done

- `pnpm check` is green.
- When `claude-plugins/fleet` changed: `pnpm check:mod` is green (the mod's type check and tests; it needs the `claude` command, so CI cannot run it).
- Docs that describe the changed behaviour are updated in the same change.
- A change that breaks a public API adds an entry to `CHANGELOG.md` that says what broke and what a caller must change.

## Add a feature through the API

Fleet's own Open chat, Stop, and avatars go through the same public API as outside add-ons (design section 8). To add a feature, prefer a registration over a change inside the extension:

| Registry | Add | Shows as |
|---|---|---|
| `sessionOpeners` | a place to open a session | "Open chat" (highest `priority` that `canOpen`), or "Open in <label>" |
| `agentActions` | a button for agents where `when` is true | expanded ribbon, Actions row (`danger: true` shows red) |
| `avatars` | an emoji for an agent | ribbon avatar (add-ons are asked before the built-in set) |
| `badgeStats` | a row in the badge card | badge card |
| `agentSources` | agents Fleet cannot see itself | ribbons, status bar, counts (ids get `<sourceId>:` in front) |

Fleet's own items are on these registries too: the source `fleet.service`, the openers `fleet.officialChat`, `fleet.newWindow`, `fleet.terminal`, the actions `fleet.pin`, `fleet.openChat`, `fleet.stop`, the avatar set `fleet.builtin`, and the badge stats `fleet.streak`, `fleet.fastest`. Read `extensions/claude-fleet/src/builtins.ts` as a second example.

Start from [`extensions/example-addon`](extensions/example-addon):

1. Copy the folder and rename the package and the ids.
2. Keep `"extensionDependencies": ["fleet-placeholder.claude-fleet"]`.
3. In `activate`, get the API from Fleet's `activate()` result and check `version === 1` (`API_VERSION` from `@fleet/api`).
4. Push every `register(...)` result to `context.subscriptions`.
5. Test with both extension paths in `.vscode-test.mjs` and `skipExtensionDependencies: true`.

Add-on code runs inside Fleet's view updates, and only when the agents, the registrations, or today's numbers change. A callback that throws, or an async one (`open`, `run`) that takes over 10 seconds, is logged once in the "Fleet" output channel and skipped. Synchronous code that never returns (`when`, `canOpen`, `avatar`, `value`, `agents`) cannot be stopped: it blocks the window, so keep those callbacks short. Ids that start with `fleet.` are Fleet's own; registering one is ignored. A breaking API change raises `API_VERSION` and adds a `CHANGELOG.md` entry.

Extensions that ship files beyond `dist/extension.js` list them in `package.json` under `fleet.vsixRequires`, so `pnpm package` checks them.

## Fleet service files

The service writes `service.json` (port, request token, answer key, pid), `stats.json` (daily numbers), and `history.json` (the history list) to `$FLEET_HOME`, default `~/.claude-fleet`, with mode `0600`. Tests and `pnpm dev` set `FLEET_HOME` to a separate folder. `FLEET_CLAUDE` replaces the `claude` command (tests use `false`).

## Rules

- TypeScript strict. No `any`, no untyped casts.
- Use `node:path` for paths and argument arrays for processes, so Windows support stays possible.
- Use only documented Claude Code interfaces. The design lists the ones that are off limits.
