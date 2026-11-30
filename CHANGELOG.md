# Changelog

## Unreleased

- Fleet's own features now all go through the add-on registries (design section 8): the service is the built-in agent source `fleet.service` (its agents keep their ids), Pin and Open chat are the actions `fleet.pin` and `fleet.openChat`, Streak and Fastest are the badge stats `fleet.streak` and `fleet.fastest`, and a new opener `fleet.newWindow` opens a session's folder in a new window.
- The history list is saved in `~/.claude-fleet/history.json` (version 1) and comes back after a service restart. Questions, the current step, and step text are not written to disk.
- Badge stat rows sent to the view now carry their `id` (internal message change).

- M3: badge card (moment 5) with Shipped, Success %, Streak, Fastest, Agent time, and Copy badge as Markdown; daily numbers in `~/.claude-fleet/stats.json` (version 1, with ordered migrations).
- **Public API version 1** (`packages/api`): `agentSources`, `sessionOpeners`, `agentActions`, `avatars`, `badgeStats`. The extension's `activate()` now returns this API object; the internal test probe moved under `_test` and is not part of the API.
- Service protocol 2 (unreleased): snapshot gains `days`, new server message `stats`.
- `extensions/example-addon`: template add-on, built and tested in CI.

- M2: status bar and the agent view in an editor tab (`packages/webview-agent-view`, Lit), with the needs-you strip, ribbons, expand, order, filter, the footer badge, history, and the setup chip and card.
- **Breaking: service protocol version 2.** Fleet state gains `kinds` and agents gain `cwd`; new client message `stop` (background sessions only) and server messages `stopped`, `permission-cancel`, and `setup`. A client meets an older service by asking it to stop and starting its own (as `ensureService` already does), so callers change nothing. A version 1 client cannot read version 2 state.
- "Fleet: Check setup" now opens the setup card in the agent view instead of a quick pick.

- M1: fleet service (`packages/fleet-service`), reporter plugin (`claude-plugins/fleet`), "extension only" mode through `claude agents`, fake source for `pnpm dev`, and "Fleet: Check setup".
- Service protocol version 1 (first version). Clients send `hello` with a role: `view` (can answer permission prompts), `mod`, or `status`.
- `pnpm dev` keeps VS Code user data in a temp folder keyed by the repository path, no longer in `.dev/user-data`. Settings made in the old dev profile are not carried over.
- Initial scaffold.
