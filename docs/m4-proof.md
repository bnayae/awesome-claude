# M4 proof: the Fleet mod

Date: 2026-11-30. macOS, Claude Code 2.1.332. Spec section 10, M4 "done when": the compact view shows inside Claude Desktop, the terminal, and the VS Code chat panel, with VS Code closed or not installed; ⧉ opens the tab when the extension exists; the mod offers the extension when VS Code is installed.

## Checked automatically

| What | How |
|---|---|
| The module, its state contract, and the network host pass the engine's checks | `claude plugin validate claude-plugins/fleet` → "Validation passed" |
| No service file: the mod starts the bundled service once, detached; not again within a minute | `claude plugin test claude-plugins/fleet` (`hooks/mod.test.tsx`) |
| A service that cannot prove its identity is "down"; no state is asked from it | same |
| A proven service: the snapshot lands in state; the status line reads `✻ 1 running · ? 1` | same |
| A reload leaves one poll loop (fails with the ownership check removed) | same |
| The pane on the terminal and desktop surfaces: needs-you strip, badge line, "not connected" reason, ⇅ cycles the order, a press expands a ribbon | `hooks/pane.test.tsx` |
| VS Code: detection runs once per session; no ⧉ or chip without VS Code; ⧉ runs `code --open-url vscode://fleet-placeholder.claude-fleet/agents`; the chip installs nothing by the unclaimed id and shows the VSIX route | `hooks/vscode.test.tsx` |
| The mod's HMAC equals Node's HMAC-SHA256 | `claude-plugins/fleet-tests/src/hmac.test.ts` (vitest, in `pnpm check`) |
| The view rules for the mod (`modView`) | `packages/model/src/mod-view.test.ts` |
| `GET /snapshot` | `packages/fleet-service/src/server.test.ts` |
| Generated plugin files match the source | CI step "Generated plugin files are up to date" |

A real headless session (`claude -p --plugin-dir claude-plugins/fleet` in the sandbox, temporary `FLEET_HOME`): the debug log shows `hooks module fleet@inline loaded … events: session.start,command.run,ui.render`, and the Fleet service started in that home.

`claude plugin validate` and `claude plugin test` need the `claude` command, so CI does not run them. Run them before a merge.

## Left for the owner

- `/fleet` in **Claude Desktop with VS Code closed** (spec 5.1 and spike S6's Desktop part: the mod starts the service from Desktop).
- `/fleet` in the **terminal** and in the **VS Code chat panel**.
- **⧉** opening the agent view tab, with the extension installed from its VSIX.
- The look of the pane on each surface.
