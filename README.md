# Herd

Herd shows every running Claude Code agent on your machine in one place, tells you at once when one waits for you, and shows what Claude can use. It has three parts: Agents, Context and Monitor.

Herd is not made by Anthropic. It works beside the official Claude Code extension and uses only documented Claude Code interfaces. Herd sends these texts to Anthropic through `claude -p`, and nothing else by itself. The Haiku model gets a long prompt (up to 4,000 characters), for its summary, and the end of a session's last chat message (up to 4,000 characters) at each turn end of a main session, to see if Claude waits for you or if a stage ended with work left. With that message go up to 30 task titles of the session's task list, with their states. In a session with automation rules, this check runs after the automation check, when no rule answered. A long answer that you send from the Herd page also goes to the prompt summary, as a long typed prompt does. In a session with automation rules, the Sonnet model gets the end of Claude's last message, up to 4,000 characters of what Claude wrote before it in the same turn, the question with its options or plan, and the `id`, `action`, `when` and `how` of the rules in scope. This happens at each turn end of a main session, also when Claude asks nothing, and at each question dialog, plan approval, and choice or approval on the Herd page. Set `HERD_SUMMARY=off` in the environment of the Herd service to stop all of them, or `HERD_AUTO=off` to stop only the automation check. Claude also publishes a private claude.ai page of a job, but only when you ask for it.

## What it does

- **Agents**: every session across repositories, worktrees and branches, with who needs you, what each does now, and what finished.
- **Context**: every plugin, skill, subagent and MCP server Claude can use, with one search, a switch per scope, and cost and usage.
- **Monitor**: a local task page for every session: title, summary, progress, task groups, activity charts and a card where you answer Claude's questions and approve the next step from a browser. Every session is taught to report its tasks. Open it from the Herd band or `/herd:monitor`.

Herd ships as two packages, the VS Code extension and the Claude plugin. Each works alone. Together they give the best experience.

<img width="1189" height="762" alt="image" src="https://github.com/user-attachments/assets/6821d4c8-2f97-4e61-bbde-7ba98d9c1a41" />

## Install

**→ [Install guide](docs/install.md)**: what you need, both parts, sharing with your team, updating, and troubleshooting.

In short, the VS Code extension ([Marketplace page](https://marketplace.visualstudio.com/items?itemName=BnayaEshet.herd)):

```sh
code --install-extension BnayaEshet.herd
```

The Claude Code plugin, installed from this repository (Node.js must be on your PATH):

```sh
claude plugin marketplace add bnayae/awesome-claude
claude plugin install herd@awesome-claude
```

The extension also offers the plugin under "Herd: Check setup". Nothing installs without your click.

## Parts

| Part | Folder | Docs |
|---|---|---|
| VS Code extension `BnayaEshet.herd` (Agents and Context tabs) | `extensions/herd` | [README](extensions/herd/README.md) |
| Claude Code plugin `herd@awesome-claude` (`/herd`, `/herd:context`, `/herd:monitor`) | `claude-plugins/herd` | [README](claude-plugins/herd/README.md) |
| Local service, started by either part | `packages/herd-service` | [CONTRIBUTING](CONTRIBUTING.md) |

## Contribute

You need Node 24 or later, pnpm 12, VS Code with the `code` command on your PATH, and git.

```sh
pnpm install
pnpm dev      # opens a separate VS Code window with Herd loaded
pnpm check    # lint, typecheck, build, and all tests
```

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the layout and the rules.

## License

[MIT](LICENSE)
