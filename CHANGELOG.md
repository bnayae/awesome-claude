# Changelog

## Unreleased

- M2: status bar and the agent view in an editor tab (`packages/webview-agent-view`, Lit), with the needs-you strip, ribbons, expand, order, filter, the footer badge, history, and the setup chip and card.
- Service protocol (still version 1, unreleased): new client message `stop` (background sessions only) and server messages `stopped` and `permission-cancel`. Fleet state gains `kinds`.
- "Fleet: Check setup" now opens the setup card in the agent view instead of a quick pick.

- M1: fleet service (`packages/fleet-service`), reporter plugin (`claude-plugins/fleet`), "extension only" mode through `claude agents`, fake source for `pnpm dev`, and "Fleet: Check setup".
- Service protocol version 1 (first version). Clients send `hello` with a role: `view` (can answer permission prompts), `mod`, or `status`.
- `pnpm dev` keeps VS Code user data in a temp folder keyed by the repository path, no longer in `.dev/user-data`. Settings made in the old dev profile are not carried over.
- Initial scaffold.
