# Probes: answering a dialog from a hook

Date: 2026-12-31. Claude Code 2.1.358, model Sonnet. For step 3 of `2026-12-31-herd-answer-on-page-design.md`.

## Result

1. **Own text in a question dialog: yes.** The dialog closes and Claude reads the text as the user's answer.
2. **Rejecting a plan with a reason: yes.** The dialog closes, Claude gets the reason and stays in plan mode.
3. **Approve does not always turn on "accept edits".** The design says it does. Approve goes back to the mode from before
   plan mode, so the text on the card must change.

## How

A small test plugin with a `PermissionRequest` hook that waits 8 s (20 s in the "owner first" cases), then prints one
decision. Each case ran 3 times per host that its row names, and all runs of a case gave the same result. No Herd code ran.

- **Terminal**: an interactive session in tmux.
- **Host**: the SDK host protocol (stream-json, permission prompts over stdio), twice with the entry name of VS Code and
  once with that of Claude Desktop. The apps themselves did not run.

The texts come from the transcripts. `<first option>` stands for the label of the option, which changed from run to run. `<...>` stands for a part left out, and `-` for a long dash.

## Results

| Case, in both hosts | The dialog | What Claude got, word for word |
|---|---|---|
| One question, own text | Closed | `The user answered: "<question>"="Teal, but "soft" (own text HK1)". Read the answers carefully - they may request clarification, changes, or that you not proceed - and follow what they actually say.` |
| Several options allowed: one option and own text, joined with `, ` | Closed | The same, with `"<question>"="<first option>, a guest book (own text HK2)"` |
| Two questions, own text for the second | Closed | The same, with `"<question 1>"="<first option>", "<question 2>"="Next to the old mill (own text HK3)"` |
| Plan, `deny` with a message | Closed. A new one opened with the changed plan | An error result with only the message: `Add a last step that rings a small bell (reason HK4)` |
| Plan, `deny` with no message | Closed | An error result. Terminal: `Permission denied by hook`. Host: `Permission denied by PermissionRequest hook` |
| Plan, `allow` | Closed | `User has approved your plan. You can now start coding. <...>` |

The dialog left the terminal within 0.5 s. The host got `control_cancel_request` for it at the same moment.

**What Claude did next**

- After own text, Claude used it in its reply in all 18 runs.
- After a `deny` with a message, Claude stayed in plan mode, put the message into the plan and asked again (6 of 6).
- After a `deny` with no message, Claude stayed in plan mode, wrote the plan in the chat and stopped (6 of 6). It told the
  user that a hook had blocked the approval, not that a person said no.

**The mode after `allow`**

| Before plan mode | Host | After `allow` |
|---|---|---|
| Session started in plan mode | Terminal, host | Default. The first file edit opened a permission prompt |
| Default | Host | Default. The first file edit opened a permission prompt |
| "Accept edits" | Terminal, host | "Accept edits". The file was written with no prompt |

Shift+Tab in the terminal goes through "accept edits" to plan mode, which may explain the result of the earlier probe in
`2026-12-27-herd-auto-everywhere-design.md`.

**The owner and the hook together**

| Case | Terminal | Host |
|---|---|---|
| The owner answers a question first | The owner's answer counts | Same |
| The owner rejects a plan with a text first | The rejection counts | Same |
| The hook's answer comes about 15 s later | No effect: nothing new on the screen or in the transcript | No effect |
| The late answer approves plan 1 while the dialog of plan 2 is open | Plan 2 stayed open and was not approved | Same |
| The hook answers while the owner types in the dialog | The dialog closed and the typed text was lost | Not tested |

- Claude Code does not stop the hook when the owner answers. The hook got no signal and ran to its end.
- After the owner answered a question, a `PostToolUse` hook ran. After a rejected plan, neither `PostToolUse` nor
  `PostToolUseFailure` ran. The next hook that ran was the one for Claude's next tool call.
- Own text typed in the terminal dialog gives Claude the same sentence as own text from a hook. A rejection does not: there
  Claude gets `The user doesn't want to proceed with this tool use. <...> To tell you how to proceed, the user said:` and
  the text. From a hook, it gets only the message.

## What this means for step 3

| Card | May be built | Stays in the session's own dialog |
|---|---|---|
| Question dialog | The options, several where it allows several, and a text box for each question. Join several choices and own text with `, `. Tested: one option and own text. Two or more options together are not tested, but the SDK page says to join the labels so. The hook's check already takes any text | Nothing that we tested |
| Plan | **Approve** and **Reject** with a reason. Herd's hook can print only an approval today, so Reject needs a change there | For now, a choice of the mode after approval and changes to the plan's text. Both are not tested. The hooks page describes `updatedPermissions` with `setMode` for the mode |
| Permission prompt | **Allow** and **Deny**, as today. This probe did not test them | Not tested here: "do not ask again" and changes to the input |

Rules that follow:

1. **Reject always sends a message.** It first says that the owner rejected the plan on the Herd page, then gives the
   reason, if there is one. Claude gets nothing else. Test the final wording, as this probe did not.
2. **Change the text about Approve.** For example: "Claude leaves plan mode and goes back to the mode from before". The same
   claim is in the plugin README, in a comment in `auto-decide.ts` and in `2026-12-27-herd-auto-everywhere-design.md`.
3. **The card must close when the owner answers in the session.** The hook does not learn it, so the service must see it from
   other events. After a rejected plan, that can take until Claude's next step. A late approval or answer had no effect. A late Reject was not tested. So
   the page must not say that Claude got it.

## Where the docs and the runs differ

The pages were read on 2026-12-31.

- The [hooks page](https://code.claude.com/docs/en/hooks) says that `answers` holds the label of an option. It does not name
  own text. The [SDK page](https://code.claude.com/docs/en/agent-sdk/user-input) allows own text, and the hook takes it too.
- The hooks page says "whichever decides first applies" for a host. It was also true in the terminal.
- The hooks page does not say what Claude reads after a `deny` with no message, or which mode follows a hook's approval. The
  [permission modes page](https://code.claude.com/docs/en/permission-modes) ties the mode to the option that a person picks.

## Not tested

- The real VS Code and Claude Desktop apps, other Claude Code versions and other models.
- Two or more options of one question together, and a label that holds `, `.
- A late Reject, and a late answer to a question while the next question is open.
- Two answers at almost the same moment, and a host that answers after the hook.
- The fields `response` and `interrupt`, and `answers` as a list. Text with line breaks.
- Esc in a dialog, a rejection with no text by the owner, and dialogs of subagents.
- Plan mode that Claude enters by itself, and approval in a session that was in auto mode before.

Two plugins from the organization's managed settings were loaded in spite of the flags. They have no hooks.
