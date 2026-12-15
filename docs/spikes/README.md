# Spikes

Short experiments from M0 that answer the open questions in [design section 11](../superpowers/specs/2026-11-26-claude-fleet-design.md). Each file has the question, method, result, and the branch of the design it picks.

| Spike | Answer | Design change |
|---|---|---|
| [S1](S1-open-session-other-folder.md) open session in other folder | No | Default opener for other folders: new window on the folder, or terminal `claude --resume`. |
| [S2](S2-plugin-http-hooks.md) plugin `http` hooks | Partial | `http` works for `UserPromptSubmit`, not `SessionStart`. Keep `command` hooks. |
| [S3](S3-user-hooks-in-desktop-and-vscode.md) hooks in Desktop and VS Code | Yes, both | Desktop needs a restart after plugin install; setup card says so. Entry value gives the surface. |
| [S4](S4-dev-extension-dependencies.md) two dev extensions together | Yes | None. |
| [S5](S5-mod-opens-vscode.md) mod runs `code --open-url` | Yes | Safety rule: never build an official-extension URI with `prompt=` (it sends the message). |
| [S6](S6-mod-reaches-local-service.md) mod starts and reaches local service | Yes (Desktop untested) | Start the service detached, not as a child process. |
| [S7](S7-answer-from-outside.md) answer for another session | Permissions: yes (owner), prove in M1 | Spec 5.2 allows a bounded waiting `PermissionRequest` hook. Questions: "Open chat" only. |
| [S8](S8-stop-from-outside.md) stop from outside | No | Stop only for background sessions. |
| [S9](S9-extension-only-coverage.md) "extension only" coverage | Yes | 9 of 9 sessions with real work shown. Terminal and background sessions: check in M1. |
| [S10](S10-one-plugin-mod-and-hooks.md) one plugin, mod and hooks | Yes | One plugin `fleet`. |
| [S15](s15-scope-merge.md) scope merge per entry | Per entry | Effective plugin state computed per id: local over project over user. |
| [S16](S16-page-request-delivery.md) page request delivery | `UserPromptSubmit` + `PreToolUse` `additionalContext` | `report.mjs` prints a fixed instruction once when `/hook` answers `{pageRequest:true}`. |

Extra finding: `claude agents --json --all` lists interactive sessions too, not only background ones. This makes "extension only" mode stronger than the design assumed.
