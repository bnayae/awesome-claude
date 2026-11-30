# Contributing to Fleet

## Layout

```
extensions/      VS Code extensions (one folder each)
  claude-fleet/  the Fleet extension
packages/        shared TypeScript packages
  model/         Agent type, state rules, hook event parsing, fleet reducer
  claude-cli/    typed runners for `claude agents` and `claude plugin`
  git/           repository, worktree, and branch of a folder
  fleet-service/ the local service: hooks in, WebSocket out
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

To debug with breakpoints, use the "Run Fleet" launch configuration in VS Code (F5).

## Definition of done

- `pnpm check` is green.
- Docs that describe the changed behaviour are updated in the same change.
- A change that breaks a public API adds an entry to `CHANGELOG.md` that says what broke and what a caller must change.

## Fleet service files

The service writes `service.json` (port, request token, answer key, pid) to `$FLEET_HOME`, default `~/.claude-fleet`, with mode `0600`. Tests and `pnpm dev` set `FLEET_HOME` to a separate folder. `FLEET_CLAUDE` replaces the `claude` command (tests use `false`).

## Rules

- TypeScript strict. No `any`, no untyped casts.
- Use `node:path` for paths and argument arrays for processes, so Windows support stays possible.
- Use only documented Claude Code interfaces. The design lists the ones that are off limits.
