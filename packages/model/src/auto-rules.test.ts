import { describe, expect, it } from 'vitest';
import { type AutoRule, mergeAutoRules, parseAutoRuleFile, RULE_TEXT_MAX } from './auto-rules.js';

const rule = (over: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
  id: 'plan-gate',
  when: 'the plan only edits docs',
  action: 'approve',
  enabled: true,
  createdAt: '2026-12-23T10:00:00Z',
  updatedAt: '2026-12-23T10:00:00Z',
  ...over,
});

const parsedRules = (rules: readonly unknown[]): readonly AutoRule[] => {
  const file = parseAutoRuleFile({ version: 1, rules });
  if (file instanceof Error) throw file;
  return file.rules;
};

const typed = (over: Partial<AutoRule> = {}): AutoRule => ({
  id: 'plan-gate',
  when: 'a',
  action: 'approve',
  enabled: true,
  ...over,
});

describe('parseAutoRuleFile', () => {
  it.each([
    ['null', null],
    ['array', []],
    ['version 2', { version: 2, rules: [] }],
    ['no rules', { version: 1 }],
    ['rules object', { version: 1, rules: {} }],
  ])('gives an Error for %s', (_name, json) => {
    expect(parseAutoRuleFile(json)).toBeInstanceOf(Error);
  });

  it('keeps a valid rule', () => {
    expect(parsedRules([rule({ note: 'n' })])).toEqual([{ ...rule(), note: 'n' }]);
  });

  it.each([
    ['no id', { id: undefined }],
    ['empty id', { id: '' }],
    ['bad action', { action: 'pick' }],
    ['bad enabled', { enabled: 'yes' }],
    ['long when', { when: 'x'.repeat(RULE_TEXT_MAX + 1) }],
    ['bad createdAt', { createdAt: 5 }],
    ['bad note type', { note: 5 }],
    ['long note', { note: 'x'.repeat(RULE_TEXT_MAX + 1) }],
  ])('skips a rule with %s and keeps the sibling', (_name, over) => {
    const rules = parsedRules([rule(over), rule({ id: 'ok' })]);
    expect(rules.map((r) => r.id)).toEqual(['ok']);
  });

  it('keeps the first of a duplicate id', () => {
    const rules = parsedRules([rule({ when: 'first' }), rule({ when: 'second' })]);
    expect(rules.map((r) => r.when)).toEqual(['first']);
  });

  it('keeps a rule with no timestamps, without the keys', () => {
    const [first] = parsedRules([rule({ createdAt: undefined, updatedAt: undefined })]);
    expect(first).toBeDefined();
    expect(first && 'createdAt' in first).toBe(false);
    expect(first && 'updatedAt' in first).toBe(false);
  });

  it('gives a rule without note when note is missing', () => {
    const [first] = parsedRules([rule()]);
    expect(first).toBeDefined();
    expect(first && 'note' in first).toBe(false);
  });
});

describe('mergeAutoRules', () => {
  it('keeps rules with different ids, each with its scope', () => {
    const merged = mergeAutoRules([
      { scope: 'user', rules: [typed({ id: 'a' })] },
      { scope: 'project', rules: [typed({ id: 'b' })] },
    ]);
    expect(merged.map((r) => [r.id, r.scope])).toEqual([['a', 'user'], ['b', 'project']]);
  });

  it('drops a rule a narrower scope disables', () => {
    const merged = mergeAutoRules([
      { scope: 'project', rules: [typed()] },
      { scope: 'local', rules: [typed({ enabled: false })] },
    ]);
    expect(merged.find((r) => r.id === 'plan-gate')).toBeUndefined();
  });

  it('lets the narrower scope win by id', () => {
    const merged = mergeAutoRules([
      { scope: 'user', rules: [typed({ when: 'a' })] },
      { scope: 'project', rules: [typed({ when: 'b' })] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ when: 'b', scope: 'project' });
  });

  it('does not depend on input order', () => {
    const files = [
      { scope: 'user', rules: [typed({ id: 'u' }), typed({ id: 'shared', when: 'user' })] },
      { scope: 'project', rules: [typed({ id: 'p' }), typed({ id: 'shared', when: 'project' })] },
      { scope: 'local', rules: [typed({ id: 'l' }), typed({ id: 'shared', when: 'local' })] },
    ] as const;
    const forward = mergeAutoRules(files);
    const sorted = (rules: readonly { readonly id: string }[]) => rules.map((r) => r.id).sort();
    expect(sorted(forward)).toEqual(['l', 'p', 'shared', 'u']);
    expect(forward.find((r) => r.id === 'shared')).toMatchObject({ when: 'local', scope: 'local' });
    expect(mergeAutoRules([...files].reverse())).toEqual(forward);
    expect(mergeAutoRules([files[1], files[2], files[0]])).toEqual(forward);
  });
});
