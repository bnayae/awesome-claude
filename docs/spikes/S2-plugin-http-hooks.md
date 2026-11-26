# S2: Can a plugin ship `type: "http"` hooks?

Date: 2026-11-26. Claude Code 2.1.332, macOS.

## Question

Can a Claude Code plugin declare hooks of type `http` that post to a local service?

## Method

Throwaway plugin in `.dev/spikes/s2` (not committed) with `http` hooks for `SessionStart` and `UserPromptSubmit`, and a `command` hook (curl) for `Stop`. A 15-line Node listener on `127.0.0.1:47811` logged every request. `claude plugin validate` passed. Then one headless session:

```sh
claude -p "Reply with the single word ok." --model haiku --plugin-dir .dev/spikes/s2 --max-turns 1
```

Second run with `SessionStart` changed to a `command` hook.

## Result

| Event | Hook type | Arrived |
|---|---|---|
| `SessionStart` | `http` | **no** |
| `SessionStart` | `command` | yes |
| `UserPromptSubmit` | `http` | yes |
| `Stop` | `command` | yes |

Payloads carry `session_id`, `transcript_path`, `cwd`, `hook_event_name`.

## Decision

Spec 5.2 branch: "keep `command` hooks". Refinement for M1: `http` works from a plugin for at least `UserPromptSubmit`, but not for `SessionStart`. M1 must test each event it uses. Default: `command` for `SessionStart`; `http` allowed for frequent events (tool events) where a test shows it arrives, because it avoids one process per event.
