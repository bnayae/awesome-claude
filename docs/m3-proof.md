# M3 proof: badge card and public API

Date: 2026-11-30. Spec section 10, M3 "done when": moment 5 works; the add-on registers an opener in CI.

## Checked by automated tests

| What | Test |
|---|---|
| Streak (calendar and working days, today with nothing shipped, month end) | `packages/model/src/stats.test.ts` |
| Fastest and agent time per turn; reset at midnight | `stats.test.ts` "fleet today" |
| Badge Markdown, exact strings | `stats.test.ts` "badgeMarkdown" |
| Stats file: round trip, mode 0600, missing, empty, corrupt (`.bad` copy), newer version never overwritten, migrations in order | `packages/fleet-service/src/stats-store.test.ts` |
| Service writes today's numbers and pushes `stats`; earlier days in the snapshot after a restart | `server.test.ts` "stats (M3)" |
| API types and version 1 | `packages/api/src/index.test.ts` |
| Registries; a throwing or hanging add-on callback is logged once and skipped; dispose removes | `extensions/claude-fleet/src/registry.test.ts` |
| Extension returns API version 1 with five registries and the built-in openers; an action reaches the view and leaves on dispose; a throwing avatar provider does not stop the built-in avatar | `extensions/claude-fleet/test/api.test.ts` |
| Badge card fields, tokens only when known, copy posts the exact Markdown, add-on stat rows, Esc closes | `packages/webview-agent-view/src/badge.test.ts` |
| Add-on actions, "Open in …", avatars in the view | `badge.test.ts` "add-on extras" |
| **Example add-on registers its opener and action through the API; the action works** | `extensions/example-addon/test/addon.test.ts` (runs in `pnpm check`, so in CI) |

`pnpm check` green; `pnpm package` builds and checks two VSIX files.

## Left for the owner

- The badge card's look, in `pnpm dev` (the fake source ships turns, so the numbers move).
- The streak default (spec 13.2): `calendar` now; `fleet.streak: workdays` is ready.
