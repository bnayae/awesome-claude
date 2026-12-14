# Claude plugin 1.2.3: the claude.ai monitor page shows Herd asks

Short design (small change). Owner approved on 2026-12-14 (approach B, after a spike showed that a page cannot wake a local session).

## Why

When Herd runs, the monitor skill already asks through `scripts/ask.mjs` (since 1.2.0): the answer reaches Claude at once, with no polling. But the claude.ai monitor page then shows nothing, so a person watching that page cannot tell Claude waits for them.

## Goals

1. Skill (`claude-plugins/herd/skills/monitor/SKILL.md`, "When Herd runs"): when it asks through `ask.mjs`, it also writes `asks/current` with `{open: true, question, detail, options, answerOn: "herd"}` (`set`, so an old answer is cleared). When the script's answer arrives, or the user answers in the chat, it updates `asks/current` with `{open: false}` and records the decision in the task note, as today.
2. Template (`assets/monitor.html`): when the open ask has `answerOn === "herd"`, the card shows the question and detail read-only, with "Answer it on the Herd page (the band, /herd or VS Code), or in the chat." It shows no buttons and no text box, and never writes `answer`. The tab title still shows "● Waiting for you".
3. Without Herd, nothing changes: the ask card with buttons, and polling.

## Non-goals

- No link to the Herd page on claude.ai: its URL carries a ticket that stays out of Claude's context (1.2.1).
- No change to the service, `ask.mjs`, or the extension.

## Approaches

- Rejected: wake the session from the page with `comments.sendToClaude`. The spike posted the comment, marked sent to Claude, but no local session was woken (only comments a person sends by hand, and cloud sessions, wake).
- Rejected: tuned polling (slow, costs a turn per check).
- Chosen: show Herd asks read-only on claude.ai, answer on the Herd page.

## Release

Claude plugin 1.2.3 only. Setup's expected plugin version becomes 1.2.3.
