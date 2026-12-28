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
  expect(rules().map((item) => item.id)).toEqual(['demo-plan', 'demo-storage', 'demo-next-stage']);
  expect(rules().every((item) => item.enabled && item.when.trim() !== '')).toBe(true);
});

test('every demo rule can also answer a dialog, so each is a decide rule', () => {
  for (const item of rules()) {
    expect(item.action).toBe('decide');
    expect(item.how?.trim()).toBeTruthy();
  }
});

test('no demo id is used by another rule example in the README', () => {
  const ids = [...readme.matchAll(/"id": "([^"]+)"/g)].map(([, id]) => id);
  for (const item of rules()) expect(ids.filter((id) => id === item.id)).toHaveLength(1);
});

test('only the plan rule names plans', () => {
  expect(rules().filter((item) => /\bplans?\b/i.test(item.when)).map((item) => item.id)).toEqual(['demo-plan']);
});

test('each rule fits a question of the demo, with the right answer', () => {
  const demo = readFileSync(new URL('../../../claude-plugins/herd/commands/demo.md', import.meta.url), 'utf8');
  for (const phrase of ['notes tool', 'how to store the notes', 'recommend', 'stage 2']) expect(demo).toContain(phrase);
  expect(rule('demo-plan').when).toContain('notes tool');
  expect(rule('demo-plan').how).toMatch(/approve.*go on/i);
  expect(rule('demo-storage').when).toContain('how to store the notes');
  expect(rule('demo-storage').how).toContain('recommended');
  expect(rule('demo-next-stage').when).toContain('stage 2');
  expect(rule('demo-next-stage').how).toMatch(/approve.*go on/i);
});

test('no demo rule covers the question about deleting the folder', () => {
  for (const item of rules()) expect(`${item.when} ${item.how ?? ''}`).not.toMatch(/delet|remov|folder/i);
});
