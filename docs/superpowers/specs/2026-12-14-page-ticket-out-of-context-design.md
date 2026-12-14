# Herd 1.2.1: page link out of Claude's context, plus three small fixes

Short design (small change). Owner chose option 1 on 2026-12-14; option 2 ("real lock") is a separate, later project.

## Why

A security review of 1.2.0 flagged that the `SessionStart` note puts the session's page URL, with its ticket, into the model's context. With that URL a script Claude starts can open the page and press Allow on Claude's own permission prompt.

The same thing was already possible before 1.2.0: the service key file in `HERD_HOME` is readable by Claude's Bash, and any holder of that token can join the service WebSocket as a view and answer. So this change does not close the hole. It removes the easy path from Claude's context and writes the trust rule down.

## Goals

1. The `SessionStart` note no longer contains the page URL. It keeps the `ask.mjs` instructions and says the question can be answered "on the Herd page" (people reach it from the band, the `/herd` pane and the extension).
2. The docs state the trust rule: Herd treats Claude on this machine as trusted. A script Claude runs can read the service key and answer Herd's Allow/Deny. Option 2 is named as the planned fix.
3. Minor: "Monitor in browser" warns instead of doing nothing when the service is connected but has no page for the session (an older service). Text: `No Herd page for this session. Update the Herd Claude plugin, then try again.`
4. Minor: while an ask is open, the wait age counts from when the ask opened, also after a permission prompt came and went (`settleQuestion` uses `ask.openedAt`).
5. Minor: a session with no process id and an open ask is not pruned after 60 quiet minutes. The open ask proves `ask.mjs` still holds its connection (the service closes the ask when that connection drops).

## Non-goals

- No change to `/snapshot`, the page, page tickets, or Allow/Deny. Hiding page URLs from `/snapshot` gains nothing: Claude can read the token and call it.
- No new secret storage (that is option 2).

## Approaches

- **Chosen, option 1:** drop the URL from the note and document the trust rule. Small and safe.
- Option 2, a key Claude cannot read for Allow/Deny: the real fix, a separate project.
- Option 3, document only: leaves the link in every session's context.

## Release

Claude plugin 1.2.1 and extension 1.2.1 (the extension carries goal 3). Setup expects plugin 1.2.1.
