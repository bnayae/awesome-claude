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
- **Pending owner:** whether VS Code showed the Claude panel with "hello from mod".
- **Pending owner:** the same command from a Claude Desktop session. Desktop is a GUI app, so its `PATH` may not include the `code` command.

## Decision

Provisional "yes" for terminal sessions. If Desktop cannot find `code`, the mod falls back to `open -b com.microsoft.VSCode <uri>` on macOS (to test), and otherwise shows the command to run (spec 11 S5 "no" branch).
