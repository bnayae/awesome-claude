import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { isDialogTool, parseHookEvent, summarizeTool } from './hook-event.js';

const fixture = (name: string): unknown => {
  const raw: unknown = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
  return raw;
};

const base = { session_id: 's1', cwd: '/r/api', transcript_path: '/t.jsonl' };

describe('parseHookEvent', () => {
  test.each([null, 'x', 3, [], {}])('returns null for %j', (input) => {
    expect(parseHookEvent(input)).toBeNull();
  });
  test('returns null without session_id', () => {
    expect(parseHookEvent({ hook_event_name: 'Stop', cwd: '/r' })).toBeNull();
  });
  test('returns null for an unknown event', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'Nope' })).toBeNull();
  });
  const stop = (message: string) => {
    const event = parseHookEvent({ ...base, hook_event_name: 'Stop', last_assistant_message: message });
    if (event?.event !== 'Stop') throw new Error('expected Stop');
    return event.lastAssistantMessage;
  };
  const ask = (tool_name: string, tool_input: object) => parseHookEvent({ ...base, hook_event_name: 'PermissionRequest', tool_name, tool_input });

  test('Stop keeps the end of last_assistant_message, at most 4000 characters', () => {
    const kept = stop(`${'x'.repeat(5000)}Approve the spec?`);
    expect(kept).toHaveLength(4000);
    expect(kept?.endsWith('Approve the spec?')).toBe(true);
  });
  test('a cut inside a surrogate pair starts the tail at a whole character', () => {
    expect(stop(`😀${'x'.repeat(3999)}`)).toBe('x'.repeat(3999));
  });
  test('Stop without last_assistant_message has no lastAssistantMessage', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'Stop' })).toEqual({ event: 'Stop', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl' });
  });
  test('a PermissionRequest of AskUserQuestion gives the first question', () => {
    expect(ask('AskUserQuestion', { questions: [{ question: 'Approve the spec?', header: 'Spec' }] })).toMatchObject({ event: 'PermissionRequest', toolName: 'AskUserQuestion', dialogQuestion: 'Approve the spec?' });
    expect(ask('AskUserQuestion', { questions: [{ question: 'Approve the spec?' }, { question: 'Which name?' }] })).toMatchObject({ dialogQuestion: 'Approve the spec? (+1 more)' });
  });
  test('a PermissionRequest of ExitPlanMode asks to approve the plan', () => {
    expect(ask('ExitPlanMode', { plan: 'do it' })).toMatchObject({ dialogQuestion: 'Approve the plan?' });
  });
  test.each([
    ['Bash', { command: 'ls' }],
    ['AskUserQuestion', { questions: [] }],
    ['AskUserQuestion', { questions: 'x' }],
    ['AskUserQuestion', { questions: [{ question: '  ' }] }],
  ])('%s with %j has no dialogQuestion', (tool, input) => {
    expect(ask(tool, input)).not.toHaveProperty('dialogQuestion');
  });
  test('a PreToolUse of AskUserQuestion has no dialogQuestion', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Q?' }] } })).not.toHaveProperty('dialogQuestion');
  });
  test('isDialogTool', () => {
    expect(['AskUserQuestion', 'ExitPlanMode', 'Bash'].map(isDialogTool)).toEqual([true, true, false]);
  });
  test('SessionStart', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'SessionStart', source: 'resume', session_title: 'Fix login' })).toEqual({
      event: 'SessionStart', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', source: 'resume', sessionTitle: 'Fix login',
    });
  });
  test('UserPromptSubmit', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'hi' })).toEqual({ event: 'UserPromptSubmit', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', prompt: 'hi' });
  });
  test('UserPromptSubmit cuts a long prompt at 4000 characters', () => {
    const event = parseHookEvent({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'x'.repeat(5000) });
    expect(event?.event === 'UserPromptSubmit' ? event.prompt?.length : undefined).toBe(4000);
  });
  test('PreToolUse keeps scalar tool input and agent ids', () => {
    expect(
      parseHookEvent({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls', nested: { a: 1 }, n: 2 }, agent_id: 'a1', agent_type: 'Explore' }),
    ).toEqual({ event: 'PreToolUse', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', agentId: 'a1', agentType: 'Explore', toolName: 'Bash', toolInput: { command: 'ls', n: 2 } });
  });
  test('PostToolUseFailure', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: {}, error: 'exit 1' })).toEqual({
      event: 'PostToolUseFailure', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', toolName: 'Bash', toolInput: {}, error: 'exit 1',
    });
  });
  test('PermissionRequest', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' } })).toEqual({
      event: 'PermissionRequest', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', toolName: 'Bash', toolInput: { command: 'rm x' },
    });
  });
  test('PermissionDenied', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'PermissionDenied', tool_name: 'Bash', tool_input: {}, reason: 'user' })).toEqual({
      event: 'PermissionDenied', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', toolName: 'Bash', toolInput: {}, reason: 'user',
    });
  });
  test('Notification', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'Notification', message: 'Claude needs input', notification_type: 'permission_prompt' })).toEqual({
      event: 'Notification', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', message: 'Claude needs input', notificationType: 'permission_prompt',
    });
  });
  test('SubagentStart and SubagentStop', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' })).toEqual({
      event: 'SubagentStart', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', agentId: 'a1', agentType: 'Explore',
    });
    expect(parseHookEvent({ ...base, hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'Explore', last_assistant_message: 'done' })).toEqual({
      event: 'SubagentStop', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', agentId: 'a1', agentType: 'Explore', lastAssistantMessage: 'done',
    });
  });
  test('TaskCreated and TaskCompleted', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'TaskCreated', task_id: 't1', task_subject: 'x' })).toEqual({ event: 'TaskCreated', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', taskId: 't1' });
    expect(parseHookEvent({ ...base, hook_event_name: 'TaskCompleted', task_id: 't1' })).toEqual({ event: 'TaskCompleted', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', taskId: 't1' });
  });
  test('Stop, StopFailure, SessionEnd', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'Stop', stop_hook_active: false })).toEqual({ event: 'Stop', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl' });
    expect(parseHookEvent({ ...base, hook_event_name: 'StopFailure', error: 'rate_limit' })).toEqual({ event: 'StopFailure', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', error: 'rate_limit' });
    expect(parseHookEvent({ ...base, hook_event_name: 'SessionEnd', reason: 'other' })).toEqual({ event: 'SessionEnd', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', reason: 'other' });
  });
});

describe('PostToolUse task changes (real hook stdin)', () => {
  test('TaskCreate gives a native pending change with the id and subject', () => {
    expect(parseHookEvent(fixture('post-tool-use-task-create'))).toMatchObject({
      event: 'PostToolUse', sessionId: 's1', toolName: 'TaskCreate', taskChange: { kind: 'native', id: '1', status: 'pending', subject: 'Write docs' },
    });
  });
  test('TaskUpdate gives a native change with the new status', () => {
    expect(parseHookEvent(fixture('post-tool-use-task-update'))).toMatchObject({
      event: 'PostToolUse', toolName: 'TaskUpdate', taskChange: { kind: 'native', id: '1', status: 'in_progress' },
    });
  });
  test('TodoWrite gives a todos change', () => {
    expect(parseHookEvent(fixture('post-tool-use-todo-write'))).toMatchObject({
      event: 'PostToolUse', toolName: 'TodoWrite',
      taskChange: { kind: 'todos', todos: [{ content: 'Write docs', status: 'in_progress' }, { content: 'Review docs', status: 'pending' }] },
    });
  });
  test('TodoWrite drops a malformed item and keeps the rest', () => {
    const e = parseHookEvent({ ...base, hook_event_name: 'PostToolUse', tool_name: 'TodoWrite', tool_input: { todos: [{ content: 'a', status: 'pending' }, { content: 3, status: 'pending' }, { content: 'b', status: 'nope' }] } });
    expect(e).toMatchObject({ taskChange: { kind: 'todos', todos: [{ content: 'a', status: 'pending' }] } });
  });
  test('a failed or empty TaskUpdate has no change', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'PostToolUse', tool_name: 'TaskUpdate', tool_input: { taskId: '1', status: 'completed' }, tool_response: { success: false } })).not.toHaveProperty('taskChange');
    expect(parseHookEvent({ ...base, hook_event_name: 'PostToolUse', tool_name: 'TaskUpdate', tool_input: { taskId: '1', subject: 'x' }, tool_response: { success: true } })).not.toHaveProperty('taskChange');
  });
  test('TaskCreate without a response id has no change', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'PostToolUse', tool_name: 'TaskCreate', tool_input: { subject: 'x' }, tool_response: {} })).not.toHaveProperty('taskChange');
  });
  test('PostToolUse for Bash has no taskChange', () => {
    const e = parseHookEvent({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: {} });
    expect(e).toEqual({ event: 'PostToolUse', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', toolName: 'Bash', toolInput: { command: 'ls' } });
  });
  test('TaskCreated stdin carries the id', () => {
    expect(parseHookEvent(fixture('task-created'))).toEqual({ event: 'TaskCreated', sessionId: 's1', cwd: '/r/api', transcriptPath: '/t.jsonl', taskId: '1' });
  });
});

describe('summarizeTool', () => {
  test('Bash shows the command', () => {
    expect(summarizeTool('Bash', { command: 'pnpm test --watch' })).toBe('Bash: pnpm test --watch');
  });
  test('file tools show the base name', () => {
    expect(summarizeTool('Edit', { file_path: '/a/b/c.ts' })).toBe('Edit: c.ts');
  });
  test('long text is cut at 60 characters', () => {
    expect(summarizeTool('Bash', { command: 'x'.repeat(100) })).toBe(`Bash: ${'x'.repeat(59)}…`);
  });
  test('no useful input shows the tool name', () => {
    expect(summarizeTool('TodoWrite', {})).toBe('TodoWrite');
  });
});

describe('transcript path and tool use id', () => {
  test('keeps transcript_path and tool_use_id', () => {
    const e = parseHookEvent({ session_id: 's1', hook_event_name: 'PreToolUse', cwd: '/r', transcript_path: '/t/s1.jsonl', tool_name: 'Bash', tool_use_id: 'toolu_1', tool_input: { command: 'make verify', run_in_background: true, description: '[T6] Run verify' } });
    expect(e).toMatchObject({ transcriptPath: '/t/s1.jsonl', toolUseId: 'toolu_1', toolInput: { run_in_background: true, description: '[T6] Run verify' } });
  });
  test('leaves both out when missing', () => {
    const e = parseHookEvent({ session_id: 's1', hook_event_name: 'Stop', cwd: '/r' });
    expect(e).not.toHaveProperty('transcriptPath');
  });
});
