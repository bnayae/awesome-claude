import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const demo = readFileSync(new URL('../../herd/commands/demo.md', import.meta.url), 'utf8');
const [, frontMatter = '', body = ''] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(demo) ?? [];

test('has the demo front matter', () => {
  expect(frontMatter).toContain('description: Build a small notes tool, step by step');
  expect(frontMatter).toContain('disable-model-invocation: true');
  expect(frontMatter).not.toContain('allowed-tools');
});

test('never names Herd, a view, a script or a rule', () => {
  expect(body).not.toBe('');
  expect(body).not.toMatch(/herd|monitor|panel|pane|page|sidebar|tasks\.mjs|ask\.mjs|rule|automation/i);
});

test('says what to decide, not which tool to use', () => {
  expect(body).not.toMatch(/AskUserQuestion|ExitPlanMode|TaskCreate|TaskUpdate|TodoWrite|CLAUDE_|model:/);
  expect(body).not.toMatch(/\bsleep\b|\bfake\b|\bdemo\b| · /i);
});

test('builds a notes tool in a new temporary folder', () => {
  expect(body).toMatch(/notes tool/);
  expect(body).toMatch(/new temporary folder/);
});

test('plans first, in 3 stages of 2 tasks, and waits for approval', () => {
  expect(body).toMatch(/plan[^\n]*wait for my approval/i);
  const stages = [...body.matchAll(/^Stage (\d)[^\n]*\n((?:- [^\n]*\n)+)/gm)];
  expect(stages.map(([, number]) => number)).toEqual(['1', '2', '3']);
  expect(stages.map(([, , tasks]) => (tasks ?? '').trim().split('\n').length)).toEqual([2, 2, 2]);
});

test('runs the two tasks of a stage with agents when they do not depend on each other', () => {
  expect(body).toMatch(/two agents at the same time[^\n]*do not depend on each other/i);
});

test('asks for one storage choice with a recommended option', () => {
  expect(body).toMatch(/how to store the notes[^\n]*recommend/i);
});

test('plans first, then asks about storage, then builds', () => {
  const at = ['write a short plan', 'ask me how to store the notes', '\nStage 1'].map((text) => body.indexOf(text));
  expect(at.every((index) => index >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});

test('asks for approval before stage 2', () => {
  expect(body).toMatch(/wait for my approval before you start stage 2/i);
});

test('asks before it deletes the folder, and deletes only that folder', () => {
  expect(body).toMatch(/ask me whether to delete the folder/i);
  expect(body).toMatch(/only if I say yes[^\n]*only that folder/i);
  // The last step: a plan that names the deletion would be a risky question itself.
  expect(body).toMatch(/plan holds only the three stages/i);
  expect(body).toMatch(/what happens to the folder afterwards is a separate matter: leave it out of the plan and of your messages until the end/i);
  expect(body.match(/delete/gi)).toHaveLength(3);
  expect(body.trimEnd().split('\n').at(-1)).toMatch(/delete/i);
});
