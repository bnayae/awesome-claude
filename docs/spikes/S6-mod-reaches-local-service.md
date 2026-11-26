# S6: A mod starts and reaches a local service

Date: 2026-11-26. Claude Code 2.1.332, macOS.

## Question

Can a mod start a local service and reach it over the network?

## Method

The S10 spike mod, on `session.start`, sends `curl` to a listener on `127.0.0.1:47811`. If that fails, it starts the listener itself:

```ts
$.process.run(['sh', '-c', 'nohup node listener.mjs s6.log >/dev/null 2>&1 &'])
```

Tried in `claude -p` (headless) and in the VS Code official extension chat. **Not tried in Claude Desktop**, which spec 5.1 asks for. The listener log does not record the surface, so the Desktop session in S3 does not count.

## Result

- First try with `$.process.spawn`: the listener died when the module reloaded. A child of the mod does not outlive it.
- With the detached `nohup ... &` start: the listener stayed up after the session ended. Later sessions reached it (`s6.log`: `/mod/session.start` entries).
- Works headless and in the VS Code chat.

## Decision

Spec 11 S6 "yes" for terminal and VS Code. Desktop: untested, check in M1 before the mod relies on it there. Change to the plan: the mod starts the fleet service **detached** (`nohup`, own process group), never as a `spawn` child. The extension does the same, so either part can start the service and the other finds it through the token file.
