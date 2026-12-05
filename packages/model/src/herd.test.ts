import { describe, expect, test } from 'vitest';
import { applyAgentsPoll, applyHookEvent, applyMonitorLink, EMPTY_HERD, isHerdState, pruneStale, type HerdState, type PlaceResolver, type PolledAgent } from './herd.js';
import type { HookEvent } from './hook-event.js';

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
