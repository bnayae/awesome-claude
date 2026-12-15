import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const demo = readFileSync(new URL('../../herd/commands/demo.md', import.meta.url), 'utf8');

const TASKS = [
  'Setup · Install deps',
  'Setup · Configure env',
  'Setup · Seed data',
  'Build · Parse input',
  'Build · Core logic',
  'Build · API layer',
  'Build · UI wiring',
  'Ship · Docs',
  'Ship · Release notes',
  'Ship · Publish',
];

test('has the demo frontmatter', () => {
  expect(demo).toContain('description: Run a short fake job to review the Herd monitor');
  expect(demo).toContain('disable-model-invocation: true');
});

test('creates the 10 tasks, split 3/4/3 by group', () => {
  for (const name of TASKS) expect(demo).toContain(`\`${name}\``);
  const prefix = (group: string) => TASKS.filter((t) => t.startsWith(`${group} · `)).length;
  expect([prefix('Setup'), prefix('Build'), prefix('Ship')]).toEqual([3, 4, 3]);
});

test('runs cheap haiku subagents', () => {
  expect(demo).toContain('model: "haiku"');
  expect(demo).toContain('sleep 15');
});

test('shows every scripted state', () => {
  for (const state of ['review', 'fixing', 'blocked', 'failed', 'skipped']) expect(demo).toContain(state);
  expect(demo).toContain('task-state.mjs');
  expect(demo).toContain('ask.mjs');
});

test('posts the Task 7 chat line and the closing line', () => {
  expect(demo).toContain('▸ Monitor running · open it from the Herd band below');
  expect(demo).toContain('Demo finished.');
});

test('never carries a Herd page URL', () => {
  expect(demo).not.toContain('/m/');
});
