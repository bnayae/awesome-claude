# Herd plugin 1.2.2: the Herd page answers asks only

Short design (small change). Owner decision, 2026-12-14: the page should answer asks (questions Claude asked), not tool Allow/Deny. The "real lock" project is dropped.

## Why

Answering tool Allow/Deny needs a secret Claude cannot read, which Herd cannot offer: Claude's tools run as the user. Asks need no such secret. If a script of Claude's answered Claude's own ask, Claude would only fool itself; it gains no power. So the page keeps asks and drops tool Allow/Deny. The page ticket can then approve nothing, which closes the 1.2.0 security finding by design.

## Goals

1. The page shows no Allow/Deny buttons. A pending tool prompt still shows read-only, through the session's question (for example "Allow Bash: rm -rf dist?"), so the person knows to answer it in the terminal or VS Code.
2. The service ignores tool answers from page sockets. The page message drops `permissions`, and the page client message drops the `answer` type (`ask-answer` stays).
3. A connected page no longer makes the permission hook wait for a Herd answer. Only a connected VS Code view does, as before 1.2.0. So with only a page open, the terminal prompt shows at once.

## Non-goals

- No change to the VS Code extension's Allow/Deny, to asks, to page tickets, or to the token API.

## Approaches

- **Chosen:** remove tool Allow/Deny from the page. Less code, closes the finding.
- Rejected: the real lock (a key Claude cannot read). Not possible with Claude running as the user, and not needed for asks.

## Compatibility

The page protocol is internal: the service serves its own page bundle, so both change together. `PROTOCOL_VERSION` (the extension protocol) is unchanged.

## Release

Claude plugin 1.2.2 only (the service and page ship in the plugin). The extension stays 1.2.1; no tag, no Marketplace publish. Setup's expected plugin version becomes 1.2.2.
