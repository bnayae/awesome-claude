import { expect, test } from 'vitest';
import { isHerdJob, linkAgent } from './agent-link.js';
import type { SessionTask, TaskState } from './task-list.js';

const t = (id: string, state: TaskState): SessionTask => ({ id, subject: `G · ${id}`, state, since: 0, reviewRounds: 0 });

test('a tag that names a task links by tag and is removed from the label', () => {
  expect(linkAgent('[T6]  Final review', [t('T6', 'pending'), t('T5', 'running')])).toEqual({ label: 'Final review', link: { taskId: 'T6', by: 'tag' } });
});
test('an unknown tag falls back to the guess and keeps its text', () => {
  expect(linkAgent('[T99] Review', [t('T5', 'running')])).toEqual({ label: '[T99] Review', link: { taskId: 'T5', by: 'guess' } });
});
test('guess needs exactly one working task; blocked does not count', () => {
  expect(linkAgent('Explore', [t('A', 'running'), t('B', 'review')])).toEqual({ label: 'Explore' });
  expect(linkAgent('Explore', [t('A', 'blocked')])).toEqual({ label: 'Explore' });
  expect(linkAgent('Explore', [t('A', 'fixing'), t('B', 'blocked')]).link).toEqual({ taskId: 'A', by: 'guess' });
});
test('Herd jobs are hidden, others are not', () => {
  expect(isHerdJob('node "/Users/x/.claude/plugins/cache/awesome-claude/herd/1.8.1/scripts/ask.mjs" "s1" \'{}\'')).toBe(true);
  expect(isHerdJob('node claude-plugins/herd/scripts/tasks.mjs s1 []')).toBe(true);
  expect(isHerdJob('make verify')).toBe(false);
  expect(isHerdJob('node scripts/ask.mjs')).toBe(false);
});
