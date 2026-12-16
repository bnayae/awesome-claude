> Superseded by the 2026-12-16 local task page design: the request flow was removed.

# S16: Deliver a "make the claude.ai page" request to a session

Date: 2026-12-15. Method: read the Claude Code hooks reference (https://code.claude.com/docs/en/hooks) and the Herd plugin's own hook scripts. Docs-verified only. Nothing was run in a live Claude Code session.

## Question

The user presses "Create claude.ai page" on the Herd page or in the VS Code sidebar. Which hook event can add text to Claude's context without blocking? It must reach an active session soonest and cost nothing when nothing is requested.

## Verified (docs and repo)

- The repo already adds context this way: `session-note.mjs` prints `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"..."}}`.
- Docs: "The `additionalContext` field passes a string from your hook into Claude's context window." Where it appears:
  - `SessionStart`, `SubagentStart`: at the start of the conversation.
  - `UserPromptSubmit`: "alongside the submitted prompt".
  - `PreToolUse`, `PostToolUse`, `PostToolUseFailure`: "next to the tool result".
  - `Stop`, `SubagentStop`: "at the end of the turn. The conversation continues so Claude can act on the feedback."
- `Notification` is not in that list.
- The docs show `additionalContext` inside the `PreToolUse` and `UserPromptSubmit` `hookSpecificOutput` examples.
- Subagent tool events carry `agent_id`: "the input carries the `agent_id` and `agent_type` common input fields that identify the subagent."
- `report.mjs` already runs on `UserPromptSubmit`, `PreToolUse` and `Stop` (see `hooks.json`). No new hook entry or process is needed.
- No Claude Code hook output types exist in `node_modules` to check against.

## Assumed (not run live)

- `PreToolUse` output with `additionalContext` and no `permissionDecision` leaves the permission flow alone. The docs treat `permissionDecision` as optional but do not say this in so many words.
- The text reaches the main session's context, not a subagent's, when the event has no `agent_id`.

## Ruling

Deliver on **`UserPromptSubmit` and `PreToolUse`**, main session only (no `agent_id`):

- `PreToolUse` reaches a working session at its next tool call, mid-turn.
- `UserPromptSubmit` reaches an idle session at its next prompt: "made on the next turn".
- Not `Stop` with `decision: "block"`: it makes Claude go on after Herd has already ended the turn, and starts work the user did not prompt.
- Not `PostToolUse`: in `hooks.json` it runs only for the task tools.

Cost when nothing is requested: none. `report.mjs` already posts every event; the service answers 204 as before, and the script prints nothing.

### Exact hook output

`hookEventName` echoes the input event (`UserPromptSubmit` or `PreToolUse`):

```json
{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"The user asked for a claude.ai task page for this session. Make it with the herd monitor skill, section 'Only when asked: the claude.ai page', then run monitor-link.mjs."}}
```

The text is fixed in `report.mjs`. No text from the page, the user or the service goes in it.

### How the request travels

1. Page socket `{type:'page-request'}`: the service uses the socket's own session, never an id from the message. Sidebar: webview `{type:'page-request', agentId}`, then the extension sends the token-authenticated client message `{type:'page-request', sessionId}`.
2. The service runs `requestPage`, which sets `pageRequestedAt` on the session, running or idle in history.
3. `report.mjs` posts `/hook` with the header `x-herd-accepts: page-request`. After it applies the event, the service answers `200 {"pageRequest":true}` once, if all of these hold: the event is `UserPromptSubmit` or `PreToolUse`, it has no `agentId`, the session has `pageRequestedAt`, and that request was not sent before. Otherwise it answers 204 as before.
4. `report.mjs` prints the hook output above.

### Clear-on-delivery ruling

The service clears the *delivery*, not the request. It keeps an in-memory map from session to the `pageRequestedAt` it already sent, so the hook prints the instruction once. `pageRequestedAt` stays on the session, so the rows keep showing "requested", until `monitor-link.mjs` sets `monitorUrl`. `applyMonitorLink` clears `pageRequestedAt` at that point. This stops a second click from sending a second request while Claude builds the page.

An "Ask again" (offered when a request is older than 2 minutes, `PAGE_REASK_MS`) sets a new `pageRequestedAt`, so the hook carries it once more. The map forgets a session once it is neither running nor in history.

A service restart forgets the map. A session that still has `pageRequestedAt` in saved history then gets the instruction once more. That is acceptable: the page was not made.

### Compatibility ruling

- **No `PROTOCOL_VERSION` bump.** No route was added. `/hook` still answers 204 unless the caller sends the opt-in header.
  - An old `report.mjs` does not send the header, so a newer service never uses up a request on it.
  - A new `report.mjs` against an old service gets 204 and prints nothing.
  - An old service ignores the new client message (`parseClientMessage` returns null).
- **Known gap:** a new extension with an old service drops `page-request` silently, so the button does nothing. The 1.4.0 release plus a service restart fixes it.
- **No CHANGELOG entry.** Every change is additive: an optional `pageRequestedAt`, a new page message, a new client message, and an opt-in `/hook` reply.
