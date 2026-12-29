import { describe, expect, it } from 'vitest';
import {
  AUTO_SENSITIVITIES,
  AUTO_WAIT_DEFAULT_S,
  AUTO_WAIT_MAX_S,
  AUTO_WAIT_MIN_S,
  type AutoRule,
  isSensitivity,
  ruleSensitivity,
  ruleWaitSeconds,
  mergeAutoRules,
  parseAutoRuleFile,
  RULE_TEXT_MAX,
  ruleStatuses,
  type ScopedRuleFile,
  SENSITIVITY_WORDS,
  usedRecordIndex,
  validRuleId,
  validText,
} from './auto-rules.js';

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

  it('keeps the place of the first duplicate when a disable entry beats it', () => {
    const rules = parsedRules([rule({ id: 'a' }), rule({ id: 'b' }), rule({ id: 'a', enabled: false })]);
    expect(rules.map((r) => [r.id, r.enabled])).toEqual([['a', false], ['b', true]]);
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

  it('lists ids in the order they first appear, not where the winner is', () => {
    const merged = mergeAutoRules([
      { scope: 'user', rules: [typed({ id: 'a' }), typed({ id: 'b' })] },
      { scope: 'local', rules: [typed({ id: 'b' }), typed({ id: 'a' })] },
    ]);
    expect(merged.map((r) => [r.id, r.scope])).toEqual([['a', 'local'], ['b', 'local']]);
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

const statusOf = (files: readonly ScopedRuleFile[]) => ruleStatuses(files).map((r) => [r.scope, r.rule.id, r.status, r.by]);
const entry = (id: string, enabled: boolean): AutoRule => typed({ id, enabled });

describe('ruleStatuses', () => {
  it('a narrower enabled rule overrides, a narrower off entry turns off', () => {
    expect(statusOf([
      { scope: 'user', trusted: true, rules: [entry('a', true), entry('b', true)] },
      { scope: 'local', trusted: true, rules: [entry('a', true), entry('b', false)] },
    ])).toEqual([
      ['user', 'a', 'overridden', 'local'], ['user', 'b', 'turned-off', 'local'],
      ['local', 'a', 'on', undefined], ['local', 'b', 'off', undefined],
    ]);
  });

  it('an untrusted file overrides nothing, but its off entries still apply', () => {
    expect(statusOf([
      { scope: 'user', trusted: true, rules: [entry('a', true), entry('b', true)] },
      { scope: 'project', trusted: false, rules: [entry('a', true), entry('b', false)] },
    ])).toEqual([
      ['user', 'a', 'on', undefined], ['user', 'b', 'turned-off', 'project'],
      ['project', 'a', 'untrusted', undefined], ['project', 'b', 'off', undefined],
    ]);
  });

  it('by names the scope that wins', () => {
    const files = (['user', 'project', 'local'] as const).map((scope) => ({ scope, trusted: true, rules: [entry('a', true)] }));
    expect(ruleStatuses(files).map((r) => r.by)).toEqual(['local', 'local', undefined]);
  });

  it('keeps an untrusted enabled rule untrusted when a narrower rule wins', () => {
    expect(statusOf([
      { scope: 'project', trusted: false, rules: [entry('a', true)] },
      { scope: 'local', trusted: true, rules: [entry('a', true)] },
    ])).toEqual([['project', 'a', 'untrusted', undefined], ['local', 'a', 'on', undefined]]);
  });

  it('lets a narrower enabled rule win over an off entry between the scopes', () => {
    expect(statusOf([
      { scope: 'user', trusted: true, rules: [entry('a', true)] },
      { scope: 'project', trusted: true, rules: [entry('a', false)] },
      { scope: 'local', trusted: true, rules: [entry('a', true)] },
    ])).toEqual([
      ['user', 'a', 'overridden', 'local'], ['project', 'a', 'off', undefined], ['local', 'a', 'on', undefined],
    ]);
  });

  it('lists rules in scope order, whatever the file order', () => {
    expect(ruleStatuses([
      { scope: 'local', trusted: true, rules: [entry('l', true)] },
      { scope: 'user', trusted: true, rules: [entry('u2', true), entry('u1', true)] },
    ]).map((r) => r.rule.id)).toEqual(['u2', 'u1', 'l']);
  });
});

describe('usedRecordIndex', () => {
  const on = { id: 'A', when: 'x', action: 'approve', enabled: true };

  it('gives the first record, except an off entry wins; case does not matter', () => {
    expect(usedRecordIndex([on, { ...on, when: 'y' }], 'a')).toBe(0);
    expect(usedRecordIndex([on, { id: 'a', enabled: false }], 'a')).toBe(1);
    expect(usedRecordIndex([on], 'A')).toBe(0);
  });

  it('skips records phase 1 cannot read, and other ids', () => {
    expect(usedRecordIndex([{ ...on, action: 'pick' }], 'a')).toBe(-1);
    expect(usedRecordIndex([null, { ...on, action: 'pick' }, { ...on, id: 'b' }, on], 'a')).toBe(3);
  });
});

describe('rule checks', () => {
  it('validRuleId takes the ids a file may hold', () => {
    expect(['a', 'Plan-Gate_2', 'a'.repeat(64)].map(validRuleId)).toEqual([true, true, true]);
    expect(['', '-a', 'a b', '../x', 'a'.repeat(65)].map(validRuleId)).toEqual([false, false, false, false, false]);
  });

  it('validText refuses long text and hidden characters', () => {
    expect(validText('x'.repeat(RULE_TEXT_MAX))).toBe(true);
    expect(validText('x'.repeat(RULE_TEXT_MAX + 1))).toBe(false);
    expect(validText('a\u200Bb')).toBe(false);
  });
});

describe('decide rules', () => {
  const decide = (over: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => rule({ action: 'decide', how: 'say yes', ...over });
  const BAD_HOW: readonly (readonly [string, unknown])[] = [
    ['no how', undefined],
    ['a how that is no string', 5],
    ['an empty how', ''],
    ['a blank how', '  '],
    ['a long how', 'x'.repeat(RULE_TEXT_MAX + 1)],
    ['a how with a hidden character', 'say\u200Byes'],
  ];

  it('keeps a decide rule with its how', () => {
    expect(parsedRules([decide()])).toStrictEqual([decide()]);
  });

  it.each(BAD_HOW)('drops an enabled decide rule with %s', (_name, how) => {
    expect(parsedRules([decide({ how })])).toStrictEqual([]);
  });

  it.each(BAD_HOW)('keeps a decide rule with %s that is not enabled as a disable entry', (_name, how) => {
    expect(parsedRules([decide({ how, enabled: false })])).toStrictEqual([{ id: 'plan-gate', when: '', action: 'approve', enabled: false }]);
  });

  it('drops an approve rule with a how, and keeps it as a disable entry when not enabled', () => {
    expect(parsedRules([rule({ how: 'say yes' })])).toStrictEqual([]);
    expect(parsedRules([rule({ how: 'say yes', enabled: false })])).toStrictEqual([{ id: 'plan-gate', when: '', action: 'approve', enabled: false }]);
  });

  it('reads an old approve rule with no how key', () => {
    expect(parsedRules([rule({ note: 'n' })])).toStrictEqual([{ ...rule(), note: 'n' }]);
  });
});

describe('waitSeconds', () => {
  const BAD: readonly unknown[] = [4, 601, 0, -30, 30.5, '30', null, Number.NaN];
  const both = [{}, { action: 'decide', how: 'h' }] as const;

  it('has the owner\'s limits', () => {
    expect([AUTO_WAIT_DEFAULT_S, AUTO_WAIT_MIN_S, AUTO_WAIT_MAX_S]).toEqual([90, 5, 600]);
  });

  it.each(both)('keeps a wait from 5 to 600 on %j, and writes no default', (over) => {
    for (const waitSeconds of [5, 600]) expect(parsedRules([rule({ ...over, waitSeconds })])).toStrictEqual([rule({ ...over, waitSeconds })]);
    expect(parsedRules([rule(over)])).toStrictEqual([rule(over)]);
  });

  it.each(BAD)('drops an enabled rule that waits %j, and keeps one that is not enabled as a disable entry', (waitSeconds) => {
    for (const over of both) {
      expect(parsedRules([rule({ ...over, waitSeconds })])).toStrictEqual([]);
      expect(parsedRules([rule({ ...over, waitSeconds, enabled: false })])).toStrictEqual([{ id: 'plan-gate', when: '', action: 'approve', enabled: false }]);
    }
  });

  it('gives the rule\'s wait, or the default', () => {
    expect(ruleWaitSeconds({ waitSeconds: 30 })).toBe(30);
    expect(ruleWaitSeconds({})).toBe(90);
  });
});

describe('sensitivity', () => {
  const BAD: readonly unknown[] = ['Strict', 'loose', '', ' relaxed', 0, null, true, ['relaxed'], 'toString'];
  const both = [{}, { action: 'decide', how: 'h' }] as const;

  it('has three levels, from strict to relaxed, with the owner\'s words', () => {
    expect(AUTO_SENSITIVITIES).toEqual(['strict', 'balanced', 'relaxed']);
    expect(SENSITIVITY_WORDS).toEqual({
      strict: { name: 'Strict', hint: 'Also stops on a risky word anywhere in the text around the question.' },
      balanced: { name: 'Balanced', hint: 'Also stops on a risky word in the question, its options, a plan or the whole chat message.' },
      relaxed: { name: 'Relaxed', hint: 'Only the agent decides. No second check if it misjudges a risky step.' },
    });
  });

  it.each(both)('keeps each level on %j, and writes none for a rule without one', (over) => {
    for (const sensitivity of AUTO_SENSITIVITIES) expect(parsedRules([rule({ ...over, sensitivity })])).toStrictEqual([rule({ ...over, sensitivity })]);
    expect(parsedRules([rule(over)])).toStrictEqual([rule(over)]);
  });

  it.each(BAD)('reads the unknown level %j as strict, on and off', (sensitivity) => {
    expect(isSensitivity(sensitivity)).toBe(false);
    for (const over of both) {
      for (const enabled of [true, false]) expect(parsedRules([rule({ ...over, sensitivity, enabled })])).toStrictEqual([rule({ ...over, sensitivity: 'strict', enabled })]);
    }
  });

  it('an unknown level does not hand the id to a later record of the same file', () => {
    expect(parsedRules([rule({ sensitivity: 'Strict' }), rule({ sensitivity: 'relaxed' })])).toStrictEqual([rule({ sensitivity: 'strict' })]);
  });

  it('gives the rule\'s level, or strict', () => {
    expect(ruleSensitivity({ sensitivity: 'relaxed' })).toBe('relaxed');
    expect(ruleSensitivity({})).toBe('strict');
  });
});
