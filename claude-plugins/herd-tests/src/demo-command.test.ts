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

const bullet = (task: string): string => {
  const line = demo.split('\n').find((l) => l.trimStart().startsWith(`- \`${task}\`:`));
  if (line === undefined) throw new Error(`no bullet for ${task}`);
  return line;
};

test('reports states with tasks.mjs and the native task id', () => {
  expect(demo).toContain('scripts/tasks.mjs" "${CLAUDE_SESSION_ID}" \'[{"id":"<native task id>","status":"<state>","note":"<note>"}]\'');
  expect(demo).not.toContain('task-state.mjs');
});

test('says to use tasks.mjs when TaskCreate is missing', () => {
  expect(demo).toMatch(/no `TaskCreate`[^\n]*`tasks\.mjs`/);
});

test('Core logic goes review, fixing twice, then done', () => {
  expect(bullet('Build · Core logic')).toMatch(/`review`, `fixing`, `review`, `fixing`, `review`, then done/);
  expect(bullet('Build · Core logic')).toContain('2 review rounds');
});

test('API layer blocks with the exact ask and both options', () => {
  const line = bullet('Build · API layer');
  expect(line).toContain('`blocked`');
  expect(line).toContain('ask.mjs');
  expect(line).toContain(
    `'{"kind":"choice","question":"Demo: unblock API layer?","options":["Unblock","Fail it"]}'`,
  );
  expect(demo).toMatch(/Answer `Unblock`:[^\n]*done\. Answer `Fail it`: `failed`/);
});

test('Release notes is skipped, Seed data failed with the demo note', () => {
  expect(bullet('Ship · Release notes')).toContain('`skipped`');
  expect(bullet('Setup · Seed data')).toMatch(/`failed`, with the note `demo failure`/);
});

test('scripted states run right after each agent replies', () => {
  expect(demo).toContain("right after its agent replies");
  expect(demo).toContain('Release notes gets no agent');
});

test('posts the Task 7 chat line and the closing line', () => {
  expect(demo).toContain('▸ Monitor running · open it from the Herd band below');
  expect(demo).toContain('Demo finished.');
});

test('never carries a Herd page URL', () => {
  expect(demo).not.toContain('/m/');
});
