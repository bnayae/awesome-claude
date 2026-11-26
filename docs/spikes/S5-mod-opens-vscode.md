# S5: Can a mod start `code --open-url` and so open a VS Code tab?

Date: 2026-11-26. Claude Code 2.1.332, VS Code 1.148, macOS.

## Question

Can the ⧉ button in the mod open the Fleet editor tab in VS Code?

## Method

The S10 spike plugin got a mod slash command `/fleet-spike-open` that runs:

```ts
await $.process.run(['code', '--open-url', 'vscode://anthropic.claude-code/open?prompt=hello%20from%20mod'])
```

The official Claude Code extension's documented URI was the target, because the Fleet URI handler arrives in M2. Run headless from a terminal:

```sh
claude -p "/fleet-spike-open" --model haiku --plugin-dir .dev/spikes/s10 --max-turns 1
```

## Result

- From a terminal session: the mod ran `code`, exit code 0.
- Owner run of `/fleet-spike-open` (2026-11-26): exit code 0, VS Code came to the front, and the official extension opened a new chat with "hello from mod". Claude answered it, so `open?prompt=` **sent** the prompt, not only pre-filled it.
- Which Claude app the owner ran it from is recorded in S3.

## Decision

Spec 11 S5 "yes" branch: the mod can open VS Code through a URI.

Safety rule for M2 and M4: the ⧉ button targets only Fleet's own URI (`vscode://fleet-placeholder.claude-fleet/agents`). Fleet never builds an `anthropic.claude-code/open` URI with `prompt=`, because it can send a message on the user's behalf. "Open chat" uses `session=` only.
