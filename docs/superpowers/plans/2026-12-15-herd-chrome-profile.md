# Herd Chrome Profile Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Open the claude.ai page in a chosen Chrome profile (ask, remember, edit), and keep claude.ai links across service restarts.

**Architecture:** The Herd service reads Chrome's profile list, stores one default, and opens the session's stored claude.ai URL in that profile with an argv-only command. The sidebar and the Herd page send "open page" requests and show a small picker. A new store keeps session links across restarts.

**Tech Stack:** pnpm monorepo, TypeScript strict, lit, vitest, esbuild.

**Spec:** docs/superpowers/specs/2026-12-15-herd-chrome-profile-design.md

## Global Constraints

- TypeScript strict, `exactOptionalPropertyTypes`; no `any`, no untyped casts; untrusted JSON parsed with type guards.
- Clients never send a URL; the service uses the session's `monitorUrl` re-checked with `isMonitorUrl`. Profile must be a listed directory. Opener runs argv only, no shell.
- `PROTOCOL_VERSION` stays 3; new messages are additive.
- Copy, exact: `Task page on claude.ai ↗`, `✎ <profile name>`, `Open in which Chrome profile?`, `<name> · <email>`, `Remember my choice`, `Open`, `Clear default`.
- Zero or one Chrome profile: no picker, link works as today.
- Rebuild tracked bundles (`pnpm build`) and commit them when they change.

## Review Focus

1. Chrome `Local State` missing, unreadable or malformed: no profiles, no crash, plain link.
2. Stored default no longer in the list: treated as no default (picker shows).
3. A Herd page or sidebar message naming a profile not in the list, or a session without `monitorUrl`: refused, nothing runs.
4. Old service with new UI: open request ignored; UI falls back to the plain link after no answer.
5. Service restart: a session's link returns when the session reports again.

---

### Task 1: Chrome profiles, settings and the opener (service)

**Files:**
- Create: `packages/herd-service/src/chrome-profiles.ts`, `packages/herd-service/src/settings-store.ts`
- Test: `packages/herd-service/src/chrome-profiles.test.ts`, `packages/herd-service/src/settings-store.test.ts`

**Interfaces (produces):**
- `interface ChromeProfile { readonly dir: string; readonly name: string; readonly email?: string }` (export from packages/model if the webviews need it; they do).
- `function parseLocalState(json: unknown): readonly ChromeProfile[]` — sorted by name; drops bad entries.
- `function localStatePath(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>, home: string): string | null`
- `function readChromeProfiles(path: string | null): readonly ChromeProfile[]` — `[]` on any read/parse error.
- `function chromeOpenCommand(platform: NodeJS.Platform, chromeExe: string | null, dir: string, url: string): readonly string[] | null` — macOS `['open','-na','Google Chrome','--args','--profile-directory=<dir>', url]`; win32 `[chromeExe, '--profile-directory=<dir>', url]` (null when chromeExe is null); linux `['google-chrome','--profile-directory=<dir>', url]`.
- `function findChromeExe(env, exists: (p: string) => boolean): string | null` (Windows paths per spec).
- Settings store: `loadSettings(home, log): { chromeProfile?: string }`, `saveSettings(home, settings)` using versioned-file.

- [ ] Step 1: tests — `parses profiles with name and email`; `malformed Local State gives no profiles`; `missing file gives no profiles`; `paths per platform`; `open command per platform puts the dir and url as single argv items`; `windows without chrome.exe gives null`; `settings round trip`; `unknown settings fields ignored`.
- [ ] Step 2: run, expect FAIL. Step 3: implement. Step 4: run, expect PASS + lint + typecheck.
- [ ] Step 5: commit `feat(herd-service): read Chrome profiles, store a default, build the opener`.

### Task 2: Open-page protocol and service handling

**Files:**
- Modify: `packages/herd-service/src/protocol.ts`, `packages/model/src/page-protocol.ts`, `packages/herd-service/src/server.ts`, `packages/herd-service/src/page-clients.ts`, `packages/herd-service/src/client.ts`
- Test: matching `*.test.ts`

**Interfaces:**
- Client (extension) message: `{ type: 'open-page'; sessionId: string; profile?: string; remember?: boolean }`; `{ type: 'set-chrome-profile'; profile: string | null }`.
- Page message: `{ type: 'open-page'; profile?: string; remember?: boolean }`; `{ type: 'set-chrome-profile'; profile: string | null }` (session from the socket).
- Service → clients: snapshot/state and page message carry `chrome?: { profiles: readonly ChromeProfile[]; defaultProfile?: string }` (defaultProfile only when it is in profiles). Reply to an open: `{ type: 'open-page-result'; sessionId: string; ok: boolean; message?: string }`.
- Rules: no `monitorUrl` or `!isMonitorUrl` → result ok false, nothing runs. `profile` given but not listed → ok false. `profile` absent → use default; no default and ≥2 profiles → ok false `choose a profile`. `remember: true` saves the profile. Run with `execFile`-style argv, 5 s limit.
- [ ] Step 1: tests — `open runs chrome with the session's stored url`; `page open acts only on its own session`; `unlisted profile refused`; `no monitorUrl refused`; `remember saves the default`; `set-chrome-profile null clears it`; `stale default not sent`; `old-style client without chrome field still parses`.
- [ ] Steps 2-4 as usual. Step 5: commit `feat(herd-service): open the claude.ai page in a Chrome profile`.

### Task 3: Picker UI in the sidebar and the Herd page

**Files:**
- Modify: `packages/webview-agent-view/src/app.ts`, `packages/webview-agent-view/src/messages.ts`, `extensions/herd/src/agent-view-panel.ts`, `packages/webview-session-page/src/page.ts`, `packages/webview-session-page/src/styles.ts`, the shared claudePageRow helper in `packages/model/src/herd.ts` if the row shape needs it
- Test: `app.test.ts`, `messages.test.ts`, `page.test.ts`

**Behavior:** per spec UI section, exact copy from Global Constraints. With <2 profiles or no `chrome` field: plain link as today. After an open that returns ok false with a fallback-worthy reason (Chrome not found), open the link the normal way (sidebar `openExternal`, page `window.open` in the click handler) and show the message once. Picker is keyboard usable (radio group, Enter on Open), `Remember my choice` checked by default.
- [ ] Step 1: tests — `two profiles and no default: click shows picker`; `default set: click sends open-page with no picker`; `remember unchecked sends remember false`; `✎ shows picker with default selected and Clear default`; `Clear default sends set-chrome-profile null`; `one profile: plain link`; `chrome not found falls back to the plain open`; same set on the page.
- [ ] Steps 2-4 (also screenshots of the page row and picker in /private/tmp/claude-502/s/959954118321/scratchpad/visual/page-picker.png). Step 5: commit `feat(herd): ask which Chrome profile opens the claude.ai page`.

### Task 4: claude.ai links survive a service restart

**Files:**
- Create: `packages/herd-service/src/monitor-links-store.ts` (+ test)
- Modify: `packages/herd-service/src/server.ts` (save on monitor link, re-apply on session report)

**Behavior:** map `sessionId → { url, savedAt }`; saved when the monitor link is applied; re-applied (through the existing model apply, so `pageRequestedAt` clears) when a session with no `monitorUrl` reports and has a stored entry; entries older than 30 days dropped on load.
- [ ] Step 1: tests — `link saved and re-applied after restart`; `old entries dropped`; `bad file ignored`.
- [ ] Steps 2-4. Step 5: commit `fix(herd-service): claude.ai links survive a restart`.

### Task 5: Release 1.5.0

Bump plugin, extension and `HERD_PLUGIN_VERSION` to 1.5.0 (follow the 1.4.0 release commit b55169e), CHANGELOG section `## Herd 1.5.0 (extension) and Claude plugin 1.5.0` with user-facing items and any public API change, extension CHANGELOG, `pnpm check`, commit `chore(herd): release 1.5.0`. No push or publish in this task.
