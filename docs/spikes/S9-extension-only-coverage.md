# S9: How much "extension only" mode shows

Date: 2026-11-26. Claude Code 2.1.332 (terminal, VS Code), 2.1.331 (Desktop), macOS. Closed early by owner decision.

## Question

Without the plugin, what share of the user's sessions does "extension only" mode show?

## Method

About 3 hours of normal work, 12:51 to 15:45.

- Ground truth: a user-level `SessionStart` hook (S10 spike plugin) logged every session start.
- "Extension only" view: `claude agents --json --all`, saved every 5 minutes (25 snapshots).

Each logged session was checked against the snapshots, and against its transcript file.

## Result

| Logged sessions | Count | In `claude agents` |
|---|---|---|
| Sessions with real work (VS Code and Desktop, `startup` and `resume`) | 9 | 9 of 9 |
| Spike runs that lived about 5 seconds | 2 | 0, both ended between snapshots |
| Chats opened but never used (no transcript file) | 5 | 0 |

Every entry in `claude agents` had `kind: "interactive"`.

## Decision

Spec 11 S9: "extension only" mode is good enough. The install flow in section 5.5 stays as designed.

- The extension polls `claude agents` every few seconds, not every 5 minutes, so short sessions are mostly caught.
- Not seen in this sample: plain terminal sessions and background sessions. Check them in M1 with real use.
- The owner chose to close after 3 hours instead of one full day. Cost if wrong: a gap in terminal or background coverage shows up in M1, not now.
