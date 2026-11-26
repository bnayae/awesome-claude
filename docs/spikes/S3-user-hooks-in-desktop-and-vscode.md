# S3: User-level plugin hooks in Desktop and the official extension

Date: 2026-11-26. Claude Code 2.1.332 (terminal, VS Code), 2.1.331 (bundled in Desktop), macOS.

## Question

Do user-level plugin hooks fire for sessions in Claude Desktop and in the official VS Code extension?

## Method

The spike S10 plugin was installed at user level from a local marketplace (`fleet-spike-s10@fleet-spikes`). Its classic `SessionStart` command hook appends one JSON line per session to `.dev/spikes/s9.log`, with the parent process path and `CLAUDE_CODE_ENTRYPOINT`.

## Result

| Surface | Hook fired | Evidence |
|---|---|---|
| Terminal (`claude`, `claude -p`) | Yes | `s9.log` entries, parent = shell |
| VS Code official extension | Yes | 12 entries, entry `claude-vscode`, parent `.../anthropic.claude-code-2.1.332-darwin-arm64/resources/native-binary/claude`, both `startup` and `resume` |
| Claude Desktop | Yes, after restart | Entry at 14:26:45, entry `claude-desktop`, parent `~/Library/Application Support/Claude/claude-code/2.1.331/.../claude.app/Contents/MacOS/claude` |

Desktop picks up a newly installed plugin only after a restart. Desktop runs its own bundled Claude Code, which can be one version behind the terminal.

## Decision

Spec 11 S3 "yes" for both surfaces. Sessions in Desktop and the official extension report through the reporter hooks.

Consequences:

- The entry value (`cli`, `claude-vscode`, `claude-desktop`) tells the agent view where a session runs. Use it for the surface icon and the default opener.
- After the plugin install, the setup card tells the user to restart Claude Desktop.
- The reporter must tolerate the Desktop Claude Code version, which lags the terminal.
