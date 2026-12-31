import { describe, expect, test } from 'vitest';
import type { Ask } from './ask.js';
import { buildView } from './view.js';
import { deriveState } from './state.js';
import type { TurnCard } from './turn-card.js';
import { applyAgentsPoll, applyAnswerMark, applyAskClose, applyAskOpen, applyAutoAnswer, applyAutoContinue, applyAutoCount, applyAutoLevel, applyAutoStop, applyAutoWait, applyAutoWaitEnd, applyCommits, applyHookEvent, applyMonitorLink, applyRebuild, applyShellJobEnd, applyShellJobId, applyStopClose, applyTaskGuide, applyTaskItems, applyTaskReport, applyTaskSummary, applyTurnCard, applyTurnDismiss, applyTurnQuestion, applyTurnReply, applyUndoReady, EMPTY_HERD, hasRunningWork, isHerdState, pictureMissing, pruneStale, type HerdState, type PlaceResolver, type PolledAgent, type Rebuilt, findAnswer } from './herd.js';
import type { Agent, AutoContinue, AutoStop, AutoWait, ShellJob } from './agent.js';
import type { HookEvent } from './hook-event.js';
import type { TaskChange } from './task-list.js';
import { minuteOf } from './timeline.js';

const resolve: PlaceResolver = (cwd) => ({
  repo: { name: 'api', root: '/r/api' },
  place: { kind: 'branch', name: 'main', path: cwd },
});
const T0 = new Date(2026, 10, 26, 10, 0, 0).getTime();
const ev = (e: HookEvent, state: HerdState = EMPTY_HERD, now = T0): HerdState => applyHookEvent(state, e, now, resolve);
const b = { sessionId: 's1', cwd: '/r/api' } as const;
const run = (events: readonly HookEvent[], start: HerdState = EMPTY_HERD): HerdState =>
  events.reduce((s, e, i) => ev(e, s, T0 + i * 1000), start);

describe('applyHookEvent', () => {
  test('SessionStart creates a session with title and place', () => {
    const s = ev({ event: 'SessionStart', ...b, sessionTitle: 'Fix login' });
    expect(s.agents['s1']).toMatchObject({ id: 's1', kind: 'session', sessionId: 's1', name: 'Fix login', startedAt: T0, lastStepAt: T0, toolCalls: 0, errors: 0 });
    expect(s.agents['s1']?.repo.name).toBe('api');
    expect(s.sources['s1']).toBe('hook');
  });
  test('keeps the folder the session started in', () => {
    expect(ev({ event: 'SessionStart', sessionId: 's1', cwd: '/r/api/sub' }).agents['s1']?.cwd).toBe('/r/api/sub');
  });
  test('name falls back to the folder name', () => {
    expect(ev({ event: 'SessionStart', ...b }).agents['s1']?.name).toBe('api');
  });
  test('PreToolUse for an unknown session creates it', () => {
    const s = ev({ event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: { command: 'ls' } });
    expect(s.agents['s1']).toMatchObject({ currentStep: 'Bash: ls', toolCalls: 1, recentSteps: ['Bash: ls'] });
  });
  test('PreToolUse caps recent steps at 6 and clears a question', () => {
    const tools: HookEvent[] = Array.from({ length: 8 }, (_, i) => ({ event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: { command: `c${String(i)}` } }));
    const s = run([{ event: 'PermissionRequest', ...b, toolName: 'Bash', toolInput: { command: 'rm' } }, ...tools]);
    const a = s.agents['s1'];
    expect(a?.recentSteps).toEqual(['Bash: c2', 'Bash: c3', 'Bash: c4', 'Bash: c5', 'Bash: c6', 'Bash: c7']);
    expect(a?.question).toBeUndefined();
    expect(a?.waitingSince).toBeUndefined();
    expect(a?.lastStepAt).toBe(T0 + 8000);
  });
  test('PostToolUseFailure counts an error', () => {
    expect(run([{ event: 'PostToolUseFailure', ...b, toolName: 'Bash', toolInput: {} }]).agents['s1']?.errors).toBe(1);
  });
  test('PermissionRequest sets the question and waiting time', () => {
    const s = ev({ event: 'PermissionRequest', ...b, toolName: 'Bash', toolInput: { command: 'rm -rf dist' } });
    expect(s.agents['s1']).toMatchObject({ question: 'Allow Bash: rm -rf dist?', waitingSince: T0 });
  });
  test('Notification of a question type sets the question; idle_prompt does not', () => {
    expect(ev({ event: 'Notification', ...b, message: 'Pick one', notificationType: 'elicitation_dialog' }).agents['s1']?.question).toBe('Pick one');
    expect(ev({ event: 'Notification', ...b, message: 'Waiting', notificationType: 'idle_prompt' }).agents['s1']?.question).toBeUndefined();
  });
  test('PermissionDenied clears the question', () => {
    const s = run([{ event: 'PermissionRequest', ...b, toolName: 'Bash', toolInput: {} }, { event: 'PermissionDenied', ...b, toolName: 'Bash', toolInput: {} }]);
    expect(s.agents['s1']?.question).toBeUndefined();
  });
  test('subagent lifecycle: start, step, stop counts one shipped', () => {
    const s = run([
      { event: 'SessionStart', ...b },
      { event: 'SubagentStart', ...b, agentId: 'a1', agentType: 'Explore' },
      { event: 'PreToolUse', ...b, agentId: 'a1', agentType: 'Explore', toolName: 'Grep', toolInput: { pattern: 'foo' } },
    ]);
    expect(s.agents['s1/a1']).toMatchObject({ kind: 'subagent', sessionId: 's1', name: 'Explore', agentType: 'Explore', currentStep: 'Grep: foo', toolCalls: 1 });
    expect(s.agents['s1']?.lastStepAt).toBe(T0 + 2000);
    expect(s.agents['s1']?.toolCalls).toBe(0);
    const done = ev({ event: 'SubagentStop', ...b, agentId: 'a1', agentType: 'Explore' }, s, T0 + 3000);
    expect(done.agents['s1/a1']).toBeUndefined();
    expect(done.history[0]).toMatchObject({ id: 's1/a1', endedAt: T0 + 3000 });
    expect(done.today.shipped).toBe(1);
  });
  test('tasks count created and completed', () => {
    const s = run([{ event: 'TaskCreated', ...b }, { event: 'TaskCreated', ...b }, { event: 'TaskCompleted', ...b }]);
    expect(s.agents['s1']?.tasks).toEqual({ done: 1, total: 2 });
  });
  test('Stop ends the turn: history and one shipped', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
    expect(s.agents['s1']).toBeUndefined();
    expect(s.history[0]).toMatchObject({ id: 's1', endedAt: T0 + 1000 });
    expect(s.today).toMatchObject({ shipped: 1, failed: 0 });
  });
  test('Stop while a subagent runs keeps the session', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...b, agentId: 'a1', agentType: 'Plan' }, { event: 'Stop', ...b }]);
    expect(s.agents['s1']).toBeDefined();
    expect(s.today.shipped).toBe(0);
  });
  test('StopFailure fails with the reason', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'StopFailure', ...b, error: 'rate_limit' }]);
    expect(s.history[0]).toMatchObject({ id: 's1', failReason: 'rate_limit' });
    expect(s.today.failed).toBe(1);
  });
  test('UserPromptSubmit brings an ended session back as the same session', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }, { event: 'UserPromptSubmit', ...b }]);
    expect(s.agents['s1']).toMatchObject({ id: 's1', lastStepAt: T0 + 2000 });
    expect(s.agents['s1']?.endedAt).toBeUndefined();
    expect(s.history.some((h) => h.id === 's1')).toBe(false);
  });
  test('SessionEnd removes the session and its subagents without counting', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...b, agentId: 'a1', agentType: 'Plan' }, { event: 'SessionEnd', ...b }]);
    expect(Object.keys(s.agents)).toEqual([]);
    expect(s.today).toMatchObject({ shipped: 0, failed: 0 });
  });
  test('history keeps the newest 50', () => {
    let s = EMPTY_HERD;
    for (let i = 0; i < 55; i++) s = run([{ event: 'SessionStart', sessionId: `s${String(i)}`, cwd: '/r' }, { event: 'Stop', sessionId: `s${String(i)}`, cwd: '/r' }], s);
    expect(s.history).toHaveLength(50);
    expect(s.history[0]?.id).toBe('s54');
  });
  test('today resets after local midnight', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
    const next = ev({ event: 'SessionStart', sessionId: 's2', cwd: '/r' }, s, new Date(2026, 10, 27, 0, 0, 1).getTime());
    expect(next.today).toMatchObject({ shipped: 0, failed: 0 });
  });
});

describe('applyAgentsPoll', () => {
  const polled = (over: Partial<PolledAgent> = {}): PolledAgent => ({ sessionId: 'p1', cwd: '/r/web', name: 'web-1', status: 'busy', startedAt: T0 - 5000, pid: 42, kind: 'interactive', ...over });
  test('records each polled session kind', () => {
    const s = applyAgentsPoll(EMPTY_HERD, [polled({ kind: 'background' })], T0, resolve);
    expect(s.kinds['p1']).toBe('background');
  });
  test('adds polled sessions with source poll', () => {
    const s = applyAgentsPoll(EMPTY_HERD, [polled()], T0, resolve);
    expect(s.agents['p1']).toMatchObject({ id: 'p1', name: 'web-1', startedAt: T0 - 5000, lastStepAt: T0 });
    expect(s.sources['p1']).toBe('poll');
    expect(s.pids['p1']).toBe(42);
  });
  test('idle polled session keeps its last step time', () => {
    const s1 = applyAgentsPoll(EMPTY_HERD, [polled({ status: 'idle' })], T0, resolve);
    expect(s1.agents['p1']?.lastStepAt).toBe(T0 - 5000);
    const s2 = applyAgentsPoll(s1, [polled({ status: 'busy' })], T0 + 3000, resolve);
    expect(s2.agents['p1']?.lastStepAt).toBe(T0 + 3000);
  });
  test('hook data wins: a hook session appears once and poll only adds the pid', () => {
    const hooked = ev({ event: 'PreToolUse', sessionId: 'p1', cwd: '/r/web', toolName: 'Bash', toolInput: { command: 'ls' } });
    const s = applyAgentsPoll(hooked, [polled({ name: 'other' })], T0 + 5000, resolve);
    expect(Object.keys(s.agents)).toEqual(['p1']);
    expect(s.agents['p1']).toMatchObject({ name: 'web', currentStep: 'Bash: ls', lastStepAt: T0 });
    expect(s.sources['p1']).toBe('hook');
    expect(s.pids['p1']).toBe(42);
  });
  test('a polled session missing from the next poll is removed; hook sessions stay', () => {
    const hooked = ev({ event: 'SessionStart', sessionId: 'h1', cwd: '/r' });
    const s1 = applyAgentsPoll(hooked, [polled()], T0, resolve);
    const s2 = applyAgentsPoll(s1, [], T0 + 3000, resolve);
    expect(Object.keys(s2.agents)).toEqual(['h1']);
  });
  test('a session the hooks already ended is not added back by the poll', () => {
    const ended = run([{ event: 'SessionStart', sessionId: 'p1', cwd: '/r' }, { event: 'Stop', sessionId: 'p1', cwd: '/r' }]);
    expect(applyAgentsPoll(ended, [polled({ status: 'idle' })], T0 + 5000, resolve).agents['p1']).toBeUndefined();
  });
});

describe('review fixes', () => {
  const polled: PolledAgent = { sessionId: 's1', cwd: '/r/api', name: 'poll-name', status: 'busy', startedAt: T0 - 5000, pid: 42, kind: 'interactive' };
  test('poll first, then a hook: the hook takes over and an empty poll keeps it', () => {
    const s1 = applyAgentsPoll(EMPTY_HERD, [polled], T0, resolve);
    const s2 = ev({ event: 'UserPromptSubmit', ...b, sessionTitle: 'Hook title' }, s1, T0 + 1000);
    expect(s2.sources['s1']).toBe('hook');
    const s3 = applyAgentsPoll(s2, [polled], T0 + 2000, resolve);
    expect(s3.agents['s1']?.name).toBe('Hook title');
    expect(applyAgentsPoll(s3, [], T0 + 3000, resolve).agents['s1']).toBeDefined();
  });
  test('idle_prompt after a finished turn does not revive it', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
    const after = ev({ event: 'Notification', ...b, message: 'waiting', notificationType: 'idle_prompt' }, s, T0 + 61_000);
    expect(after.agents['s1']).toBeUndefined();
    expect(after.history[0]?.id).toBe('s1');
  });
  test('an unknown SubagentStop after a finished turn does not revive it', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }, { event: 'SubagentStop', ...b, agentId: 'zz', agentType: 'X' }]);
    expect(s.agents['s1']).toBeUndefined();
  });
  test('a revived session starts without the old current step', () => {
    const s = run([{ event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: { command: 'ls' } }, { event: 'Stop', ...b }, { event: 'UserPromptSubmit', ...b }]);
    expect(s.agents['s1']?.currentStep).toBeUndefined();
  });
  test('Stop while a subagent runs ends the session when the last subagent stops', () => {
    const s = run([
      { event: 'SessionStart', ...b },
      { event: 'SubagentStart', ...b, agentId: 'a1', agentType: 'Plan' },
      { event: 'Stop', ...b },
      { event: 'SubagentStop', ...b, agentId: 'a1', agentType: 'Plan' },
    ]);
    expect(s.agents['s1']).toBeUndefined();
    expect(s.today.shipped).toBe(2);
  });
  test('a new prompt after Stop-with-subagent keeps the session running', () => {
    const s = run([
      { event: 'SessionStart', ...b },
      { event: 'SubagentStart', ...b, agentId: 'a1', agentType: 'Plan' },
      { event: 'Stop', ...b },
      { event: 'UserPromptSubmit', ...b },
      { event: 'SubagentStop', ...b, agentId: 'a1', agentType: 'Plan' },
    ]);
    expect(s.agents['s1']).toBeDefined();
  });
  test('StopFailure drops the session subagents', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...b, agentId: 'a1', agentType: 'Plan' }, { event: 'StopFailure', ...b, error: 'x' }]);
    expect(Object.keys(s.agents)).toEqual([]);
  });
  test('pruneStale drops subagents whose session is gone', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...b, agentId: 'a1', agentType: 'Plan' }]);
    const orphan: HerdState = { ...s, agents: { 's1/a1': s.agents['s1/a1'] ?? (() => { throw new Error('no sub'); })() } };
    expect(pruneStale(orphan, T0 + 5000, () => true).agents).toEqual({});
  });
  test('a new prompt clears needs-you', () => {
    const s = run([{ event: 'PermissionRequest', ...b, toolName: 'Bash', toolInput: {} }, { event: 'UserPromptSubmit', ...b }]);
    expect(s.agents['s1']?.question).toBeUndefined();
  });
});

describe('pruneStale', () => {
  test('removes a session quiet 10 minutes whose process is gone', () => {
    const s = applyAgentsPoll(EMPTY_HERD, [{ sessionId: 'p1', cwd: '/r', name: 'x', status: 'busy', startedAt: T0, pid: 7, kind: 'interactive' }], T0, resolve);
    expect(pruneStale(s, T0 + 9 * 60_000, () => false).agents['p1']).toBeDefined();
    expect(pruneStale(s, T0 + 10 * 60_000, () => true).agents['p1']).toBeDefined();
    expect(pruneStale(s, T0 + 10 * 60_000, () => false).agents['p1']).toBeUndefined();
  });
  test('a hook session with no known process is removed after 60 quiet minutes', () => {
    const s = ev({ event: 'SessionStart', ...b });
    expect(pruneStale(s, T0 + 59 * 60_000, () => false).agents['s1']).toBeDefined();
    expect(pruneStale(s, T0 + 60 * 60_000, () => false).agents['s1']).toBeUndefined();
  });
  test('an open ask keeps a session with no known process past 60 quiet minutes', () => {
    const asked = applyAskOpen(ev({ event: 'SessionStart', ...b }), 's1', { id: 'a1', spec: { kind: 'text', question: 'Name?' }, openedAt: T0 }, T0);
    if (asked === null) throw new Error('ask did not open');
    expect(pruneStale(asked, T0 + 2 * 60 * 60_000, () => false).agents['s1']).toBeDefined();
    const closed = applyAskClose(asked, 's1', 'a1', T0 + 1);
    expect(pruneStale(closed, T0 + 61 * 60_000, () => false).agents['s1']).toBeUndefined();
  });
});

describe('monitor link', () => {
  const URL_OK = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17';
  test('applyMonitorLink sets the link on a known session and refuses an unknown one', () => {
    const s = ev({ event: 'SessionStart', ...b });
    const withSub = ev({ event: 'SubagentStart', ...b, agentId: 'x', agentType: 'Explore' }, s);
    const linked = applyMonitorLink(withSub, 's1', URL_OK);
    expect(linked?.agents['s1']?.monitorUrl).toBe(URL_OK);
    expect(linked?.agents['s1/x']?.monitorUrl).toBeUndefined();
    expect(applyMonitorLink(s, 'nope', URL_OK)).toBeNull();
    expect(s.agents['s1']?.monitorUrl).toBeUndefined();
  });
  test('isHerdState accepts an agent with monitorUrl and rejects a non-string monitorUrl', () => {
    const s = ev({ event: 'SessionStart', ...b });
    const agent = s.agents['s1'];
    if (agent === undefined) throw new Error('no agent');
    expect(isHerdState({ ...s, agents: { s1: { ...agent, monitorUrl: URL_OK } } })).toBe(true);
    expect(isHerdState({ ...s, agents: { s1: { ...agent, monitorUrl: 5 } } })).toBe(false);
    expect(isHerdState({ ...s, history: [{ ...agent, monitorUrl: {} }] })).toBe(false);
  });
});

describe('task guide', () => {
  const prompt = (text: string, extra: Partial<Extract<HookEvent, { event: 'UserPromptSubmit' }>> = {}): HookEvent => ({ event: 'UserPromptSubmit', ...b, prompt: text, ...extra });
  const skill = (name: string, extra: { agentId?: string } = {}): HookEvent => ({ event: 'PreToolUse', ...b, ...extra, toolName: 'Skill', toolInput: { skill: name } });
  test('a session starts without the guide', () => {
    expect(ev({ event: 'SessionStart', ...b }).agents['s1']?.taskGuide).toBeUndefined();
  });
  test('applyTaskGuide sets it on a running session, not on its subagent, and leaves an unknown session alone', () => {
    const s = ev({ event: 'SubagentStart', ...b, agentId: 'x', agentType: 'Explore' }, ev({ event: 'SessionStart', ...b }));
    const guided = applyTaskGuide(s, 's1');
    expect(guided.agents['s1']?.taskGuide).toBe(true);
    expect(guided.agents['s1/x']?.taskGuide).toBeUndefined();
    expect(applyTaskGuide(s, 'nope')).toBe(s);
    expect(applyTaskGuide(guided, 's1')).toBe(guided);
  });
  test('applyTaskGuide sets it on an idle session in history', () => {
    const idle = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
    expect(idle.agents['s1']).toBeUndefined();
    expect(applyTaskGuide(idle, 's1').history.find((h) => h.id === 's1')?.taskGuide).toBe(true);
  });
  test('the guide moves to history with the session', () => {
    const idle = ev({ event: 'Stop', ...b }, applyTaskGuide(ev({ event: 'SessionStart', ...b }), 's1'), T0 + 1000);
    expect(idle.history.find((h) => h.id === 's1')?.taskGuide).toBe(true);
  });
  test('the user typing /herd:monitor sets it', () => {
    expect(ev(prompt('/herd:monitor')).agents['s1']?.taskGuide).toBe(true);
    expect(ev(prompt('  /herd:monitor track the plan')).agents['s1']?.taskGuide).toBe(true);
  });
  test('the expanded form Claude Code writes for a typed command sets it too', () => {
    // As the transcript stores a typed `/herd:monitor`.
    expect(ev(prompt('<command-message>herd:monitor</command-message>\n<command-name>/herd:monitor</command-name>')).agents['s1']?.taskGuide).toBe(true);
    expect(ev(prompt('<command-name>/herd:monitors</command-name>')).agents['s1']?.taskGuide).toBeUndefined();
  });
  test('other prompts, and a subagent prompt, do not set it', () => {
    for (const text of ['please run /herd:monitor', '/herd:monitors', '/herd', '/monitor']) expect(ev(prompt(text)).agents['s1']?.taskGuide, text).toBeUndefined();
    const s = ev({ event: 'SessionStart', ...b });
    expect(ev(prompt('/herd:monitor', { agentId: 'x' }), s).agents['s1']?.taskGuide).toBeUndefined();
  });
  test('the session loading the herd:monitor skill sets it; another skill or a subagent does not', () => {
    expect(ev(skill('herd:monitor')).agents['s1']?.taskGuide).toBe(true);
    expect(ev(skill('superpowers:brainstorming')).agents['s1']?.taskGuide).toBeUndefined();
    expect(ev(skill('herd:monitor', { agentId: 'x' })).agents['s1']?.taskGuide).toBeUndefined();
  });
  test('isHerdState rejects a taskGuide that is not true', () => {
    const agent = ev({ event: 'SessionStart', ...b }).agents['s1'];
    if (agent === undefined) throw new Error('no agent');
    const s = ev({ event: 'SessionStart', ...b });
    expect(isHerdState({ ...s, agents: { s1: { ...agent, taskGuide: true } } })).toBe(true);
    expect(isHerdState({ ...s, agents: { s1: { ...agent, taskGuide: 'yes' } } })).toBe(false);
    expect(isHerdState({ ...s, history: [{ ...agent, taskGuide: false }] })).toBe(false);
  });
});

describe('task text', () => {
  const prompt = (text: string, extra: Partial<Extract<HookEvent, { event: 'UserPromptSubmit' }>> = {}): HookEvent => ({ event: 'UserPromptSubmit', ...b, prompt: text, ...extra });
  test('a main-session prompt sets task to its excerpt, and a second one replaces it', () => {
    const first = run([prompt('fix the bug\n\nplease')]);
    expect(first.agents['s1']?.task).toBe('fix the bug\nplease');
    expect(ev(prompt('now the tests'), first, T0 + 5000).agents['s1']?.task).toBe('now the tests');
  });
  test('an empty prompt keeps the old task', () => {
    const first = run([prompt('fix the bug')]);
    expect(ev(prompt('  \n'), first, T0 + 5000).agents['s1']?.task).toBe('fix the bug');
    expect(ev({ event: 'UserPromptSubmit', ...b }, first, T0 + 5000).agents['s1']?.task).toBe('fix the bug');
  });
  test('a subagent prompt does not change task', () => {
    const first = run([prompt('fix the bug')]);
    expect(ev(prompt('sub work', { agentId: 'x' }), first, T0 + 5000).agents['s1']?.task).toBe('fix the bug');
  });
  test('applyTaskSummary sets task on a running session and cuts it to 2 lines and 140 characters', () => {
    const s = run([{ event: 'SessionStart', ...b }]);
    expect(applyTaskSummary(s, 's1', '  Fix login  ').agents['s1']?.task).toBe('Fix login');
    expect(applyTaskSummary(s, 's1', 'a\n\nb\nc').agents['s1']?.task).toBe('a\nb');
    expect(applyTaskSummary(s, 's1', 'y'.repeat(300)).agents['s1']?.task).toHaveLength(140);
  });
  test('a long summary is cut at a word boundary and ends with …, never mid-word or after a space', () => {
    const s = run([{ event: 'SessionStart', ...b }]);
    const task = applyTaskSummary(s, 's1', 'refactor '.repeat(30)).agents['s1']?.task ?? '';
    expect(task.length).toBeLessThanOrEqual(140);
    expect(task).toMatch(/ refactor…$/);
    expect(task).not.toMatch(/\s…$/);
    // Two lines: the newline is a boundary too, and no whitespace is left before the ….
    const two = applyTaskSummary(s, 's1', `Fix the login flow\n${'and the signup page '.repeat(10)}`).agents['s1']?.task ?? '';
    expect(two.startsWith('Fix the login flow\nand the signup page')).toBe(true);
    expect(two.length).toBeLessThanOrEqual(140);
    expect(two).toMatch(/\S…$/);
    // One word longer than the room is cut inside it, still with the ….
    const word = applyTaskSummary(s, 's1', 'y'.repeat(300)).agents['s1']?.task ?? '';
    expect(word).toBe(`${'y'.repeat(139)}…`);
  });
  test('a cut never splits a surrogate pair', () => {
    const s = run([{ event: 'SessionStart', ...b }]);
    const task = applyTaskSummary(s, 's1', `${'a'.repeat(138)}😀${'b'.repeat(10)}`).agents['s1']?.task ?? '';
    expect(task).toBe(`${'a'.repeat(138)}…`);
    expect(task).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
    // A text that fits is kept whole, emoji and all.
    expect(applyTaskSummary(s, 's1', 'Ship it 😀').agents['s1']?.task).toBe('Ship it 😀');
  });
  test('applyTaskSummary sets task on a session in history', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
    expect(s.agents['s1']).toBeUndefined();
    expect(applyTaskSummary(s, 's1', 'Fix login').history[0]?.task).toBe('Fix login');
  });
  test('applyTaskSummary changes nothing for empty text or an unknown session', () => {
    const s = run([{ event: 'SessionStart', ...b }]);
    expect(applyTaskSummary(s, 's1', ' \n ')).toBe(s);
    expect(applyTaskSummary(s, 'nope', 'x')).toBe(s);
  });
  test('isHerdState rejects a task that is not a string', () => {
    const s = run([{ event: 'SessionStart', ...b }]);
    const agent = s.agents['s1'];
    if (agent === undefined) throw new Error('no agent');
    expect(isHerdState({ ...s, agents: { s1: { ...agent, task: 'x' } } })).toBe(true);
    expect(isHerdState({ ...s, agents: { s1: { ...agent, task: 5 } } })).toBe(false);
  });
});

describe('closed sessions', () => {
  test('SessionEnd marks an idle history session closed; a revive clears it', () => {
    const closed = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }, { event: 'SessionEnd', ...b }]);
    expect(closed.history[0]?.closedAt).toBe(T0 + 2000);
    expect(run([{ event: 'SessionStart', ...b }], closed).agents['s1']).not.toHaveProperty('closedAt');
  });
  test('SessionEnd then a poll with the same pid keeps the closed session out of the idle list', () => {
    const closed = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }, { event: 'SessionEnd', ...b }]);
    const polled: PolledAgent = { sessionId: 's1', cwd: '/r/api', name: 'n', status: 'idle', startedAt: T0, pid: 42, kind: 'interactive' };
    const after = applyAgentsPoll(closed, [polled], T0 + 1_000_000, resolve);
    expect(after.pids['s1']).toBe(42);
    const view = buildView(after, { grouping: 'flat', order: 'needs', filter: '', pinned: new Set() }, T0 + 1_000_000);
    expect(view.groups.flatMap((g) => g.ribbons)).toEqual([]);
  });
  test('isHerdState accepts old saved data that still has pageRequestedAt', () => {
    const s = ev({ event: 'SessionStart', ...b });
    const agent = s.agents['s1'];
    if (agent === undefined) throw new Error('no agent');
    expect(isHerdState({ ...s, agents: { s1: { ...agent, pageRequestedAt: T0 } } })).toBe(true);
    expect(isHerdState({ ...s, history: [{ ...agent, pageRequestedAt: 'soon' }] })).toBe(true);
  });
});

describe('asks', () => {
  const ask: Ask = { id: 'a1', spec: { kind: 'text', question: 'Which name?' }, openedAt: T0 + 5 };
  const open = (state: HerdState): HerdState => {
    const next = applyAskOpen(state, 's1', ask, T0 + 5);
    if (next === null) throw new Error('ask did not open');
    return next;
  };
  const running = (): HerdState => ev({ event: 'SessionStart', ...b });

  test('applyAskOpen sets the ask, the question and the wait start', () => {
    const a = open(running()).agents['s1'];
    expect(a?.ask?.id).toBe('a1');
    expect(a?.question).toBe('Which name?');
    expect(a?.waitingSince).toBe(T0 + 5);
  });
  test('applyAskOpen refuses an unknown session and a subagent', () => {
    const withSub = ev({ event: 'SubagentStart', ...b, agentId: 'x' }, running());
    expect(applyAskOpen(withSub, 'nope', ask, T0)).toBeNull();
    expect(applyAskOpen(withSub, 's1/x', ask, T0)).toBeNull();
  });
  test('applyAskOpen brings a session from history back to running', () => {
    const ended = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
    expect(ended.history[0]?.id).toBe('s1');
    const s = open(ended);
    expect(s.history).toHaveLength(0);
    expect(s.agents['s1']).toMatchObject({ id: 's1', ask: { id: 'a1' }, question: 'Which name?' });
    expect(s.agents['s1']?.endedAt).toBeUndefined();
    expect(s.sources['s1']).toBe('hook');
  });
  test('Stop with an open ask keeps the session until the ask closes', () => {
    const stopped = ev({ event: 'Stop', ...b }, open(running()));
    expect(stopped.agents['s1']).toBeDefined();
    expect(stopped.turnEnded['s1']).toBe(true);
    expect(stopped.history.find((h) => h.id === 's1')).toBeUndefined();
    const closed = applyAskClose(stopped, 's1', 'a1', T0 + 10);
    expect(closed.agents['s1']).toBeUndefined();
    expect(closed.history[0]?.id).toBe('s1');
    expect(closed.history[0]?.ask).toBeUndefined();
    expect(closed.turnEnded['s1']).toBeUndefined();
  });
  test('applyAskClose with the turn still running clears the ask and the question', () => {
    const closed = applyAskClose(open(running()), 's1', 'a1', T0 + 10);
    const a = closed.agents['s1'];
    expect(a).toBeDefined();
    expect(a?.ask).toBeUndefined();
    expect(a?.question).toBeUndefined();
    expect(a?.waitingSince).toBeUndefined();
  });
  test('applyAskClose waits for a running subagent after the turn ended', () => {
    const withSub = ev({ event: 'SubagentStart', ...b, agentId: 'x' }, open(running()));
    const closed = applyAskClose(ev({ event: 'Stop', ...b }, withSub), 's1', 'a1', T0 + 10);
    expect(closed.agents['s1']).toBeDefined();
    expect(ev({ event: 'SubagentStop', ...b, agentId: 'x' }, closed).agents['s1']).toBeUndefined();
  });
  test('applyAskClose with a stale id returns the same state', () => {
    const s = open(running());
    expect(applyAskClose(s, 's1', 'old', T0 + 10)).toBe(s);
    expect(applyAskClose(s, 'nope', 'a1', T0 + 10)).toBe(s);
  });
  describe('blocked tasks', () => {
    /** A running session with task 1 blocked (with a reason), task 2 in review and task 3 pending. */
    const withTasks = (): HerdState => {
      const items = [
        { id: '1', title: 'Pick a name', status: 'blocked', note: 'Waiting for your choice' },
        { id: '2', title: 'Review', status: 'review' },
        { id: '3', title: 'Ship' },
      ] as const;
      const next = applyTaskItems(running(), 's1', items, T0 + 1);
      if (typeof next === 'string') throw new Error(`tasks did not apply: ${next}`);
      return next;
    };
    const states = (state: HerdState): (string | undefined)[] => (state.agents['s1'] ?? state.history[0])?.taskList?.map((row) => row.state) ?? [];

    test('applyAskClose moves a blocked task back to running and drops its blocked reason', () => {
      const closed = applyAskClose(open(withTasks()), 's1', 'a1', T0 + 10);
      const row = closed.agents['s1']?.taskList?.[0];
      expect(row).toMatchObject({ id: '1', state: 'running', since: T0 + 10 });
      expect(row?.blockedReason).toBeUndefined();
    });
    test('applyAskClose leaves tasks that are not blocked as they were', () => {
      const opened = open(withTasks());
      const closed = applyAskClose(opened, 's1', 'a1', T0 + 10);
      expect(states(closed)).toEqual(['running', 'review', 'pending']);
      expect(closed.agents['s1']?.taskList?.slice(1)).toEqual(opened.agents['s1']?.taskList?.slice(1));
    });
    test('applyAskClose unblocks the tasks of a session that ends on the close', () => {
      const stopped = ev({ event: 'Stop', ...b }, open(withTasks()));
      const closed = applyAskClose(stopped, 's1', 'a1', T0 + 10);
      expect(closed.agents['s1']).toBeUndefined();
      expect(states(closed)).toEqual(['running', 'review', 'pending']);
    });
    test('an ask replaced by a newer one keeps the task blocked when the old one closes', () => {
      const replaced = applyAskOpen(open(withTasks()), 's1', { ...ask, id: 'a2' }, T0 + 6);
      if (replaced === null) throw new Error('ask did not open');
      expect(states(applyAskClose(replaced, 's1', 'a1', T0 + 10))).toEqual(['blocked', 'review', 'pending']);
    });
    test('applyAskClose gives no task list to a session that has none', () => {
      const closed = applyAskClose(open(running()), 's1', 'a1', T0 + 10);
      expect(closed.agents['s1']?.taskList).toBeUndefined();
      expect(closed.agents['s1']?.tasks).toBeUndefined();
    });
  });
  test('a tool step while an ask is open keeps the ask question and wait start', () => {
    const a = ev({ event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: { command: 'ls' } }, open(running()), T0 + 20).agents['s1'];
    expect(a?.currentStep).toBe('Bash: ls');
    expect(a?.question).toBe('Which name?');
    expect(a?.waitingSince).toBe(T0 + 5);
  });
  test('after a permission prompt during an ask, the next step brings the ask question back', () => {
    const asked = ev({ event: 'PermissionRequest', ...b, toolName: 'Bash', toolInput: { command: 'rm' } }, open(running()), T0 + 10);
    expect(asked.agents['s1']?.question).toBe('Allow Bash: rm?');
    const a = ev({ event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: { command: 'rm' } }, asked, T0 + 20).agents['s1'];
    expect(a?.question).toBe('Which name?');
    // The wait counts from when the ask opened, not from the permission prompt.
    expect(a?.waitingSince).toBe(T0 + 5);
    const denied = ev({ event: 'PermissionDenied', ...b, toolName: 'Bash', toolInput: { command: 'rm' } }, asked, T0 + 20).agents['s1'];
    expect(denied?.question).toBe('Which name?');
    expect(denied?.waitingSince).toBe(T0 + 5);
  });
  test('a new prompt while an ask is open keeps the ask and its question', () => {
    const a = ev({ event: 'UserPromptSubmit', ...b }, open(running()), T0 + 20).agents['s1'];
    expect(a?.ask?.id).toBe('a1');
    expect(a?.question).toBe('Which name?');
    expect(a?.waitingSince).toBe(T0 + 5);
  });
  test('a failed turn does not keep the ask in history', () => {
    const failed = ev({ event: 'StopFailure', ...b, error: 'boom' }, open(running()));
    expect(failed.history[0]?.ask).toBeUndefined();
  });
  test('isHerdState rejects an ask that is not an object with a string id', () => {
    const agent = open(running()).agents['s1'];
    const s = running();
    if (agent === undefined) throw new Error('no agent');
    expect(isHerdState({ ...s, agents: { s1: agent } })).toBe(true);
    expect(isHerdState({ ...s, agents: { s1: { ...agent, ask: 'x' } } })).toBe(false);
    expect(isHerdState({ ...s, agents: { s1: { ...agent, ask: { id: 5 } } } })).toBe(false);
  });
});

describe('task tools feed the task list', () => {
  const MIN = 60_000;
  const post = (taskChange: TaskChange, extra: Partial<{ agentId: string }> = {}): HookEvent => ({ event: 'PostToolUse', ...b, ...extra, toolName: 'TaskCreate', toolInput: {}, taskChange });
  const create: TaskChange = { kind: 'native', id: '1', status: 'pending', subject: 'Write docs' };
  const started = (): HerdState => ev({ event: 'SessionStart', ...b });

  test('a task change updates taskList and sets tasks from the counts', () => {
    const s = ev(post({ kind: 'native', id: '1', status: 'completed', subject: 'Write docs' }), ev(post(create), started(), T0 + 1), T0 + 2);
    const a = s.agents['s1'];
    expect(a?.taskList).toMatchObject([{ id: '1', subject: 'Write docs', state: 'done' }]);
    expect(a?.tasks).toEqual({ done: 1, total: 1 });
  });
  test('the same event from a subagent leaves taskList unchanged', () => {
    const s = ev(post(create, { agentId: 'a1' }), started(), T0 + 1);
    expect(s.agents['s1']?.taskList).toBeUndefined();
    expect(s.agents['s1']?.tasks).toBeUndefined();
  });
  test('TaskCreated while taskList is set does not change tasks', () => {
    const withList = ev(post(create), started(), T0 + 1);
    const s = ev({ event: 'TaskCreated', ...b, taskId: '2' }, withList, T0 + 2);
    expect(s.agents['s1']?.tasks).toEqual({ done: 0, total: 1 });
    const done = ev({ event: 'TaskCompleted', ...b, taskId: '1' }, withList, T0 + 2);
    expect(done.agents['s1']?.tasks).toEqual({ done: 0, total: 1 });
  });
  test('TaskCreated without taskList counts as before', () => {
    expect(ev({ event: 'TaskCreated', ...b }, started()).agents['s1']?.tasks).toEqual({ done: 0, total: 1 });
  });
  test('PostToolUse does not add a tool call', () => {
    expect(ev(post(create), started()).agents['s1']?.toolCalls).toBe(0);
  });
  test('PostToolUse does not create or revive a session', () => {
    expect(ev(post(create)).agents['s1']).toBeUndefined();
    const ended = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
    const s = ev(post(create), ended);
    expect(s.agents['s1']).toBeUndefined();
    expect(s.history[0]?.taskList).toBeUndefined();
  });

  test.each<[string, HookEvent]>([
    ['PreToolUse', { event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: { command: 'ls' } }],
    ['UserPromptSubmit', { event: 'UserPromptSubmit', ...b }],
    ['PostToolUseFailure', { event: 'PostToolUseFailure', ...b, toolName: 'Bash', toolInput: {} }],
    ['subagent PreToolUse', { event: 'PreToolUse', ...b, agentId: 'a1', toolName: 'Bash', toolInput: {} }],
    ['subagent PostToolUseFailure', { event: 'PostToolUseFailure', ...b, agentId: 'a1', toolName: 'Bash', toolInput: {} }],
  ])('%s marks the session timeline working', (_name, event) => {
    const s = ev(event, started(), T0 + 5 * MIN);
    expect(s.agents['s1']?.timeline?.working).toEqual([[Math.floor((T0 + 5 * MIN) / MIN), Math.floor((T0 + 5 * MIN) / MIN)]]);
  });

  test('a permission wait closed by the next step adds a waiting run', () => {
    const asked = ev({ event: 'PermissionRequest', ...b, toolName: 'Bash', toolInput: {} }, started(), T0);
    const s = ev({ event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: {} }, asked, T0 + 3 * MIN);
    const m = Math.floor(T0 / MIN);
    expect(s.agents['s1']?.timeline?.waiting).toEqual([[m, m + 3]]);
  });
  test('an ask opened and closed adds a waiting run', () => {
    const ask: Ask = { id: 'a1', spec: { kind: 'text', question: 'Which?' }, openedAt: T0 };
    const opened = applyAskOpen(started(), 's1', ask, T0);
    if (opened === null) throw new Error('ask did not open');
    const m = Math.floor(T0 / MIN);
    expect(applyAskClose(opened, 's1', 'a1', T0 + 2 * MIN).agents['s1']?.timeline?.waiting).toEqual([[m, m + 2]]);
  });
  test('a session that ends while waiting closes the run at endedAt', () => {
    const asked = ev({ event: 'PermissionRequest', ...b, toolName: 'Bash', toolInput: {} }, started(), T0);
    const ended = ev({ event: 'Stop', ...b }, asked, T0 + 4 * MIN);
    const m = Math.floor(T0 / MIN);
    expect(ended.history[0]?.timeline?.waiting).toEqual([[m, m + 4]]);
  });
  test('an ask kept open across a step adds no waiting run yet', () => {
    const ask: Ask = { id: 'a1', spec: { kind: 'text', question: 'Which?' }, openedAt: T0 };
    const opened = applyAskOpen(started(), 's1', ask, T0);
    if (opened === null) throw new Error('ask did not open');
    const s = ev({ event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: {} }, opened, T0 + 2 * MIN);
    expect(s.agents['s1']?.timeline?.waiting ?? []).toEqual([]);
  });

  test('applyTaskReport sets a task state and the counts', () => {
    const s = applyTaskReport(started(), 's1', '7', 'done', 'finished', T0 + 1);
    expect(s?.agents['s1']?.taskList).toMatchObject([{ id: '7', state: 'done', note: 'finished' }]);
    expect(s?.agents['s1']?.tasks).toEqual({ done: 1, total: 1 });
  });
  test('applyTaskReport is null for an unknown or history-only session', () => {
    expect(applyTaskReport(EMPTY_HERD, 'nope', '1', 'done', undefined, T0)).toBeNull();
    const ended = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
    expect(applyTaskReport(ended, 's1', '1', 'done', undefined, T0)).toBeNull();
  });
  describe('applyTaskItems', () => {
    test('is unknown-session for an unknown or history-only session', () => {
      expect(applyTaskItems(EMPTY_HERD, 'nope', [{ id: '1', title: 'A' }], T0)).toBe('unknown-session');
      const ended = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
      expect(applyTaskItems(ended, 's1', [{ id: '1', title: 'A' }], T0)).toBe('unknown-session');
    });
    test('a new id without a title asks for a resend and changes nothing', () => {
      const s = started();
      expect(applyTaskItems(s, 's1', [{ id: '1', status: 'running' }], T0)).toBe('resend');
    });
    test('a known row without a subject needs a title', () => {
      const s = started();
      const session = s.agents['s1'];
      if (session === undefined) throw new Error('setup');
      const bare: HerdState = { ...s, agents: { s1: { ...session, taskList: [{ id: '1', state: 'pending', since: T0, reviewRounds: 0 }] } } };
      expect(applyTaskItems(bare, 's1', [{ id: '1', status: 'running' }], T0)).toBe('resend');
      const next = applyTaskItems(bare, 's1', [{ id: '1', title: 'A', status: 'running' }], T0);
      expect(next).not.toBe('resend');
      expect(next === 'resend' || next === 'unknown-session' ? undefined : next.agents['s1']?.taskList).toMatchObject([{ id: '1', subject: 'A', state: 'running' }]);
    });
    test('applies nothing when one item needs a resend', () => {
      const known = applyTaskItems(started(), 's1', [{ id: '1', title: 'A' }], T0);
      if (known === 'resend' || known === 'unknown-session') throw new Error('setup');
      expect(applyTaskItems(known, 's1', [{ id: '1', status: 'done' }, { id: '2', status: 'done' }], T0 + 1)).toBe('resend');
    });
    test('a group whose last row leaves is kept in pastGroups', () => {
      const first = applyTaskItems(started(), 's1', [{ id: '1', title: 'A', group: 'M5', status: 'done' }, { id: '2', title: 'B', group: 'M6' }], T0);
      if (first === 'resend' || first === 'unknown-session') throw new Error('setup');
      expect(first.agents['s1']?.pastGroups).toBeUndefined();
      const next = applyTaskItems(first, 's1', [{ id: '1', status: 'deleted' }], T0 + 1);
      if (next === 'resend' || next === 'unknown-session') throw new Error('unexpected');
      expect(next.agents['s1']?.pastGroups).toEqual([{ name: 'M5', done: 1, total: 1 }]);
    });
    test('a valid call sets the list and the counts', () => {
      const next = applyTaskItems(started(), 's1', [{ id: '1', title: 'A', status: 'done' }, { id: '2', title: 'B' }], T0 + 1);
      if (next === 'resend' || next === 'unknown-session') throw new Error('unexpected');
      expect(next.agents['s1']?.taskList).toMatchObject([{ id: '1', subject: 'A', state: 'done' }, { id: '2', subject: 'B', state: 'pending' }]);
      expect(next.agents['s1']?.tasks).toEqual({ done: 1, total: 2 });
    });
    test('a deleted item needs no title', () => {
      const known = applyTaskItems(started(), 's1', [{ id: '1', title: 'A' }], T0);
      if (known === 'resend' || known === 'unknown-session') throw new Error('setup');
      const next = applyTaskItems(known, 's1', [{ id: '1', status: 'deleted' }, { id: '7', status: 'deleted' }], T0 + 1);
      if (next === 'resend' || next === 'unknown-session') throw new Error('unexpected');
      expect(next.agents['s1']?.taskList).toEqual([]);
    });
  });
  test('applyCommits sets the count on a running session and ignores others', () => {
    expect(applyCommits(started(), 's1', 3).agents['s1']?.commits).toBe(3);
    expect(applyCommits(EMPTY_HERD, 'nope', 3)).toBe(EMPTY_HERD);
  });

  describe('real work only', () => {
    const tool = (toolName: string, toolInput: Record<string, string> = {}): HookEvent => ({ event: 'PreToolUse', ...b, toolName, toolInput });
    const minute = Math.floor(T0 / 60_000);
    test('upkeep tools do not mark the minute', () => {
      const s = run([tool('ArtifactData'), tool('Bash', { command: 'node "/h/herd/1.4.0/scripts/task-state.mjs" s 1 review' })]);
      expect(s.agents['s1']?.timeline?.working ?? []).toEqual([]);
      expect(s.agents['s1']?.timeline?.detail ?? []).toEqual([]);
    });
    test('a real tool marks the minute with its kind', () => {
      const s = run([tool('Edit'), tool('Edit'), tool('Bash', { command: 'ls' })]);
      expect(s.agents['s1']?.timeline?.detail).toEqual([{ minute, kinds: { editing: 2, commands: 1 }, agents: 0 }]);
    });
    test('subagent tool use counts agents', () => {
      const sub = (agentId: string): HookEvent => ({ event: 'SubagentStart', ...b, agentId });
      const s = run([sub('a'), sub('b'), { ...tool('Read'), agentId: 'a' }, { ...tool('Grep'), agentId: 'b' }]);
      expect(s.agents['s1']?.timeline?.detail).toEqual([{ minute, kinds: { reading: 2 }, agents: 2 }]);
    });
    test('PostToolUse of a task tool no longer marks the minute', () => {
      const change: TaskChange = { kind: 'native', id: '1', status: 'in_progress', subject: 'A' };
      const s = run([{ event: 'SessionStart', ...b }, { event: 'PostToolUse', ...b, toolName: 'TaskUpdate', toolInput: {}, taskChange: change }]);
      expect(s.agents['s1']?.timeline?.working ?? []).toEqual([]);
      expect(s.agents['s1']?.taskList?.[0]?.state).toBe('running');
    });
    test('marks every running or fixing task', () => {
      const report = (id: string, st: 'running' | 'fixing' | 'pending' | 'done'): HookEvent => ({ event: 'PostToolUse', ...b, toolName: 'x', toolInput: {}, taskChange: { kind: 'report', id, state: st } });
      const s = run([{ event: 'SessionStart', ...b }, report('1', 'running'), report('2', 'fixing'), report('3', 'pending'), report('4', 'done'), tool('Read')]);
      const list = s.agents['s1']?.taskList ?? [];
      const work = (id: string) => list.find((t) => t.id === id)?.work;
      expect(work('1')).toEqual([[minute, minute]]);
      expect(work('2')).toEqual([[minute, minute]]);
      expect(work('3')).toBeUndefined();
      expect(work('4')).toBeUndefined();
    });
    test('prompt marks busy with no kind', () => {
      const s = ev({ event: 'UserPromptSubmit', ...b });
      expect(s.agents['s1']?.timeline?.working).toEqual([[minute, minute]]);
      expect(s.agents['s1']?.timeline?.detail).toEqual([{ minute, kinds: {}, agents: 0 }]);
    });
  });
});

describe('task picture data', () => {
  const bg = (id: string, description: string, command = 'make verify'): HookEvent => ({ event: 'PreToolUse', ...b, toolName: 'Bash', toolUseId: id, toolInput: { command, description, run_in_background: true } });
  const call = (id: string, d: string, type = 'general-purpose'): HookEvent => ({ event: 'PreToolUse', ...b, toolName: 'Agent', toolUseId: id, toolInput: { description: d, subagent_type: type } });
  const working: TaskChange = { kind: 'items', items: [{ id: 'T6', status: 'running', title: 'Final review' }] };
  test('a background Bash becomes a running shell job; Herd jobs and foreground Bash do not', () => {
    const s = run([{ event: 'SessionStart', ...b }, bg('u1', '[x] Verify'), bg('u2', 'Ask', 'node /p/herd/1.8.1/scripts/ask.mjs s1 {}'), { event: 'PreToolUse', ...b, toolName: 'Bash', toolUseId: 'u3', toolInput: { command: 'ls' } }]);
    expect(s.agents['s1']?.shellJobs).toEqual([expect.objectContaining({ toolUseId: 'u1', label: '[x] Verify', state: 'running' })]);
  });
  test('a shell job takes its label and link from a tag; an empty label falls back to the description, then the command', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'PostToolUse', ...b, toolName: 'TaskCreate', toolInput: {}, taskChange: working }, bg('u1', '[T6] Verify'), bg('u2', '[T6]'), bg('u3', '', 'make lint')]);
    expect(s.agents['s1']?.shellJobs).toEqual([
      expect.objectContaining({ toolUseId: 'u1', label: 'Verify', link: { taskId: 'T6', by: 'tag' }, startedAt: T0 + 2000 }),
      expect.objectContaining({ toolUseId: 'u2', label: '[T6]', link: { taskId: 'T6', by: 'tag' } }),
      expect.objectContaining({ toolUseId: 'u3', label: 'make lint', link: { taskId: 'T6', by: 'guess' } }),
    ]);
  });
  test('Stop with a running shell job defers the end; the job end ends the session', () => {
    let s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify'), { event: 'Stop', ...b }]);
    expect(s.agents['s1']).toBeDefined();
    expect(hasRunningWork(s, 's1')).toBe(true);
    s = applyShellJobId(s, 's1', 'u1', 'job1');
    s = applyShellJobEnd(s, 's1', 'job1', { state: 'done', exitCode: 0 }, T0 + 9000);
    expect(s.agents['s1']).toBeUndefined();
    expect(s.history[0]?.shellJobs?.[0]).toMatchObject({ jobId: 'job1', state: 'done', exitCode: 0, endedAt: T0 + 9000 });
  });
  test('a job end on a session still in its turn keeps the session running', () => {
    let s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify')]);
    s = applyShellJobEnd(applyShellJobId(s, 's1', 'u1', 'job1'), 's1', 'job1', { state: 'failed', exitCode: 2 }, T0 + 5000);
    expect(s.agents['s1']?.shellJobs?.[0]).toMatchObject({ state: 'failed', exitCode: 2, endedAt: T0 + 5000 });
    expect(hasRunningWork(s, 's1')).toBe(false);
  });
  test('a job end does not overwrite a job that already ended; unknown ids change nothing', () => {
    let s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify')]);
    s = applyShellJobId(s, 's1', 'u1', 'job1');
    s = ev({ event: 'PreToolUse', ...b, toolName: 'TaskStop', toolInput: { task_id: 'job1' } }, s, T0 + 3000);
    const stopped = applyShellJobEnd(s, 's1', 'job1', { state: 'failed' }, T0 + 4000);
    expect(stopped.agents['s1']?.shellJobs?.[0]).toMatchObject({ state: 'stopped', endedAt: T0 + 3000 });
    expect(applyShellJobEnd(s, 's1', 'nope', { state: 'done', exitCode: 0 }, T0)).toBe(s);
    expect(applyShellJobId(s, 'nope', 'u1', 'job1')).toBe(s);
  });
  test('two Agent calls of one type pair with two SubagentStarts in call order', () => {
    const s = run([{ event: 'SessionStart', ...b }, call('a1', 'First'), call('a2', 'Second'), { event: 'SubagentStart', ...b, agentId: 'x', agentType: 'general-purpose' }, { event: 'SubagentStart', ...b, agentId: 'y', agentType: 'general-purpose' }]);
    expect(s.agents['s1/x']?.description).toBe('First');
    expect(s.agents['s1/y']?.description).toBe('Second');
    expect(s.agents['s1']?.agentCalls).toEqual([]);
  });
  test('a subagent takes the link of its call; a subagent with no call is guessed from the working task', () => {
    const s = run([{ event: 'SessionStart', ...b }, { event: 'PostToolUse', ...b, toolName: 'TaskCreate', toolInput: {}, taskChange: working }, call('a1', '[T6] Review', 'Explore'), { event: 'SubagentStart', ...b, agentId: 'x', agentType: 'Explore' }, { event: 'SubagentStart', ...b, agentId: 'y', agentType: 'Plan' }]);
    expect(s.agents['s1/x']).toMatchObject({ description: 'Review', link: { taskId: 'T6', by: 'tag' } });
    expect(s.agents['s1/y']?.link).toEqual({ taskId: 'T6', by: 'guess' });
    expect(s.agents['s1/y']?.description).toBeUndefined();
  });
  test('TaskStop stops the job, with no exit code', () => {
    let s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify')]);
    s = applyShellJobId(s, 's1', 'u1', 'job1');
    s = ev({ event: 'PreToolUse', ...b, toolName: 'TaskStop', toolInput: { task_id: 'job1' } }, s, T0 + 7000);
    const job = s.agents['s1']?.shellJobs?.[0];
    expect(job).toMatchObject({ state: 'stopped', endedAt: T0 + 7000 });
    expect(job).not.toHaveProperty('exitCode');
  });
  test('SessionEnd stops running jobs with no exit code and keeps the session in history', () => {
    const s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify'), { event: 'Stop', ...b }, { event: 'SessionEnd', ...b }]);
    expect(s.agents['s1']).toBeUndefined();
    const job = s.history[0]?.shellJobs?.[0];
    expect(job).toMatchObject({ state: 'stopped', endedAt: T0 + 3000 });
    expect(job).not.toHaveProperty('exitCode');
    expect(s.history[0]?.closedAt).toBe(T0 + 3000);
    expect(s.today.shipped).toBe(0);
  });
  test('a failed turn stops its running jobs', () => {
    const s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify'), { event: 'StopFailure', ...b }]);
    expect(s.history[0]?.shellJobs?.[0]).toMatchObject({ state: 'stopped', endedAt: T0 + 2000 });
  });
  test('a session whose Claude process is gone stops its running jobs', () => {
    const s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify'), { event: 'Stop', ...b }]);
    const pruned = pruneStale({ ...s, pids: { s1: 42 } }, T0 + 2000 + 10 * 60_000, () => false);
    expect(pruned.agents['s1']).toBeUndefined();
    expect(pruned.history[0]?.shellJobs?.[0]).toMatchObject({ state: 'stopped', endedAt: T0 + 2000 + 10 * 60_000 });
  });
  test('a denied background Bash leaves no job, so the next Stop ends the session', () => {
    const s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify'), { event: 'PermissionDenied', ...b, toolName: 'Bash', toolUseId: 'u1', toolInput: { command: 'make verify', run_in_background: true } }]);
    expect(s.agents['s1']?.shellJobs).toEqual([]);
    expect(ev({ event: 'Stop', ...b }, s, T0 + 5000).agents['s1']).toBeUndefined();
  });
  test('a failed Agent call leaves no entry, and the next subagent of that type does not take its description', () => {
    const s = run([{ event: 'SessionStart', ...b }, call('a1', 'Lost'), { event: 'PostToolUseFailure', ...b, toolName: 'Agent', toolUseId: 'a1', toolInput: { description: 'Lost', subagent_type: 'general-purpose' } }]);
    expect(s.agents['s1']?.agentCalls).toEqual([]);
    const started = ev({ event: 'SubagentStart', ...b, agentId: 'x', agentType: 'general-purpose' }, s, T0 + 5000);
    expect(started.agents['s1/x']?.description).toBeUndefined();
  });
  test('a failure for a job that already has a job id keeps the job', () => {
    const s = applyShellJobId(run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify')]), 's1', 'u1', 'job1');
    const failed = ev({ event: 'PostToolUseFailure', ...b, toolName: 'Bash', toolUseId: 'u1', toolInput: { command: 'make verify' } }, s, T0 + 5000);
    expect(failed.agents['s1']?.shellJobs).toHaveLength(1);
  });
  test('closing an ask does not end a turn while a shell job runs', () => {
    const s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify'), { event: 'Stop', ...b }]);
    const asked = applyAskOpen(s, 's1', { id: 'k1', spec: { kind: 'text', question: 'Go?' }, openedAt: T0 }, T0 + 5000);
    expect(asked).not.toBeNull();
    if (asked === null) return;
    expect(applyAskClose(asked, 's1', 'k1', T0 + 6000).agents['s1']).toBeDefined();
  });
  test('a subagent stop does not end a turn while a shell job runs', () => {
    const s = run([{ event: 'SessionStart', ...b }, bg('u1', 'Verify'), { event: 'SubagentStart', ...b, agentId: 'x', agentType: 'Plan' }, { event: 'Stop', ...b }, { event: 'SubagentStop', ...b, agentId: 'x' }]);
    expect(s.agents['s1']).toBeDefined();
  });
  test('an Agent call no subagent took does not carry into the next turn', () => {
    const s = run([{ event: 'SessionStart', ...b }, call('a1', 'First'), { event: 'Stop', ...b }, { event: 'UserPromptSubmit', ...b, prompt: 'again' }, call('a2', 'Second'), { event: 'SubagentStart', ...b, agentId: 'x', agentType: 'general-purpose' }]);
    expect(s.agents['s1/x']?.description).toBe('Second');
  });
});

describe('shell job caps', () => {
  const bg = (id: string, command: string): HookEvent => ({ event: 'PreToolUse', ...b, toolName: 'Bash', toolUseId: id, toolInput: { command, run_in_background: true } });
  const done = (i: number): ShellJob => ({ toolUseId: `d${String(i)}`, jobId: `j${String(i)}`, label: `job ${String(i)}`, startedAt: T0 + i, endedAt: T0 + i + 1, state: 'done', exitCode: 0 });
  const running: ShellJob = { toolUseId: 'r', jobId: 'jr', label: 'serve', startedAt: T0, state: 'running' };
  const finished = Array.from({ length: 25 }, (_, i) => done(i));
  const withJobs = (jobs: readonly ShellJob[]): HerdState => {
    const s = run([{ event: 'SessionStart', ...b }]);
    const s1 = s.agents['s1'];
    if (s1 === undefined) throw new Error('no s1');
    return { ...s, agents: { s1: { ...s1, shellJobs: jobs } } };
  };
  const ids = (jobs: readonly ShellJob[] | undefined): string[] => (jobs ?? []).map((job) => job.toolUseId);

  test('a new job keeps all running jobs and the newest 20 finished ones', () => {
    const s = ev(bg('n', 'make b'), withJobs([running, ...finished]), T0 + 100);
    expect(ids(s.agents['s1']?.shellJobs)).toEqual(['r', ...finished.slice(5).map((job) => job.toolUseId), 'n']);
  });

  test('a job end keeps the newest 20 finished ones', () => {
    const s = applyShellJobEnd(withJobs([running, ...finished.slice(0, 20)]), 's1', 'jr', { state: 'done', exitCode: 0 }, T0 + 100);
    expect(ids(s.agents['s1']?.shellJobs)).toEqual(['r', ...finished.slice(1, 20).map((job) => job.toolUseId)]);
  });

  test('a session back from history keeps the newest 20 finished jobs', () => {
    const s0 = withJobs(finished);
    const entry = s0.agents['s1'];
    if (entry === undefined) throw new Error('no s1');
    const inHistory: HerdState = { ...s0, agents: {}, history: [{ ...entry, endedAt: T0 + 50 }] };
    const s = ev({ event: 'UserPromptSubmit', ...b }, inHistory, T0 + 100);
    expect(ids(s.agents['s1']?.shellJobs)).toEqual(finished.slice(5).map((job) => job.toolUseId));
  });

  test('a rebuild keeps all running jobs and the newest 20 finished ones', () => {
    const s = applyRebuild(withJobs([]), 's1', { changes: [], jobs: [running, ...finished], subagents: [] }, T0 + 100);
    expect(ids(s.agents['s1']?.shellJobs)).toEqual(['r', ...finished.slice(5).map((job) => job.toolUseId)]);
  });

  test('a long job label is cut to 200 characters, ending with …', () => {
    const s = ev(bg('n', `cat <<'EOF'\n${'word '.repeat(400)}\nEOF`), withJobs([]), T0 + 100);
    const label = s.agents['s1']?.shellJobs?.[0]?.label ?? '';
    expect(label.length).toBeLessThanOrEqual(200);
    expect(label.endsWith('…')).toBe(true);
  });

  test('a rebuild cuts a long label it fills in', () => {
    const s = applyRebuild(withJobs([{ ...running, label: '' }]), 's1', { changes: [], jobs: [{ ...running, label: 'x'.repeat(500) }], subagents: [] }, T0 + 100);
    expect(s.agents['s1']?.shellJobs?.[0]?.label).toHaveLength(200);
  });
});

describe('applyRebuild', () => {
  const started = (): HerdState => run([{ event: 'SessionStart', ...b }]);
  const withList = (state: HerdState, taskList: NonNullable<HerdState['agents'][string]['taskList']>): HerdState => {
    const s1 = state.agents['s1'];
    if (s1 === undefined) throw new Error('no s1');
    return { ...state, agents: { ...state.agents, s1: { ...s1, taskList } } };
  };
  const empty: Rebuilt = { changes: [], jobs: [], subagents: [] };
  const created = (id: string, subject: string, when = T0): Rebuilt['changes'][number] => ({ at: when, change: { kind: 'native', id, status: 'pending', subject } });

  test('a row from disk (no subject) takes the rebuilt row; a row with a subject keeps its live state', () => {
    const disk = withList(started(), [{ id: '1', state: 'pending', since: T0, reviewRounds: 0, work: [[1, 2]] }]);
    const rebuilt: Rebuilt = { ...empty, changes: [created('1', 'M6 · Docs'), { at: T0 + 1000, change: { kind: 'items', items: [{ id: '1', status: 'done', note: 'n' }] } }] };
    const s1 = applyRebuild(disk, 's1', rebuilt, T0 + 5000).agents['s1'];
    expect(s1?.taskList).toEqual([expect.objectContaining({ id: '1', subject: 'M6 · Docs', state: 'done', note: 'n', since: T0 + 1000, endedAt: T0 + 1000, work: [[1, 2]] })]);
    expect(s1?.tasks).toEqual({ done: 1, total: 1 });
    const live = withList(started(), [{ id: '1', subject: 'M6 · Docs', state: 'running', since: T0, reviewRounds: 0 }]);
    expect(applyRebuild(live, 's1', rebuilt, T0 + 5000).agents['s1']?.taskList).toEqual([{ id: '1', subject: 'M6 · Docs', state: 'running', since: T0, reviewRounds: 0 }]);
  });

  test('a session with no list takes the rebuilt list; live rows overlay it in rebuilt order, live-only rows come after', () => {
    const rebuilt: Rebuilt = { ...empty, changes: [created('1', 'A'), created('2', 'B')] };
    expect(applyRebuild(started(), 's1', rebuilt, T0).agents['s1']?.taskList?.map((row) => row.subject)).toEqual(['A', 'B']);
    const live = withList(started(), [{ id: '2', state: 'running', since: T0, reviewRounds: 0, subject: 'Live B' }]);
    expect(applyRebuild(live, 's1', rebuilt, T0).agents['s1']?.taskList?.map((row) => [row.id, row.subject, row.state])).toEqual([['1', 'A', 'pending'], ['2', 'Live B', 'running']]);
    const extra = withList(started(), [{ id: '9', state: 'running', since: T0, reviewRounds: 0 }, { id: '2', state: 'done', since: T0, reviewRounds: 0 }]);
    expect(applyRebuild(extra, 's1', rebuilt, T0).agents['s1']?.taskList?.map((row) => [row.id, row.subject, row.state])).toEqual([['1', 'A', 'pending'], ['2', 'B', 'pending'], ['9', undefined, 'running']]);
  });

  test('replay keeps earlier milestones', () => {
    const rebuilt: Rebuilt = { ...empty, changes: [created('1', 'M5 · Old'), { at: T0 + 1, change: { kind: 'native', id: '1', status: 'deleted' } }, created('2', 'M6 · New', T0 + 2)] };
    expect(applyRebuild(started(), 's1', rebuilt, T0).agents['s1']?.pastGroups).toEqual([{ name: 'M5', done: 0, total: 1 }]);
  });

  test('a job from disk (empty label) takes the rebuilt label and keeps its own state and times', () => {
    const s0 = started();
    const s1 = s0.agents['s1'];
    if (s1 === undefined) throw new Error('no s1');
    const disk: HerdState = { ...s0, agents: { s1: { ...s1, shellJobs: [{ toolUseId: 'u1', jobId: 'j1', label: '', startedAt: T0 - 9000, endedAt: T0 - 8000, state: 'failed', exitCode: 2 }] } } };
    const rebuilt: Rebuilt = { ...empty, jobs: [{ toolUseId: 'u1', jobId: 'j1', label: 'make a', startedAt: T0 - 9500, state: 'running' }] };
    expect(applyRebuild(disk, 's1', rebuilt, T0).agents['s1']?.shellJobs).toEqual([{ toolUseId: 'u1', jobId: 'j1', label: 'make a', startedAt: T0 - 9000, endedAt: T0 - 8000, state: 'failed', exitCode: 2 }]);
  });

  test('pictureMissing: unknown or subjectless sessions with no labelled job, call or described subagent', () => {
    const s0 = started();
    const s1 = s0.agents['s1'];
    if (s1 === undefined) throw new Error('no s1');
    const withJob = (label: string): HerdState => ({ ...s0, agents: { s1: { ...s1, shellJobs: [{ toolUseId: 'u1', label, startedAt: T0, state: 'done' }] } } });
    expect(pictureMissing(EMPTY_HERD, 's1')).toBe(true);
    expect(pictureMissing(s0, 's1')).toBe(true);
    expect(pictureMissing(withJob(''), 's1')).toBe(true);
    expect(pictureMissing(withJob('make a'), 's1')).toBe(false);
    expect(pictureMissing(withList(s0, [{ id: '1', subject: 'A', state: 'pending', since: T0, reviewRounds: 0 }]), 's1')).toBe(false);
    const sub = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...b, agentId: 'x', agentType: 'Explore' }]);
    expect(pictureMissing(sub, 's1')).toBe(true);
    const described = run([{ event: 'SessionStart', ...b }, { event: 'PreToolUse', ...b, toolName: 'Agent', toolUseId: 'a1', toolInput: { description: 'R', subagent_type: 'Explore' } }, { event: 'SubagentStart', ...b, agentId: 'x', agentType: 'Explore' }]);
    expect(pictureMissing(described, 's1')).toBe(false);
  });

  test('rebuilt jobs join the session; a live job with the same toolUseId is kept as is', () => {
    const live = run([{ event: 'SessionStart', ...b }, { event: 'PreToolUse', ...b, toolName: 'Bash', toolUseId: 'u2', toolInput: { command: 'make b', run_in_background: true } }]);
    const rebuilt: Rebuilt = {
      ...empty,
      jobs: [
        { toolUseId: 'u1', jobId: 'j1', label: 'make a', startedAt: T0 - 9000, endedAt: T0 - 8000, state: 'done', exitCode: 0 },
        { toolUseId: 'u2', jobId: 'j2', label: 'rebuilt', startedAt: T0 - 5000, state: 'done', exitCode: 0 },
      ],
    };
    const jobs = applyRebuild(live, 's1', rebuilt, T0 + 5000).agents['s1']?.shellJobs;
    expect(jobs?.map((job) => [job.toolUseId, job.label, job.state])).toEqual([['u1', 'make a', 'done'], ['u2', 'make b', 'running']]);
  });

  test('a finished subagent goes to history; a running one runs; a known one only gets its missing parts', () => {
    const live = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...b, agentId: 'x3', agentType: 'Explore' }]);
    const rebuilt: Rebuilt = {
      ...empty,
      subagents: [
        { toolUseId: 'a1', agentId: 'x1', subagentType: 'general-purpose', label: 'Review', link: { taskId: '1', by: 'tag' }, startedAt: T0 - 9000, endedAt: T0 - 8000 },
        { toolUseId: 'a2', agentId: 'x2', subagentType: 'Explore', label: 'Look', startedAt: T0 - 7000 },
        { toolUseId: 'a3', agentId: 'x3', subagentType: 'Explore', label: 'Search', link: { taskId: '1', by: 'guess' }, startedAt: T0 - 6000 },
      ],
    };
    const s = applyRebuild(live, 's1', rebuilt, T0 + 5000);
    expect(s.history.find((h) => h.id === 's1/x1')).toMatchObject({ kind: 'subagent', sessionId: 's1', name: 'general-purpose', description: 'Review', link: { taskId: '1', by: 'tag' }, startedAt: T0 - 9000, endedAt: T0 - 8000 });
    expect(s.agents['s1/x2']).toMatchObject({ kind: 'subagent', description: 'Look', startedAt: T0 - 7000 });
    expect(s.agents['s1/x2']?.endedAt).toBeUndefined();
    expect(s.agents['s1/x3']).toMatchObject({ description: 'Search', link: { taskId: '1', by: 'guess' }, startedAt: T0 + 1000 });
  });

  test('a session whose turn ended meanwhile: running jobs stop, running subagents are left out; an unknown session changes nothing', () => {
    const ended = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
    const rebuilt: Rebuilt = {
      changes: [created('1', 'A')],
      jobs: [{ toolUseId: 'u1', jobId: 'j1', label: 'make a', startedAt: T0 - 9000, state: 'running' }],
      subagents: [
        { toolUseId: 'a1', agentId: 'x1', subagentType: 'Explore', label: 'Look', startedAt: T0 - 7000 },
        { toolUseId: 'a2', agentId: 'x2', subagentType: 'Explore', label: 'Done', startedAt: T0 - 7000, endedAt: T0 - 6000 },
      ],
    };
    const s = applyRebuild(ended, 's1', rebuilt, T0 + 5000);
    const entry = s.history.find((h) => h.id === 's1');
    expect(entry?.taskList?.map((row) => row.subject)).toEqual(['A']);
    expect(entry?.shellJobs).toEqual([expect.objectContaining({ toolUseId: 'u1', state: 'stopped', endedAt: T0 + 5000 })]);
    expect(s.history.find((h) => h.id === 's1/x1')).toBeUndefined();
    expect(s.history.find((h) => h.id === 's1/x2')).toMatchObject({ kind: 'subagent', description: 'Done' });
    expect(applyRebuild(ended, 'nope', rebuilt, T0)).toBe(ended);
  });

  test('a running subagent with no agent id, or whose call the session still holds, is left to the live hooks', () => {
    const live = run([{ event: 'SessionStart', ...b }, { event: 'PreToolUse', ...b, toolName: 'Agent', toolUseId: 'a1', toolInput: { description: 'Review', subagent_type: 'general-purpose' } }]);
    const rebuilt: Rebuilt = {
      ...empty,
      subagents: [
        { toolUseId: 'a1', agentId: 'x1', subagentType: 'general-purpose', label: 'Review', startedAt: T0 },
        { toolUseId: 'a2', subagentType: 'general-purpose', label: 'Fetch', startedAt: T0 },
      ],
    };
    let s = applyRebuild(live, 's1', rebuilt, T0 + 1000);
    expect(Object.keys(s.agents)).toEqual(['s1']);
    s = run([{ event: 'SubagentStart', ...b, agentId: 'x1', agentType: 'general-purpose' }, { event: 'SubagentStop', ...b, agentId: 'x1' }, { event: 'Stop', ...b }], s);
    expect(s.agents['s1']).toBeUndefined();
    expect(s.history.find((h) => h.id === 's1/x1')).toMatchObject({ description: 'Review' });
  });
});

describe('chat question', () => {
  const STOP = T0 + 1000;
  const stopped = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
  const sub = { ...b, agentId: 'a1', agentType: 'Plan' } as const;
  /** `Stop` at T0 + 2000 while a subagent runs: the end is deferred. */
  const deferred = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...sub }, { event: 'Stop', ...b }]);
  const DEFERRED_STOP = T0 + 2000;

  test('Stop stamps the session, in history and when the end is deferred', () => {
    expect(stopped.history[0]?.stoppedAt).toBe(STOP);
    expect(deferred.agents['s1']?.stoppedAt).toBe(DEFERRED_STOP);
  });
  test('a prompt, a main-session tool call and a reopen clear the stamp; a subagent tool call does not', () => {
    const tool = { toolName: 'Bash', toolInput: { command: 'ls' } };
    expect(ev({ event: 'UserPromptSubmit', ...b }, stopped, T0 + 5000).agents['s1']?.stoppedAt).toBeUndefined();
    expect(ev({ event: 'UserPromptSubmit', ...b }, deferred, T0 + 5000).agents['s1']?.stoppedAt).toBeUndefined();
    expect(ev({ event: 'PreToolUse', ...b, ...tool }, deferred, T0 + 5000).agents['s1']?.stoppedAt).toBeUndefined();
    expect(ev({ event: 'PreToolUse', ...sub, ...tool }, deferred, T0 + 5000).agents['s1']?.stoppedAt).toBe(DEFERRED_STOP);
  });
  test('a second Stop on an ended session sets a new stamp, counts nothing and does not bring it back', () => {
    const again = ev({ event: 'Stop', ...b }, stopped, T0 + 3000);
    expect(again.agents['s1']).toBeUndefined();
    expect(again.history[0]).toMatchObject({ id: 's1', endedAt: STOP, stoppedAt: T0 + 3000 });
    expect(again.today.shipped).toBe(1);
    expect(applyTurnQuestion(again, 's1', 'Old?', STOP)).toBe(again);
    expect(applyTurnQuestion(again, 's1', 'New?', T0 + 3000).agents['s1']?.question).toBe('New?');
    const closed = ev({ event: 'SessionEnd', ...b }, stopped, T0 + 2000);
    expect(ev({ event: 'Stop', ...b }, closed, T0 + 3000).history[0]?.stoppedAt).toBe(STOP);
  });
  test('a verdict brings an ended session back as Needs you, counted once', () => {
    const s = applyTurnQuestion(stopped, 's1', 'Approve the spec?', STOP);
    expect(s.history.some((h) => h.id === 's1')).toBe(false);
    expect(s.agents['s1']).toMatchObject({ question: 'Approve the spec?', waitingSince: STOP, turnQuestion: { text: 'Approve the spec?', endedAt: STOP, counted: true } });
    expect(s.agents['s1']?.endedAt).toBeUndefined();
    expect(s.sources['s1']).toBe('hook');
    expect(s.today.shipped).toBe(1);
    const agent = s.agents['s1'];
    if (agent === undefined) throw new Error('no session');
    expect(deriveState(agent, STOP + 60_000)).toBe('needs-you');
    const view = buildView(s, { grouping: 'flat', order: 'needs', filter: '', pinned: new Set() }, STOP + 60_000);
    expect(view.needsYou.map((r) => r.agent.id)).toEqual(['s1']);
    expect(view.counts.needsYou).toBe(1);
  });
  test('a verdict on a deferred turn marks it as not counted', () => {
    const s = applyTurnQuestion(deferred, 's1', 'Which option?', DEFERRED_STOP);
    expect(s.agents['s1']).toMatchObject({ question: 'Which option?', waitingSince: DEFERRED_STOP, turnQuestion: { text: 'Which option?', endedAt: DEFERRED_STOP, counted: false } });
    expect(s.turnEnded['s1']).toBe(true);
  });
  test('a verdict that comes after the deferred work ended still applies', () => {
    const ended = ev({ event: 'SubagentStop', ...sub }, deferred, T0 + 3000);
    const s = applyTurnQuestion(ended, 's1', 'Which option?', DEFERRED_STOP);
    expect(s.agents['s1']).toMatchObject({ waitingSince: DEFERRED_STOP, turnQuestion: { endedAt: T0 + 3000, counted: true } });
    expect(s.today.shipped).toBe(2);
  });
  test('a verdict changes nothing when its turn end is not the newest', () => {
    const ask: Ask = { id: 'k1', spec: { kind: 'text', question: 'Name?' }, openedAt: T0 };
    const asked = applyAskOpen(deferred, 's1', ask, T0 + 2500);
    if (asked === null) throw new Error('ask did not open');
    const cases: readonly HerdState[] = [
      ev({ event: 'UserPromptSubmit', ...b }, stopped, T0 + 5000),
      ev({ event: 'SessionEnd', ...b }, stopped, T0 + 5000),
      run([{ event: 'SessionStart', ...b }, { event: 'StopFailure', ...b, error: 'x' }]),
      asked,
      EMPTY_HERD,
    ];
    for (const state of cases) expect(applyTurnQuestion(state, 's1', 'Q?', STOP)).toBe(state);
    expect(applyTurnQuestion(stopped, 's1', 'Q?', STOP + 1)).toBe(stopped);
    expect(applyTurnQuestion(asked, 's1', 'Q?', DEFERRED_STOP)).toBe(asked);
    const twice = applyTurnQuestion(stopped, 's1', 'Q?', STOP);
    expect(applyTurnQuestion(twice, 's1', 'Other?', STOP)).toBe(twice);
  });
  test('the question is one line of at most 140 characters; an empty one gets the default text', () => {
    const q = (text: string): string | undefined => applyTurnQuestion(stopped, 's1', text, STOP).agents['s1']?.question;
    expect(q('\n  Approve?  \nmore')).toBe('Approve?');
    const long = q('word '.repeat(60));
    expect(long?.length).toBeLessThanOrEqual(140);
    expect(long?.endsWith('…')).toBe(true);
    expect(q('  \n ')).toBe('Claude is waiting for you');
  });

  describe('how a session leaves the wait', () => {
    const waiting = applyTurnQuestion(stopped, 's1', 'Approve the spec?', STOP);
    const waitingDeferred = applyTurnQuestion(deferred, 's1', 'Which option?', DEFERRED_STOP);
    const LATER = T0 + 60_000;
    const gone = (a: Agent | undefined): void => {
      expect(a?.question).toBeUndefined();
      expect(a?.waitingSince).toBeUndefined();
      expect(a?.turnQuestion).toBeUndefined();
    };
    test('the answer starts a new turn and the wait is not run time', () => {
      const s = ev({ event: 'UserPromptSubmit', ...b }, waiting, LATER);
      gone(s.agents['s1']);
      expect(s.agents['s1']?.turnStartedAt).toBe(LATER);
      expect(s.agents['s1']?.timeline?.waiting).toEqual([[minuteOf(STOP), minuteOf(LATER)]]);
      const next = ev({ event: 'Stop', ...b }, s, LATER + 1000);
      expect(next.today).toMatchObject({ shipped: 2, agentMs: 2000 });
    });
    test('the answer on a deferred turn keeps its turn start', () => {
      const s = ev({ event: 'UserPromptSubmit', ...b }, waitingDeferred, LATER);
      gone(s.agents['s1']);
      expect(s.agents['s1']?.turnStartedAt).toBeUndefined();
    });
    test('a main-session tool call leaves the wait like a prompt', () => {
      const s = ev({ event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: { command: 'ls' } }, waiting, LATER);
      gone(s.agents['s1']);
      expect(s.agents['s1']).toMatchObject({ turnStartedAt: LATER, currentStep: 'Bash: ls' });
    });
    test('a Stop with no prompt sends a counted session back to history, not counted again', () => {
      const s = ev({ event: 'Stop', ...b }, waiting, LATER);
      expect(s.agents['s1']).toBeUndefined();
      expect(s.history[0]).toMatchObject({ id: 's1', endedAt: LATER, stoppedAt: LATER });
      gone(s.history[0]);
      expect(s.today.shipped).toBe(1);
    });
    test('a Stop with no prompt on a deferred turn keeps the end deferred', () => {
      const s = ev({ event: 'Stop', ...b }, waitingDeferred, LATER);
      gone(s.agents['s1']);
      expect(s.agents['s1']?.stoppedAt).toBe(LATER);
      expect(s.turnEnded['s1']).toBe(true);
    });
    test('StopFailure ends a waiting session as failed', () => {
      const s = ev({ event: 'StopFailure', ...b, error: 'rate_limit' }, waiting, LATER);
      expect(s.history[0]).toMatchObject({ id: 's1', failReason: 'rate_limit' });
      gone(s.history[0]);
      expect(s.today).toMatchObject({ shipped: 1, failed: 1, agentMs: 1000 });
    });
    test('SessionStart and a question Notification leave the chat question as it is', () => {
      for (const event of [{ event: 'SessionStart', ...b }, { event: 'Notification', ...b, notificationType: 'permission_prompt', message: 'Claude needs your permission' }] as const) {
        expect(ev(event, waiting, LATER).agents['s1']).toMatchObject({ question: 'Approve the spec?', waitingSince: STOP, turnQuestion: { counted: true } });
      }
    });
    test("a subagent's permission prompt sits over the chat question, and a denial brings it back", () => {
      const tool = { toolName: 'Bash', toolInput: { command: 'ls' } };
      const asked = ev({ event: 'PermissionRequest', ...sub, ...tool }, waitingDeferred, LATER);
      expect(asked.agents['s1']).toMatchObject({ question: 'Allow Bash: ls?', turnQuestion: { text: 'Which option?' } });
      const denied = ev({ event: 'PermissionDenied', ...sub, ...tool }, asked, LATER + 1000);
      expect(denied.agents['s1']).toMatchObject({ question: 'Which option?', waitingSince: DEFERRED_STOP });
    });
    test('when the last subagent of a deferred turn stops, the turn is counted and the session keeps waiting', () => {
      const s = ev({ event: 'SubagentStop', ...sub }, waitingDeferred, LATER);
      expect(s.agents['s1']).toMatchObject({ question: 'Which option?', turnQuestion: { text: 'Which option?', endedAt: LATER, counted: true } });
      expect(s.turnEnded['s1']).toBeUndefined();
      expect(s.today.shipped).toBe(2);
    });
    test('a deferred turn that keeps waiting drops its unpaired Agent calls', () => {
      const call: HookEvent = { event: 'PreToolUse', ...b, toolName: 'Agent', toolUseId: 'c1', toolInput: { description: 'Review', subagent_type: 'Explore' } };
      const withCall = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...sub }, call, { event: 'Stop', ...b }]);
      const asked = applyTurnQuestion(withCall, 's1', 'Which option?', T0 + 3000);
      expect(asked.agents['s1']?.agentCalls).toHaveLength(1);
      const s = ev({ event: 'SubagentStop', ...sub }, asked, LATER);
      expect(s.agents['s1']?.agentCalls).toBeUndefined();
      expect(s.agents['s1']).toMatchObject({ question: 'Which option?', turnQuestion: { text: 'Which option?', endedAt: LATER, counted: true } });
    });
    test("when the last subagent stops, the chat question shows again over a subagent's permission prompt", () => {
      const asked = ev({ event: 'PermissionRequest', ...sub, toolName: 'Bash', toolInput: { command: 'ls' } }, waitingDeferred, LATER);
      const s = ev({ event: 'SubagentStop', ...sub }, asked, LATER + 1000);
      expect(s.agents['s1']).toMatchObject({ question: 'Which option?', waitingSince: DEFERRED_STOP });
    });
    test('when the last shell job of a deferred turn ends, the turn is counted and the session keeps waiting', () => {
      const bg: HookEvent = { event: 'PreToolUse', ...b, toolName: 'Bash', toolUseId: 'u1', toolInput: { command: 'make verify', description: 'Verify', run_in_background: true } };
      const jobStopped = run([{ event: 'SessionStart', ...b }, bg, { event: 'Stop', ...b }]);
      const asked = applyShellJobId(applyTurnQuestion(jobStopped, 's1', 'Which option?', T0 + 2000), 's1', 'u1', 'job1');
      expect(asked.agents['s1']?.turnQuestion).toMatchObject({ counted: false });
      const s = applyShellJobEnd(asked, 's1', 'job1', { state: 'done', exitCode: 0 }, LATER);
      expect(s.agents['s1']).toMatchObject({ question: 'Which option?', turnQuestion: { text: 'Which option?', endedAt: LATER, counted: true } });
      expect(s.turnEnded['s1']).toBeUndefined();
      expect(s.today.shipped).toBe(1);
    });
    test('an ask that opens on a waiting session wins', () => {
      const s = applyAskOpen(waiting, 's1', { id: 'k1', spec: { kind: 'text', question: 'Name?' }, openedAt: LATER }, LATER);
      expect(s?.agents['s1']).toMatchObject({ question: 'Name?', turnStartedAt: LATER });
      expect(s?.agents['s1']?.turnQuestion).toBeUndefined();
    });
    test('SessionEnd sends a waiting session to history as closed, not counted again', () => {
      const s = ev({ event: 'SessionEnd', ...b }, waiting, LATER);
      expect(s.agents['s1']).toBeUndefined();
      expect(s.history[0]).toMatchObject({ id: 's1', endedAt: STOP, closedAt: LATER });
      gone(s.history[0]);
      expect(s.today.shipped).toBe(1);
    });
    test('pruneStale sends a waiting session whose process is gone to history', () => {
      const withPid: HerdState = { ...waiting, pids: { s1: 7 } };
      expect(pruneStale(withPid, T0 + 10 * 60_000, () => true).agents['s1']).toBeDefined();
      const s = pruneStale(withPid, T0 + 10 * 60_000, () => false);
      expect(s.agents['s1']).toBeUndefined();
      expect(s.history[0]).toMatchObject({ id: 's1', endedAt: STOP });
      expect(s.history[0]?.closedAt).toBeUndefined();
      gone(s.history[0]);
    });
    test('a waiting session with no known process leaves the wait after 60 quiet minutes', () => {
      expect(pruneStale(waiting, T0 + 59 * 60_000, () => false).agents['s1']).toBeDefined();
      expect(pruneStale(waiting, T0 + 60 * 60_000, () => false).history[0]).toMatchObject({ id: 's1', endedAt: STOP });
    });
  });
});

describe('the card of a turn end', () => {
  const STOP = T0 + 1000;
  const DEFERRED_STOP = T0 + 2000;
  const LATER = T0 + 60_000;
  const sub = { ...b, agentId: 'a1', agentType: 'Plan' } as const;
  const stopped = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
  /** `Stop` while a subagent runs: the end is deferred. */
  const deferred = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...sub }, { event: 'Stop', ...b }]);
  const questions: TurnCard = { kind: 'questions', asks: [{ question: 'Red or blue?', options: ['Red', 'Blue'] }, { question: 'Start?', options: ['Yes', 'No'] }] };
  const next: TurnCard = { kind: 'next', done: 'The spec is written.', suggestion: 'Write the plan.' };
  const TEXT = 'Red or blue? (+1 more)';
  /** The state without the card on the marker. */
  const cardless = (state: HerdState): HerdState => {
    const agent = state.agents['s1'];
    if (agent?.turnQuestion === undefined) throw new Error('no chat question');
    const { card: _card, ...turnQuestion } = agent.turnQuestion;
    return { ...state, agents: { ...state.agents, s1: { ...agent, turnQuestion } } };
  };

  test.each([['questions', questions, TEXT], ['next', next, 'Next step: Write the plan.']] as const)('a %s card shows an ended and a deferred session as a chat question does, and stays on it', (_name, card, text) => {
    for (const [state, at] of [[stopped, STOP], [deferred, DEFERRED_STOP]] as const) {
      const shown = applyTurnCard(state, 's1', card, at);
      expect(shown.agents['s1']).toMatchObject({ question: text, turnQuestion: { text, card } });
      expect(cardless(shown)).toEqual(applyTurnQuestion(state, 's1', text, at));
    }
  });
  test('a question that shows already gets its card, and its text does not change', () => {
    const shown = applyTurnReply(applyTurnQuestion(stopped, 's1', 'Which color?', STOP), 's1', STOP, 'sending');
    const s = applyTurnCard(shown, 's1', questions, STOP);
    expect(s.agents['s1']).toEqual({ ...shown.agents['s1'], turnQuestion: { text: 'Which color?', endedAt: STOP, counted: true, reply: 'sending', card: questions } });
    expect(applyTurnCard(shown, 's1', next, STOP)).toBe(shown);
    expect(applyTurnCard(shown, 's1', questions, STOP + 1)).toBe(shown);
    expect(applyTurnCard(s, 's1', { kind: 'questions', asks: [{ question: 'Other?', options: [] }] }, STOP)).toBe(s);
  });
  test('a card changes nothing when its turn end is not the newest, or the session does not wait for a chat answer', () => {
    const asked = applyAskOpen(deferred, 's1', { id: 'k1', spec: { kind: 'text', question: 'Name?' }, openedAt: T0 }, LATER);
    if (asked === null) throw new Error('ask did not open');
    const askedAfterStop = ev({ event: 'Stop', ...b }, asked, STOP);
    const cases: readonly HerdState[] = [
      ev({ event: 'UserPromptSubmit', ...b }, stopped, LATER),
      ev({ event: 'SessionEnd', ...b }, stopped, LATER),
      run([{ event: 'SessionStart', ...b }, { event: 'StopFailure', ...b, error: 'x' }]),
      asked,
      askedAfterStop,
      deferred,
      EMPTY_HERD,
    ];
    for (const state of cases) for (const card of [questions, next]) expect(applyTurnCard(state, 's1', card, STOP)).toBe(state);
  });
  test('the card and the reply stay when the last work of a deferred turn ends', () => {
    const shown = applyTurnReply(applyTurnCard(deferred, 's1', next, DEFERRED_STOP), 's1', DEFERRED_STOP, 'failed');
    const s = ev({ event: 'SubagentStop', ...sub }, shown, LATER);
    expect(s.agents['s1']?.turnQuestion).toEqual({ text: 'Next step: Write the plan.', endedAt: LATER, counted: true, card: next, reply: 'failed' });
  });
  test('the card goes with the question at a prompt, a new Stop and the end of the session', () => {
    const shown = applyTurnCard(stopped, 's1', next, STOP);
    for (const event of ['UserPromptSubmit', 'Stop', 'SessionEnd'] as const) expect(JSON.stringify(ev({ event, ...b }, shown, LATER))).not.toContain('Write the plan.');
  });
  test('the card stays under a permission prompt, and shows again when that is denied', () => {
    const shown = applyTurnCard(stopped, 's1', questions, STOP);
    const asked = ev({ event: 'PermissionRequest', ...b, toolName: 'Bash', toolInput: { command: 'ls' } }, shown, LATER);
    expect(asked.agents['s1']).toMatchObject({ question: 'Allow Bash: ls?', turnQuestion: { card: questions } });
    const denied = ev({ event: 'PermissionDenied', ...b, toolName: 'Bash', toolInput: {} }, asked, LATER);
    expect(denied.agents['s1']).toMatchObject({ question: TEXT, waitingSince: STOP, turnQuestion: { card: questions } });
  });
  test('the card goes when the turn fails, when Claude works again and when an ask opens', () => {
    const shown = applyTurnCard(stopped, 's1', next, STOP);
    const cases = [
      ev({ event: 'StopFailure', ...b, error: 'x' }, shown, LATER),
      ev({ event: 'PreToolUse', ...b, toolName: 'Read', toolInput: {} }, shown, LATER),
      applyAskOpen(shown, 's1', { id: 'k1', spec: { kind: 'text', question: 'Name?' }, openedAt: LATER }, LATER),
    ];
    for (const state of cases) {
      expect(state?.agents['s1'] ?? state?.history[0]).toMatchObject({ id: 's1' });
      expect(JSON.stringify(state)).not.toContain('Write the plan.');
      expect(JSON.stringify(state)).not.toContain('turnQuestion');
    }
  });

  describe('applyTurnReply', () => {
    test('changes only the reply of this turn end', () => {
      const shown = applyTurnCard(stopped, 's1', questions, STOP);
      const sending = applyTurnReply(shown, 's1', STOP, 'sending');
      expect(sending).toEqual({ ...shown, agents: { s1: { ...shown.agents['s1'], turnQuestion: { text: TEXT, endedAt: STOP, counted: true, card: questions, reply: 'sending' } } } });
      for (const reply of ['failed', 'unknown'] as const) expect(applyTurnReply(sending, 's1', STOP, reply).agents['s1']?.turnQuestion?.reply).toBe(reply);
      expect(applyTurnReply(sending, 's1', STOP, 'sending')).toBe(sending);
    });
    test('changes nothing for another turn end, or with no chat question', () => {
      const shown = applyTurnCard(stopped, 's1', questions, STOP);
      expect(applyTurnReply(shown, 's1', STOP + 1, 'sending')).toBe(shown);
      for (const state of [stopped, deferred, EMPTY_HERD]) expect(applyTurnReply(state, 's1', STOP, 'sending')).toBe(state);
      expect(applyTurnReply(deferred, 's1', DEFERRED_STOP, 'sending')).toBe(deferred);
    });
  });

  describe('applyTurnDismiss', () => {
    test('sends the session back to history as idle, with its old end, and counts nothing', () => {
      const other: HookEvent = { event: 'SessionStart', sessionId: 's2', cwd: '/r/api' };
      const shown = applyTurnCard(stopped, 's1', next, STOP);
      const busy = ev({ ...other, event: 'Stop' }, ev(other, { ...shown, pids: { s1: 7 } }, T0 + 2000), T0 + 3000);
      const s = applyTurnDismiss(busy, 's1', STOP, LATER);
      expect(s.agents['s1']).toBeUndefined();
      expect(s.sources['s1']).toBeUndefined();
      expect(s.pids).toEqual({ s1: 7 });
      // Newest end first.
      expect(s.history.map((h) => h.id)).toEqual(['s2', 's1']);
      const { stoppedAt: _stamp, ...before } = stopped.history[0] ?? {};
      // The wait is on the timeline, as when a prompt ends it.
      expect(s.history[1]).toEqual({ ...before, timeline: { working: [], waiting: [[minuteOf(STOP), minuteOf(LATER)]] } });
      expect(s.history[1]?.endedAt).toBe(STOP);
      expect(s.today).toEqual(busy.today);
      const entry = s.history[1];
      if (entry === undefined) throw new Error('no entry');
      expect(deriveState(entry, STOP + 2000, undefined, true)).toBe('idle');
      // A late card finds no turn end.
      expect(applyTurnCard(s, 's1', questions, STOP)).toBe(s);
    });
    test('a deferred end stays deferred, without the question', () => {
      const s = applyTurnDismiss(applyTurnCard(deferred, 's1', next, DEFERRED_STOP), 's1', DEFERRED_STOP, LATER);
      for (const field of ['question', 'waitingSince', 'turnQuestion', 'stoppedAt', 'endedAt']) expect(s.agents['s1']).not.toHaveProperty(field);
      expect(s.turnEnded['s1']).toBe(true);
      expect(s.today).toEqual(deferred.today);
      const ended = ev({ event: 'SubagentStop', ...sub }, s, LATER);
      expect(ended.agents['s1']).toBeUndefined();
      expect(ended.history[0]).toMatchObject({ id: 's1', endedAt: LATER });
    });
    test("a subagent's permission prompt over the card stays", () => {
      const asked = ev({ event: 'PermissionRequest', ...sub, toolName: 'Bash', toolInput: { command: 'ls' } }, applyTurnCard(deferred, 's1', next, DEFERRED_STOP), LATER);
      const s = applyTurnDismiss(asked, 's1', DEFERRED_STOP, LATER);
      expect(s.agents['s1']).toMatchObject({ question: 'Allow Bash: ls?', waitingSince: LATER, timeline: { waiting: [[minuteOf(DEFERRED_STOP), minuteOf(LATER)]] } });
      expect(s.agents['s1']).not.toHaveProperty('turnQuestion');
    });
    test('a counted session with running work stays, with its subagents, and ends with that work', () => {
      const working = ev({ event: 'SubagentStart', ...sub }, applyTurnCard(stopped, 's1', next, STOP), LATER);
      const s = applyTurnDismiss(working, 's1', STOP, LATER);
      expect(s.agents['s1/a1']).toBe(working.agents['s1/a1']);
      for (const field of ['question', 'waitingSince', 'turnQuestion', 'stoppedAt', 'endedAt']) expect(s.agents['s1']).not.toHaveProperty(field);
      expect(s.agents['s1']?.timeline?.waiting).toEqual([[minuteOf(STOP), minuteOf(LATER)]]);
      expect(s.history).toEqual(working.history);
      expect(s.today).toEqual(working.today);
      const ended = ev({ event: 'SubagentStop', ...sub }, s, LATER + 5000);
      expect(ended.agents['s1']).toBeUndefined();
      // Neither the first turn nor the wait counts again as run time: the subagent and the work after the card are 5 s each.
      expect(ended.today.agentMs).toBe(working.today.agentMs + 10_000);
    });
    test.each([
      ['a permission prompt', { event: 'PermissionRequest', ...b, toolName: 'Bash', toolInput: { command: 'ls' } }, 'Allow Bash: ls?'],
      ['a question dialog', { event: 'PermissionRequest', ...b, toolName: 'AskUserQuestion', toolInput: {}, dialogQuestion: 'Which color?' }, 'Which color?'],
    ] as const)('%s over the card of a counted session stays, and so does the session', (_name, event, question) => {
      const asked = ev(event, applyTurnCard(stopped, 's1', next, STOP), LATER);
      const s = applyTurnDismiss(asked, 's1', STOP, LATER);
      expect(s.agents['s1']).toMatchObject({ question, waitingSince: LATER });
      for (const field of ['turnQuestion', 'stoppedAt', 'endedAt']) expect(s.agents['s1']).not.toHaveProperty(field);
      expect(s.history).toEqual([]);
      expect(ev({ event: 'PermissionDenied', ...b, toolName: 'Bash', toolInput: {} }, s, LATER).agents['s1']).not.toHaveProperty('question');
    });
    test('a question goes as a next step does, also one whose card did not come yet', () => {
      const idle = applyTurnDismiss(applyTurnCard(stopped, 's1', next, STOP), 's1', STOP, LATER);
      for (const shown of [applyTurnCard(stopped, 's1', questions, STOP), applyTurnQuestion(stopped, 's1', 'Go on?', STOP)]) {
        const s = applyTurnDismiss(shown, 's1', STOP, LATER);
        expect(s).toEqual(idle);
        expect(applyTurnCard(s, 's1', questions, STOP)).toBe(s);
      }
    });
    test('changes nothing with no question, or for another turn end', () => {
      const shown = applyTurnCard(stopped, 's1', next, STOP);
      for (const state of [stopped, EMPTY_HERD]) expect(applyTurnDismiss(state, 's1', STOP, LATER)).toBe(state);
      expect(applyTurnDismiss(shown, 's1', STOP + 1, LATER)).toBe(shown);
    });
  });
});

describe('dialog question', () => {
  const dialog = { event: 'PermissionRequest', ...b, toolName: 'AskUserQuestion', toolInput: {}, dialogQuestion: 'Approve the spec?' } as const;
  const note = { event: 'Notification', ...b, notificationType: 'permission_prompt', message: 'Claude needs your permission' } as const;
  const bash = { event: 'PermissionRequest', ...b, toolName: 'Bash', toolInput: { command: 'ls' } } as const;

  test('a dialog PermissionRequest shows its own question and the notification does not replace it', () => {
    const s = run([dialog, note]);
    expect(s.agents['s1']).toMatchObject({ question: 'Approve the spec?', waitingSince: T0, dialogQuestion: true });
  });
  test('a tool permission prompt is still replaced by its notification', () => {
    expect(run([bash, note]).agents['s1']?.question).toBe('Claude needs your permission');
  });
  test('the mark goes when the question goes or changes', () => {
    expect(run([dialog, { event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: {} }]).agents['s1']?.dialogQuestion).toBeUndefined();
    expect(run([dialog, bash]).agents['s1']).toMatchObject({ question: 'Allow Bash: ls?' });
    expect(run([dialog, bash]).agents['s1']?.dialogQuestion).toBeUndefined();
    expect(run([dialog, { event: 'Stop', ...b }, { event: 'UserPromptSubmit', ...b }]).agents['s1']?.dialogQuestion).toBeUndefined();
  });
  test('a long dialog question is cut to one line of 140 characters', () => {
    const q = run([{ ...dialog, dialogQuestion: `first ${'word '.repeat(60)}\nsecond` }]).agents['s1']?.question;
    expect(q?.length).toBeLessThanOrEqual(140);
    expect(q?.includes('second')).toBe(false);
  });
  test('an ask card and a chat question also remove the mark', () => {
    const ask: Ask = { id: 'a1', spec: { kind: 'text', question: 'Which?' }, openedAt: T0 };
    const opened = applyAskOpen(run([dialog]), 's1', ask, T0 + 5000);
    expect(opened?.agents['s1']).toMatchObject({ question: 'Which?' });
    expect(opened?.agents['s1']?.dialogQuestion).toBeUndefined();
    const deferred = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...b, agentId: 'a1', agentType: 'Plan' }, dialog, { event: 'Stop', ...b }]);
    const chat = applyTurnQuestion(deferred, 's1', 'Shall I go on?', T0 + 3000);
    expect(chat.agents['s1']).toMatchObject({ question: 'Shall I go on?' });
    expect(chat.agents['s1']?.dialogQuestion).toBeUndefined();
  });
});

describe('auto-continue', () => {
  const STOP = T0 + 1000;
  const stopped = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
  const sub = { ...b, agentId: 'a1', agentType: 'Plan' } as const;
  const deferred = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...sub }, { event: 'Stop', ...b }]);
  const DEFERRED_STOP = T0 + 2000;
  const item = (at: number, question = 'Approve the plan?'): AutoContinue => ({ id: `c${String(at)}`, at, kind: 'chat', ruleId: 'plan-gate', scope: 'project', question, answer: 'Approved', why: 'It fits.' });

  test('an ended session comes back running, as a new turn, with the item and the counter', () => {
    const it = item(T0 + 5000);
    const s = applyAutoContinue(stopped, 's1', it, STOP);
    const agent = s.agents['s1'];
    expect(s.history.some((h) => h.id === 's1')).toBe(false);
    expect(s.sources['s1']).toBe('hook');
    expect(agent?.endedAt).toBeUndefined();
    expect(agent?.question).toBeUndefined();
    expect(agent?.turnQuestion).toBeUndefined();
    expect(agent?.stoppedAt).toBeUndefined();
    expect(agent?.turnStartedAt).toBe(it.at);
    expect(agent?.autoContinues?.at(-1)).toEqual(it);
    expect(agent?.autoSincePrompt).toBe(1);
    expect(s.today).toBe(stopped.today);
    const next = ev({ event: 'Stop', ...b }, s, T0 + 9000);
    expect(next.today.shipped).toBe(stopped.today.shipped + 1);
  });

  test('a deferred turn end stays in agents, no longer ends with its subagent, and keeps its turn start', () => {
    const s = applyAutoContinue(deferred, 's1', item(T0 + 5000), DEFERRED_STOP);
    const agent = s.agents['s1'];
    expect(agent?.stoppedAt).toBeUndefined();
    expect(agent?.autoContinues).toHaveLength(1);
    expect(agent?.autoSincePrompt).toBe(1);
    expect(agent?.turnStartedAt).toBe(deferred.agents['s1']?.turnStartedAt);
    expect(s.turnEnded['s1']).toBeUndefined();
    const after = ev({ event: 'SubagentStop', ...sub }, s, T0 + 6000);
    expect(after.agents['s1']).toBeDefined();
  });

  test('a question that shows while its rule waits is answered: it goes, and its wait is not run time', () => {
    const shown = applyTurnQuestion(stopped, 's1', 'Approve the plan?', STOP);
    const s = applyAutoContinue(shown, 's1', item(T0 + 5000), STOP);
    const agent = s.agents['s1'];
    for (const field of ['question', 'waitingSince', 'turnQuestion', 'stoppedAt']) expect(agent).not.toHaveProperty(field);
    expect(agent).toMatchObject({ turnStartedAt: T0 + 5000, autoSincePrompt: 1 });
    expect(s.today).toBe(stopped.today);
    // Another turn end, or a prompt of the owner, still drops the answer.
    expect(applyAutoContinue(shown, 's1', item(T0 + 5000), STOP + 1)).toBe(shown);
    const prompted = ev({ event: 'UserPromptSubmit', ...b, prompt: 'no' }, shown, T0 + 4000);
    expect(applyAutoContinue(prompted, 's1', item(T0 + 5000), STOP)).toBe(prompted);
  });

  test('the same for a turn whose end waits for a subagent', () => {
    const shown = applyTurnQuestion(deferred, 's1', 'Approve the plan?', DEFERRED_STOP);
    const s = applyAutoContinue(shown, 's1', item(T0 + 5000), DEFERRED_STOP);
    for (const field of ['question', 'waitingSince', 'turnQuestion', 'stoppedAt']) expect(s.agents['s1']).not.toHaveProperty(field);
    expect(s.turnEnded['s1']).toBeUndefined();
    expect(s.agents['s1']?.autoSincePrompt).toBe(1);
  });

  test('a late or blocked call gives the same state back', () => {
    const ask: Ask = { id: 'k1', spec: { kind: 'text', question: 'Name?' }, openedAt: T0 };
    const asked = applyAskOpen(deferred, 's1', ask, T0 + 2500);
    if (asked === null) throw new Error('ask did not open');
    const cases: readonly [HerdState, number][] = [
      [stopped, STOP + 1],
      [ev({ event: 'SessionEnd', ...b }, stopped, T0 + 5000), STOP],
      [run([{ event: 'SessionStart', ...b }, { event: 'StopFailure', ...b, error: 'x' }]), T0 + 1000],
      [asked, DEFERRED_STOP],
      [EMPTY_HERD, STOP],
    ];
    for (const [state, at] of cases) expect(applyAutoContinue(state, 's1', item(T0 + 5000), at)).toBe(state);
  });

  test('at most 20 items, oldest gone; the counter adds up and a prompt removes it', () => {
    let s = stopped;
    let stamp = STOP;
    for (let i = 0; i < 21; i += 1) {
      s = applyAutoContinue(s, 's1', item(T0 + 10_000 + i * 1000, `Q${String(i)}?`), stamp);
      stamp = T0 + 10_500 + i * 1000;
      s = ev({ event: 'Stop', ...b }, s, stamp);
    }
    const agent = s.history.find((h) => h.id === 's1');
    expect(agent?.autoContinues).toHaveLength(20);
    expect(agent?.autoContinues?.[0]?.question).toBe('Q1?');
    expect(agent?.autoContinues?.at(-1)?.question).toBe('Q20?');
    const two = applyAutoContinue(ev({ event: 'Stop', ...b }, applyAutoContinue(stopped, 's1', item(T0 + 5000), STOP), T0 + 6000), 's1', item(T0 + 7000), T0 + 6000);
    expect(two.agents['s1']?.autoSincePrompt).toBe(2);
    const prompted = ev({ event: 'UserPromptSubmit', ...b, prompt: 'go' }, two, T0 + 8000);
    expect(prompted.agents['s1']?.autoSincePrompt).toBeUndefined();
    const tool = ev({ event: 'PreToolUse', ...b, toolName: 'Bash', toolInput: { command: 'ls' } }, two, T0 + 8000);
    expect(tool.agents['s1']?.autoSincePrompt).toBe(2);
  });

  test('a turn-end verdict after the continue is dropped', () => {
    const s = applyAutoContinue(stopped, 's1', item(T0 + 5000), STOP);
    expect(applyTurnQuestion(s, 's1', 'q', STOP)).toBe(s);
  });

  test('an empty question is stored as the default text', () => {
    const s = applyAutoContinue(stopped, 's1', item(T0 + 5000, ''), STOP);
    expect(s.agents['s1']?.autoContinues?.[0]?.question).toBe('Claude is waiting for you');
  });
});

type AutoItemSeen = NonNullable<Agent['autoContinues']>[number];

describe('automatic answers', () => {
  const wait: AutoWait = { id: 'w1', openedAt: T0 + 1000, endsAt: T0 + 91_000 };
  const running = run([{ event: 'SessionStart', ...b }]);
  const ended = run([{ event: 'SessionStart', ...b }, { event: 'Stop', ...b }]);
  const entryOf = (state: HerdState): Agent | undefined => state.history.find((h) => h.id === 's1');
  const dialog: HookEvent = { event: 'PermissionRequest', ...b, toolName: 'AskUserQuestion', toolInput: {}, dialogQuestion: 'Which storage?' };
  const item: AutoContinue = { id: 'c1', at: T0 + 95_000, kind: 'dialog', ruleId: 'take-recommended', scope: 'user', question: 'Which storage?', answer: 'JSON file', why: 'It is recommended.' };

  test('a wait is set, moves its end, and goes', () => {
    const set = applyAutoWait(running, 's1', wait);
    expect(set.agents['s1']?.autoWait).toEqual(wait);
    const moved = applyAutoWait(set, 's1', { ...wait, endsAt: T0 + 31_000 });
    expect(moved.agents['s1']?.autoWait).toEqual({ ...wait, endsAt: T0 + 31_000 });
    expect(applyAutoWaitEnd(moved, 's1', 'w1')).toEqual(running);
  });

  test('a wait of a turn that already ended stays with the session when its chat question shows', () => {
    const set = applyAutoWait(ended, 's1', wait);
    expect(set.agents['s1']).toBeUndefined();
    expect(entryOf(set)?.autoWait).toEqual(wait);
    expect(applyAutoWaitEnd(set, 's1', 'w1')).toEqual(ended);
    const shown = applyTurnQuestion(set, 's1', 'Go on?', T0 + 1000);
    expect(shown.agents['s1']).toMatchObject({ question: 'Go on?', autoWait: wait });
    expect(applyAutoWaitEnd(shown, 's1', 'w1').agents['s1']).not.toHaveProperty('autoWait');
  });

  test('an old wait id, a session with no wait, a subagent and an unknown session give the same state', () => {
    const set = applyAutoWait(running, 's1', wait);
    expect(applyAutoWaitEnd(set, 's1', 'w0')).toBe(set);
    expect(applyAutoWaitEnd(running, 's1', 'w1')).toBe(running);
    expect(applyAutoWaitEnd(ended, 's1', 'w1')).toBe(ended);
    expect(applyAutoWait(running, 's9', wait)).toBe(running);
    expect(applyAutoWaitEnd(running, 's9', 'w1')).toBe(running);
    const withSub = run([{ event: 'SessionStart', ...b }, { event: 'SubagentStart', ...b, agentId: 'a1', agentType: 'Plan' }]);
    expect(applyAutoWait(withSub, 's1/a1', wait)).toBe(withSub);
  });

  test('an answered dialog is kept and counted, and its question goes', () => {
    const asked = run([{ event: 'SessionStart', ...b }, dialog]);
    const agent = applyAutoAnswer(asked, 's1', item).agents['s1'];
    expect(agent?.autoContinues).toEqual([item]);
    expect(agent?.autoSincePrompt).toBe(1);
    expect(agent?.lastStepAt).toBe(item.at);
    for (const field of ['question', 'waitingSince', 'dialogQuestion']) expect(agent).not.toHaveProperty(field);
  });

  test('an answer to a page question leaves the open ask to applyAskClose', () => {
    const ask: Ask = { id: 'k1', spec: { kind: 'approval', question: 'Start stage 2?' }, openedAt: T0 + 2000 };
    const opened = applyAskOpen(running, 's1', ask, T0 + 2000);
    if (opened === null) throw new Error('ask did not open');
    const answered = applyAutoAnswer(opened, 's1', { ...item, kind: 'page' });
    expect(answered.agents['s1']).toMatchObject({ ask, question: 'Start stage 2?', waitingSince: T0 + 2000, autoSincePrompt: 1 });
    expect(applyAskClose(answered, 's1', 'k1', item.at).agents['s1']).not.toHaveProperty('question');
  });

  test('all kinds share one count, and a prompt of the owner starts it again', () => {
    const two = applyAutoAnswer(applyAutoContinue(ended, 's1', { ...item, kind: 'chat' }, T0 + 1000), 's1', { ...item, id: 'c2', kind: 'plan' });
    expect(two.agents['s1']?.autoSincePrompt).toBe(2);
    expect(two.agents['s1']?.autoContinues?.map(({ id }) => id)).toEqual(['c1', 'c2']);
    expect(ev({ event: 'UserPromptSubmit', ...b, prompt: 'go' }, two, T0 + 99_000).agents['s1']?.autoSincePrompt).toBeUndefined();
  });

  test('an answer that is known late is kept and counted, and changes nothing else', () => {
    for (const state of [ended, run([{ event: 'SessionStart', ...b }, dialog])]) {
      const was = state.agents['s1'] ?? state.history[0];
      const counted = applyAutoCount(state, 's1', 1, item);
      expect(counted.agents['s1'] ?? counted.history[0]).toEqual({ ...was, autoContinues: [item], autoSincePrompt: 1 });
      const only = applyAutoCount(state, 's1', 1);
      expect(only.agents['s1'] ?? only.history[0]).toEqual({ ...was, autoSincePrompt: 1 });
    }
    const two = applyAutoCount(applyAutoCount(ended, 's1', 2), 's1', 0, item);
    expect(two.history[0]).toMatchObject({ autoContinues: [item], autoSincePrompt: 2 });
    // The owner's prompt was known late: what counted before it goes.
    expect(applyAutoCount(two, 's1', -1).history[0]?.autoSincePrompt).toBe(1);
    expect(applyAutoCount(two, 's1', -2).history[0]).not.toHaveProperty('autoSincePrompt');
    expect(applyAutoCount(EMPTY_HERD, 's1', 1, item)).toBe(EMPTY_HERD);
  });

  test('an answer for a session that does not run gives the same state', () => {
    expect(applyAutoAnswer(ended, 's1', item)).toBe(ended);
    expect(applyAutoAnswer(EMPTY_HERD, 's1', item)).toBe(EMPTY_HERD);
  });

  test('isHerdState accepts items from before they had an id, a kind and an answer', () => {
    const old: AutoItemSeen = { at: T0, ruleId: 'plan-gate', scope: 'project', question: 'Go on?' };
    const agent = running.agents['s1'];
    expect(isHerdState({ ...running, agents: { s1: { ...agent, autoContinues: [old] } } })).toBe(true);
    expect(isHerdState({ ...running, history: [{ ...agent, autoContinues: [old] }] })).toBe(true);
    // The type makes a reader check the id before it reads the newer fields.
    const answers = [old, item].map((seen) => (seen.id === undefined ? null : seen.answer));
    expect(answers).toEqual([null, 'JSON file']);
  });
});

describe('undo of an automatic answer', () => {
  const item: AutoContinue = { id: 'a1', at: T0, kind: 'dialog', ruleId: 'r', scope: 'local', question: 'Which storage?', answer: 'One JSON file', why: '' };
  const running = applyAutoAnswer(run([{ event: 'UserPromptSubmit', ...b, prompt: 'go' }]), 's1', item);
  const idle = run([{ event: 'Stop', ...b }], running);
  const itemIn = (state: HerdState): unknown => (state.agents['s1'] ?? state.history[0])?.autoContinues?.[0];

  test('marks one answer, in a session that runs or is idle', () => {
    expect(idle.agents['s1']).toBeUndefined();
    for (const state of [running, idle]) {
      expect(itemIn(applyAnswerMark(state, 's1', 'a1', 'closed'))).toEqual({ ...item, closed: true });
      const undoing = applyAnswerMark(state, 's1', 'a1', 'undoing');
      expect(itemIn(undoing)).toEqual({ ...item, undoing: true });
      expect(itemIn(applyAnswerMark(undoing, 's1', 'a1', 'kept'))).toEqual(item);
      expect(itemIn(applyAnswerMark(undoing, 's1', 'a1', 'closed'))).toEqual({ ...item, undoing: true, closed: true });
      expect(itemIn(applyAnswerMark(undoing, 's1', 'a1', 'undone'))).toEqual({ ...item, undone: true });
    }
  });

  test('an unknown answer or session changes nothing', () => {
    expect(applyAnswerMark(running, 's1', 'a2', 'closed')).toBe(running);
    expect(applyAnswerMark(running, 's2', 'a1', 'closed')).toBe(running);
    expect(findAnswer(running, 's1', 'a2')).toBeUndefined();
    expect(findAnswer(running, 's2', 'a1')).toBeUndefined();
    expect(findAnswer(running, 's1', 'a1')).toEqual(item);
    expect(findAnswer(idle, 's1', 'a1')).toEqual(item);
  });

  test('nothing can be undone in a session that is closed', () => {
    const closed = run([{ event: 'SessionEnd', ...b }], idle);
    expect(itemIn(closed)).toEqual(item);
    expect(findAnswer(closed, 's1', 'a1')).toBeUndefined();
  });

  test('the mark of the mod is set once and goes away', () => {
    for (const state of [running, idle]) {
      const ready = applyUndoReady(state, 's1', true);
      expect((ready.agents['s1'] ?? ready.history[0])?.undoReady).toBe(true);
      expect(applyUndoReady(ready, 's1', true)).toBe(ready);
      expect(applyUndoReady(ready, 's1', false)).toEqual(state);
      expect(applyUndoReady(state, 's1', false)).toBe(state);
    }
    expect(applyUndoReady(running, 's2', true)).toBe(running);
  });

  test('the mod can also take replies of the owner: it says so each time', () => {
    const undoOnly = applyUndoReady(running, 's1', true);
    expect(undoOnly.agents['s1']).not.toHaveProperty('replyReady');
    const both = applyUndoReady(undoOnly, 's1', true, true);
    expect(both.agents['s1']).toMatchObject({ undoReady: true, replyReady: true });
    expect(applyUndoReady(both, 's1', true, true)).toBe(both);
    expect(applyUndoReady(both, 's1', true)).toEqual(undoOnly);
    expect(applyUndoReady(both, 's1', false)).toEqual(running);
  });

  test("a prompt that Herd sent starts a turn, but is not the owner's", () => {
    const state = run([{ event: 'UserPromptSubmit', ...b, prompt: 'Stop. Undo it.', byHerd: true }], idle);
    expect(state.agents['s1']).toMatchObject({ autoSincePrompt: 1, task: 'go' });
    expect(state.agents['s1']?.stoppedAt).toBeUndefined();
  });

  test("a prompt of a schedule or another plugin starts a turn and names the work, but does not start the count again", () => {
    const state = run([{ event: 'UserPromptSubmit', ...b, prompt: 'Look at the build.', byOther: true }], idle);
    expect(state.agents['s1']).toMatchObject({ autoSincePrompt: 1, task: 'Look at the build.' });
    expect(state.agents['s1']?.stoppedAt).toBeUndefined();
  });
});

describe('a question that a rule left for the owner', () => {
  const stop: AutoStop = { id: 'x1', at: T0 + 5000, question: 'May I overwrite it?', kind: 'dialog', stop: { by: 'word', word: 'overwrite', ruleId: 'r' }, scope: 'local', sensitivity: 'balanced' };
  const byAgent: AutoStop = { id: 'x2', at: T0 + 6000, question: 'Delete it?', kind: 'dialog', stop: { by: 'agent', why: 'It deletes a table.' } };
  const item: AutoContinue = { id: 'a1', at: T0, kind: 'dialog', ruleId: 'r', scope: 'local', question: 'Which storage?', answer: 'One JSON file', why: '', sensitivity: 'strict' };
  const running = applyAutoAnswer(run([{ event: 'UserPromptSubmit', ...b, prompt: 'go' }]), 's1', item);
  const idle = run([{ event: 'Stop', ...b }], running);
  const sessionIn = (state: HerdState): Agent | undefined => state.agents['s1'] ?? state.history[0];

  test('is kept in a session that runs or is idle, and changes nothing else', () => {
    for (const state of [running, idle]) expect(sessionIn(applyAutoStop(state, 's1', stop))).toEqual({ ...sessionIn(state), autoStops: [stop] });
    expect(applyAutoStop(running, 's2', stop)).toBe(running);
  });
  test('newest last, at most 20, with the question as every view shows it', () => {
    let state = running;
    for (let i = 0; i < 25; i += 1) state = applyAutoStop(state, 's1', { ...stop, id: `x${String(i)}`, question: `\n ${'long '.repeat(60)}\nmore` });
    const stops = sessionIn(state)?.autoStops ?? [];
    expect(stops.map(({ id }) => id)).toEqual(Array.from({ length: 20 }, (_, i) => `x${String(i + 5)}`));
    expect(stops[0]?.question.length).toBeLessThanOrEqual(140);
    expect(stops[0]?.question).not.toContain('\n');
  });
  test('is closed alone; an unknown one gives the same state', () => {
    const state = applyAutoStop(applyAutoStop(idle, 's1', stop), 's1', byAgent);
    expect(sessionIn(applyStopClose(state, 's1', 'x1'))?.autoStops).toEqual([{ ...stop, closed: true }, byAgent]);
    expect(applyStopClose(state, 's1', 'a1')).toBe(state);
    expect(applyStopClose(state, 's2', 'x1')).toBe(state);
  });
  test('a new level shows on a stop and on an answer, and ends an old refusal', () => {
    const state = applyAutoStop(running, 's1', stop);
    const refused = applyAutoLevel(applyAutoLevel(state, 's1', 'x1', { refused: 'untrusted' }), 's1', 'a1', { refused: 'gone' });
    expect(sessionIn(refused)).toMatchObject({ autoStops: [{ ...stop, levelRefused: 'untrusted' }], autoContinues: [{ ...item, levelRefused: 'gone' }] });
    const changed = applyAutoLevel(applyAutoLevel(refused, 's1', 'x1', { sensitivity: 'relaxed' }), 's1', 'a1', { sensitivity: 'relaxed' });
    expect(sessionIn(changed)?.autoStops).toEqual([{ ...stop, sensitivity: 'relaxed' }]);
    expect(sessionIn(changed)?.autoContinues).toEqual([{ ...item, sensitivity: 'relaxed' }]);
  });
  test('a stop by the agent names no rule, so it has no level; an unknown item gives the same state', () => {
    const state = applyAutoStop(running, 's1', byAgent);
    expect(applyAutoLevel(state, 's1', 'x2', { sensitivity: 'relaxed' })).toBe(state);
    expect(applyAutoLevel(state, 's1', 'x2', { refused: 'gone' })).toBe(state);
    expect(applyAutoLevel(state, 's1', 'x9', { refused: 'gone' })).toBe(state);
    expect(applyAutoLevel(state, 's2', 'a1', { refused: 'gone' })).toBe(state);
  });
});
