# Herd: answer every question on the page, and approve the next step there

Date: 2026-12-31. Status: design approved by the owner on the Herd page, 2026-12-31. Size: a project, in three steps.

## Intent

The owner: "too many interactions are lacking the button and optional text for other, and expect me to get into the chat
in order to interact with it." And: when a stage is complete and more stages are left, "it also should be present like
the notification in the monitor that it requires my attention". If the next stage is known, Herd offers it: "use the
Haiku model to figure out whether it can recommend the next step, and then put it to my approval inside the monitor".

## What happens today

- Only a question that comes through `ask.mjs` has buttons and a text box. `askDoc` (`packages/webview-session-page/src/documents.ts`)
  gives every other question `answerOn: 'chat'`, and the page then hides both.
- The turn-end judge (`turn-judge.ts`) returns one line of at most 120 characters: no options, and only one question.
- A turn that ends with a report shows idle, also when a plan has stages left.
- Herd's mod can submit a prompt into its session (`hooks/undo.ts`, `auto-undo.ts`). It is used for an undo and for the
  answer of a rule to a chat question. The queue signs each prompt, sends one at a time and learns how the submit ended.

## Goals

1. A chat question can be answered on the Herd page: a button for each option, and a text box.
2. A message with several questions shows all of them on the card.
3. A stage that ended, with work left, shows a "Next step" card that needs the owner's attention.
4. Question dialogs, plan approvals and permission prompts can be answered on the page.
5. Where Herd cannot deliver an answer, the card says so and offers Copy. It never shows a button that does nothing.

## Non-goals

- Buttons inside the `/herd` pane, the band or the sidebar. They show the state and open the page, as today.
- The claude.ai monitor page. It cannot reach the session.
- Questions of subagents.
- Any change to what an automation rule may answer.

## Anti-goals

- A next step that starts without a person. No rule and no timer may send it.
- A hand on work that is fully finished.
- "Sent" on a card before Claude has the answer.

## Decisions of earlier specs that this one reverses

| Earlier decision | Now |
| :- | :- |
| "No answer from the Herd page" (turn-end question spec, non-goals) | The page answers through the mod. |
| "No Allow and Deny on a dialog question" (same spec, owner decision 2) | Dialogs get their own options, in step 3. |
| "A hand on finished work" is an anti-goal (same spec) | Still so for finished work. A stage with work left now needs attention. |

## Approaches

| Approach | Trade-off | Picked |
| :- | :- | :- |
| **A.** The page answers through the mod's prompt queue; Haiku finds questions, options and next step | Works for any wording. Needs the mod in the session. | Yes |
| **B.** Tell Claude to ask everything through `ask.mjs` | The start note says so already, and sessions still ask in the chat. | No |
| **C.** Hold the `Stop` hook open until the owner answers | Claude stays busy, so the owner cannot type in the chat. | No |

## Design

### Step 1: chat questions

**The reader.** One Haiku call reads the end of the last message. It replaces the judge's two-line output with one JSON
object: a verdict, `waiting`, `next` or `done`; for `waiting`, 1 to 4 questions, each with 0 to 6 options; for `next`, the
stage that ended and a suggested prompt, or none. Any other output is an Error, and Herd then behaves as with no verdict.
The prompt decides the verdict first and fills in the rest after that.

**With automation rules in scope** the rule check runs first, as today. When it gives no answer, the reader runs too, so
that the buttons are there also in these sessions. This is one more Haiku call per such turn end.

**The card.**

```text
WAITING FOR YOU
Subagent-driven or in-session build?
[ Subagent-driven ]  [ In-session ]
Create worktree ../lqc-notifications and start?
[ Yes ]  [ No ]
Or write your own answer
[                                        ]  [ Send ]
```

- One question: a click on an option sends it.
- Several questions: a click selects. **Send** sends all selected answers and the text together, as one prompt that names each question.
- **Dismiss** closes the card with no answer, as on a next step (step 2). A countdown ends, and no rule answers this turn end.
- The first text in the box ends a countdown, as **I'll answer** does. A rule must not answer over the owner's draft.
- Options and questions are text from a model: they pass `validText` and are drawn with `textContent`.

**Delivery.** A new kind of prompt, `owner`, next to `undo` and `answer`:

- It counts as a prompt of the owner. So it resets the count of 5 automatic answers and ends an undo pause.
- It goes out only while the session still waits on that same turn end (`stillStopped` with the same stamp). An answer
  typed in the chat first wins, and the card then closes.
- The text rules are those of an undo message (`isUndoText`): not empty, no `/` command, at most its length.
- The mod says that it knows this kind. For a session whose mod is older or not there, the card offers **Copy**.
- The card shows "Sending…" until the mod reports the prompt as taken. A failed one opens the card again with the text kept.
- An open automation countdown ends when the owner answers, as with **I'll answer**.

### Step 2: the next step

- Verdict `next`: the message reports a finished stage, and the message or the open rows of the session's task list show
  that work is left. An optional offer of extra work after finished work is `done`.
- Task rows go to the reader as titles and states, at most 30. This is new data sent to Anthropic. The four privacy texts
  name it: `README.md`, `docs/install.md`, `claude-plugins/herd/README.md`, `extensions/herd/README.md`.
- The session shows as Needs you, with the text `Next step: <suggestion>`, or `Stage done. What is next?` without one.

```text
STAGE DONE
The spec is written and committed.
Next step
[ Write the implementation plan from the spec.   ]
[ Go ]                                   Dismiss
```

- The suggestion is whole and editable. **Go** sends the text of the field through the same `owner` prompt.
- **Dismiss** makes the session idle, here and on a question card. The next turn end is read again.
- The card has its own title and color, so that it differs from a question that blocks.
- Rules never see this card, and no countdown runs on it.
- `HERD_SUMMARY=off` turns the reader off, as it does the judge today.

### Step 3: dialogs, plans and permission prompts

First a probe in real sessions (terminal and the SDK host protocol), as these are not known:

1. Does `AskUserQuestion` take an answer in `updatedInput.answers` that is no option?
2. Does `deny` with a message close a plan dialog, and does Claude get the message?

Then:

- The `PermissionRequest` hook waits for the page also when no rule is in scope. The dialog opens at once, as today, and
  the first answer wins.
- Question dialog: its options on the card, several where it allows several. The text box only if probe 1 passes.
- Plan: **Approve**, and **Reject** with a reason only if probe 2 passes. Approve goes
  back to the mode from before plan mode, and the card says so.
- Permission prompt: **Allow** and **Deny**, as the VS Code view has them, with the full tool input on the card.
- What a probe rules out stays in the session's own dialog, and the card says so.

## Security

Text from the page can now become any prompt, not only an undo message. The limits stay: the page needs its ticket cookie,
our Host and our Origin; a socket is bound to one session; the service signs each prompt; and it takes one only for the
question or next step that is open now. The page address must stay out of chats and logs, as today.

## Testing

1. **The reader, live** (`HERD_LIVE=1`): at least 40 messages, each 3 times, in the style of `fixtures/auto-questions.ts`.
   They include the two-question message of the owner's screenshot, finished work, optional offers and stages with work left.
   Pass: no hand on finished work, at least 90% right verdicts, and no option that the message does not offer (Yes and No
   for a yes-or-no question are fine). If Haiku fails, stop and talk to the owner.
2. **Unit and service tests** for each rule under Delivery, for both cards, and for each reader Error.
3. **Page tests** for one question, several questions, no options, Copy, a failed send, and the next step card.
4. **Real sessions**: one chat answer, one next step and each dialog kind, sent from the page.

## Docs and release

`CHANGELOG.md` with the new data sent and any protocol change, the plugin and extension READMEs, and the generated bundles.
The owner releases. Each step can ship on its own, in this order.

## Left to the builder

Names of types and routes, the reader's prompt text, the wording of status lines, and whether the next step card reuses the
ask card's element.
