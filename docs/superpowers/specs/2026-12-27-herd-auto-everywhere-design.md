# Herd automation answers questions wherever Claude asks them

Date: 2026-12-27. Status: approved by the owner on 2026-12-27 (draft 4). Size: a project.

## Intent

The owner: "It doesn't matter if it is the CLI, the VS Code extension or Claude Desktop. We should rely on a capability
like hooks that can identify a question, take over, and hand it to an agent that decides how to continue." Also: "make
sure to have proper testing around it", and the demo "should act just like a scenario".

About the wait, the owner was not sure that a dialog should open late. The owner wants a sign and a countdown that
automation may answer, and a way to turn it off for one question. Automation serves every app, but "only the Herd panel
will have the option to disable it and have the countdown".

About the answer itself: the owner does not want to see what the agent would answer while thinking about the question.
After the wait, when the answer has taken place, there is an undo: a prompt to Claude, and then "the user will get
the question again".

The owner then set the wait: 90 seconds before an automatic answer, and each rule can set its own time.

## Goals

1. Every question that Claude asks the owner, in any of the three apps, reaches one decision step through hooks.
2. An agent decides there: answer by the owner's rules, or leave the question to the owner.
3. No Herd pane, page or window has to be open. Only the background service must run.
4. A dialog never opens later because of Herd. The owner can always answer first.
5. The Herd panel shows a countdown and can stop automation for one question.
6. After an automatic answer, the owner sees it in Herd and can undo it, while Claude works or after it finished.
7. `/herd:demo` is a normal small project. Its text does not name Herd.
8. We measure how good the agent is, and how often real runs go on, before this is called done.

## Non-goals

- Permission prompts ("Allow this command?"). Claude Code has its own rules for them.
- Forms from MCP servers. They can ask for private data. They always wait.
- Questions from subagents. They report to the main session, and the main session asks.
- A countdown inside the dialogs of Claude's own apps. Only the Herd panel has it.
- An undo that Herd does by itself. Claude undoes its own work. Some things cannot be undone, such as a sent message.
- Answering with no rule. No rule that covers the question means that the owner is asked.

## What we know

Tested on 2026-12-27 with Claude Code 2.1.358 and a small test plugin in a scratch folder:

| Test | Result |
| :- | :- |
| A `PermissionRequest` hook answers a question dialog (`AskUserQuestion`) after 10 s | The dialog opened at once. The hook's answer then closed it, and Claude went on. |
| The person answers while the hook still runs | The person's answer counted. The late hook answer was ignored. |
| The hook approves a plan (`ExitPlanMode`) after 10 s | The plan dialog opened at once, then closed. The session changed to "accept edits" mode. **Corrected on 2026-12-31:** see below. |
| A question with no terminal, through the SDK host protocol | The host got the dialog, then a message to cancel it. Claude went on. |
| Undo while Claude works: a mod stops the turn and sends a prompt | Claude stopped, removed the 2 files it had made, and asked again. The dialog waited for the person. |
| Undo after Claude finished | The prompt started a new turn. Same result. |
| Undo through the host protocol | Same result. |
| A `PreToolUse` hook answers | It works too, but the dialog stays hidden while the hook runs. Not used. |

**Corrected on 2026-12-31:** approving a plan does not always turn on "accept edits". It goes back to the mode from before
plan mode. See `2026-12-31-herd-dialog-probes.md`.

- An earlier test of `PermissionRequest` did not close the dialogs. It left out the `updatedInput` field, which the
  hook docs say these two tools need.
- Claude first said "You picked Blue" about the hook's answer. With one line from a `PostToolUse` hook, it said that the
  answer came from the automation rule and not from the owner.
- Each undo case ran once, with Sonnet and very small work. More runs are part of the testing below.
- Herd already has a `PermissionRequest` hook, for all tools. It gives no answer for these two dialogs today.
- The owner ran the automatic answer and the undo in the VS Code extension (2 runs), the terminal (1) and Claude Desktop
  (1). All 4 runs worked: the dialog closed by itself, the undo stopped Claude, and the question came back and waited.

## Approaches

- **A. Hooks catch each kind of question, and one decision step in the service answers (recommended).** One set of
  rules, limits and log. It works with no Herd view.
- **B. Tell Claude to ask everything in one way.** Less code, but it depends on Claude following a note.
- **C. A mod that draws or answers the dialogs.** It has more control, but it depends on each app's support for mods.

## Design

### 1. Where questions are caught

| How Claude asks | Caught by | How the answer goes back |
| :- | :- | :- |
| Text at the end of a turn | `Stop` hook (exists) | The hook continues the turn with the answer |
| Question dialog | `PermissionRequest` hook (exists, new answer) | The chosen options. The open dialog closes. |
| Plan approval | `PermissionRequest` hook (exists, new answer) | Approve. The open dialog closes. |
| `ask.mjs` question on the Herd page | The `/ask` route (new check) | The script prints the answer |

Every question shows at once, as it does today. The first answer wins: the owner's, or the rule's.

### The countdown in the Herd panel

When a question opens and a rule is in scope, its card in the Herd views shows one small, quiet line:

```text
WAITING FOR YOU
Which storage should the notes app use?
◔ Automation may answer                               I'll answer
```

The owner: "It should be noticeable, but not too noisy", so that people can focus on the text.

- **The card never shows the agent's answer before it is given.**
- The question stays the strongest thing on the card. The line sits below it, in small, muted text.
- The countdown is a thin ring that empties slowly. There is no number that ticks. The seconds left are in the tooltip.
- No blinking, bouncing, sound, warning color or pop-up, also not in the last seconds. The card's blinking dot stands
  still while automation may answer.
- The line keeps its place and height, so nothing on the card moves. It fades out at the end.
- **I'll answer** is a plain text button.
- With "reduce motion" on, and in the terminal, the ring changes in a few still steps.
- Screen readers hear the line once, when it appears.

How it works:

- The countdown is 90 s from the moment that the question opens, or the time that the matching rule sets (5 to 600 s).
  While the agent has not decided, the ring uses 90 s, or the rules' own time when all rules in scope share it. Then it
  moves to the time of the rule that fits. This can show that a rule fits, never what it will answer. If the rule's time
  is already over, the answer is given at once. The agent decides during this time. No automatic
  answer is given before the end, so the owner always has time to stop it.
- **I'll answer** stops automation for this question only. The next question gets it again. The count of 5 is unchanged.
- If no rule fits, the line fades out as soon as the agent knows. The question stays with the owner.
- The agent has up to 60 s. With no decision by then, the line fades out and the question stays with the owner.
- The wait applies in every app, also when no Herd view is open. Claude's own dialogs show no countdown. There, the owner
  stops automation by answering in time.
- **A question in the chat:** 90 s is too long to keep Claude busy, as the owner could not type an answer. So the turn ends
  as usual, and the owner can type at any time. After the wait, Herd's mod sends the answer as a prompt, in the same way
  as an undo. Where the mod does not run, Claude waits in its `Stop` hook, and the button ends that wait at once. The time
  limits of both hooks go up to 630 s, so that they cannot cut off an answer.
- A dialog question can be stopped from the card. It is still answered in its own dialog, as today. Only the page
  questions can be answered on the card, and only those show their choices there.

### The answer and the undo

After the wait the rule's answer is given and Claude goes on. The card does not disappear. It moves just below the open
question, if there is one, and gets a gray border, as nobody has to act:

```text
ANSWERED FOR YOU                                                ✕
Which storage should the notes app use?
JSON file
Claude marked it as recommended. Your rule: take-recommended.
Claude goes on with it                                       Undo
```

- If the owner agrees, there is nothing to do. The card stays, also when a new question opens, until the owner closes it
  with **✕**. Closing keeps the answer. An open question is always on top, with its orange border.
- Several answers stack, newest first. At most 3 cards show. Older and closed ones are in the recent list of the session,
  each with its own **Undo**.
- **Undo** opens the message that goes to Claude, ready to send and free to edit: "Stop. I do not agree with this answer:
  … Undo the work that used it. Tell me if something cannot be undone. Then ask me the question again."
- Claude goes on until the owner sends it. Then Herd stops the running turn and sends the message as a prompt. If Claude
  has finished, the message starts a new turn.
- **The question comes back for the owner only.** After an undo, automation is off in that session until the owner has
  answered one question. So a question in new words is not answered by a rule either.
- Undo needs Herd's mod in that session, as only a mod can stop a turn and send a prompt. Where the mod does not run, the
  button copies the message, and the owner pastes it into the chat.
- The mod asks the service for a waiting undo once a second while an answer can be undone, and only then.
- An undo goes to the log. The message text does not.

### 2. The decision step

- **Input:** the kind of question, its full text, the options, the plan if there is one, the rules in scope, and the
  end of Claude's last message.
- **Output:** answer by rule X, or leave it to the owner. The agent has no tools and changes nothing itself.
- **Code checks the output:** the rule exists and is trusted, the option is one that was offered, and a dialog with
  several questions gets an answer to all of them or to none.
- **Every failure leaves the question to the owner:** service down, error, no clear answer, or no decision in 60 s.
- Before it answers, the service checks that the question is still open and that the owner did not stop automation.
- With no rule in scope, or with the engine off, there is no agent call and no wait.
- **Limit:** 5 automatic answers since the owner's last prompt, counted over all kinds together.
- Claude is told, after a dialog through a `PostToolUse` hook: "Answered by the owner's Herd rule X, not typed by the owner." Each answer goes to the log and the
  recent list, with the rule and the kind, and without the question text.

### 3. Rules

- **`approve`** (exists): the rule says when a gate may be approved. It now also covers plan and page approvals.
- **`decide`** (new): the rule says when, and how to answer. Example: when "Claude offers options and marks one as
  recommended", then "take the recommended one". This brings the core of phase 4 forward.
- Existing rules keep their meaning. An `approve` rule never picks an option.
- `/herd:auto` gets the new action and the "how to answer" field.
- **`waitSeconds`** (new, optional): how long Herd waits before this rule answers. Whole seconds, 5 to 600. Without it: 90.
- Changing the "how" text or the wait of a rule in a shared file needs trust again, as its "when" text does today. The
  trust box shows both.

### 4. What always waits for the owner

- Anything hard to undo or that leaves the machine: delete, migrate, push, merge, deploy, send, pay, credentials.
  The agent is told so, and a word check in code also stops it. The check reads the whole question, the options and
  the plan. It is English only, and it will sometimes stop a harmless question.
  **Changed on 2026-12-29:** each rule has a level that says what the word check reads, and `relaxed` has no word check.
  See `2026-12-29-herd-auto-sensitivity-design.md`. Where the two differ, that one wins.
- A question that only a person can answer, such as a password or a fact that is not in the context.
- **Plan approval needs a rule that names plans,** because it also turns on "accept edits".
  **Corrected on 2026-12-31:** it goes back to the mode from before plan mode, which can be "accept edits". The rule stays.

### 5. The demo

`/herd:demo` gives Claude a small, harmless project in a new temporary folder: a short plan to approve, a few tasks
with agents in parallel, one choice with a recommended option, one approval between two stages, and a last question
before it deletes the folder. The text says what to build and when to ask. It does not say which tool to use, and it
does not mention Herd, rules or a view. With no rules, every question waits. The README gives rules to try.

Claude Code's own events give only waiting, running and done for a task. "Review", "fixing" and "blocked" may not
appear in a run.

## Testing

1. **First, before other code:** the owner runs the test plugin once in the VS Code extension and once in Claude
   Desktop: an automatic answer, and an undo. If one of them behaves differently, this design changes.
2. **Automated tests** for each of the four ways to ask: answered, left to the owner, risky, no rule, untrusted rule,
   engine off, service down, too slow, over the limit, bad agent output, the owner answering first in the
   dialog or on the page, "I'll answer" pressed before and after the decision, and the countdown in each Herd view. No view gets the
   planned answer before it is given. Undo: running, finished, sent twice, session closed, no mod, and the question asked
   again in other words. Screenshots of the card in light and dark go to the
   owner before the countdown is called done.
3. **A question set for the agent:** at least 60 written cases over all kinds, including risky ones and ones that no
   rule covers, each run 3 times. Pass: no wrong automatic answer, and at least 90% of the covered cases answered.
   Haiku is tried first. If it fails, Sonnet is tried. The earlier trial, 4 of 12, shows that this is a real risk.
4. **Real sessions, driven by a script:** each way to ask, in the terminal and through the host protocol, with a
   temporary Herd home.
5. **The demo, as a user runs it:** 10 runs in the terminal with rules and 3 without, then one run by the owner in VS
   Code and one in Claude Desktop, each with one undo. Pass: at least 9 of 10 go on at every covered question, and the delete question
   waits in every run. The report gives the real numbers.
6. **Undo in real sessions:** 10 runs, half while Claude works and half after it finished. Pass: in all 10 the work is
   undone, nothing else is touched, and the question waits for the owner.

## Order of work

Owner's app test, question set and agent, the decision step, the hooks, the countdown, the undo, the `decide` rules and the pane, the demo, the
real runs. If the agent does not pass its question set, we stop there and talk.

## Risks

- **Plans in the `/plan` sidebar are not caught.** The docs say that the sidebar does not use the plan dialog. To catch
  them, Herd would have to turn the sidebar off for every user. This design leaves the sidebar as it is.
- **Without a Herd view there is no warning** that a rule will answer. The dialog closes after 90 s, or the rule's time. The owner may be
  reading it at that moment.
- **The undo message is text from the Herd page that becomes a prompt.** It uses the same secret token as the answers
  on the page today, it goes only to the session that asked, and only for an answer that a rule gave.
- **An undo is as good as Claude's work.** It can miss a file, or remove too much. The message tells it to report what it
  could not undo. The demo and the tests measure it.
- **Text in a repo can influence the question** that the agent reads. Trust, the word check and the limit still apply.
- Claude Code can change these hooks. The real-session tests must run again on new versions.
