import { describe, expect, test } from 'vitest';
import { isUpkeep, toolKind } from './activity.js';

describe('toolKind', () => {
  test('tool kinds', () => {
    expect(toolKind('Read')).toBe('reading');
    expect(toolKind('Grep')).toBe('reading');
    expect(toolKind('Edit')).toBe('editing');
    expect(toolKind('Bash')).toBe('commands');
    expect(toolKind('Agent')).toBe('delegating');
    expect(toolKind('WebFetch')).toBe('web');
    expect(toolKind('mcp__x__y')).toBe('other');
  });
});

describe('isUpkeep', () => {
  test('upkeep', () => {
    expect(isUpkeep('ArtifactData', {})).toBe(true);
    expect(isUpkeep('mcp__claude-artifacts__db_write', {})).toBe(true);
    expect(isUpkeep('TaskUpdate', {})).toBe(true);
    expect(isUpkeep('Bash', { command: 'node "/Users/a/.claude/plugins/cache/awesome-claude/herd/1.4.0/scripts/task-state.mjs" s 1 review' })).toBe(true);
    expect(isUpkeep('Bash', { command: 'node scripts/task-state.mjs' })).toBe(false);
    expect(isUpkeep('Bash', { command: 'pnpm test' })).toBe(false);
    expect(isUpkeep('Bash', { command: 'node "/x/herd/1.6.0/scripts/tasks.mjs" "s" \'[]\'' })).toBe(true);
    expect(isUpkeep('Read', {})).toBe(false);
  });
});
