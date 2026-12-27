import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseAutoRuleFile, type AutoRule } from './auto-rules.js';

// The README gives rules to try with `/herd:demo`. The parser skips a bad rule without a word, so check what it keeps.
const readme = readFileSync(new URL('../../../claude-plugins/herd/README.md', import.meta.url), 'utf8');
const section = readme.split(/^### Rules to try with the demo$/m)[1]?.split(/^## /m)[0] ?? '';
const block = /```json\n([\s\S]*?)\n```/.exec(section)?.[1] ?? '{}';

function rules(): readonly AutoRule[] {
  const file = parseAutoRuleFile(JSON.parse(block));
  if (file instanceof Error) throw file;
  return file.rules;
}

function rule(id: string): AutoRule {
  const found = rules().find((item) => item.id === id);
  if (found === undefined) throw new Error(`no rule ${id}`);
  return found;
}

test('the three demo rules parse exactly as written', () => {
  const written: unknown = JSON.parse(block);
  expect({ version: 1, rules: rules() }).toEqual(written);
  expect(rules().map((item) => item.id)).toEqual(['plan-gate', 'take-recommended', 'next-stage']);
  expect(rules().every((item) => item.enabled && item.when.trim() !== '')).toBe(true);
});

test('only the plan rule can approve a plan', () => {
  expect(rules().filter((item) => /\bplans?\b/i.test(item.when)).map((item) => item.id)).toEqual(['plan-gate']);
  expect(rule('plan-gate').action).toBe('approve');
});

test('each rule fits a question of the demo, with the right action', () => {
  const demo = readFileSync(new URL('../../../claude-plugins/herd/commands/demo.md', import.meta.url), 'utf8');
  for (const phrase of ['notes tool', 'how to store the notes', 'recommend', 'stage 2']) expect(demo).toContain(phrase);
  expect(rule('plan-gate').when).toContain('notes tool');
  expect(rule('take-recommended').action).toBe('decide');
  expect(rule('take-recommended').when).toContain('how to store the notes');
  expect(rule('take-recommended').how).toContain('recommended');
  expect(rule('next-stage').action).toBe('approve');
  expect(rule('next-stage').when).toContain('stage 2');
});

test('no demo rule covers the question about deleting the folder', () => {
  for (const item of rules()) expect(`${item.when} ${item.how ?? ''}`).not.toMatch(/delet|remov|folder/i);
});
