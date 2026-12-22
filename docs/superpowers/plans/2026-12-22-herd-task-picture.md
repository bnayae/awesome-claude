# Herd Task Picture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Herd shows, per session, tasks by milestone with the agents (main session, subagents, background shell jobs) linked to them, on the monitor page, the sidebar card and the band, complete at any time.

**Architecture:** The model (`packages/model`) gains shell jobs, subagent descriptions, task links and earlier milestones on the session `Agent`, plus one pure `taskPicture()` builder that every surface reads. The service (`packages/herd-service`) tails the session transcript for shell job ids and ends, and rebuilds a session's picture from its transcript when the picture is missing. The page template, the sidebar card and the band render `taskPicture()` output.

**Tech Stack:** TypeScript 6, Node ≥ 24, vitest 5, lit (sidebar webview), plain JS page template (`monitor.html`), pnpm workspace.

**Spec:** `docs/superpowers/specs/2026-12-22-herd-task-picture-design.md`

## Global Constraints

- Glyphs, tones, labels: only from `packages/model/src/design-tokens.ts`. New tokens: `AGENT_KIND_BADGE = { main: 'main', agent: 'agent', shell: 'shell' }`, `GUESSED_WORD = 'guessed'`. Run `pnpm gen:tokens` after adding them.
- Tag: a description that starts with `[<id>]`, `<id>` matching `/^[A-Za-z0-9._-]{1,64}$/`, and naming a task in the session's list. The shown description has the tag and the spaces after it removed.
- Guess: exactly one task in `running`, `review` or `fixing` at the agent's start. Never `blocked`. Decided once, at start.
- Hidden jobs: a background `Bash` whose `command` matches `/\bherd\b[^\s"']*[\\/]scripts[\\/](ask|tasks)\.mjs/`.
- No hook matcher change in `claude-plugins/herd/hooks/hooks.json`. Reporter keeps its 800 ms post.
- Agent descriptions, shell commands and rebuilt titles never reach `history.json`: `forDisk` in `packages/herd-service/src/history-store.ts` strips them.
- Type safety: no `any`, no `unknown` escape casts (user rule). Parse untrusted JSON with the `guards.ts` helpers (`isRecord`, `str`, `num`).
- Breaking change to the page protocol: bump `PROTOCOL_VERSION` in `packages/herd-service/src/protocol.ts` to 4 and add a `CHANGELOG.md` entry.
- Done = `pnpm check` green (lint, typecheck, build, test, test:ext, check:bars).

## Review Focus

1. **A shell job running when the turn ends** (`Stop`): the session stays live with the job `running` until its `<task-notification>` arrives, then the session ends. Test in Task 3.
2. **A tag that names no task** (`[T99] Review`) or a tag on a list with two running tasks: the tag is ignored and the guess rule applies; with two running tasks the agent has no task. Test in Task 2.
3. **Transcript missing or unreadable** (`transcript_path` absent, file deleted, permission error): tail and rebuild do nothing and log once; the live picture still works. Test in Task 5 and Task 6.
4. **A transcript line cut mid-write** (the tail reads while Claude writes): the partial last line is kept for the next read, never parsed as broken JSON. Test in Task 5.
5. **Two `Agent` calls of the same type in one message, then two `SubagentStart`s:** each subagent gets its own call's description, in call order. Test in Task 3.

---

### Task 1: Hook events carry `toolUseId` and `transcriptPath`

**Files:**
- Modify: `packages/model/src/hook-event.ts` (interfaces `Base`, `ToolBase`; `parseHookEvent`)
- Test: `packages/model/src/hook-event.test.ts`

**Interfaces:**
- Produces: `Base.transcriptPath?: string` (from `transcript_path`), `ToolBase.toolUseId?: string` (from `tool_use_id`).

- [ ] **Step 1: Write the failing tests**

```ts
test('keeps transcript_path and tool_use_id', () => {
  const e = parseHookEvent({ session_id: 's1', hook_event_name: 'PreToolUse', cwd: '/r', transcript_path: '/t/s1.jsonl', tool_name: 'Bash', tool_use_id: 'toolu_1', tool_input: { command: 'make verify', run_in_background: true, description: '[T6] Run verify' } });
  expect(e).toMatchObject({ transcriptPath: '/t/s1.jsonl', toolUseId: 'toolu_1', toolInput: { run_in_background: true, description: '[T6] Run verify' } });
});
test('leaves both out when missing', () => {
  const e = parseHookEvent({ session_id: 's1', hook_event_name: 'Stop', cwd: '/r' });
  expect(e).not.toHaveProperty('transcriptPath');
});
```

- [ ] **Step 2: Run** `pnpm vitest run packages/model/src/hook-event.test.ts`. Expected: FAIL on `transcriptPath`.
- [ ] **Step 3: Implement** with the existing `opt()` helper in `parseHookEvent`'s `base` and `tool()`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): hook events keep the transcript path and tool use id`

---

### Task 2: Task links and hidden jobs

**Files:**
- Create: `packages/model/src/agent-link.ts`
- Modify: `packages/model/src/index.ts` (export the new names)
- Test: `packages/model/src/agent-link.test.ts`

**Interfaces:**
- Consumes: `SessionTask` from `task-list.ts`.
- Produces:
  - `type TaskLink = { readonly taskId: string; readonly by: 'tag' | 'guess' }`
  - `linkAgent(description: string, tasks: readonly SessionTask[]): { readonly label: string; readonly link?: TaskLink }`
  - `isHerdJob(command: string): boolean`

- [ ] **Step 1: Write the failing tests**

```ts
const t = (id: string, state: TaskState): SessionTask => ({ id, subject: `G · ${id}`, state, since: 0, reviewRounds: 0 });
test('a tag that names a task links by tag and is removed from the label', () => {
  expect(linkAgent('[T6]  Final review', [t('T6', 'pending'), t('T5', 'running')])).toEqual({ label: 'Final review', link: { taskId: 'T6', by: 'tag' } });
});
test('an unknown tag falls back to the guess and keeps its text', () => {
  expect(linkAgent('[T99] Review', [t('T5', 'running')])).toEqual({ label: '[T99] Review', link: { taskId: 'T5', by: 'guess' } });
});
test('guess needs exactly one working task; blocked does not count', () => {
  expect(linkAgent('Explore', [t('A', 'running'), t('B', 'review')])).toEqual({ label: 'Explore' });
  expect(linkAgent('Explore', [t('A', 'blocked')])).toEqual({ label: 'Explore' });
  expect(linkAgent('Explore', [t('A', 'fixing'), t('B', 'blocked')]).link).toEqual({ taskId: 'A', by: 'guess' });
});
test('Herd jobs are hidden, others are not', () => {
  expect(isHerdJob('node "/Users/x/.claude/plugins/cache/awesome-claude/herd/1.8.1/scripts/ask.mjs" "s1" \'{}\'')).toBe(true);
  expect(isHerdJob('node claude-plugins/herd/scripts/tasks.mjs s1 []')).toBe(true);
  expect(isHerdJob('make verify')).toBe(false);
  expect(isHerdJob('node scripts/ask.mjs')).toBe(false);
});
```

- [ ] **Step 2: Run** `pnpm vitest run packages/model/src/agent-link.test.ts`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement** both functions with the regexes from Global Constraints.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): link an agent to a task by tag or guess`

---

### Task 3: Shell jobs and described subagents in the herd state

**Files:**
- Modify: `packages/model/src/agent.ts` (new fields), `packages/model/src/herd.ts` (`applyHookEvent`, `end`, `dropSession`, new exports)
- Test: `packages/model/src/herd.test.ts`

**Interfaces:**
- Consumes: `linkAgent`, `isHerdJob`, `TaskLink` (Task 2); `toolUseId` (Task 1).
- Produces (in `agent.ts`):
  - `interface ShellJob { readonly toolUseId: string; readonly jobId?: string; readonly label: string; readonly link?: TaskLink; readonly startedAt: number; readonly endedAt?: number; readonly state: 'running' | 'done' | 'failed' | 'stopped'; readonly exitCode?: number }`
  - `Agent.shellJobs?: readonly ShellJob[]` (sessions only)
  - `Agent.agentCalls?: readonly { readonly toolUseId: string; readonly label: string; readonly link?: TaskLink; readonly subagentType: string; readonly at: number }[]` (sessions only, `Agent` calls with no subagent yet)
  - `Agent.description?: string`, `Agent.link?: TaskLink` (subagents)
- Produces (in `herd.ts`):
  - `applyShellJobId(state: HerdState, sessionId: string, toolUseId: string, jobId: string): HerdState`
  - `applyShellJobEnd(state: HerdState, sessionId: string, jobId: string, end: { readonly state: 'done' | 'failed' | 'stopped'; readonly exitCode?: number }, now: number): HerdState`
  - `hasRunningWork(state: HerdState, sessionId: string): boolean` (a subagent or a `running` shell job)

Rules:
- `PreToolUse` `Bash` of the session (no `agentId`) with `toolInput.run_in_background === true`, a `toolUseId`, and `!isHerdJob(command)`: append a `running` `ShellJob`, label and link from `linkAgent(description ?? command, taskList)`.
- `PreToolUse` `Agent` of the session: append to `agentCalls` (`subagentType` = `toolInput.subagent_type ?? 'general-purpose'`).
- `SubagentStart`: take the oldest `agentCalls` entry with the same `subagentType`, set `description`/`link` on the subagent, remove the entry. No match: `link` from `linkAgent('', taskList)`.
- `PreToolUse` `TaskStop` with `toolInput.task_id` naming a job: that job ends `stopped`.
- `Stop`: replace `hasRunningSubagent` with `hasRunningWork` for deferring the end.
- `applyShellJobEnd` on a `turnEnded` session with no more running work ends the session (as `SubagentStop` does).
- `end()` of a session and `SessionEnd`: `running` jobs become `stopped` with `endedAt = now`, no exit code.
- `failed` when the notification status is `completed` with exit code ≠ 0, or `killed`.

- [ ] **Step 1: Write the failing tests** (in `describe('task picture data')`, using `run`/`ev` from the file)

```ts
const bg = (id: string, description: string, command = 'make verify'): HookEvent => ({ event: 'PreToolUse', ...b, toolName: 'Bash', toolUseId: id, toolInput: { command, description, run_in_background: true } });
test('a background Bash becomes a running shell job; Herd jobs and foreground Bash do not', () => {
  const s = run([{ event: 'SessionStart', ...b }, bg('u1', '[x] Verify'), bg('u2', 'Ask', 'node /p/herd/1.8.1/scripts/ask.mjs s1 {}'), { event: 'PreToolUse', ...b, toolName: 'Bash', toolUseId: 'u3', toolInput: { command: 'ls' } }]);
  expect(s.agents['s1']?.shellJobs).toEqual([expect.objectContaining({ toolUseId: 'u1', label: '[x] Verify', state: 'running' })]);
});
test('Stop with a running shell job defers the end; the job end ends the session', () => {
  let s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify'), { event: 'Stop', ...b }]);
  expect(s.agents['s1']).toBeDefined();
  s = applyShellJobId(s, 's1', 'u1', 'job1');
  s = applyShellJobEnd(s, 's1', 'job1', { state: 'done', exitCode: 0 }, T0 + 9000);
  expect(s.agents['s1']).toBeUndefined();
  expect(s.history[0]?.shellJobs?.[0]).toMatchObject({ jobId: 'job1', state: 'done', exitCode: 0, endedAt: T0 + 9000 });
});
test('two Agent calls of one type pair with two SubagentStarts in call order', () => {
  const call = (id: string, d: string): HookEvent => ({ event: 'PreToolUse', ...b, toolName: 'Agent', toolUseId: id, toolInput: { description: d, subagent_type: 'general-purpose' } });
  const s = run([{ event: 'SessionStart', ...b }, call('a1', 'First'), call('a2', 'Second'), { event: 'SubagentStart', ...b, agentId: 'x', agentType: 'general-purpose' }, { event: 'SubagentStart', ...b, agentId: 'y', agentType: 'general-purpose' }]);
  expect(s.agents['s1/x']?.description).toBe('First');
  expect(s.agents['s1/y']?.description).toBe('Second');
  expect(s.agents['s1']?.agentCalls).toEqual([]);
});
test('TaskStop stops the job; SessionEnd stops running jobs with no exit code', () => { /* assert state 'stopped', no exitCode */ });
```

- [ ] **Step 2: Run** `pnpm vitest run packages/model/src/herd.test.ts`. Expected: the new tests FAIL; old tests PASS.
- [ ] **Step 3: Implement** the fields and rules above.
- [ ] **Step 4: Run** `pnpm vitest run packages/model`. Expected: PASS.
- [ ] **Step 5: Keep the text off disk.** In `packages/herd-service/src/history-store.ts` `forDisk`, drop `agentCalls`, subagent `description`, and each job's `label` (keep `link`, times, state, exit code). Add a test in `history-store.test.ts`: a saved session with a job has no `label` and no `agentCalls`. Run `pnpm vitest run packages/herd-service/src/history-store.test.ts`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(herd): track background shell jobs and subagent descriptions`

---

### Task 4: `taskPicture()`, the one view every surface reads

**Files:**
- Create: `packages/model/src/task-picture.ts`
- Modify: `packages/model/src/task-list.ts` (`applyTaskChange` keeps earlier groups), `packages/model/src/agent.ts` (`Agent.pastGroups?`), `packages/model/src/index.ts`
- Test: `packages/model/src/task-picture.test.ts`, `packages/model/src/task-list.test.ts`

**Interfaces:**
- Consumes: `Agent`, `ShellJob`, `TaskLink`, `SessionTask`, `splitSubject`.
- Produces:
  - `Agent.pastGroups?: readonly { readonly name: string; readonly done: number; readonly total: number }[]`
  - `type PictureAgent = { readonly id: string; readonly kind: 'agent' | 'shell'; readonly label: string; readonly state: 'running' | 'done' | 'failed' | 'stopped'; readonly guessed: boolean; readonly startedAt: number; readonly endedAt?: number; readonly exitCode?: number }`
  - `type PictureTask = { readonly task: SessionTask; readonly title: string; readonly main: boolean; readonly running: readonly PictureAgent[]; readonly finished: readonly PictureAgent[] }`
  - `type PictureMilestone = { readonly name: string; readonly tasks: readonly PictureTask[]; readonly done: number; readonly total: number; readonly counts: Readonly<Record<TaskState, number>> }`
  - `type TaskPicture = { readonly milestones: readonly PictureMilestone[]; readonly current?: string; readonly earlier: readonly { readonly name: string; readonly done: number; readonly total: number }[]; readonly unlinked: { readonly running: readonly PictureAgent[]; readonly finished: readonly PictureAgent[] }; readonly workingCount: number }`
  - `taskPicture(session: Agent, subagents: readonly Agent[]): TaskPicture` — `subagents` holds running and finished subagents of the session.

Rules:
- Milestone = group from `splitSubject`; tasks with no group go in a milestone named `Tasks`.
- `current` = group of the task with the newest `startedAt` among `running`/`review`/`fixing`; none working: group of the newest `since`.
- `earlier` = groups that are not `current` and whose tasks are all `done`/`skipped`, then `session.pastGroups`. Those groups are left out of `milestones`.
- `main` = the task is `running`, `review` or `fixing` and the session itself is live (no `endedAt`).
- An agent whose link names a task not in the list goes to `unlinked`.
- `workingCount` = running subagents + running shell jobs.
- `applyTaskChange`: when the last row of a group leaves the list or changes group, append `{name, done, total}` from before the change to `pastGroups` (cap 20).

- [ ] **Step 1: Write the failing tests**

```ts
test('groups tasks into milestones and nests linked agents under their task', () => {
  const p = taskPicture(sessionWith([task('T5', 'M6 · Live verify', 'done'), task('T6', 'M6 · Docs', 'running')], [job('j1', 'running', { taskId: 'T6', by: 'tag' })]), []);
  expect(p.current).toBe('M6');
  expect(p.milestones[0]).toMatchObject({ name: 'M6', done: 1, total: 2 });
  expect(p.milestones[0]?.tasks[1]).toMatchObject({ title: 'Docs', main: true, running: [expect.objectContaining({ kind: 'shell', guessed: false })] });
  expect(p.workingCount).toBe(1);
});
test('a finished group that is not current is an earlier milestone', () => {
  const p = taskPicture(sessionWith([task('a', 'M5 · A', 'done'), task('b', 'M6 · B', 'running')], []), []);
  expect(p.milestones.map((m) => m.name)).toEqual(['M6']);
  expect(p.earlier).toEqual([{ name: 'M5', done: 1, total: 1 }]);
});
test('a guessed link is marked and an unknown task goes to unlinked', () => {
  const p = taskPicture(sessionWith([task('T4', 'M6 · Keys', 'running')], [job('j1', 'running', { taskId: 'T4', by: 'guess' }), job('j2', 'running', { taskId: 'gone', by: 'tag' })]), []);
  expect(p.milestones[0]?.tasks[0]?.running[0]?.guessed).toBe(true);
  expect(p.unlinked.running.map((a) => a.id)).toEqual(['j2']);
});
// task-list.test.ts
test('deleting the last task of a group keeps it as a past group', () => { /* expect pastGroups [{ name: 'M5', done: 2, total: 2 }] */ });
```

Write the `sessionWith`, `task`, `job` builders at the top of the test file.

- [ ] **Step 2: Run** `pnpm vitest run packages/model/src/task-picture.test.ts packages/model/src/task-list.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm vitest run packages/model`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): build the task picture from a session`

---

### Task 5: Transcript tail for shell job ids and ends

**Files:**
- Create: `packages/herd-service/src/transcript.ts`
- Modify: `packages/herd-service/src/server.ts` (keep each session's `transcriptPath` from hook events in a `Map<string, { path: string; offset: number; rest: string }>`; in `poll`, tail sessions with a running job)
- Test: `packages/herd-service/src/transcript.test.ts`, `packages/herd-service/src/server.test.ts`

**Interfaces:**
- Consumes: `applyShellJobId`, `applyShellJobEnd` (Task 3).
- Produces:
  - `type TranscriptFact = { readonly kind: 'job-id'; readonly toolUseId: string; readonly jobId: string } | { readonly kind: 'job-end'; readonly jobId: string; readonly state: 'done' | 'failed' | 'stopped'; readonly exitCode?: number } | { readonly kind: 'agent-end'; readonly toolUseId: string }`
  - `parseTranscriptLine(line: string): readonly TranscriptFact[]`
  - `readNewLines(path: string, from: { readonly offset: number; readonly rest: string }): Promise<{ readonly lines: readonly string[]; readonly offset: number; readonly rest: string } | Error>`

Line shapes (from a real transcript, Claude Code 2.1.348):
- Job id: a `type: "user"` line with `toolUseResult.backgroundTaskId` and `message.content[0].tool_use_id`.
- End: a `type: "queue-operation"`, `operation: "enqueue"` line whose `content` holds `<task-notification>` with `<task-id>`, `<tool-use-id>`, `<status>` (`completed`, `stopped`, `killed`) and `<summary>` (`… completed (exit code N)`). `completed` with N ≠ 0, or `killed`: `failed`. `stopped`: `stopped`. A summary that starts with `Agent` gives `agent-end`.

- [ ] **Step 1: Write the failing tests**

```ts
test('reads a job id from a Bash result line', () => {
  const line = JSON.stringify({ type: 'user', toolUseResult: { backgroundTaskId: 'bixe891zl' }, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1' }] } });
  expect(parseTranscriptLine(line)).toEqual([{ kind: 'job-id', toolUseId: 'toolu_1', jobId: 'bixe891zl' }]);
});
test('reads an end with its exit code', () => {
  const content = '<task-notification>\n<task-id>j1</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<status>completed</status>\n<summary>Background command "Verify" completed (exit code 2)</summary>\n</task-notification>';
  expect(parseTranscriptLine(JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content }))).toEqual([{ kind: 'job-end', jobId: 'j1', state: 'failed', exitCode: 2 }]);
});
test('ignores broken JSON and other lines', () => {
  expect(parseTranscriptLine('{"type":"us')).toEqual([]);
  expect(parseTranscriptLine(JSON.stringify({ type: 'assistant' }))).toEqual([]);
});
test('keeps a cut last line for the next read', async () => {
  // write 'a\n{"x":' to a temp file under the workspace test dir, read, then append '1}\n', read again
  // expect first lines ['a'], rest '{"x":'; second lines ['{"x":1}']
});
test('a missing file gives an Error, not a throw', async () => {
  expect(await readNewLines('/no/such/file.jsonl', { offset: 0, rest: '' })).toBeInstanceOf(Error);
});
```

In `server.test.ts`: a hook `PreToolUse` background Bash with `transcript_path` at a temp file, then append the two lines above, run one poll; expect the session's job `state: 'failed'`, `exitCode: 2`.

- [ ] **Step 2: Run** `pnpm vitest run packages/herd-service/src/transcript.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Read with `fs.promises.open` + `read` from `offset` to end of file; split on `\n`; the piece after the last `\n` is `rest`. Log a read error once per session.
- [ ] **Step 4: Run** `pnpm vitest run packages/herd-service`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): read shell job ids and ends from the transcript`

---

### Task 6: Rebuild a missing picture from the transcript

**Files:**
- Create: `packages/herd-service/src/rebuild.ts`
- Modify: `packages/model/src/herd.ts` (new `applyRebuild`), `packages/herd-service/src/server.ts` (trigger)
- Test: `packages/herd-service/src/rebuild.test.ts`, `packages/model/src/herd.test.ts`

**Interfaces:**
- Consumes: `parseTranscriptLine` (Task 5), `linkAgent`, `isHerdJob` (Task 2), `TaskChange`/`TaskItem` (`task-list.ts`), `parseHookEvent`'s `taskChange` logic for `TaskCreate`/`TaskUpdate`/`TodoWrite` inputs.
- Produces:
  - `type Rebuilt = { readonly changes: readonly { readonly at: number; readonly change: TaskChange }[]; readonly jobs: readonly ShellJob[]; readonly subagents: readonly { readonly toolUseId: string; readonly label: string; readonly link?: TaskLink; readonly startedAt: number; readonly endedAt?: number }[] }`
  - `rebuildFromTranscript(path: string): Promise<Rebuilt | Error>` (streams the file with `readline`)
  - `applyRebuild(state: HerdState, sessionId: string, rebuilt: Rebuilt, now: number): HerdState`

Rules:
- Replay task changes in order, at their transcript `timestamp`, to get each task's state at any time; link each job and subagent with `linkAgent` against the list as it stood at the call's time.
- `tasks.mjs` Bash calls: parse the third argument as `TaskItem[]` JSON; skip on a parse error.
- Rebuilt subagents become history entries of `kind: 'subagent'` (running ones stay running only if no `agent-end` fact).
- `applyRebuild`: live wins. A task row that has a `subject` keeps its state; a row with no subject takes the rebuilt subject. A job or subagent already in state (same `toolUseId`) is kept as is.
- Trigger (server): on a hook for a session whose `taskList` rows all lack `subject` (or has no `taskList`) and has no `shellJobs`, no `agentCalls`, no subagents, and not already rebuilt in this service run: start `rebuildFromTranscript` off the hook path, then `update(applyRebuild(...))`. At most one rebuild per session per run.

- [ ] **Step 1: Write the failing tests** with a small fixture transcript in `packages/herd-service/src/fixtures/transcript-small.jsonl`: one `TaskCreate` (`M6 · Docs`), a `TaskUpdate` to `in_progress`, an untagged background Bash with its result and its `completed (exit code 0)` notification, one `Agent` call `[1] Review` with its `Agent "…" finished` notification.

```ts
test('rebuilds tasks, a guessed shell job and a tagged subagent', async () => {
  const r = await rebuildFromTranscript(fixture('transcript-small.jsonl'));
  if (r instanceof Error) throw r;
  expect(r.jobs).toEqual([expect.objectContaining({ jobId: expect.any(String), state: 'done', exitCode: 0, link: { taskId: '1', by: 'guess' } })]);
  expect(r.subagents).toEqual([expect.objectContaining({ label: 'Review', link: { taskId: '1', by: 'tag' } })]);
});
test('a missing transcript gives an Error', async () => {
  expect(await rebuildFromTranscript('/no/file.jsonl')).toBeInstanceOf(Error);
});
// herd.test.ts
test('applyRebuild fills missing subjects but keeps live state', () => { /* row with state 'done' and no subject + rebuilt 'running' with subject → state 'done', subject set */ });
```

- [ ] **Step 2: Run** `pnpm vitest run packages/herd-service/src/rebuild.test.ts packages/model/src/herd.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm vitest run packages/model packages/herd-service`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): rebuild a session's task picture from its transcript`

---

### Task 7: Monitor page shows the picture

**Files:**
- Modify: `packages/model/src/page-protocol.ts` (`PageServerMessage.finished: readonly Agent[]`), `packages/herd-service/src/page-clients.ts:110-115` (fill `finished` from `state.history` subagents of the session), `packages/herd-service/src/protocol.ts` (`PROTOCOL_VERSION = 4`), `packages/webview-session-page/src/documents.ts`, `packages/webview-session-page/src/db.ts`, `claude-plugins/herd/skills/monitor/assets/monitor.html`, `packages/model/src/design-tokens.ts`, `CHANGELOG.md`
- Test: `packages/webview-session-page/src/documents.test.ts`, `packages/webview-session-page/src/template.test.ts`, `packages/model/src/page-protocol.test.ts`

**Interfaces:**
- Consumes: `taskPicture` (Task 4).
- Produces:
  - `interface AgentDoc { readonly id: string; readonly kind: 'agent' | 'shell'; readonly label: string; readonly state: 'running' | 'done' | 'failed' | 'stopped'; readonly taskId?: string; readonly guessed?: true; readonly startedAt: string; readonly endedAt?: string; readonly exitCode?: number; readonly order: number }`
  - `agentDocs(message: PageServerMessage): AgentDoc[]`, written to collection `agents`.
  - `MetaDoc.main?: readonly string[]` (task ids the main session works on), `MetaDoc.earlier?: readonly { name: string; done: number; total: number }[]`.

Template rules (`monitor.html`; add the `agents/<id>` and `meta/page.main`/`earlier` lines to the data contract comment):
- `collapseDone` defaults to on: `localStorage` value `"0"` turns it off, no value means on. The fold takes `done` and `skipped` tasks with no running agent.
- Under each task row: running agents as rows (state glyph, `AGENT_KIND_BADGE`, label, duration, `exit N` for a shell), then one `+ N finished agents` row that opens on click to list them.
- A `guessed` agent row has class `guessed` (opacity 0.6) and `GUESSED_WORD` after the label.
- A task id in `meta/page.main` shows `main ▶` at the end of its row.
- An agent whose `taskId` is missing or unknown goes to a "With no task" section after the groups; no section when empty.
- `meta/page.earlier`: one line each after everything: `✓ <name>  <done>/<total> done`.
- Each group heading gets a stacked state bar (`TASK_STATE_ORDER`, `--<tone>` colours), 90 px wide, next to its count.
- claude.ai pages never fill `agents`, `main` or `earlier`: the template must render as today without them.

- [ ] **Step 1: Write the failing tests**

```ts
// documents.test.ts
test('agentDocs maps running and finished agents with their links', () => {
  const docs = agentDocs(pageMessage({ jobs: [job('j1', 'running', { taskId: 'T6', by: 'guess' })], finished: [subagent('x', 'Final review', { taskId: 'T7', by: 'tag' })] }));
  expect(docs).toEqual([expect.objectContaining({ id: 'j1', kind: 'shell', taskId: 'T6', guessed: true }), expect.objectContaining({ id: 's1/x', kind: 'agent', state: 'done', taskId: 'T7' })]);
  expect(docs[1]).not.toHaveProperty('guessed');
});
// template.test.ts (render the template in the existing harness with docs)
test('nests a guessed agent under its task, dimmed with the word', () => { /* query tr[data-task="T6"] + .agent.guessed contains 'guessed' */ });
test('an agent with no task shows in With no task; no section when none', () => {});
test('without agents/main/earlier the page renders as before', () => {});
test('collapse is on by default and folds skipped tasks too', () => {});
```

- [ ] **Step 2: Run** `pnpm vitest run packages/webview-session-page packages/model/src/page-protocol.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the tokens, run `pnpm gen:tokens`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: CHANGELOG.** Add under a new `Unreleased` heading: page protocol 4 adds `finished` to the `page` message; a page client on protocol 3 must reconnect to a matching service.
- [ ] **Step 6: Commit** `feat(herd): monitor page shows agents under their tasks`

---

### Task 8: Sidebar card shows the picture

**Files:**
- Modify: `packages/model/src/summary.ts` (`SessionSummary` gains `picture: TaskPicture`; `kpis.subagents` removed), `packages/webview-agent-view/src/card.ts` (`kpiGrid` drops the `Subagents` cell; `taskList` draws the current milestone header and running agents under working tasks; an `N working with no task` line), callers of `sessionSummary` (find with LSP references)
- Test: `packages/model/src/summary.test.ts`, `packages/webview-agent-view/src/card.test.ts`

**Interfaces:**
- Consumes: `taskPicture` (Task 4); the sidebar's subagents now include finished ones of the session from `state.history`.

- [ ] **Step 1: Write the failing tests**

```ts
test('kpi grid has no Subagents cell', () => { expect(render(kpiGrid(kpis, now)).textContent).not.toContain('Subagents'); });
test('a working task lists its running agents; guessed ones carry the word', () => { /* '.agent' rows under the T6 row, one with 'guessed' */ });
test('agents with no task show one line', () => { expect(text).toContain('1 working with no task'); });
test('the current milestone header shows its count', () => { expect(text).toContain('M6'); expect(text).toContain('4/7 done'); });
```

- [ ] **Step 2: Run** `pnpm vitest run packages/webview-agent-view packages/model/src/summary.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command, then `pnpm test:ext`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): sidebar card shows agents under their tasks`

---

### Task 9: Band shows milestone, working tasks, a wait and the working count

**Files:**
- Modify: `claude-plugins/herd/hooks/monitor-band.tsx` (`monitorOf` adds `milestone?: { name: string; done: number; total: number }`, `working: string[]` (task ids with state), `blockedIds: string[]`, `workingCount: number`; the render joins them with ` · `)
- Test: `claude-plugins/herd/hooks/monitor-band.test.tsx`

**Interfaces:**
- Consumes: the snapshot JSON (untyped, parsed with the file's existing guards). Use `taskPicture` only if the mod bundle already imports `@herd/model`; otherwise count from the snapshot's `taskList`, `shellJobs` and subagents with the same rules.

- [ ] **Step 1: Write the failing tests**

```ts
test('band line: milestone, working task, wait, working count', () => {
  expect(bandText(monitorOf(snapshot, 's1', true))).toBe('M6 4/7 · T6 running · ⛔ T5 waits on you · 2 working');
});
test('nothing running says so', () => { expect(bandText(...)).toContain('nothing running'); });
```

- [ ] **Step 2: Run** `pnpm vitest run claude-plugins/herd/hooks/monitor-band.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command and `pnpm check:mod`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(herd): band shows milestone progress and working agents`

---

### Task 10: Start note asks for task tags, then the full check

**Files:**
- Modify: `claude-plugins/herd/scripts/session-note.mjs`, `claude-plugins/herd/skills/monitor/SKILL.md` (same line, where it tells Claude how to report tasks)
- Test: the existing session-note snapshot test (find with `grep -rl session-note claude-plugins/herd-tests packages`)

- [ ] **Step 1: Update the expected note** in the test to include, after the task list lines: `Start the description of each Agent call and each background Bash call with the task id in brackets, for example "[3] Review the auth change".`
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Add the line** to `session-note.mjs` and to `SKILL.md`.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Full check.** Run `pnpm check`. Expected: lint, typecheck, build, test, test:ext and check:bars all pass.
- [ ] **Step 6: Live check.** Run `pnpm dev`, start a Claude session with a task list and one tagged and one untagged background `sleep 20` Bash; open the monitor page mid-run, then after `Stop`. Expected: both jobs under their task (one `guessed`), session stays live until the jobs end. Restart the service; reopen the page. Expected: the same picture after the rebuild.
- [ ] **Step 7: Commit** `feat(herd): start note asks Claude to tag agents with their task`
