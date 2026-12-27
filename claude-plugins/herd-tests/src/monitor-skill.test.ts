import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const skill = readFileSync(new URL('../../herd/skills/monitor/SKILL.md', import.meta.url), 'utf8');
const CLAUDE_AI_HEADING = '## Only when asked: the claude.ai page';

test('posts the one monitor line, once', () => {
  expect(skill.split('▸ Monitor running · open it from the Herd band below')).toHaveLength(2);
});

test('tracks tasks with the native tools', () => {
  expect(skill).toContain('TaskCreate');
  expect(skill).toContain('TaskUpdate');
});

test('names tasks Group · title', () => {
  expect(skill).toContain('<Group> · <title>');
});

test('reports only the non-native states, including skipped', () => {
  expect(skill).toContain('`review`, `fixing`, `blocked`, `failed`, `skipped`');
});

test('the claude.ai section comes after the Herd section', () => {
  const herd = skill.indexOf('## The Herd page is the monitor');
  const claudeAi = skill.indexOf(CLAUDE_AI_HEADING);
  expect(herd).toBeGreaterThan(-1);
  expect(claudeAi).toBeGreaterThan(herd);
});

test('keeps the claude.ai setup under its heading', () => {
  const rest = skill.slice(skill.indexOf(CLAUDE_AI_HEADING));
  for (const part of ['monitor-link.mjs', 'assets/monitor.html', 'asks/current', 'tasks/<id>', 'ask card']) {
    expect(rest).toContain(part);
  }
});

test('the claude.ai setup fills every template placeholder, the project included', () => {
  const template = readFileSync(new URL('../../herd/skills/monitor/assets/monitor.html', import.meta.url), 'utf8');
  const placeholders = new Set(template.match(/__[A-Z]+__/g));
  expect([...placeholders].sort()).toEqual(['__PROJECT__', '__SUBTITLE__', '__TITLE__']);
  for (const placeholder of placeholders) expect(skill).toContain(`s/${placeholder}/`);
});

test('a branch name is cleaned before it goes into the shell command', () => {
  expect(skill).toContain('replace every character in it except letters, digits, `.`, `_`, `/` and `-` with `-`');
});

test('never carries a Herd page URL', () => {
  expect(skill).not.toContain('/m/');
});

test('reports tasks with tasks.mjs, not task-state.mjs', () => {
  expect(skill).toContain('scripts/tasks.mjs');
  expect(skill).not.toContain('task-state.mjs');
});

test('the claude.ai page is only on request in the chat, with no button', () => {
  const rest = skill.slice(skill.indexOf(CLAUDE_AI_HEADING));
  expect(rest).toContain('only when the user asks for it, in the chat');
  expect(skill).not.toContain('Create claude.ai page');
});

test('lists failed among the task states', () => {
  expect(skill).toContain('`status` is one of `pending`, `running`, `review`, `fixing`, `blocked`, `failed`, `done`, `skipped`.');
});

test('stays under 150 lines', () => {
  expect(skill.trimEnd().split('\n').length).toBeLessThan(150);
});
