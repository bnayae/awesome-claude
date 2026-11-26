# S3: User-level plugin hooks in Desktop and the official extension

Date: 2026-11-26. Claude Code 2.1.332, macOS. Status: **partial**. VS Code proven, Desktop not tested.

## Question

Do user-level plugin hooks fire for sessions in Claude Desktop and in the official VS Code extension?

## Method

The spike S10 plugin was installed at user level from a local marketplace (`fleet-spike-s10@fleet-spikes`). Its classic `SessionStart` command hook appends one JSON line per session to `.dev/spikes/s9.log`, with the parent process path.

## Result

| Surface | Hook fired | Evidence |
|---|---|---|
| Terminal (`claude`, `claude -p`) | Yes | `s9.log` entries, parent = shell |
| VS Code official extension | Yes | 12 entries with parent `.../anthropic.claude-code-2.1.332-darwin-arm64/resources/native-binary/claude`, both `startup` and `resume` |
| Claude Desktop | Not tested | No Desktop session was started during the spike. The owner's `/fleet-spike-open` run was in VS Code. |

## Decision

VS Code: spec 11 S3 "yes". Sessions in the official extension report through the reporter hooks.

Desktop: open. Test before M1 ends: install the plugin, restart Desktop, start one session, check `s9.log`. Until then, Desktop sessions are assumed visible only through `claude agents` or the mod.
