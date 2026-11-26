# Changelog

## Unreleased

- M1: fleet service (`packages/fleet-service`), reporter plugin (`claude-plugins/fleet`), "extension only" mode through `claude agents`, fake source for `pnpm dev`, and "Fleet: Check setup".
- Service protocol version 1 (first version). Clients send `hello` with a role: `view` (can answer permission prompts), `mod`, or `status`.
- `pnpm dev` keeps VS Code user data in a temp folder keyed by the repository path, no longer in `.dev/user-data`. Settings made in the old dev profile are not carried over.
- Initial scaffold.
