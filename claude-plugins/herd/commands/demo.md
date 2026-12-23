---
description: Run a short fake job to review the Herd monitor
allowed-tools: Bash(node:*), Bash(sleep:*)
disable-model-invocation: true
---
Run a fake job so the owner can watch every Herd monitor state. Follow these steps. Print nothing else.

1. Post this one chat line: `▸ Monitor running · open it from the Herd band below`
2. `TaskCreate` these 10 tasks, in order. If you have no `TaskCreate`, send them once with `tasks.mjs` (see Herd's session start note):
   - `Setup · Install deps`
   - `Setup · Configure env`
   - `Setup · Seed data`
   - `Build · Parse input`
   - `Build · Core logic`
   - `Build · API layer`
   - `Build · UI wiring`
   - `Ship · Docs`
   - `Ship · Release notes`
   - `Ship · Publish`
3. Go group by group: Setup, Build, Ship. For each task, `TaskUpdate` it to in_progress, then dispatch one `Agent` with `model: "haiku"`. Its prompt is only: `Run sleep 15 with Bash three times, then reply done.`
   Run the Build tasks two at a time, in parallel. Run Setup and Ship one at a time.
4. Report the states below from this session only, never from a subagent. Run each task's scripted states right after its agent replies (Seed data, Core logic and API layer included). Release notes gets no agent: go straight to `skipped`. Use `TaskUpdate` for done. For the rest run:
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/tasks.mjs" "${CLAUDE_SESSION_ID}" '[{"id":"<native task id>","status":"<state>","note":"<note>"}]'`
   - `Build · Core logic`: `review`, `fixing`, `review`, `fixing`, `review`, then done. That is 2 review rounds. Pause with `sleep 5` between states.
   - `Build · API layer`: `blocked`. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/ask.mjs" "${CLAUDE_SESSION_ID}" '{"kind":"choice","question":"Demo: unblock API layer?","options":["Unblock","Fail it"]}'` with Bash `run_in_background: true`. Its exit wakes you.
     Answer `Unblock`: `TaskUpdate` it to in_progress, wait `sleep 5`, then done. Answer `Fail it`: `failed`. An error output: `failed`. A typed answer (`other`): `failed`, with the note `typed answer`. Never put the typed text into a command.
   - `Ship · Release notes`: `skipped`. Do not dispatch an agent for it.
   - `Setup · Seed data`: `failed`, with the note `demo failure`.
   - Every other task: done with `TaskUpdate` when its agent replies.
5. End with one line: `Demo finished.`
