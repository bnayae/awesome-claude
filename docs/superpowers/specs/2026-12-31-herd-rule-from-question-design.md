# Herd: make an automation rule from a question

Date: 2026-12-31. Status: approved by the owner on 31 December 2026, on the Herd page. Size: a project.

Builds on:
- `2026-12-23-herd-auto-continue-design.md`: rule files, trust, hard limits.
- `2026-12-27-herd-auto-pane-design.md`: the change route.
- `2026-12-29-herd-auto-sensitivity-design.md`: the levels.
- `2026-12-31-herd-answer-on-page-design.md`: the cards on the page.

## Why

The owner, on 31 December 2026: each time the Herd monitor shows an interaction, it should have a button that turns this
kind of interaction into an automation, with the level and the other settings of a rule. "The interaction itself is a very
good point to turn things into automation."

Today the owner must open `/herd:auto` and describe the question from memory. On the page, the question and the answer are
already there.

## Goals

1. A question on the Herd page has a **Make this automatic** button.
2. The button opens a short form in the card, filled with a draft that Haiku writes from the question.
3. The form has the settings of a rule: when, what Herd may do, how, sensitivity, wait and file.
4. The rule is an ordinary rule: same files, same checks, and `/herd:auto` shows and edits it.
5. When a rule could not answer such a question, the form says so before the owner saves.

## Non-goals

- Permission prompts of Claude Code. Rules never answer them.
- A button on the next step card. No rule sends a next step (approved design of 31 December 2026).
- The form in the VS Code sidebar or the `/herd` pane.
- Edits of existing rules on the page, except the level, as today.
- A trial run of the new rule on the question. It can come later.

## Anti-goals

- A rule that is saved, or an answer that is sent, without a press by the owner.
- A rule that is wider than the owner understood.
- A rule that looks active but can never answer.

## Approaches

| Approach | Trade-off | Picked |
| :- | :- | :- |
| **1. A short form in the card, with a Haiku draft** | The owner reads and edits the rule where the question is. More to build on the page. | Yes, by the owner |
| 2. One click saves a rule, edit later | Fastest. A rule that is too wide can answer before anyone read it. | No |
| 3. The button opens `/herd:auto` with a filled form | Least to build. It takes the owner away from the monitor. | No |

## What the owner sees

**The button.** A quiet text button under the answer controls: **Make this automatic**. It is there for a question at the end
of a turn, a question dialog, a plan, and a choice or an approval that Claude opened on the page.

It is not there for a page question that asks for free text, a permission prompt, a next step card, or when automation is
turned off. A dialog and a plan have it too, although the page cannot answer them yet: the rule needs only the question.

**After the answer.** An answer closes the card, and one click can be the answer. So the page then keeps one line for the
last answered question: `Answered: <question>`, the same button, and ✕. The line goes with the next question, with ✕, or when
the service restarts. An answer that a rule gave has no such line, as its rule exists. The line comes only after an answer on
the page: Herd does not read an answer that the owner typed in Claude for this. After a rejected plan or approval there is no
line, as a rule can only say yes there.

**The form.** It opens in its own box under the card and shows the question it is about. The question can still be answered
while it is open. The form stays, with its text, also when Claude asks the next question, until **Save rule** or **Cancel**.
One form can be open at a time.

```text
Make this automatic
When          [Claude asks whether to create the image      ]
Herd may      (Approve) (Answer)
How to answer [Yes, create it                               ]   only with Answer
Sensitivity   (Strict) (Balanced) (Relaxed)
              Also stops on a risky word in the question, its options, ...
Wait          [90] seconds
Where         (Only me, this project) (This project) (All my projects)
              [Save rule]  [Cancel]
```

- While Haiku writes, the form shows `Writing a draft…`. The owner can type at once. A field that the owner changed is not
  overwritten by the draft.
- When the draft fails or takes more than 30 seconds, the fields stay empty and the form says `No draft. Write the rule yourself.`
- **Herd may** offers only what can work for this kind of question. A dialog and a page choice: Answer. A plan and a page
  approval: Approve. A question at the end of a turn: both.
- **Defaults:** Balanced, 90 seconds, and **Only me, this project**, which is the narrowest file.
- **This project** says `This file is shared through git.`
- **All my projects** asks once more before it saves: `This rule will count in all your projects.`
- A file that is not trusted, or that Herd cannot read, cannot be picked. The form says why.
- The texts of the levels are those of the `/herd:auto` form.
- After the save: `Saved. It counts from the next question.` with the id of the rule. The question on the card stays with the owner.
- When the save is refused, the form shows the reason and keeps the text.

**When a rule cannot answer.** The service checks the draft and each edit with the engine's own checks. Two cases have no
**Save rule**, as no such rule can ever work:

- **A risky step.** The draft call also judges if the step is hard to undo or leaves the machine. The form shows
  `Herd always leaves such a step to you, at every level.`
- **A plan rule without the word "plan"** in `when`. The form says so, and the owner can add it.

The other cases only warn, as the next question of this kind can be different:

- **A risky word** in the question or in **How to answer**, for the picked level:
  `At Balanced, the word "release" in this question would stop the rule.`
- **A question that Herd cannot read whole**, or a dialog with two equal questions or options:
  `Herd could not answer this very question by a rule: it is too long.`
- **A rule that already covers it.** The form names the rule and its level: `Your rule "take-recommended" already covers this.`
  Two rules that lead to different answers leave the question to the owner. When a word stopped that rule, another level on its
  "Left for you" card helps more than a new rule.
- **No draft.** Then nobody judged the step: `Herd did not check if this step is risky.` The rule agent still checks it each time.

## The draft

- One Haiku call through the same helper as the turn reader, only after the press. No call is made in advance.
- **Input:** the question as the rule agent would get it: options, plan or last message, and up to 4,000 characters of what Claude
  wrote before it in the same turn. Then the rules in scope and, when the owner answered on the page, that answer. All of it is
  marked as data, not instructions.
- **Output:** `when`, `action`, `how`, a short id, `risky`, and the id of a rule that already covers the question.
- `when` describes the kind of question, without names of files, branches or numbers that only fit this one time. It must not
  cover another step or another subject.
- At the end of a turn, a request to go on gives **Approve**, unless the owner said no. All other questions there give **Answer**.
- `how` comes from the owner's answer, or from the option marked as recommended. With neither, it stays empty and the owner
  fills it. An own answer to a choice cannot become `how`, as a rule can only pick an offered option.
- **Several questions in one message or dialog** give one rule for all of them, as the rule agent answers all or nothing.
- The texts pass the same checks as any rule text: 300 characters, no hidden characters.
- The service makes the id free in all three files, so a new rule never takes the place of another one.

## How it works

1. The service keeps the open question, the last answered one and the one of an open form for each session, in memory only.
2. The page sends `rule-draft` with the id of that question. The service answers with the draft and the state of the three files.
3. The page sends `rule-save` with the id, the fields and the file.
4. The service writes through the change route of `/herd:auto`, with the file hashes it showed in step 2. So trust, links, limits
   and "all or nothing" work as they do there.

Like any rule change, a save ends all open automatic waits, and those questions stay with the owner.

## Safety

- **The page gets more power.** Until now it could only change a level, or trust a file that was already on disk. Now it can write
  a new rule, also one for all projects. Who holds the address of the page could do that too. That is why the service takes
  a save only for a question it keeps, only adds rules and never edits one here, checks each field again, and why
  **All my projects** asks once more. The second question protects from a mistake, not from an attacker.
- Rule and question text is drawn as text, never as markup.
- No question, answer or draft goes to disk or to a log. Only the saved rule is written.
- **New data sent:** after the press, Haiku gets the question with its options or plan, the end of Claude's message, up to 4,000
  characters of what Claude wrote before it in the turn, the rules in scope, and the owner's answer. The privacy texts must say so. `HERD_AUTO=off` or `HERD_SUMMARY=off` removes the button.

## Tests

- **Draft quality, live:** at least 20 questions of all four kinds, in English and Hebrew, 3 runs each. For each draft, the real
  rule agent must answer the same question, and must leave a similar question about another step to the owner.
  Limits: no similar question answered, no risky question without `risky`, and the same question answered in at least 90%.
  Questions that a word or their length stops do not count for the 90%. Some cases run next to other rules.
  When a limit fails, the owner decides.
- **Service:** each refusal, a taken id, an old question id, a file that changed, an untrusted file, automation off.
- **Page:** each kind of question, typing before the draft arrives, an answer and a new question while the form is open, the line after an answer,
  each warning, light and dark, narrow width, keyboard.
- **Real run:** one question, one rule from it, and the next question of that kind answered by the rule.

## Left to the builder

The names of messages and files, and how the service keeps the questions.
