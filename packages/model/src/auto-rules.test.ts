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
    ['long when', { when: 'x'.repeat(RULE_TEXT_MAX + 1) }],
    ['bad createdAt', { createdAt: 5 }],
    ['bad note type', { note: 5 }],
    ['id with space', { id: 'bad id' }],
    ['id path', { id: '../x' }],
    ['id of 65 chars', { id: 'a'.repeat(65) }],
    ['when with newline', { when: 'a\nb' }],
    ['note with tab', { note: 'a\tb' }],
    ['long note', { note: 'x'.repeat(RULE_TEXT_MAX + 1) }],
    ['when with a right-to-left override (U+202E)', { when: 'docs only \u202Eevil' }],
    ['when with a zero-width space (U+200B)', { when: 'docs\u200Bonly' }],
    ['when with a tag char (U+E0041)', { when: 'docs only \u{E0041}' }],
    ['when with a line separator (U+2028)', { when: 'docs\u2028only' }],
    ['when with a paragraph separator (U+2029)', { when: 'docs\u2029only' }],
    ['when with a private-use char (U+E000)', { when: 'docs \uE000' }],
    ['when with an unassigned code point (U+0378)', { when: 'docs \u0378' }],
    ['when with a C1 control (U+0085)', { when: 'docs\u0085only' }],
    ['note with a zero-width joiner (U+200D)', { note: 'a\u200Db' }],
    ['when with a variation selector (U+FE01)', { when: 'docs\uFE01only' }],
    ['when with a variation selector supplement (U+E0100)', { when: 'docs\u{E0100}only' }],
    ['when with a combining grapheme joiner (U+034F)', { when: 'docs\u034Fonly' }],
    ['when with a hangul filler (U+3164)', { when: 'docs\u3164only' }],
    ['when with a braille blank (U+2800)', { when: 'docs\u2800only' }],
    ['when with an emoji variation selector (U+FE0F)', { when: 'docs \u2705\uFE0F' }],
  ])('skips a rule with %s and keeps the sibling', (_name, over) => {
    const rules = parsedRules([rule(over), rule({ id: 'ok' })]);
    expect(rules.map((r) => r.id)).toEqual(['ok']);
  });

  it.each([
    ['accents', 'le plan est approuvé, café déjà vu'],
    ['emoji', 'the plan is approved 🚀 ✅'],
    ['a simple emoji without FE0F', '🚀'],
    ['Hebrew', 'התוכנית אושרה'],
  ])('keeps a rule whose text has %s', (_name, when) => {
    expect(parsedRules([rule({ when, note: when })]).map((r) => r.when)).toEqual([when]);
  });

  it('keeps the first of a duplicate id', () => {
    const rules = parsedRules([rule({ when: 'first' }), rule({ when: 'second' })]);
    expect(rules.map((r) => r.when)).toEqual(['first']);
  });

  it.each([
    ['no when', { id: 'plan-gate', enabled: false }],
    ['enabled no', { id: 'plan-gate', enabled: 'no' }],
    ['bad action', rule({ enabled: false, action: 'pick' })],
  ])('keeps a broken disable entry (%s) as enabled false', (_name, entry) => {
    const [first] = parsedRules([entry]);
    expect(first).toMatchObject({ id: 'plan-gate', enabled: false });
  });

  it('keeps a disable entry whose when has a hidden character, and it hides a broader rule', () => {
    const local = parsedRules([{ id: 'plan-gate', enabled: false, when: 'x\u200By' }]);
    expect(local).toMatchObject([{ id: 'plan-gate', enabled: false }]);
    const merged = mergeAutoRules([
      { scope: 'project', rules: [typed()] },
      { scope: 'local', rules: local },
    ]);
    expect(merged).toEqual([]);
  });

  it('does not make a disable entry from an invalid id', () => {
    expect(parsedRules([{ id: 'bad id', enabled: false }])).toEqual([]);
  });

  it('lets a disable entry beat an enabled duplicate in one file', () => {
    const rules = parsedRules([rule(), rule({ enabled: false })]);
    expect(rules.map((r) => [r.id, r.enabled])).toEqual([['plan-gate', false]]);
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

  it('matches ids case-insensitively: local "plan-gate" disables project "Plan-Gate"', () => {
    const project = parsedRules([rule({ id: 'Plan-Gate' })]);
    const local = parsedRules([{ id: 'plan-gate', enabled: false }]);
    const merged = mergeAutoRules([
      { scope: 'project', rules: project },
      { scope: 'local', rules: local },
    ]);
    expect(merged).toEqual([]);
  });

  it('drops a rule a narrower scope disables', () => {
    const merged = mergeAutoRules([
      { scope: 'project', rules: [typed()] },
      { scope: 'local', rules: [typed({ enabled: false })] },
    ]);
    expect(merged.find((r) => r.id === 'plan-gate')).toBeUndefined();
  });

  it.each([
    ['no when', { id: 'plan-gate', enabled: false }],
    ['enabled no', { id: 'plan-gate', enabled: 'no' }],
  ])('a broken local disable (%s) hides the project rule', (_name, entry) => {
    const local = parsedRules([entry]);
    const merged = mergeAutoRules([
      { scope: 'project', rules: [typed()] },
      { scope: 'local', rules: local },
    ]);
    expect(merged).toEqual([]);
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
