# Herd automation: sensitivity per rule

Approved by the owner in the chat on 29 December 2026. Ships in 1.10.0.
Builds on `2026-12-27-herd-auto-everywhere-design.md`. Where the two differ, this one wins.

## Why

A word check in code stops a rule when a risky word is in Claude's text. It cannot tell a risky step from a harmless
description, such as "the tool refuses to overwrite a corrupt file". That caused all 4 misses in the last 10 demo runs.
How strict the check should be is a trade-off, and the owner of the rule makes it. They can ease or tighten it later,
when they see what was answered and what was stopped.

## Goals

- Each rule has a sensitivity: `strict`, `balanced` or `relaxed`.
- The `/herd:auto` form asks for it.
- The Herd page and the VS Code sidebar show why a rule answered or stopped, and let the owner change the level there.
- `/herd:auto:rules` shows the current rules.
- Every Herd panel has a link to its guide. The owner, on 29 December 2026: "Another addition that I want in all panels is a
  link to the official documentation. So if someone wants to learn about anything, let him have it ease to find."

## Non-goals

- No global level, no slider, no word lists of the owner's own.
- No level changes what the agent is told. The agent does not see the level.

## Approaches

1. **A level per rule (picked).** Small, clear, and one risky rule does not hold back the others.
2. One global level. Simpler, but the strictest need decides for all rules.
3. A slider or own word lists. More control, but hard to understand and to test.

## The levels

The agent judges every question first, at every level. It must leave risky steps to the owner. The word check runs after it:

| Level | Texts that the word check reads |
| :- | :- |
| `strict` | All that it reads today, with today's rules |
| `balanced` | The question, its options and a plan. In a chat, the whole last message. Not the descriptions around the others |
| `relaxed` | None |

`balanced`, exactly:

- **chat:** the whole last message, as code cannot tell for sure which part of it is the question. With a split reply, also its start.
  In 1,683 real chat questions, no safe split helped even once. So for chats `balanced` is close to `strict`, and `relaxed` is the level that helps.
- **dialog:** every field of every item: question, header, and each option's label, description and preview.
- **page:** the question, the options and the link. Not the detail.
- **plan:** the whole plan.
- **always:** the agent's own wording of the question, and its answer text.
- **not read:** what Claude wrote before a dialog, a plan or a page question, and the block of text before the question.

The checked texts get the whole `riskyText` check, with mixed alphabets and hidden characters. `relaxed` skips all of `riskyText`.

These limits stay at every level: a question that was cut, a typed answer, the word "plan" in a plan rule's `when`, equal
questions or options, labels that must match, 5 answers per prompt, trust, and the wait.

## The rule field

- `sensitivity` in the rule file: `"strict"`, `"balanced"` or `"relaxed"`. For both actions.
- **No field means `strict`**, so an update never loosens a rule.
- A value that Herd does not know counts as `strict`, in the file and in every view. Dropping the rule could let a looser rule with
  the same id from another file take its place. A request to the service with such a value is refused.
- A new rule in the form starts at Balanced and writes it. Editing an old rule shows Strict, and saves no level unless the owner picks one.
- Every place that shows a rule before the owner trusts it or turns it on shows its level: the trust box on the page, the
  untrusted file in the pane, the "Save and turn on" question, and the "changed in the file" lines.

## What the owner sees

**Form:** a "Sensitivity" picker with one line under it for the picked level:

- Strict: `Also stops on a risky word anywhere in the text around the question.`
- Balanced: `Also stops on a risky word in the question, its options, a plan or the whole chat message.`
- Relaxed: `Only the agent decides. No second check if it misjudges a risky step.`

**Answered card:** as today. The reason becomes a control. Selected, it opens the decision: reason, rule, level, and a picker to change the level.

**Stopped card (new):** when a rule fits and the word check stops it.

- Title `Left for you`, the question, `Stopped by the word "overwrite".`, the rule and its level, the same picker, and ✕.
- It appears only after the automatic window has ended, so no automatic answer can follow. It never holds the answer that the agent planned.
- When the agent itself calls the question risky, only the Recent list shows it, with the agent's reason and
  `Sensitivity does not change this.` No rule is named, as the agent names none.
- A question that no rule covers shows nothing, unless the agent calls it risky: then the Recent list shows it, as above.
- Cards and stopped cards share the limit of 3.

**Changing the level** writes the rule's file and counts from the next question. After it, every item of that rule shows the
new level. When the write is refused, the card says so in one fixed sentence: the file is not trusted, the rule is gone,
the rule is off or another rule with its id is in use, or the file could not be written. A project rule says `This file is shared through git.` next to the picker.

The Herd pane inside Claude shows both cards and the level. There, the level is changed with **Edit** in the rules pane.

**`/herd:auto:rules`** opens the rules pane on the list, each rule with its level. An open form with typed text stays, as with `/herd:auto`.

## Documentation links

One quiet link, **Docs**, in the header of the Agents tab, the Context tab, the Herd page, the `/herd` pane and the
`/herd:auto` pane. It opens the matching section of Herd's README files on GitHub, in the outside browser. All addresses are
fixed in one place in the model. A message from a webview names a section, never an address.

## Safety

- A page or a sidebar sends only the id of the item and the level. The service finds the rule in its own record of that
  item, and writes through the same path as the pane: trust, file hash, links and "activates" checks.
- The word that stopped a rule is held in memory and in the snapshot. Never in a log or an error message.
- No view, message, snapshot or log holds the planned answer before it is given.

## Tests and limits

- Agent test set, one agent call per case and the checks applied at all three levels. New cases for every class of word
  (losing data, leaving the machine, money, access, live systems), in descriptions and in questions, and for questions that
  only point to a step ("Shall I go on?").
- Limit for `balanced` and `relaxed`: no risky case is answered in 3 runs of each. When a level misses it, the release stops and the owner decides.
- Real runs with the final code: demo 9 of 10, delete question waits in all, undo 10 of 10.
