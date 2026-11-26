import { describe, expect, test } from 'vitest';
import { parseHookEvent, summarizeTool } from './hook-event.js';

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
  test('SessionStart', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'SessionStart', source: 'resume', session_title: 'Fix login' })).toEqual({
      event: 'SessionStart', sessionId: 's1', cwd: '/r/api', source: 'resume', sessionTitle: 'Fix login',
    });
  });
  test('UserPromptSubmit', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'hi' })).toEqual({ event: 'UserPromptSubmit', sessionId: 's1', cwd: '/r/api' });
  });
  test('PreToolUse keeps scalar tool input and agent ids', () => {
    expect(
      parseHookEvent({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls', nested: { a: 1 }, n: 2 }, agent_id: 'a1', agent_type: 'Explore' }),
    ).toEqual({ event: 'PreToolUse', sessionId: 's1', cwd: '/r/api', agentId: 'a1', agentType: 'Explore', toolName: 'Bash', toolInput: { command: 'ls', n: 2 } });
  });
  test('PostToolUseFailure', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: {}, error: 'exit 1' })).toEqual({
      event: 'PostToolUseFailure', sessionId: 's1', cwd: '/r/api', toolName: 'Bash', toolInput: {}, error: 'exit 1',
    });
  });
  test('PermissionRequest', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' } })).toEqual({
      event: 'PermissionRequest', sessionId: 's1', cwd: '/r/api', toolName: 'Bash', toolInput: { command: 'rm x' },
    });
  });
  test('PermissionDenied', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'PermissionDenied', tool_name: 'Bash', tool_input: {}, reason: 'user' })).toEqual({
      event: 'PermissionDenied', sessionId: 's1', cwd: '/r/api', toolName: 'Bash', toolInput: {}, reason: 'user',
    });
  });
  test('Notification', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'Notification', message: 'Claude needs input', notification_type: 'permission_prompt' })).toEqual({
      event: 'Notification', sessionId: 's1', cwd: '/r/api', message: 'Claude needs input', notificationType: 'permission_prompt',
    });
  });
  test('SubagentStart and SubagentStop', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' })).toEqual({
      event: 'SubagentStart', sessionId: 's1', cwd: '/r/api', agentId: 'a1', agentType: 'Explore',
    });
    expect(parseHookEvent({ ...base, hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'Explore', last_assistant_message: 'done' })).toEqual({
      event: 'SubagentStop', sessionId: 's1', cwd: '/r/api', agentId: 'a1', agentType: 'Explore', lastAssistantMessage: 'done',
    });
  });
  test('TaskCreated and TaskCompleted', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'TaskCreated', task_id: 't1', task_subject: 'x' })).toEqual({ event: 'TaskCreated', sessionId: 's1', cwd: '/r/api', taskId: 't1' });
    expect(parseHookEvent({ ...base, hook_event_name: 'TaskCompleted', task_id: 't1' })).toEqual({ event: 'TaskCompleted', sessionId: 's1', cwd: '/r/api', taskId: 't1' });
  });
  test('Stop, StopFailure, SessionEnd', () => {
    expect(parseHookEvent({ ...base, hook_event_name: 'Stop', stop_hook_active: false })).toEqual({ event: 'Stop', sessionId: 's1', cwd: '/r/api' });
    expect(parseHookEvent({ ...base, hook_event_name: 'StopFailure', error: 'rate_limit' })).toEqual({ event: 'StopFailure', sessionId: 's1', cwd: '/r/api', error: 'rate_limit' });
    expect(parseHookEvent({ ...base, hook_event_name: 'SessionEnd', reason: 'other' })).toEqual({ event: 'SessionEnd', sessionId: 's1', cwd: '/r/api', reason: 'other' });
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
