# Herd session page: a session with no task list

Date: 2026-12-23. Size: a small change. Owner approved the design in the chat on 2026-12-23 ("approved, dive in").

## Intent

A session with no task list looked bad on the browser page: an empty progress bar, then a placeholder text. The
owner's words: the bar "is either nothing or done", so it can go, and the page "should show the agents, both main
and sub agents".

## Goals

1. With no task list, the page shows no summary card (count, progress bar, legend).
2. With no task list, the page shows the agents: the main session first, then its subagents and background shell
   jobs.

## Non-goals

- A page with a task list. It stays as it is: the bar, and `main ▶` on the task the main session works on.
- The VS Code sidebar card and the band above the prompt.

## Anti-goal

- A claude.ai monitor page gets no agent data. It must not go blank: it keeps the placeholder text.

## Approaches

| Approach | Trade-off | Picked |
| --- | --- | --- |
| 1. Hide the bar only | The page is then almost empty for an idle session with nothing running. | No |
| 2. A main row in every view | Shows the main session twice when it has tasks (`main ▶` and a row). Draws the page again at every step. | No |
| 3. With no task list: no summary card, an "Agents" section with a main row | One more optional field in `meta/page`. | **Yes** |

## Design

```text
AGENTS
  ⏸ main   Idle · waiting for your prompt     ▁▂▁▁▇▁▁   2h 14m
      ▶ agent  Explore pg-boss job tables      1m
      ▶ shell  Run integration tests           6m
      + 2 finished agents
```

- **Change to the task picture spec (2026-12-22).** That spec says "The main session has no row of its own". This
  still holds for a session with tasks. A session with no task list now has a main row, because it has no task row
  to carry the `main ▶` mark.
- **Data.** `meta/page.session` `{state, text?, startedAt, endedAt?}`. Only Herd's local service fills it, and only
  while the session has no task list. `text` is the current step while the session works, "waiting for your prompt"
  when idle, the reason when failed. A session that needs you has no text: the ask card holds the question.
- **Main row.** State icon in the state's tone, the `main` badge, the state label with the text, the session chart,
  the run time. An idle session's run time counts to now.
- **Agents.** The rows that "With no task" showed before, under the main row. Finished ones stay behind
  `+ N finished agents`.
- **Session chart.** It sits in the bar's row with a task list, and in the main row without one.
- **Summary card.** Hidden until the list has a task, also before the first data arrives.
- **Tokens.** The "Agents" heading and the session state labels, icons and colour variables come from
  `packages/model/src/design-tokens.ts` (`pnpm gen:tokens`).

## My calls

- The page keeps its "With no task" heading for a session that has tasks.
- No wait mark on the main row's icon: the ask card sits right above it.
- Earlier milestones still show as one line each after the Agents section.
