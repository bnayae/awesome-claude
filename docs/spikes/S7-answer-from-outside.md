# S7: Answer another session's permission prompt or question from outside

Date: 2026-11-26. Claude Code 2.1.332. Method: documentation review (delegated, sources below). No experiment yet.

## Question

Is there a supported way for Fleet to answer a waiting session's permission prompt or question, so Allow and Deny work from the agent view?

## Result

| Option | Works for | Source | Status |
|---|---|---|---|
| `PermissionRequest` hook returning `hookSpecificOutput.decision.behavior` allow or deny | Every session where user-level hooks run | https://code.claude.com/docs/en/hooks.md | Documented. Command hook timeout default 600 s, set per hook. The hook and the session's own dialog race: "whichever decides first applies". A hook that waits for a human is possible but not a documented pattern. |
| `Elicitation` hook | MCP server prompts only | hooks.md | Documented. `AskUserQuestion` not covered. |
| `--permission-prompt-tool`, SDK `canUseTool` | Only sessions Fleet starts itself | cli-reference.md, agent-sdk/typescript.md | Not for other sessions. |
| `claude attach`, Remote Control | A person typing in that session | agent-view.md, remote-control.md | No programmatic answer. |

Caveat: the hooks page was read from a partial excerpt.

## Decision

Partial "yes".

- **Permissions:** the Fleet `PermissionRequest` hook can wait (short, bounded) for an answer from the agent view while the session's own dialog stays open. The first answer wins. M1 must prove this with an interactive session before the view shows Allow and Deny: the dialog must still work, a late view answer must be ignored safely, and the hook must never hold the session past its own timeout.
- **Questions (`AskUserQuestion`):** no supported path. Needs-you ribbons for questions show only "Open chat" (spec 11 S7 "no" branch for questions).
