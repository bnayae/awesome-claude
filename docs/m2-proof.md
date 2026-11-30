# M2 proof: moments 1 to 4

Date: 2026-11-30. macOS, VS Code 1.148, Claude Code 2.1.332. Spec section 10, M2 "done when": moments 1 to 4 work with real agents.

## Checked by automated tests

| Moment | What | Test |
|---|---|---|
| 1 Glance | Status bar shows `✻ 1 running` and `? 1 needs you`, fed by the real bundled service and a real hook event | `extensions/claude-fleet/test/agent-view.test.ts` "status bar shows running and needs-you counts" |
| 1 Glance | "Fleet: Open agent view" and the `/agents` link open the tab | same file, two tests |
| 2 Needs me | The strip shows who, where, and the question; Allow/Deny only with the setting on and a live permission; gone after cancel | `packages/webview-agent-view/src/app.test.ts` "needs-you strip" |
| 2 Needs me | Open chat for a session outside the window opens a terminal that resumes it | `agent-view.test.ts` "open chat … uses a terminal" |
| 3 Follow one | Expand shows Where, Progress, Health, Activity, Steps, Actions in that order; Stop only for background sessions | `app.test.ts` "ribbons" |
| 3 Follow one | Order, grouping, mode, filter, pinned, ribbon text for every state, a poll-only session | `packages/model/src/view.test.ts` |
| 4 After a burst | History lists ended agents newest first with reasons; badge hides `✕` at 0 | `app.test.ts` "footer" |
| Setup | Chip, missing-parts line, card, hide and re-show | `packages/webview-agent-view/src/setup.test.ts` |
| Robustness | Malformed messages ignored; not-connected line; reduce motion; 60 long ribbons | `app.test.ts` "robustness", "ribbons" |

`pnpm check`: lint, typecheck, build, unit tests, extension tests, all green. `pnpm package`: the VSIX holds `dist/webview/agent-view.js`.

## Left for the owner

- **Look and feel against the prototype.** Run `pnpm dev`: the dev window has the fake source (three sessions in `api`, `web`, `infra`, one waiting, one near done). Open "Fleet: Open agent view". Then connect a real session with the `claude --plugin-dir …` command that `pnpm dev` prints.
- **Screenshots** for the READMEs, from the fake source (spec 9a).
- **Interactive permission wait (spike S7, spec 5.2).** Turn on `fleet.experimental.answerFromView`, start an interactive session with the plugin, trigger a permission prompt, and check: the session's own dialog still works; Allow in the view answers it; answering in the session removes the prompt from the view. Then the default can flip to on.
