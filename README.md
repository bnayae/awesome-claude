# Fleet (working name)

Fleet shows every running Claude Code agent on your machine in one place: across repositories, worktrees, and branches. It tells you at once when an agent waits for your answer, and lets you follow one agent without losing your place.

**Better together, useful alone.** Fleet has two parts: a VS Code extension and a Claude Code plugin with a mod. Each part works on its own. Together they give the best experience.

> **Status: M4.** The agent view and status bar in VS Code, the badge card, the add-on API, and the Fleet pane inside Claude itself (`/fleet`) all work. Either part works alone; together they give the best experience. See the [design](docs/superpowers/specs/2026-11-26-claude-fleet-design.md) for what is coming, and the [research](docs/research/2026-11-26-feature-research.md) for why.

Fleet is not made by Anthropic. It works beside the official Claude Code extension and uses only documented Claude Code interfaces. Nothing leaves your machine.

## Parts

| Part | Folder | Docs |
|---|---|---|
| VS Code extension | `extensions/claude-fleet` | [README](extensions/claude-fleet/README.md) |
| Claude Code plugin (reporter hooks, later the mod) | `claude-plugins/fleet` | [README](claude-plugins/fleet/README.md) |
| Context catalog: search, scope toggle, cost and usage for plugins, skills, MCP and agents | `extensions/claude-context` | [README](extensions/claude-context/README.md) |
| Fleet service (local, started by either part) | `packages/fleet-service` | [design 5.1](docs/superpowers/specs/2026-11-26-claude-fleet-design.md) |

## Contribute

You need Node 24 or later, pnpm 12, VS Code with the `code` command on your PATH, and git.

```sh
pnpm install
pnpm dev      # opens a separate VS Code window with Fleet loaded
pnpm check    # lint, typecheck, build, and all tests
```

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the layout and the rules.

## License

[MIT](LICENSE)
