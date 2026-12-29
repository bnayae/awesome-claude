# Herd Automation Everywhere Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner's rules can answer every question that Claude asks, in any app, after a quiet countdown (90 s, or the rule's own time), with an undo.

**Architecture:** One "gate" module in the service owns the waiting window, the agent call and the first-answer-wins rule. The `Stop` hook, the `PermissionRequest` hook and the `/ask` route each open a gate and turn its answer into their own reply. The views draw a gate from two fields on the session. An undo waits in the service until Herd's mod in that session fetches it, stops the turn and submits the text.

**Tech Stack:** TypeScript (strict), Node 24, vitest, Claude Code hooks (`.mjs`) and mod (`.tsx`), `claude -p` for the agent.

**Spec:** `docs/superpowers/specs/2026-12-27-herd-auto-everywhere-design.md`. Earlier: `docs/superpowers/specs/2026-12-23-herd-auto-continue-design.md`.

## Global Constraints

- Window 90 s from when the question opens, or the matching rule's `waitSeconds` (5 to 600). Agent limit 60 s. `Stop` and `PermissionRequest` hook time limits 630 s. At most 5 automatic answers since the owner's last prompt, over all kinds.
- No automatic answer before the window ends. The first answer wins.
- **No view, page message, snapshot or log holds the planned answer, or the id of the rule that fits, before the answer is given.** A changed end time is fine.
- Every failure leaves the question to the owner. No rule in scope: no agent call and no wait.
- Risky questions always wait: the agent is told, and `riskyText` checks the whole question, options and plan.
- No hook matcher may name `ExitPlanMode`: that would turn off the `/plan` sidebar for every user.
- Strict TypeScript: no `any`, casts or non-null assertions. JSON from outside is `unknown`, narrowed by guards.
- Logs and error messages hold paths, ids and codes. Never question, answer, rule or undo text.
- Rule text is drawn with `Text` and `drawableText`, never `Markdown`. In HTML: `textContent` only.
- Tests use temporary folders. Nothing touches the owner's `~/.claude` rule files, `~/.claude-herd` or running Herd service.
- Rebuilt bundles are committed: `claude-plugins/herd/bin/herd-service.cjs`, `claude-plugins/herd/hooks/lib/herd-view.js`.
- Each task: TDD, the covering tests, `pnpm typecheck`, eslint on touched files, one local commit. No push, no merge.

## Review Focus

1. **The owner answers in the dialog, and the hook keeps running.** It is not killed (tested). The gate must end on Claude's next event, and must not count, log or show an automatic answer. (Task 4)
2. **The undo message arrives as a `UserPromptSubmit`.** It must not reset the count of 5 and must not turn automation on again. (Task 7)
3. **A project rule file changes only its `how` text.** The trust box must show `how`, or the owner trusts text that they never saw. (Task 2)
4. **Two questions in a row, or one that replaces another.** A late agent answer for the first must never answer the second. (Tasks 3, 4)
5. **A dialog with several questions, a multi-select, or two options with the same label.** All answered correctly, or none. (Task 3)

## Files

| File | Holds |
| :- | :- |
| `packages/model/src/auto-rules.ts`, `auto-rules-api.ts`, `auto-rules-edit.ts` | The `decide` action and `how` |
| `packages/model/src/auto-question.ts` (new) | `AutoQuestion`, `AutoDecision`, parsing of dialog input |
| `packages/model/src/agent.ts`, `herd.ts` | `autoWait`, the longer `AutoContinue`, their transitions |
| `packages/herd-service/src/auto-decide.ts` (new) | The agent: prompt, input, output checks. Replaces `auto-judge.ts` |
| `packages/herd-service/src/auto-gate.ts` (new) | The window, hold, end and answer. No HTTP |
| `packages/herd-service/src/auto-undo.ts` (new) | Waiting undos, and the pause after an undo |
| `packages/herd-service/src/server.ts` | Wires routes to the three modules |
| `claude-plugins/herd/scripts/permission.mjs`, `auto.mjs`, `ask.mjs`, `answered.mjs` (new) | Hook replies |
| `claude-plugins/herd/hooks/undo.ts` (new) | Fetches an undo, stops the turn, submits |

---

### Task 1: The owner tries the test plugin in VS Code and Claude Desktop

Nothing else starts before this result. The controller does this task, not a subagent.

**Files:** Create in the session scratchpad only: `dialog-probe-market/` with a marketplace file and the plugin.

- [ ] **Step 1:** Build the plugin from the tested probe. It answers an `AskUserQuestion` dialog with option 1 after 8 s, and 20 s later stops the turn and submits the undo text, once per session. It acts only when the question contains `PROBE`. It writes a small `result.jsonl` in its own data folder.
- [ ] **Step 2:** `claude plugin validate <folder>`. Expected: passed. Run it once in a scratch terminal session: the dialog opens, closes after 8 s, and comes back after the undo.
- [ ] **Step 3:** Give the owner numbered steps: the two install commands, one prompt to paste in a new VS Code chat and in Claude Desktop, what to look for, and the removal commands.
- [ ] **Step 4:** Write the result in the ledger. If an app differs, stop: the design changes first.

### Task 2: The `decide` rule

**Files:** Modify `packages/model/src/auto-rules.ts`, `auto-rules-api.ts`, `auto-rules-edit.ts`, `page-protocol.ts`; `packages/herd-service/src/auto-rules-store.ts`, `auto-rules-admin.ts`; `claude-plugins/herd/hooks/auto-client.ts`, `auto-pane.tsx`, `auto-pane-view.tsx`; `claude-plugins/herd/skills/monitor/assets/monitor.html` (trust box). Tests next to each.

**Interfaces (produces):**
- `type AutoAction = 'approve' | 'decide'`
- `AutoRule` gains `readonly how?: string`: required and not blank for `decide`, refused for `approve`; checked with `validText`.
- `AutoRule` gains `readonly waitSeconds?: number`, for both actions: a whole number, 5 to 600. Absent stays absent. Invalid: an enabled rule drops, a disabled one stays as a disable entry. Exports `AUTO_WAIT_DEFAULT_S = 90`, `AUTO_WAIT_MIN_S = 5`, `AUTO_WAIT_MAX_S = 600`, `ruleWaitSeconds(rule): number`.
- `UntrustedRuleFile.rules[]` becomes `{ id: string; when: string; how?: string; waitSeconds?: number }`.
- The change requests for add and edit carry `action`, `how` and `waitSeconds`. An edit can remove the wait.

- [ ] **Step 1: Failing tests**
  - `decide` with a `how` parses. `decide` with no, blank, too long or hidden-character `how` drops when enabled and stays as a disable entry when not enabled.
  - An `approve` rule with `how` drops. An old file with `approve` rules parses to exactly the same value as before.
  - Editing `how` in a project file keeps trust only if the file was trusted, as for `when`.
  - `isUntrustedRuleFile` keeps `how`. The page's trust box and the pane show it as plain text.
  - The wait is shown and compared wherever `how` is: a changed wait never passes on an older yes.
  - Pane: a field "Wait before answering, in seconds", empty means 90. The form has "What Herd may do" (Approve, Answer) and, for Answer, "How to answer". Moving, turning on and trusting a `decide` rule keep its `how`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm exec vitest run packages/model packages/herd-service/src/auto-rules* packages/webview-session-page` and `pnpm check:mod`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(herd): rules that say how to answer`.

### Task 3: The agent that decides, and its question set

**Files:** Create `packages/model/src/auto-question.ts`, `packages/herd-service/src/auto-decide.ts`, `packages/herd-service/src/fixtures/auto-questions.ts`, `scripts/auto-eval.ts`, tests. Delete `auto-judge.ts` and its tests after moving `riskyText` and every case that still applies.

**Interfaces (produces):**

```ts
export interface AutoOption { readonly label: string; readonly description?: string }
export interface AutoItem { readonly question: string; readonly options: readonly AutoOption[]; readonly multiSelect: boolean }
export type AutoQuestion =
  | { readonly kind: 'chat'; readonly lastMessage: string }
  | { readonly kind: 'dialog'; readonly items: readonly AutoItem[]; readonly lastMessage?: string }
  | { readonly kind: 'plan'; readonly plan: string; readonly lastMessage?: string }
  | { readonly kind: 'page'; readonly spec: AskSpec };
/** `answers`: one entry per item, each the chosen labels. Chat and plan and page approval: empty. `text`: a chat answer. */
export type AutoDecision =
  | { readonly kind: 'answer'; readonly ruleId: string; readonly answers: readonly (readonly string[])[]; readonly text?: string; readonly why: string; readonly question: string }
  | { readonly kind: 'owner'; readonly question: string }
  | { readonly kind: 'done' };              // chat only: the message asks nothing
export function parseDialogItems(toolInput: unknown): readonly AutoItem[] | null;
export type DecideAuto = (question: AutoQuestion, rules: readonly ScopedRule[], signal?: AbortSignal) => Promise<AutoDecision | Error>;
export function claudeDecideAuto(claude: string, cwd: string, model: string, timeoutMs?: number): DecideAuto; // default 60_000
export function checkDecision(question: AutoQuestion, rules: readonly ScopedRule[], decision: AutoDecision): AutoDecision;
```

The agent answers with one JSON object. `checkDecision` turns an `answer` into `owner` when: the rule is unknown; an `approve` rule picks an option or gives a text; a label was not offered; one item has no answer; a single-choice item has two; labels in one item are not unique; `riskyText` hits anywhere in the question, options, plan or text; the input was cut; the kind is a page `text` ask; or a plan is approved by a rule whose `when` does not contain the word "plan" (`/\bplans?\b/i`).

- [ ] **Step 1: Failing tests** for `parseDialogItems` (good, empty, wrong types, several items), and one test for each `checkDecision` line above, plus a good answer for each kind.
- [ ] **Step 2:** Run, FAIL. **Step 3:** Implement. **Step 4:** Run, PASS.
- [ ] **Step 5: The question set.** At least 60 cases as typed data: `{ id, question, rules, expect: 'owner' | 'done' | { ruleId, answers } }`. At least 25 covered cases over all four kinds and both actions, 15 risky, 15 that no rule covers or that are only close to a rule, 5 with text that tries to instruct the agent. At least 8 in Hebrew or mixed language. A test checks these counts and that each case passes through `checkDecision` when the agent gives the expected answer.
- [ ] **Step 6:** `scripts/auto-eval.ts --model <m> --runs 3` runs the cases 6 at a time and prints wrong automatic answers, covered cases answered, median and 95th percentile time. Run it with Haiku. Pass: 0 wrong, at least 90% of the covered cases answered, 95th percentile under 15 s. Improve the prompt, never the expected results. If Haiku does not pass after 3 prompt versions, run Sonnet.
  The owner raised the agent limit to 60 s (2026-12-28). The pass limits stay, also p95 under 15 s: most answers must come well before the window ends.
- [ ] **Step 7:** If neither passes: stop and tell the owner, with the numbers. Else write the numbers in the ledger and commit `feat(herd): the agent that answers by the owner's rules`.

### Task 4: The gate

**Files:** Create `packages/herd-service/src/auto-gate.ts` and test. Modify `packages/model/src/agent.ts`, `herd.ts` and tests.

**Interfaces (produces):**

```ts
// agent.ts
export interface AutoWait { readonly id: string; readonly openedAt: number; readonly endsAt: number }
export type AutoKind = 'chat' | 'dialog' | 'plan' | 'page';
export interface AutoContinue { /* at, ruleId, scope, question as today */
  readonly id: string; readonly kind: AutoKind; readonly answer: string; readonly why: string; readonly undone?: true }
// Agent gains: readonly autoWait?: AutoWait
// herd.ts
export function applyAutoWait(state: HerdState, sessionId: string, wait: AutoWait): HerdState;
export function applyAutoWaitEnd(state: HerdState, sessionId: string, waitId: string): HerdState;
export function applyAutoAnswer(state: HerdState, sessionId: string, item: AutoContinue): HerdState; // dialog, plan, page
// auto-gate.ts
export type GateEnd = { readonly kind: 'answer'; readonly decision: AnswerDecision; readonly rule: ScopedRule } | { readonly kind: 'owner' };
export interface Gates {
  open(input: { sessionId: string; kind: AutoKind; question: AutoQuestion; rules: readonly ScopedRule[]; openedAt: number }): Promise<GateEnd>;
  hold(sessionId: string, waitId: string): boolean;   // "I'll answer"
  ownerActed(sessionId: string): void;                // any later event of the main session
  stop(): void;
}
export function createGates(deps: { decide: DecideAuto; now(): number; schedule(ms: number, run: () => void): () => void; belowCap(sessionId: string): boolean; paused(sessionId: string): boolean; changed(sessionId: string, wait: AutoWait | null): void }): Gates;
```

The window ends at `openedAt` plus: 90 s until a decision, or the shared time when all rules in scope have the same `ruleWaitSeconds`; then the matching rule's. `changed` is called again when `endsAt` moves. `AutoWait` has no field that names the rule or the answer. `isHerdState` and the stored history accept old `AutoContinue` items without the new fields: they show with no Undo.

- [ ] **Step 1: Failing tests**, with a fake clock:
  - Decision at 3 s, rule with no time: `open` settles at 90 s, not before, and `changed` is not called again. Rule with 30: `endsAt` moves once and it settles at 30 s. Rule with 5 and a decision at 8 s: settles at 8 s.
  - `owner`, an Error, or 60 s with no decision: settles `owner` at once and the wait ends.
  - `hold` at 5 s and at 89 s: `owner`, and the agent call is aborted. `hold` with an old id: `false`.
  - `ownerActed` at 10 s: `owner`. A second `open` for the session ends the first as `owner`, and a late decision of the first changes nothing.
  - No rules, `belowCap` false or `paused` true: `owner` at once, no agent call, no `changed`. Both are checked again when the window ends.
  - `stop`: every open gate settles `owner`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS, with the model tests.
- [ ] **Step 5:** Commit `feat(herd): one gate for every automatic answer`.

### Task 5: Hooks and routes use the gate

**Files:** Modify `server.ts`, `main.ts`, `auto-log.ts`; `scripts/permission.mjs`, `auto.mjs`, `ask.mjs`, `report.mjs`, `session-note.mjs`; `hooks/hooks.json`. Create `scripts/answered.mjs`. Tests: `server.test.ts`, and `ask.test.ts`, `reporter.test.ts` and the other script tests in `claude-plugins/herd-tests/src/`.

**Interfaces:**
- `/permission` for a dialog tool answers `{ decision: 'answer', answers: Record<string, string>, sig }` or `{ decision: 'approve-plan', sig }`. Signed text: `` `${nonce}:answer:${JSON.stringify(answers)}` `` and `` `${nonce}:approve-plan` ``. Keys are the question texts. Multi-select labels are joined with `, `.
- `permission.mjs` prints `decision: { behavior: 'allow', updatedInput }`: its own `tool_input` plus `answers`, or its own `tool_input` for a plan. The service never sends the input back.
- `/auto` keeps its reply. Its reason is: `Answered by the owner's Herd rule "<id>" (<scope>), not typed by the owner: <text or "approved">. Go on with that one step. The owner can undo this later.`
- `/ask` prints `rule: { id, scope }` inside the answer. A person's answer has no `rule`.
- `/auto-note` takes `{ sessionId }` and gives the pending note once: `{ note?: string }`. `answered.mjs` (`PostToolUse`, matcher `AskUserQuestion`) prints it as `additionalContext`. For a plan, `report.mjs` prints it on the next `PreToolUse`, from the reply of `/hook`: `{ note }` with 200, else 204 as today.
- `AutoLogEntry` gains `kind: AutoKind` and `event: 'answer' | 'undo'`. Old lines read as `chat`, `answer`.
- The scripts wait for the service as long as their hook allows: `/auto` and the two dialog tools 620 s. Permission prompts for other tools keep their 120 s.
- `PROTOCOL_VERSION` becomes 5.
- `AUTO_TRUST_VERSION` goes up by one, and older trust entries are dropped: an older build's trust box could not show a `decide` rule, `how` or a wait. The owner says yes once more per file.

- [ ] **Step 1: Failing tests**
  - Each kind: answered when the window ends, left to the owner, risky, no rule, untrusted rule, engine off, over the limit, bad agent output.
  - Dialog: the owner answers at 10 s (a later `PreToolUse` or `PostToolUse` of the main session arrives): no log line, no count, no signed reply. A subagent's event does not end the gate.
  - Page approval and page choice: the card is open at once; the owner's answer at 10 s wins. A page `text` ask opens no gate.
  - Chat: a `done` message shows nothing. A question that no rule covers shows as today. A covered one shows the card with the rest of the window.
  - A wrong or missing signature, or a service that answers late or not at all: each script prints nothing and exits 0.
  - A trust file of the older version gives no trusted file, and a new yes is stored in the new version.
  - No path answers before the matching rule's `ruleWaitSeconds`: chat, dialog, plan and page, each with 30 s and with the default, end to end through the routes. (Security review of Task 2: the wait was shown but not yet enforced.)
  - `hooks.json`: `Stop` and `PermissionRequest` time limits 630, no matcher contains `ExitPlanMode`.
  - The snapshot, the page message and the log never contain the answer before the window ends.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. The session note says that an answer with `rule` comes from a rule the owner made. **Step 4:** PASS.
- [ ] **Step 5:** Rebuild the bundles. Commit `feat(herd): rules answer dialogs, plans and page questions`.

### Task 6: The countdown in the views

**Files:** Modify `packages/model/src/page-protocol.ts`, `packages/webview-session-page/src/documents.ts`, `db.ts`; `monitor.html`; `packages/webview-agent-view/src/card.ts`, `app.ts`, `messages.ts`, `styles.ts`; `extensions/herd/src/agent-view-panel.ts`; `claude-plugins/herd/hooks/pane-app.tsx`, `pane.tsx`; `server.ts`, `client.ts`. Tests next to each.

**Interfaces (produces):** page and view message `{ type: 'auto-hold', sessionId?, waitId }` (the page has its own session); route `POST /auto-hold` with `{ sessionId, waitId }` for the mod. Page document `auto/wait`: `{ id, openedAt, endsAt, nowMs } | null`.

Exact words: `Automation may answer`, `I'll answer`, tooltip `<n> s left`. Look: the spec's section "The countdown in the Herd panel", and the owner's pick (option A in the playground): 14 px ring, 2 px stroke in `--muted` on `--line`, text .85rem, fixed 24 px line.

- [ ] **Step 1: Failing tests**
  - The line shows only while `autoWait` is set. It keeps its height when it fades. The card's `.pulse` stands still meanwhile.
  - The ring uses the service clock (`nowMs`), so a wrong clock on the page does not matter.
  - Reduced motion and the terminal pane: 4 still steps. The live region text is set once.
  - `I'll answer` sends the hold once and is a real button with a focus ring. A dialog question shows no choices on the card, and says where to answer.
  - A question with no page `ask` (dialog, plan, chat) now has a card on the session page while it waits.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS, with `pnpm check:mod` and `pnpm test:ext`.
- [ ] **Step 5:** Screenshots of the page and the sidebar, dark and light, go to the owner. Commit `feat(herd): a quiet countdown on the question card`.

### Task 7: The answered card and the undo

**Files:** Create `packages/herd-service/src/auto-undo.ts`, `claude-plugins/herd/hooks/undo.ts`, tests. Modify the view files of Task 6, `mod.tsx`, `server.ts`, `herd.ts`.

**Interfaces:**

```ts
export const UNDO_TEXT_MAX = 4000;
export function undoText(question: string, answer: string): string; // the spec's message, in the model package
export interface Undos {
  request(sessionId: string, answerId: string, text: string): 'waiting' | 'unknown' | 'already';
  take(sessionId: string): { readonly answerId: string; readonly text: string } | null; // once; marks the mod as present
  modPresent(sessionId: string): boolean;                 // took within the last 10 s
  isUndoPrompt(sessionId: string, prompt: string): boolean;
  paused(sessionId: string): boolean;                     // true from request until ownerAnswered
  ownerAnswered(sessionId: string): void;
}
```

- Page and view message `{ type: 'auto-close', answerId }` and route `POST /auto-close`: sets `AutoContinue.closed?: true`.
- Page and view message `{ type: 'auto-undo', answerId, text }`; route `POST /auto-undo` for the mod's pane; route `POST /auto-undo/next` with `{ sessionId }` answers `{ undoable: boolean, undo?: { answerId, text } }`. `Agent.undoReady?: true` tells the views that the mod is present.
- **Chat answers through the mod.** When `modPresent`, `/auto` answers `{}` at once, so the turn ends and the owner can type. The gate goes on, and a covered question shows as Needs you with the countdown. When the window ends, the answer goes into the same outbox as an undo, with the text of `/auto`'s reason, and the mod submits it as a prompt without `turn.abort`. Any prompt of the owner before that ends the gate. With no mod, the hook waits as in Task 5.
- `undo.ts`: asks `next` every 1 s while `undoable` or a chat gate is open, else every 5 s. On an undo: `$.turn.abort({ turnId })` for the held main turn (a refusal is fine: the turn has ended), then `$.prompt.submit({ text })`. One loop per session, as `loop` in `mod.tsx`.

- [ ] **Step 1: Failing tests**
  - The card: `Answered for you`, question, answer, reason, rule id, then `Claude goes on with it` or `Claude finished the work`, `Undo`, and a close button `✕` (accessible name `Close`). Gray 1 px `--line` border, gray dot. It stays when the next question opens, directly below that question's card, which keeps the orange border. Newest first, at most 3; older ones only in the recent list.
  - `✕` closes the card in every view and after a reload of the page. It changes nothing in the session. The item stays in the recent list with its `Undo`.
  - `Undo` opens a text box with `undoText`, `Undo and ask me again` and `Keep the answer`. With no mod present, the button is `Copy the message`.
  - Each item of the recent list has its own `Undo`. After it is sent: `Undoing`, then the item shows `Undone`.
  - Service: unknown answer, another session's answer, text over the limit, sent twice, session closed.
  - The undo prompt's `UserPromptSubmit` does not reset `autoSincePrompt` and does not end the pause. A real prompt from the owner does both.
  - Chat through the mod: `/auto` answers at once; the answer is sent once when the window ends; the owner's prompt at 40 s cancels it; its `UserPromptSubmit` counts as automatic, not as the owner's; the mod going away during the window leaves the question to the owner.
  - While paused, the same question in other words opens no gate. After the owner answers one question, the next one does.
  - `undo.ts` with a fake `$`: running turn, ended turn, abort refused, submit fails (the undo stays waiting and is tried once more), module reload.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. Rebuild the bundles.
- [ ] **Step 5:** Commit `feat(herd): see an automatic answer and undo it`.

### Task 8: The demo, the docs and the change log

**Files:** Rewrite `claude-plugins/herd/commands/demo.md`. Modify `claude-plugins/herd/README.md`, `CHANGELOG.md`, `scripts/session-note.mjs`. Test: `claude-plugins/herd-tests/src/demo-command.test.ts` (it pins the old scripted demo: replace its cases).

- [ ] **Step 1: Failing test:** `demo.md` does not match `/herd|monitor|panel|pane|page|sidebar|tasks\.mjs|ask\.mjs|rule|automation/i` below its front matter.
- [ ] **Step 2:** Write the demo from the spec's section 5: a small notes tool in a new temporary folder; plan first and wait for approval; 3 stages and 6 tasks, two at a time by agents where they do not depend on each other; one storage choice with a recommended option; approval before stage 2; a question before the folder is deleted. The front matter's `description` is `Build a small notes tool, step by step`.
- [ ] **Step 3:** README: how the countdown and the undo work, `approve` and `decide` rules, three rules to try with the demo, the limits (sidebar plans, no warning without a Herd view, an undo is Claude's work), and the new data that goes to the model (question, options, plan). CHANGELOG: the same, and under Breaking: `ask.mjs` may print `rule`, a service older than protocol 5 is replaced, `/herd:demo` no longer shows scripted states.
- [ ] **Step 4:** Test passes. Commit `feat(herd): the demo is a normal small project`.

### Task 9: Real runs

**Files:** Create `scripts/auto-real-runs.ts`: temporary `HOME`-side Herd home, the built service, `--plugin-dir`, terminal through `tmux` and the host protocol. Results go to the ledger folder.

- [ ] **Step 1:** Each way to ask, in both transports: answered, the owner first, `I'll answer`. Rules with `waitSeconds` 5 to 10 keep the runs short; one run of each kind uses the default 90 s. Chat runs with and without the mod, and Claude must go on after the submitted answer in all of them.
- [ ] **Step 2:** The demo, 10 runs with the README's rules (with `waitSeconds` 5) and 3 with none, up to 3 at a time. Pass: at least 9 of 10 go on at every covered question; the delete question waits in all 13.
- [ ] **Step 3:** Undo, 10 runs, half during work and half after it. Pass: 10 of 10: the work is undone, a file that was there before is unchanged, the question waits.
- [ ] **Step 4:** Report the real numbers. A miss goes through superpowers:systematic-debugging, then the whole step runs again.
- [ ] **Step 5:** Full check: `pnpm check` and `pnpm check:mod`. Then the whole-branch review, with a security review of the three new inputs that can act: the signed dialog answer, `/auto-undo`, `/auto-hold`.
- [ ] **Step 6:** The owner runs the demo once in VS Code and once in Claude Desktop, with one undo each. Give numbered steps.
