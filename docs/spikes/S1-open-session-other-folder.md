# S1: Open a session whose folder is outside the current window

Date: 2026-11-26. Claude Code 2.1.332, VS Code official extension 2.1.332, macOS.

## Question

Does `vscode://anthropic.claude-code/open?session=<id>` open a session whose folder is outside the current VS Code window?

## Method

Target session: one from repository A (this repo's `.dev/spikes` folder). The owner had a VS Code window open on repository B and ran:

```sh
code --open-url "vscode://anthropic.claude-code/open?session=<session-id-from-repo-A>"
```

A user-level `SessionStart` hook (spike S10 plugin) logged every session start with its `source` (`startup` or `resume`).

## Result

- Owner: the official extension opened a **new** session in the current window.
- Hook log: two `startup` sessions in repository B at 14:17:57 and 14:18:22. No entry for the target session. A normal resume in the same log shows `source: "resume"`, so the hook does see resumes.

The URI does not reach a session from another folder. It opens a new chat in the focused window.

## Decision

Spec 11 S1 "no" branch. The default opener for a session outside the current window is:

1. Open the session's folder in a new window, then open the URI there (to be proven in M2).
2. Fall back to a terminal: `claude --resume <id>` with the session's folder as the working directory.

"Open chat" with `session=` stays for sessions in the current window's folder.
