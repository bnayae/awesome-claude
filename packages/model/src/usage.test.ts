import { describe, expect, test } from 'vitest';
import { addUsage, parseUsageDays, usageKeyOf, type UsageDays } from './usage.js';

describe('usageKeyOf', () => {
  test('Skill gives skill:<name>', () => {
    expect(usageKeyOf('Skill', { skill: 'superpowers:writing-plans' })).toBe('skill:superpowers:writing-plans');
  });
  test('Agent and Task give agent:<type>', () => {
    expect(usageKeyOf('Agent', { subagent_type: 'Explore' })).toBe('agent:Explore');
    expect(usageKeyOf('Task', { subagent_type: 'Plan' })).toBe('agent:Plan');
  });
  test('mcp tools give mcp:<server>, server kept raw', () => {
    expect(usageKeyOf('mcp__github__get_issue', {})).toBe('mcp:github');
    expect(usageKeyOf('mcp__plugin_postman_postman__run', {})).toBe('mcp:plugin_postman_postman');
  });
  test('anything else, or an empty name, gives null', () => {
    expect(usageKeyOf('Bash', { command: 'ls' })).toBeNull();
    expect(usageKeyOf('Skill', {})).toBeNull();
    expect(usageKeyOf('Skill', { skill: '' })).toBeNull();
    expect(usageKeyOf('Agent', { subagent_type: 5 })).toBeNull();
    expect(usageKeyOf('Task', { subagent_type: '' })).toBeNull();
    expect(usageKeyOf('mcp__', {})).toBeNull();
    expect(usageKeyOf('mcp__github', {})).toBeNull();
    expect(usageKeyOf('mcp____tool', {})).toBeNull();
  });
});

describe('addUsage', () => {
  test('counts per day and key', () => {
    const a = addUsage({}, '2026-11-29', 'skill:x');
    const b = addUsage(a, '2026-11-29', 'skill:x');
    expect(b).toEqual({ '2026-11-29': { 'skill:x': 2 } });
    expect(a).toEqual({ '2026-11-29': { 'skill:x': 1 } });
  });
  test('addUsage drops days older than 35', () => {
    let days: UsageDays = {};
    for (let i = 1; i <= 40; i++) days = addUsage(days, `2026-10-${String(i).padStart(2, '0')}`, 'k');
    expect(Object.keys(days)).toHaveLength(35);
    expect(days['2026-10-05']).toBeUndefined();
    expect(days['2026-10-06']).toEqual({ k: 1 });
  });
});

test('parseUsageDays drops malformed entries', () => {
  expect(parseUsageDays({ '2026-11-29': { a: 1, b: 'x', c: -1, d: 1.5 }, '2026-11-28': 'x', '2026-11-27': {} })).toEqual({ '2026-11-29': { a: 1 }, '2026-11-27': {} });
  expect(parseUsageDays(null)).toEqual({});
});
