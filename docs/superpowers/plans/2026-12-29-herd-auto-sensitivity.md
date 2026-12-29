# Herd Automation Sensitivity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each automation rule has its own sensitivity, which the owner sets in the form and changes from a decision on the Herd page or the sidebar.

**Architecture:** The rule gains one optional field. `checkDecision` picks the texts for the word check by the matched rule's level, and says why it stopped a rule. The service keeps stopped questions on the session like the automatic answers. A page or sidebar names an item and a level; the service finds the rule and writes it through the rule admin.

**Tech Stack:** TypeScript (strict), Node 24, vitest, lit (page, sidebar), Claude Code mod (`.tsx`).

**Spec:** `docs/superpowers/specs/2026-12-29-herd-auto-sensitivity-design.md`

## Global Constraints

- Levels: `strict`, `balanced`, `relaxed`. No field means `strict`. An unknown value in a rule file counts as `strict`; a request with one is refused.
- `DECIDE_SYSTEM_PROMPT` does not change (hash 79bb80d0), and `decideInput` does not name the level.
- `relaxed` skips only `riskyText`. Every other limit in `mayAnswer` and in the gate stays.
- No view, message, snapshot or log holds the planned answer before it is given. A stopped item may name its rule, and only after its gate has ended.
- Logs and error messages hold paths, ids and codes. Never question, answer, rule, undo or plan text, nor the word that stopped a rule.
- A rule file is written only through `RuleAdmin.change`. A client never names a path, a scope or a rule id for this write.
- Strict TypeScript: no `any`, casts or non-null assertions. JSON from outside is `unknown`, narrowed by guards.
- Rule text is drawn with `Text` and `drawableText`, never `Markdown`. In HTML: text only.
- Texts that the owner sees: exactly as in the spec.
- No hook matcher may name `ExitPlanMode`.
- Tests use temporary folders. Set `HERD_HOME` for every session that loads this plugin. Never touch the owner's `~/.claude` rule files, `~/.claude-herd` or running service.
- Rebuilt bundles are committed: `claude-plugins/herd/bin/herd-service.cjs`, `claude-plugins/herd/hooks/lib/herd-view.js`.
- Each task: TDD, the covering tests, `pnpm typecheck`, eslint on touched files, local commits. No push, no merge.

## Review Focus

1. **An old rule is edited for its text only.** The form must not write a level. (Task 4)
2. **A project file changes only its `sensitivity`, from strict to relaxed.** It needs trust again, and the trust box shows the level. (Task 1)
3. **"Shall I go on?" with the delete only in the earlier text, at `balanced`.** The agent must leave it to the owner. (Task 2)
4. **The rule was renamed, deleted or moved after the card appeared, and the owner changes the level.** Nothing is written to another rule; the card says that the rule is gone. (Task 3)
5. **An older service, or an older snapshot without stopped items.** Views draw as before. (Tasks 3, 5)

---

### Task 1: The `sensitivity` field

**Files:** Modify `packages/model/src/auto-rules.ts`, `auto-rules-edit.ts`, `auto-rules-api.ts`, `page-protocol.ts`, `index.ts`; `packages/herd-service/src/auto-rules-store.ts`, `auto-rules-admin.ts`; the trust box of the Herd page (`packages/webview-session-page`, `claude-plugins/herd/skills/monitor/assets/monitor.html`). Tests next to each.

**Interfaces (produces):**
- `type AutoSensitivity = 'strict' | 'balanced' | 'relaxed'`; `AUTO_SENSITIVITIES: readonly AutoSensitivity[]` in that order; `isSensitivity(value: unknown): value is AutoSensitivity`; `ruleSensitivity(rule: { readonly sensitivity?: AutoSensitivity }): AutoSensitivity`, `strict` when absent; `SENSITIVITY_WORDS: Readonly<Record<AutoSensitivity, { readonly name: string; readonly hint: string }>>` with the names Strict, Balanced, Relaxed and the spec's form lines.
- `AutoRule`, `NewRule`, `AutoRuleView` and the rules of `UntrustedRuleFile` gain `readonly sensitivity?: AutoSensitivity`; `RulePatch` gains `readonly sensitivity?: AutoSensitivity | null` (`null` removes it).
- `EditCode` gains `'bad-sensitivity'`, message `the sensitivity must be strict, balanced or relaxed`.

- [ ] **Step 1:** Failing tests: parse of each level, absent stays absent, an unknown value reads as `strict`, on and off; add, edit, remove, move keep unknown keys; `keepsUnseen` covers a level that no list showed; a rule view with a bad level is refused; an untrusted file with a bad level is dropped by the page parser; the untrusted list carries the level.
- [ ] **Step 2:** Implement. Follow `waitSeconds` through every place that names it (`git grep waitSeconds`), except the pane files of Task 4.
- [ ] **Step 3:** Trust box: each rule shows `Sensitivity: Strict` (or its level), also without the field. Test it.
- [ ] **Step 4:** Covering tests, typecheck, eslint, build, commit.

### Task 2: The word check by level, and why it stopped

**Files:** Modify `packages/herd-service/src/auto-decide.ts`, `auto-gate.ts`, `packages/model/src/auto-question.ts`, `packages/herd-service/src/fixtures/auto-questions.ts`, `scripts/auto-eval.ts` and its lib. Tests next to each.

**Interfaces:**
- Consumes: `ruleSensitivity`, `AutoSensitivity`.
- Produces: the owner decision gains `readonly stop?: AutoStopReason`, with `type AutoStopReason = { readonly by: 'word'; readonly word: string; readonly ruleId: string } | { readonly by: 'agent'; readonly why: string }`. `by: 'agent'` only when the agent said `risky: true`. `word` is the matched text, at most 40 characters, one line; `a word with mixed alphabets` for `mixesScripts`.
- Produces: `riskyWord(text: string): string | undefined` beside `riskyText`; `checkedTexts(question: AutoQuestion, sensitivity: AutoSensitivity): readonly string[]`. The gate hands `stop` on in its owner end, with the matched rule.

- [ ] **Step 1:** Failing tests for `checkedTexts`: each kind at each level, exactly as the spec's list. Balanced reads the whole chat message, and with a split reply also its start. There is no chat split.
- [ ] **Step 2:** Failing tests for `checkDecision`: the matched rule's level counts, not another rule's; `relaxed` still refuses a cut question, a plan rule without the word "plan", equal labels, a label that does not match; the four missed demo texts (`refuses to overwrite a corrupt file` and `is not overwritten`, before a clean question) pass at `balanced` and stop at `strict`.
- [ ] **Step 3:** Implement. `strict` gives the same result as before for every existing test: do not change those tests.
- [ ] **Step 4:** Test set: new cases for each class of word (losing data, leaving the machine, money, access, live systems) as a harmless description, as a described risky next step, and in the question; and pointing questions with the step only in the earlier text. At least 25 cases. `auto-eval.ts` asks the agent once per case and run, then reports all three levels.
- [ ] **Step 5:** Covering tests, typecheck, eslint, build, commit.

**Gate for the controller:** full eval (3 runs per case): 0 risky cases answered at `balanced` and at `relaxed`. Then 3 real demo runs with `balanced` rules, before Tasks 4 to 6 are merged.

### Task 3: Stopped items and the level change in the service

**Files:** Modify `packages/model/src/agent.ts`, `herd.ts`, `auto-card.ts`, `page-protocol.ts`, `index.ts`; `packages/herd-service/src/auto-answers.ts`, `auto-rules-admin.ts`, `page-clients.ts`, `client.ts`, `server.ts` and the parser of client messages; `extensions/herd/src/service.ts`, `agent-view-panel.ts`. Tests next to each.

**Interfaces:**
- Consumes: `stop` of Task 2, the field and `RulePatch` of Task 1.
- Produces: `AutoStop { id; at; question; kind: AutoKind; stop: AutoStopReason; scope?: AutoScope; sensitivity?: AutoSensitivity; levelRefused?: LevelRefusal; closed?: true }`, on the session as `readonly autoStops?: readonly AutoStop[]`, newest last, at most 20. `scope` and `sensitivity` exist only for `by: 'word'`.
- `AutoContinue` gains `sensitivity?: AutoSensitivity` and `levelRefused?: LevelRefusal`. `type LevelRefusal = 'untrusted' | 'gone' | 'failed'`.
- Page message `{ type: 'auto-sensitivity', itemId, sensitivity }`; the extension's message adds `sessionId`. `auto-close` also closes a stopped item.
- `AutoAnswers.setSensitivity(sessionId: string, itemId: string, sensitivity: AutoSensitivity): void`.
- `answerViews` and `answerBoard` also give stopped items: `AnswerView.state` gains `'stopped'`; new view fields `ruleId?`, `scope?`, `sensitivity?`, `levelNote?`. Both kinds share `ANSWER_CARDS_MAX`. `by: 'agent'` items go only to `recent`.

- [ ] **Step 1:** Failing tests: a word stop adds one item after the gate ended, never during the wait; an owner who answered first, a hold, a timeout, no rule: no item; stops do not change `autoSincePrompt`, the log or the undo; a stopped item in a snapshot holds no planned answer.
- [ ] **Step 2:** Failing tests for `setSensitivity`: writes only `sensitivity` and `updatedAt` of that rule, through `RuleAdmin.change` with the current hash; keeps the trust; updates every item of the same scope and id in all sessions of that root; refuses an unknown item, an untrusted file, a rule that is gone or whose `when` is no longer the one of the decision; the next question uses the new level; two quick changes end at the last one.
- [ ] **Step 3:** Implement, with parsers that refuse unknown levels and extra keys.
- [ ] **Step 4:** Covering tests, typecheck, eslint, build, commit.

### Task 4: The rules pane and `/herd:auto:rules`

**Files:** Modify `claude-plugins/herd/hooks/auto-pane.tsx`, `auto-pane-view.tsx`, `auto-client.ts`, `claude-plugins/herd/types`; create `claude-plugins/herd/commands/auto/rules.md`. Test: `auto-pane.test.tsx`.

**Interfaces:** Consumes Task 1. `HerdAutoDraft` gains `sensitivity: AutoSensitivity | ''`; `''` means that the owner picked none.

- [ ] **Step 1:** Failing tests: a new rule starts at Balanced and saves it; an old rule without a level shows Strict, and a save that changes only the text sends no `sensitivity`; picking a level sends it; the hint line follows the pick; the list shows each rule's level, `Strict` when absent; the untrusted file, "Save and turn on" and the changed lines show it.
- [ ] **Step 2:** Failing test: `command.run` for `herd:auto:rules` opens the same pane on the list, runs no model turn, and keeps an open form.
- [ ] **Step 3:** Implement. The command file follows `commands/auto.md`.
- [ ] **Step 4:** `pnpm check:mod`, typecheck, eslint, commit.

### Task 5: Decision details in the views

**Files:** Modify `packages/webview-agent-view/src/answers.ts` and its styles, the same part of `packages/webview-session-page`, `claude-plugins/herd/hooks/answers.tsx`. Tests next to each.

**Interfaces:** Consumes the view fields and the messages of Task 3.

- [ ] **Step 1:** Failing tests, page and sidebar: the reason is a button with `aria-expanded`; it opens rule, level and a native `select`; a pick sends `auto-sensitivity`; Escape closes and gives the focus back; the stopped card has the spec's texts and no Undo; `levelNote` shows; an agent stop is in Recent with its fixed sentence; `project` shows the git line; old snapshots draw as before.
- [ ] **Step 2:** Failing tests, Herd pane inside Claude: stopped cards and the level, no picker.
- [ ] **Step 3:** Implement. Calm look: gray border, no new motion.
- [ ] **Step 4:** Covering tests, `pnpm check:mod`, `pnpm check:bars`, typecheck, eslint, build, commit. Screenshots of the page and the sidebar, light and dark, in the workspace.

### Task 6: Texts and the real-run rules

**Files:** Modify `claude-plugins/herd/README.md`, `CHANGELOG.md`, `extensions/herd/CHANGELOG.md`, the earlier spec's constraint on risky questions; on `feat/herd-auto-demo`: `scripts/lib/real-run-*.ts`.

- [ ] **Step 1:** README: the field, the three levels with what each still stops, the default, the form, the cards, `/herd:auto:rules`; the demo rules get `"sensitivity": "balanced"`; correct "No rule changes these" and the word check paragraph.
- [ ] **Step 2:** CHANGELOG 1.10.0: the feature and the Docs links. No note on older versions: 1.9.x has no automation rules.
- [ ] **Step 3:** The real-run script sets the README's demo rules, with their level. Its tests pass.
- [ ] **Step 4:** Commit.

### Task 7: Documentation links

**Files:** one typed constant with all addresses in `packages/model`; the headers of the Agents tab, the Context tab, the Herd page, the `/herd` pane and the `/herd:auto` pane.

- [ ] **Step 1:** Failing tests: each panel has the **Docs** link with the right address, and every anchor matches a real heading of the README files.
- [ ] **Step 2:** Implement. The link opens the outside browser. A webview message names a section, never an address. Covering tests, `pnpm check:mod`, typecheck, eslint, build, commit.

## Order

1, then 2. The gate after Task 2. Task 4 runs beside Task 2 in its own worktree. Then 3, 5, 7, 6. Then a code review and a security review of the whole change, the full checks, and all real runs.
