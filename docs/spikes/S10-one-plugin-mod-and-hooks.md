# S10: One plugin with a mod module and classic hooks

Date: 2026-11-26. Claude Code 2.1.332, macOS.

## Question

Can one plugin hold a mod module and classic hooks together? Can mod events replace some hooks?

## Method

Throwaway plugin in `.dev/spikes/s10`. `hooks/hooks.json` held both `"modules": ["./register.ts"]` and a classic `SessionStart` command hook. The mod hooked `session.start` and `tool.call` and ran `$.process.run(['curl', ...])` to a local listener. `claude plugin validate` passed (warnings: no icon; declare `network.hosts` in `plugin.json`). Then:

```sh
claude -p "Run the Bash command 'echo hi' once, then reply ok." --model haiku \
  --plugin-dir .dev/spikes/s10 --allowedTools "Bash(echo:*)" --max-turns 3
```

## Result

Listener received, in order: classic `SessionStart`, mod `session.start`, mod `tool.call` (body `Bash`).

## Decision

Spec 11 S10 "yes" branch: ship one plugin, `fleet`, with hooks and mod. Notes for M1 and M4:

- Declare `network.hosts` in `plugin.json` for the local service.
- Mod events `session.start` and `tool.call` work in headless sessions too, so the mod can report the same data as the tool hooks. Classic hooks stay the base, because the mod pane is optional and can be turned off.
- This also gives a first answer to S6: a mod can run a process and reach `127.0.0.1`. Desktop is not tested yet (see S6).
