# M1 proof: real sessions reach the fleet service

Date: 2026-11-26. macOS, Claude Code 2.1.332. Spec section 10, M1 "done when": real sessions on the machine appear in the service's state, with and without the reporter.

The service ran from the built bundle with a temporary `FLEET_HOME`, so the user's own `~/.claude-fleet` was not touched. A small WebSocket client printed the snapshot.

```sh
pnpm --filter @fleet/fleet-service build
FLEET_HOME=$H node packages/fleet-service/dist/fleet-service.cjs &
```

## Without the reporter ("extension only" mode)

Source: `claude agents --json --all`, polled every 3 s.

```
today: shipped=0 failed=0; setup={"extension":"ready","reporter":"missing","mod":"missing"}
RUNNING b8776d57 session "claude-for-vs-code-67" repo=claude-for-vs-code place=branch:m1/fleet-service source=poll step=- calls=0
```

The running VS Code chat session appears, with its repository and branch from `git`. The setup check sees that the plugin is not installed.

## With the reporter

A headless session in the sandbox repository `api`, with the plugin loaded from this repository:

```sh
cd .dev/sandbox/api
FLEET_HOME=$H claude -p "Run the Bash command 'git status --short' once, then reply ok." \
  --model haiku --plugin-dir claude-plugins/fleet --allowedTools "Bash(git status:*)" --max-turns 3
```

```
today: shipped=1 failed=0; ...
RUNNING b8776d57 session "claude-for-vs-code-67" repo=claude-for-vs-code place=branch:m1/fleet-service source=poll ...
HISTORY 8393af9e session "api" repo=api calls=1 steps=["Bash: git status --short"] shipped
```

The hooks reported the session, its tool step, and the end of its turn. The turn counts as shipped (spec 5.2).

## Not proven yet

The interactive `PermissionRequest` wait (spec 5.2, S7). It needs a person at an interactive session and an agent view with Allow and Deny (M2). The automated tests cover: no view, so no wait; first answer wins; time limit; signed answers only; full tool input sent to the view.
