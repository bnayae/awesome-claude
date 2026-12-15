# Herd: open the claude.ai page in the right Chrome profile

Status: approved by the owner (2026-12-15).

## Why

The owner has two Claude accounts, one per Chrome profile. "Task page on claude.ai ↗" opens in whichever profile Chrome picks, often the wrong one, so the page does not load for that account. The page belongs to the account Claude Code is signed into; Herd cannot see claude.ai accounts, but it can see Chrome profiles and open a link in one.

A second, smaller problem: the service keeps a session's claude.ai link (`monitorUrl`) only in memory, so a service restart loses it and the row falls back to "Create claude.ai page".

## Goals

1. When Chrome has two or more profiles, opening the claude.ai page asks which profile to use: a list of profiles (name and signed-in email), a "Remember my choice" checkbox, and an Open button.
2. A remembered profile is used without asking.
3. A ✎ icon next to the link shows the current default and lets the owner change it or clear it.
4. One default for the sidebar and the Herd page.
5. With zero or one Chrome profile, nothing changes: the link opens as today.
6. A session's claude.ai link survives a service restart.

## Non-goals

- Browsers other than Chrome. Detecting claude.ai accounts. Choosing a profile for other links.

## Approach (owner pick: the service picks the profile)

Considered:
- **Service owns it (picked).** The service reads Chrome's profile list, stores the default in `~/.claude-herd/settings.json`, and opens the page. Both the sidebar and the Herd page ask the service to open it. One default, one place that runs a process.
- **Each surface owns it.** The sidebar keeps a VS Code setting, the Herd page keeps browser storage. Two defaults; a web page cannot launch a Chrome profile itself. Rejected.

## Design

- **Profiles.** The service reads Chrome's `Local State` JSON (`profile.info_cache`: profile directory → `name`, `user_name`). Paths: macOS `~/Library/Application Support/Google/Chrome/Local State`; Windows `%LOCALAPPDATA%\Google\Chrome\User Data\Local State`; Linux `~/.config/google-chrome/Local State`. Missing or unreadable file means no profiles. Read on demand (when a client connects and when asked), not watched.
- **Default.** `settings.json` (versioned-file pattern, like the other stores) holds `chromeProfile?: string` (a profile directory). A default that is no longer in the list is ignored.
- **Opening.** Clients send "open the page for session S" with an optional profile and a remember flag. They never send a URL: the service takes the session's stored `monitorUrl` and re-checks it with `isMonitorUrl`. The profile must be one of the listed directories. The service runs the opener with no shell (argv only):
  - macOS: `open -na "Google Chrome" --args --profile-directory=<dir> <url>`
  - Windows: `chrome.exe --profile-directory=<dir> <url>` from the first existing of `%ProgramFiles%`, `%ProgramFiles(x86)%`, `%LOCALAPPDATA%` `\Google\Chrome\Application\chrome.exe`
  - Linux: `google-chrome --profile-directory=<dir> <url>`
  - If Chrome cannot be found or the run fails, the service reports it and the client falls back to opening the link the normal way.
- **Herd page.** The page socket is bound to its session, so its open message carries no session id. Same rule as `page-request`.
- **UI** (sidebar and Herd page, same copy): `Task page on claude.ai ↗` then ` ✎ <profile name>` when a default is set. Click with a default: opens. Click without a default and with 2+ profiles: an inline picker under the row, `Open in which Chrome profile?`, radio rows `<name> · <email>`, `[x] Remember my choice` (checked by default), `Open`. ✎ opens the same picker with the default selected plus `Clear default`.
- **Links survive restart.** The service stores `sessionId → monitorUrl` in `monitor-links.json` when `monitor-link.mjs` sets it, and re-applies it when that session appears again. Entries older than 30 days are dropped.

## Constraints

- TypeScript strict, `exactOptionalPropertyTypes`, no `any` or casts; parse untrusted JSON (Local State, settings) with type guards.
- No shell, no URL from clients, profile from the allowlist only.
- `PROTOCOL_VERSION` stays 3; new messages are additive; an old service ignores them and the client falls back to a plain link.
- CHANGELOG entry for any public API change.

## Left to the builder

Exact message names and field names; the settings file version number; where the picker sits in the DOM; test shape.
