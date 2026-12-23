import { describe, expect, test } from 'vitest';
import type { Agent } from './agent.js';
import { agentSpan, doneFoldLine, kpiCells, milestoneCount, moreTasksLine, noTaskLine, OPEN_ROWS, stateBarParts, taskListModel } from './card-rules.js';
import { DONE_WORD, formatSpan, NO_TASK_LINE_WORD, TASK_STATE_GLYPH } from './design-tokens.js';
import { formatTokens, sessionSummary, type SessionSummary } from './summary.js';
import type { SessionTask, TaskState } from './task-list.js';

const MIN = 60_000;
const T0 = 1_000 * MIN;

const ZERO_COUNTS: Record<TaskState, number> = { done: 0, review: 0, fixing: 0, running: 0, blocked: 0, failed: 0, pending: 0, skipped: 0 };

function agent(over: Partial<Agent> = {}): Agent {
  return {
    id: 's', kind: 'session', sessionId: 's', name: 'S',
    repo: { name: 'r', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
    startedAt: T0, lastStepAt: T0, toolCalls: 0, errors: 0, recentSteps: [], activity: [],
    ...over,
  };
}
const task = (id: string, state: TaskState, over: Partial<SessionTask> = {}): SessionTask => ({ id, state, since: 0, reviewRounds: 0, ...over });

function summaryOf(tasks: readonly SessionTask[], subagents: readonly Agent[] = [], nowMs = T0): SessionSummary {
  const s = sessionSummary(agent({ taskList: [...tasks] }), subagents, nowMs);
  if (s === null) throw new Error('no summary');
  return s;
}

describe('kpiCells', () => {
  test('four cells, a dash for a missing value', () => {
    expect(kpiCells({ waitedMs: 180_000, subagents: 0 }, 0)).toEqual([
      ['Waited on you', formatSpan(180_000)], ['Tokens · cost', '—'], ['Commits', '—'], ['Last done', '—'],
    ]);
    expect(kpiCells({ waitedMs: 0, subagents: 0, tokens: 182_400, cost: 1.2, commits: 2, lastDoneAt: 0 }, 240_000)[1]).toEqual(['Tokens · cost', `${formatTokens(182_400)} · ≈ $1.20`]);
  });

  test('a cost from 10 up is a whole number; tokens without a cost show no cost', () => {
    expect(kpiCells({ waitedMs: 0, subagents: 0, tokens: 1000, cost: 12.6 }, 0)[1]?.[1]).toBe(`${formatTokens(1000)} · ≈ $13`);
    expect(kpiCells({ waitedMs: 0, subagents: 0, tokens: 1000 }, 0)[1]?.[1]).toBe(formatTokens(1000));
  });
});

describe('stateBarParts', () => {
  test('states in TASK_STATE_ORDER, whole percents that sum to 100, each at least 1', () => {
    const counts = { ...ZERO_COUNTS, done: 299, running: 1 };
    const parts = stateBarParts(counts, 300);
    expect(parts.map((p) => p.state)).toEqual(['done', 'running']);
    expect(parts.every((p) => Number.isInteger(p.percent) && p.percent >= 1)).toBe(true);
    expect(parts.reduce((sum, p) => sum + p.percent, 0)).toBe(100);
    expect(stateBarParts(ZERO_COUNTS, 0)).toEqual([]);
  });

  test('the rounding difference goes to the largest part', () => {
    const parts = stateBarParts({ ...ZERO_COUNTS, done: 1, running: 1, pending: 1 }, 3);
    expect(parts.map((p) => p.count)).toEqual([1, 1, 1]);
    expect(parts.map((p) => p.percent)).toEqual([34, 33, 33]);
    expect(parts.reduce((sum, p) => sum + p.percent, 0)).toBe(100);
  });

  test('the sum correction takes from the largest part when the minimums push the sum over 100', () => {
    const parts = stateBarParts({ ...ZERO_COUNTS, done: 1000, running: 1, pending: 1 }, 1002);
    expect(parts.map((p) => p.state)).toEqual(['done', 'running', 'pending']);
    expect(parts.map((p) => p.percent)).toEqual([98, 1, 1]);
  });

  test('a total with every count at 0 gives no parts', () => {
    expect(stateBarParts(ZERO_COUNTS, 5)).toEqual([]);
  });
});

describe('taskListModel', () => {
  test('open tasks first, the limit, the fold, a done task with a running agent stays open', () => {
    const open = Array.from({ length: 25 }, (_, i) => task(`o${String(i)}`, 'running'));
    const done = [task('d1', 'done'), task('d2', 'done'), task('d3', 'done')];
    const model = taskListModel(summaryOf([...done, ...open]), T0, false);
    expect(model.open).toHaveLength(OPEN_ROWS);
    expect(model.more).toBe(5);
    expect(model.done.map((r) => r.task.id)).toEqual(['d1', 'd2', 'd3']);
    expect(model.done.every((r) => r.agents.length === 0)).toBe(true);

    const busy = agent({ id: 's/a', kind: 'subagent', link: { taskId: 'd1', by: 'tag' } });
    const withAgent = taskListModel(summaryOf([...done, task('r', 'running')], [busy]), T0, false);
    expect(withAgent.open.map((r) => r.task.id)).toEqual(['r', 'd1']);
    expect(withAgent.open[1]?.agents.map((a) => a.id)).toEqual(['s/a']);
    expect(withAgent.done.map((r) => r.task.id)).toEqual(['d2', 'd3']);
  });

  test('the title is the subject, or "Task <id>"; a task waits only while the session waits', () => {
    const model = taskListModel(summaryOf([task('1', 'blocked', { subject: 'Write it' }), task('2', 'running')]), T0, true);
    expect(model.open.map((r) => r.title)).toEqual(['Write it', 'Task 2']);
    expect(model.open.map((r) => r.waiting)).toEqual([true, false]);
    expect(taskListModel(summaryOf([task('1', 'blocked')]), T0, false).open[0]?.waiting).toBe(false);
  });

  test('the time of a pending task is "pending"; of another, "state · span"', () => {
    const model = taskListModel(summaryOf([task('p', 'pending'), task('r', 'running', { since: T0 - 300_000 })]), T0, false);
    expect(model.open.map((r) => r.time)).toEqual(['pending', `running · ${formatSpan(300_000)}`]);
  });

  test('the lone count is the running agents with no task', () => {
    const lone = agent({ id: 's/x', kind: 'subagent' });
    expect(taskListModel(summaryOf([task('a', 'running')], [lone]), T0, false).lone).toBe(1);
  });

  test('the milestone only with named milestones', () => {
    expect(taskListModel(summaryOf([task('a', 'done'), task('b', 'running')]), T0, false).milestone).toBeUndefined();
    const named = taskListModel(summaryOf([task('a', 'done', { subject: 'M1 · A' }), task('b', 'running', { subject: 'M1 · B' })]), T0, false);
    expect(named.milestone).toEqual({ name: 'M1', done: 1, total: 2 });
  });
});

test('agentSpan: to its end, or to now', () => {
  const a = { id: 'a', kind: 'agent', label: 'L', state: 'running', guessed: false, startedAt: 1_000 } as const;
  expect(agentSpan(a, 1_000 + 120_000)).toBe(formatSpan(120_000));
  expect(agentSpan({ ...a, endedAt: 1_000 + 60_000 }, 1_000 + 120_000)).toBe(formatSpan(60_000));
});

test('the lines of the list', () => {
  expect(moreTasksLine(5)).toBe('+ 5 more');
  expect(doneFoldLine(4, false)).toBe(`${TASK_STATE_GLYPH.done} 4 done tasks`);
  expect(doneFoldLine(1, false)).toBe(`${TASK_STATE_GLYPH.done} 1 done task`);
  expect(doneFoldLine(4, true)).toBe('Hide done tasks');
  expect(noTaskLine(2)).toBe(`2 ${NO_TASK_LINE_WORD}`);
  expect(milestoneCount(2, 3)).toBe(`2/3 ${DONE_WORD}`);
});
