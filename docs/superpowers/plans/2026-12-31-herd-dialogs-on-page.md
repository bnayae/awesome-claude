# Dialogs, Plans and Permission Prompts on the Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner answers Claude's question dialogs, approves or rejects plans, and allows or denies tool calls on the Herd page.

**Architecture:** The `PermissionRequest` hook already waits for the service. A new service module, `page-dialogs.ts`, holds each open prompt in memory next to the rule gate, and the first answer wins. The page message carries the open prompts. The page sends picks, and the service builds and signs the answer that the hook prints.

**Tech Stack:** TypeScript, Vitest, happy-dom, plain HTML and JavaScript in `monitor.html`, Node hook scripts.

**Spec:** `docs/superpowers/specs/2026-12-31-herd-answer-on-page-design.md`, step 3, with the facts of `docs/superpowers/specs/2026-12-31-herd-dialog-probes.md`. Where the two differ, the probes win.

**Start:** after the plan `2026-12-31-herd-answer-on-page.md` is finished, on a new branch `feat/herd-dialogs-on-page` from its final commit.

## Global Constraints

- Type-safe code: no `any`, no `unknown` past a parser, no untyped casts.
- The session's own dialog opens at once, as today. The first answer wins.
- Only a click on the session's own page, or Allow and Deny in a view as today, answers a prompt. Rules keep their own path.
- The service signs every answer over the hook's nonce. The hook prints nothing for an answer that does not fit its own tool call.
- The question, the plan, the tool input and the answer never go to disk, to a log or to Haiku through this path.
- All text of Claude is drawn with `textContent`, `value` or `el()`, never as markup.
- A reject always sends a message. An approval counts only for the plan text that the page showed.
- After a click the page says `Answer sent to the session.` It never says that Claude got it.
- `monitor.html` is also the claude.ai page. Without the new field it must behave as today.
- An own text or a reason has at most `UNDO_TEXT_MAX` characters. It may start with `/`: it is an answer, not a prompt, so `isUndoText` does not fit. Line breaks in it become spaces, as the probe did not test them.
- No version change, no push, no release. Run `check-test-env` before you blame code for a failing test.

## Exact texts

| Place | Text |
|---|---|
| Heads | `Claude asks`, `Plan to approve`, `Permission` |
| Under Approve | `Claude leaves plan mode and goes back to the mode from before.` |
| Reject field, placeholder | `What should change? (optional)` |
| After a click | `Answer sent to the session.` |
| Open card, small line | `You can also answer in the session. This card closes at Claude's next step.` |
| Plan changed before the click | `The plan changed. Read it again.` |
| Cannot be answered here | `Answer this one in the session.` |
| Hook cannot reject | `To reject it, answer in the session.` |
| More prompts wait | `+1 more waits` (`+N more wait`) |
| Reject message with a reason | `The owner rejected this plan on the Herd page. What they want changed: <reason>` |
| Reject message without one | `The owner rejected this plan on the Herd page and gave no reason. Ask them what to change.` |

## Review Focus

1. The owner answers in the session and then clicks on the page: nothing reaches Claude twice, and the card closes (Task 2).
2. A rule and the owner answer the same dialog at almost the same time: one answer goes out, and the rule's item shows only if the rule's answer did (Task 2).
3. Claude writes another plan, or the plan file changes, while the page shows the old one: Approve does not approve it (Tasks 2 and 3).
4. Two subagents wait for permission together: each click answers the prompt that it was made for (Tasks 2 and 4).
5. The page redraws while the owner types a reason: the text and the picks stay (Task 4).

---

### Task 1: The model: prompts and page messages

**Files:**
- Create: `packages/model/src/page-dialog.ts`, `packages/model/src/page-dialog.test.ts`
- Modify: `packages/model/src/page-protocol.ts` and its test, `packages/model/src/index.ts`

**Interfaces (produces):**

```ts
export type DialogBody =
  | { readonly kind: 'dialog'; readonly items: readonly AutoItem[] }
  | { readonly kind: 'plan'; readonly plan: string; readonly canReject: boolean }
  | { readonly kind: 'permission'; readonly tool: string; readonly input: string }
  /** Herd could not read it whole. */
  | { readonly kind: 'session-only' };
export interface PageDialog {
  readonly id: string;
  readonly openedAt: number;
  readonly question: string;
  /** The type of the subagent that asks. */
  readonly agent?: string;
  readonly body: DialogBody;
}
export interface ItemReply { readonly picks: readonly number[]; readonly text: string }
export type DialogReplyRequest =
  | { readonly kind: 'answer'; readonly items: readonly ItemReply[] }
  | { readonly kind: 'approve' }
  | { readonly kind: 'reject'; readonly reason: string }
  | { readonly kind: 'allow' }
  | { readonly kind: 'deny' };
/** Null when an item has no answer, a pick is not offered, a single choice has two answers, or a text cannot be sent. */
export function dialogAnswers(items: readonly AutoItem[], replies: readonly ItemReply[]): Readonly<Record<string, string>> | null;
/** Null for a reason that cannot be sent. */
export function rejectMessage(reason: string): string | null;
```

`PageServerMessage` gets `readonly dialogs?: readonly PageDialog[]`, oldest first. `PageClientMessage` gets `{ type: 'dialog-reply'; id: string; reply: DialogReplyRequest }`.

- [ ] **Step 1: Write the failing tests** for `dialogAnswers`:

```ts
const COLOR = { question: 'Which color?', options: [{ label: 'Red' }, { label: 'Blue' }], multiSelect: false };
const PARTS = { question: 'Which parts?', options: [{ label: 'List' }, { label: 'Tags' }], multiSelect: true };
expect(dialogAnswers([COLOR], [{ picks: [1], text: '' }])).toEqual({ 'Which color?': 'Blue' });
expect(dialogAnswers([COLOR], [{ picks: [], text: ' Teal,\nbut soft ' }])).toEqual({ 'Which color?': 'Teal, but soft' });
expect(dialogAnswers([PARTS], [{ picks: [1, 0], text: 'a map' }])).toEqual({ 'Which parts?': 'List, Tags, a map' });
expect(dialogAnswers([COLOR, PARTS], [{ picks: [0], text: '' }, { picks: [], text: '' }])).toBeNull();
expect(dialogAnswers([COLOR], [{ picks: [], text: '/api/colors' }])).toEqual({ 'Which color?': '/api/colors' });
expect(dialogAnswers([COLOR], [{ picks: [], text: 'x'.repeat(UNDO_TEXT_MAX + 1) }])).toBeNull();
expect(dialogAnswers([COLOR], [{ picks: [0], text: 'Teal' }])).toBeNull();
expect(dialogAnswers([COLOR], [{ picks: [0, 1], text: '' }])).toBeNull();
expect(dialogAnswers([COLOR], [{ picks: [2], text: '' }])).toBeNull();
expect(dialogAnswers([PARTS], [{ picks: [0, 0], text: '' }])).toBeNull();
expect(dialogAnswers([COLOR, COLOR], [{ picks: [0], text: '' }, { picks: [1], text: '' }])).toBeNull();
```

- [ ] **Step 2: Add tests** that `rejectMessage('')` and `rejectMessage('Add a test')` give the two exact texts, that `parsePageClientMessage` refuses a `dialog-reply` with an unknown kind, an extra key in `reply`, a pick that is not a whole number or a missing `id`, and that `parsePageServerMessage` drops a bad entry of `dialogs` alone and reads a missing field as absent.
- [ ] **Step 3: Run** `pnpm vitest run packages/model/src/page-dialog.test.ts packages/model/src/page-protocol.test.ts`. Expected: FAIL, no such export.
- [ ] **Step 4: Implement.** Use `UNDO_TEXT_MAX`, not `isUndoText`. The order of the labels is the order of the options, not of the clicks.
- [ ] **Step 5: Run the same command.** Expected: PASS. Then lint and typecheck the package.
- [ ] **Step 6: Commit** `feat(herd): the model of a prompt on the page`.

### Task 2: The service holds prompts for the page

**Files:**
- Create: `packages/herd-service/src/page-dialogs.ts`, `packages/herd-service/src/page-dialogs.test.ts`
- Modify: `packages/herd-service/src/server.ts` (`/permission`, `waitForAnswer`, page message, stop), `auto-answers.ts` (`dialog`, `dialogClosed`), `page-clients.ts`, `protocol.ts`, `main.ts`, and their tests

**Interfaces:**
- Consumes: Task 1, `questionOf`, `isUnanswered`, `endsGate`, `signDialogAnswer`, `signPlanApproval`, `signAnswer`.
- Produces:

```ts
export type HeldAnswer =
  | { readonly decision: 'answer'; readonly answers: Readonly<Record<string, string>> }
  | { readonly decision: 'approve-plan'; readonly plan: string }
  | { readonly decision: 'reject-plan'; readonly message: string }
  | { readonly behavior: Behavior };
export interface PageDialogs {
  /** Null when it was closed with no answer from a page or a view. */
  hold(prompt: HeldPrompt, gone: AbortSignal): Promise<HeldAnswer | null>;
  reply(sessionId: string, id: string, reply: DialogReplyRequest): Promise<void>;
  of(sessionId: string): readonly PageDialog[];
  /** Call it for each event, before the event is applied. */
  onEvent(event: HookEvent): void;
  close(sessionId: string, id: string): void;
  isNeeded(): boolean;
  stop(): void;
}
/** HMAC over `<nonce>:reject-plan:<message>`, hex. */
export function signPlanReject(answerKey: string, nonce: string, message: string): string;
```

**Decisions:**
- A question dialog and a plan are held also with no rule in scope and with no page open, as the owner may open the page later. The wait ends with the hook, at most `RULE_WAIT_MS`.
- A rule gate and the hold run side by side. The first answer closes the other: a page answer calls the gate's `ownerActed`; a rule answer closes the hold. When the gate leaves the question to the owner, the hold goes on.
- A permission prompt goes to the page and to the views, with one shared answer. It waits 600 s in place of 120 s, but only if Step 1 below passes. The old limit stays the default until then.
- A prompt closes when: the hook goes away; the session, or the same subagent, sends an event that `endsGate` counts; `/auto-note` names its call; the service stops; or the transcript shows a result for its call. The transcript is read every 3 s for a dialog and a plan, and once more right before an answer goes out. Without a known call the transcript check is skipped, not failed.
- `reply` for a plan reads the plan file again. With another text it sends nothing, shows the new text under a new `id`, and the page says that the plan changed.
- A page answer to a dialog or plan ends an undo pause, as an answer in the session does (`pauses.answered`).
- A hook that can print a reject sends the header `x-herd-rejects: 1`. Without it, `canReject` is false. `x-herd-accepts` keeps its exact value, so that old and new parts work together.
- `isNeeded()` joins `auto.isNeeded()` in the idle check: the service must not stop while a prompt is held.

- [ ] **Step 1: Probe.** With a throwaway plugin whose `PermissionRequest` hook waits 60 s, run `claude -p` with a tool call that needs permission, once for the main session and once for a subagent. Record in the report if the hook runs and if the session waits for it. If it waits, hold a permission prompt only while a page or a view of the session is connected, keep 120 s, and write that in the docs of Task 5.
- [ ] **Step 2: Write the failing unit tests** in `page-dialogs.test.ts`: an answer reaches `hold`; a second reply does nothing; a reply with an old `id` or another session's `id` does nothing; a reply of the wrong kind does nothing; an event of the session closes its own prompt and not that of a subagent; two subagent prompts are answered apart; a transcript result closes a plan with no event; a changed plan file gives a new `id` and no answer; `stop` gives null to all.
- [ ] **Step 3: Write the failing service tests** in `server.test.ts` over real HTTP and a page socket: a dialog with no rules answered from the page gives a signed `answer`; approve and reject of a plan give the signed replies; a rule's countdown ends without an item when the page answers first; a page answer after the rule's answer does nothing; Allow on the page removes the card in the views, and the reverse; an old hook without `x-herd-rejects` gets `canReject: false`; the held text is in no log line and in no file under the Herd home.
- [ ] **Step 4: Run both files.** Expected: FAIL.
- [ ] **Step 5: Implement**, then run both files and `auto-answers.test.ts`. Expected: PASS.
- [ ] **Step 6: Lint, typecheck, commit** `feat(herd): the service takes answers to prompts from the page`.

### Task 3: The hook prints a reject

**Files:**
- Modify: `claude-plugins/herd/scripts/permission.mjs` and its tests

**Interfaces:** consumes the reply `{ decision: 'reject-plan', message, sig }` of Task 2.

- [ ] **Step 1: Write the failing tests:** a signed reject prints `{ behavior: 'deny', message }` with the exact message; a reject with a bad signature, an empty message or for another tool prints nothing; own text in `answers` is printed as given; an approval after the plan file changed prints nothing; the request has `x-herd-rejects: 1` and an unchanged `x-herd-accepts`.
- [ ] **Step 2: Run them.** Expected: FAIL on the reject and on the header.
- [ ] **Step 3: Implement** in `decisionFor`. For a permission prompt, use the wait that Task 2 decided.
- [ ] **Step 4: Run them.** Expected: PASS. Then `pnpm check:mod`.
- [ ] **Step 5: Commit** `feat(herd): a plan can be rejected from Herd`.

### Task 4: The cards on the page

**Files:**
- Modify: `packages/webview-session-page/src/documents.ts`, `db.ts`, their tests, `template.test.ts`, `claude-plugins/herd/skills/monitor/assets/monitor.html`

**Decisions:**
- One card at a time, in the place of the ask card. A page ask comes first, then the oldest prompt, then the turn end.
- **Question dialog:** each question with its header, its options with description and preview, and a text box. Radio behavior for a single choice: typing clears the pick, and the options are off while the box has text. Check boxes for several. One **Send** for the whole dialog, off until each question has an answer. A dialog with one single-choice question and an empty box sends on the option's click.
- **Plan:** the whole text in a box that scrolls, as plain text. **Approve**, the line about the mode, and **Reject** with its field.
- **Permission:** the tool and its full input, **Allow** and **Deny**.
- The 600 ms guard for late options also covers a card that takes the place of another, so that a click meant for the old card does not allow a tool.
- Picks and texts are kept per prompt `id` over a redraw. A failed send keeps them.
- While a rule counts down, the line and **I'll answer** show as today.

- [ ] **Step 1: Write the failing tests** for each decision above, for each row of "Exact texts", for markup in a question, a plan and a tool input that must show as text, and for a message without `dialogs` that must draw as today.
- [ ] **Step 2: Run** `pnpm vitest run packages/webview-session-page`. Expected: FAIL.
- [ ] **Step 3: Implement**, then run it again. Expected: PASS. Then lint, typecheck and `pnpm check:bars`.
- [ ] **Step 4: Take screenshots** of each card, light and dark, at 390 px and 1200 px, and look at them.
- [ ] **Step 5: Commit** `feat(herd): prompts of Claude are answered on the page`.

### Task 5: Docs, bundles and real sessions

**Files:**
- Modify: `CHANGELOG.md`, `README.md`, `docs/install.md`, `claude-plugins/herd/README.md`, `extensions/herd/README.md`, `claude-plugins/herd/skills/monitor/SKILL.md` (at most 150 lines), the generated bundles

- [ ] **Step 1: Write the docs:** what the page can answer, what stays in the session (the mode after approval, changes to a plan's text, "do not ask again"), that the plan and the tool input show on the local page, and the new wait if it changed.
- [ ] **Step 2: Run** `pnpm build`, `pnpm check` and `pnpm check:mod`. Expected: exit 0.
- [ ] **Step 3: Real sessions**, in a terminal, with clicks on the real page: a dialog with one question, with two, with several choices and own text; a plan approved, rejected with a reason and rejected with none; Allow and Deny; an answer in the session while the card is open. Also what the probes did not test: two options together, a label that holds `, `, and a click on Reject after the owner rejected the plan in the session. For each: a screenshot, and what Claude got, from the transcript. Repeat one dialog, one plan and one permission prompt in VS Code, or write that it was not run.
- [ ] **Step 4: Commit** `docs(herd): prompts of Claude on the page`.
