# M5 proof: the Context catalog

Date: 2026-12-01. macOS. Spec: `docs/superpowers/specs/2026-11-30-context-catalog-design.md`.

## Checked automatically

| Command | Result |
|---|---|
| `pnpm check` | exit 0. Vitest: 45 test files passed, 576 tests passed. Extension host tests: claude-context 2 passing, claude-fleet 16 passing. |
| `pnpm check:mod` | exit 0. 21 pass, 0 fail. |
| `pnpm package` | exit 0. All VSIX files packaged, content checks passed. |
| `pnpm build`, then `git status --short claude-plugins/fleet` | build exit 0. No output: the committed generated bundles are unchanged. |

Re-run on 2026-12-01 after the final-review fixes (own units on by default, "details unavailable", plugin toggle refusals, hooks, plugin-only switch, multi-root repository, disabled P and L with no folder, details cwd, `scope:` with locked segments). Same results, with the counts above.

The two known flaky tests (`scripts/lib/sandbox.test.ts` "is idempotent", fleet-tests `reporter.test.ts` "starts the bundled service") did not fail in this run, so no re-run was needed.

Note: the VS Code test host printed `AgentHost` and `policyResolutionFailed` log lines (managed settings timeout, no GitHub sign-in). They come from the host, not from the tests. Both claude-context tests passed.

## Left for the owner

These need your real Claude Code, settings and Fleet.

1. Open the catalog (`Context: Open catalog`) and search "jibrish". Expect 0 rows.
2. In this repository, toggle a plugin's **L** segment. See the toast with scope and repository, then press **Undo**. The setting returns to what it was.
3. Press **+ Add** on a not-installed plugin. The confirm shows the exact `claude plugin install <id> --scope ...` command. Cancel.
4. Open **Clear from other places** on a plugin installed in several places. It lists every place.
5. With Fleet running, sort by **Most used**. Counts show, and the order is not marked "partial".
6. Spike **S15**: with a plugin set `true` at user and `false` at local, check that Claude Code's effective state matches the row, and that other plugins stay unchanged. Same check for a `skillOverrides` entry.
