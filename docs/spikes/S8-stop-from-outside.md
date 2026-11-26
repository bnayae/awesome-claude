# S8: Stop an interactive session or one subagent from outside

Date: 2026-11-26. Claude Code 2.1.332. Method: documentation review (delegated). No experiment.

## Result

| Target | Supported way | Source |
|---|---|---|
| Background session | `claude stop <id>` (alias `claude kill`) | https://code.claude.com/docs/en/agent-view.md |
| Interactive terminal session | Only after the user moves it to the background (`/bg`). None while interactive. | agent-view.md |
| Desktop or VS Code chat session | None found | — |
| One subagent or task | SDK `stopTask(taskId)`, only in sessions the SDK started | https://code.claude.com/docs/en/agent-sdk/typescript.md |

Hooks cannot stop a task: exit code 2 on `Stop` or `SubagentStop` only keeps the turn going (hooks.md).

## Decision

Spec 11 S8 "no" branch: Stop shows only for background sessions from `claude agents`. Other ribbons offer "Open chat".
