import { describe, expect, it } from 'vitest';
import {
  applyRuleChanges,
  completeIds,
  type AutoRuleChange,
  type EditCode,
  isComplete,
  type NewRule,
  newlyActive,
  type RawRuleFiles,
  type RulePatch,
  touchedScopes,
  unreadableCount,
} from './auto-rules-edit.js';
import { AUTO_SCOPES, type AutoScope, parseAutoRuleFile, ruleStatuses, type RuleWithStatus, usedRecordIndex } from './auto-rules.js';
import type { JsonRecord } from './guards.js';

const NOW = '2026-12-27T10:00:00.000Z';
const THEN = '2026-12-01T10:00:00.000Z';

const file = (...records: readonly unknown[]): JsonRecord => ({ version: 1, rules: records });
const NONE: RawRuleFiles = { user: null, project: null, local: null };
const only = (scope: AutoScope, raw: JsonRecord | null): RawRuleFiles => ({ ...NONE, [scope]: raw });
const rule = (over: JsonRecord = {}): JsonRecord => ({ id: 'x', when: 'w', action: 'approve', enabled: true, createdAt: THEN, updatedAt: THEN, ...over });
const unreadable = (over: JsonRecord = {}): JsonRecord => rule({ action: 'pick', ...over });
const add = (scope: AutoScope, over: { readonly id?: string; readonly when?: string; readonly enabled?: boolean; readonly note?: string } = {}): AutoRuleChange => ({
  kind: 'add',
  scope,
  rule: { id: 'x', when: 'w', enabled: true, ...over },
});

const applied = (files: RawRuleFiles, ...changes: readonly AutoRuleChange[]) => {
  const result = applyRuleChanges(files, changes, NOW);
  if (!result.ok) throw new Error(`${result.code} at ${String(result.change)}`);
  return result;
};
const refused = (code: EditCode, change = 0) => ({ ok: false, code, change });

const deepFreeze = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null) Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
};

describe('add', () => {
  it('creates a missing file', () => {
    expect(applied(NONE, add('local')).files).toStrictEqual(
      only('local', { version: 1, rules: [{ id: 'x', when: 'w', action: 'approve', enabled: true, createdAt: NOW, updatedAt: NOW }] }),
    );
  });

  it('writes the id in lowercase, trims when and keeps the note', () => {
    const { files } = applied(NONE, add('user', { id: 'Plan-Gate', when: '  the plan \n', note: 'n' }));
    expect(files.user).toStrictEqual(
      file({ id: 'plan-gate', when: 'the plan', action: 'approve', enabled: true, note: 'n', createdAt: NOW, updatedAt: NOW }),
    );
  });

  it.each([
    ['a readable rule', rule({ id: 'plan-gate' })],
    ['an unreadable record', unreadable({ id: 'Plan-Gate' })],
  ])('refuses an id that %s has', (_name, record) => {
    expect(applyRuleChanges(only('user', file(record)), [add('user', { id: 'Plan-Gate' })], NOW)).toEqual(refused('duplicate-id'));
  });

  it.each([
    ['bad-id', { id: 'bad id' }],
    ['bad-when', { when: 'a\nb' }],
    ['bad-when', { when: 'x'.repeat(301) }],
    ['bad-when', { when: 'a\u200bb' }],
    ['bad-note', { note: 'a\u200bb' }],
    ['incomplete-rule', { when: '' }],
    ['incomplete-rule', { when: '  ' }],
  ] as const)('gives %s for %j', (code, over) => {
    expect(applyRuleChanges(NONE, [add('user', over)], NOW)).toEqual(refused(code));
  });

  it('takes an empty when while the rule is off', () => {
    expect(applyRuleChanges(NONE, [add('user', { when: '', enabled: false })], NOW).ok).toBe(true);
  });
});

describe('edit', () => {
  const edit = (id: string, set: Extract<AutoRuleChange, { kind: 'edit' }>['set'], scope: AutoScope = 'user'): AutoRuleChange => ({
    kind: 'edit',
    scope,
    id,
    set,
  });

  it('changes only the named field and updatedAt', () => {
    const other = unreadable({ id: 'other' });
    const raw = { ...file(rule({ x: 1 }), other, 'junk'), y: 2 };
    expect(applied(only('user', raw), edit('x', { when: ' new ' })).files.user).toStrictEqual({
      version: 1,
      y: 2,
      rules: [rule({ x: 1, when: 'new', updatedAt: NOW }), other, 'junk'],
    });
  });

  it('keeps the order of the keys, so a saved file shows only what changed', () => {
    const { files } = applied(only('user', file(rule({ note: 'n', x: 1 }))), edit('x', { enabled: false }));
    expect(JSON.stringify(files.user)).toBe(JSON.stringify(file(rule({ note: 'n', x: 1, enabled: false, updatedAt: NOW }))));
  });

  it('removes the note on null', () => {
    const { files } = applied(only('user', file(rule({ note: 'n' }))), edit('X', { note: null }));
    expect(files.user).toStrictEqual(file(rule({ updatedAt: NOW })));
  });

  it('refuses a new id in use', () => {
    const files = only('user', file(rule(), rule({ id: 'y' })));
    expect(applyRuleChanges(files, [edit('x', { id: 'Y' })], NOW)).toEqual(refused('duplicate-id'));
  });

  it('writes its own id in another case in lowercase', () => {
    const { files } = applied(only('user', file(rule({ id: 'X' }))), edit('x', { id: 'X' }));
    expect(files.user).toStrictEqual(file(rule({ updatedAt: NOW })));
  });

  it.each([
    ['bad-id', { id: '-x' }],
    ['bad-when', { when: 'a\tb' }],
    ['bad-note', { note: 'x'.repeat(301) }],
    ['incomplete-rule', { when: '' }],
  ] as const)('gives %s for %j', (code, set) => {
    expect(applyRuleChanges(only('user', file(rule())), [edit('x', set)], NOW)).toEqual(refused(code));
  });

  it('cannot turn on a bare off entry', () => {
    const files = only('user', file({ id: 'x', enabled: false }));
    expect(applyRuleChanges(files, [edit('x', { enabled: true })], NOW)).toEqual(refused('incomplete-rule'));
  });

  it('adds a note to a bare off entry and no other text', () => {
    const { files } = applied(only('user', file({ id: 'x', enabled: false })), edit('x', { note: 'n' }));
    expect(files.user).toStrictEqual(file({ id: 'x', enabled: false, note: 'n', updatedAt: NOW }));
  });

  it('cannot turn on a record with another action', () => {
    const files = only('user', file(unreadable({ enabled: false })));
    expect(applyRuleChanges(files, [edit('x', { enabled: true })], NOW)).toEqual(refused('incomplete-rule'));
    expect(applied(files, edit('x', { note: 'n' })).files.user).toStrictEqual(
      file(unreadable({ enabled: false, note: 'n', updatedAt: NOW })),
    );
  });

  it('keeps only the record that phase 1 uses', () => {
    const records = [rule({ when: 'first' }), rule({ id: 'y' }), rule({ id: 'X', when: 'off one', enabled: false })];
    expect(usedRecordIndex(records, 'x')).toBe(2);
    expect(applied(only('user', file(...records)), edit('x', { note: 'n' })).files.user).toStrictEqual(
      file(rule({ id: 'y' }), rule({ id: 'X', when: 'off one', enabled: false, note: 'n', updatedAt: NOW })),
    );
  });
});

describe('delete', () => {
  it('drops every record with the id', () => {
    const raw = file(rule(), rule({ id: 'y' }), rule({ id: 'X', enabled: false }));
    expect(applied(only('user', raw), { kind: 'delete', scope: 'user', id: 'x' }).files.user).toStrictEqual(file(rule({ id: 'y' })));
  });
});

describe('unknown ids and unreadable twins', () => {
  const changes: readonly AutoRuleChange[] = [
    { kind: 'edit', scope: 'user', id: 'x', set: { note: 'n' } },
    { kind: 'delete', scope: 'user', id: 'x' },
    { kind: 'move', scope: 'user', id: 'x', to: 'local' },
  ];

  it.each(changes)('$kind gives not-found', (change) => {
    for (const raw of [null, file(), file(unreadable())]) {
      expect(applyRuleChanges(only('user', raw), [change], NOW)).toEqual(refused('not-found'));
    }
  });

  it.each(changes)('$kind gives unreadable-twin', (change) => {
    expect(applyRuleChanges(only('user', file(rule(), unreadable({ id: 'X' }))), [change], NOW)).toEqual(refused('unreadable-twin'));
  });
});

describe('move', () => {
  const move = (scope: AutoScope, to: AutoScope, id = 'x'): AutoRuleChange => ({ kind: 'move', scope, to, id });

  it('takes the record with its unknown fields to the target', () => {
    const files: RawRuleFiles = { ...NONE, user: file(rule({ x: 1 }), rule({ id: 'y' })) };
    const result = applied(files, { kind: 'move', scope: 'user', id: 'x', to: 'local', set: { enabled: false } });
    expect(result.files).toStrictEqual({
      user: file(rule({ id: 'y' })),
      project: null,
      local: file(rule({ x: 1, enabled: false, updatedAt: NOW })),
    });
    expect(result.touched).toEqual(['user', 'local']);
  });

  it.each([
    ['a readable rule', rule()],
    ['an unreadable record', unreadable()],
  ])('refuses a scope where %s has the id', (_name, record) => {
    const files: RawRuleFiles = { ...NONE, user: file(rule()), local: file(record) };
    expect(applyRuleChanges(files, [move('user', 'local')], NOW)).toEqual(refused('duplicate-id'));
  });

  it('applies two moves in opposite directions', () => {
    const files: RawRuleFiles = { ...NONE, user: file(rule()), local: file(rule({ id: 'y' })) };
    const result = applied(files, move('local', 'user', 'y'), move('user', 'local'));
    expect(result.files).toStrictEqual({
      user: file(rule({ id: 'y', updatedAt: NOW })),
      project: null,
      local: file(rule({ updatedAt: NOW })),
    });
    expect(result.touched).toEqual(['user', 'local']);
  });

  it('moves the used record and drops the other one', () => {
    const raw = file(rule({ when: 'first' }), rule({ id: 'X', when: 'off one', enabled: false }));
    expect(applied(only('user', raw), move('user', 'local')).files).toStrictEqual({
      user: file(),
      project: null,
      local: file(rule({ id: 'X', when: 'off one', enabled: false, updatedAt: NOW })),
    });
  });

  it('keeps one record when the target is the source', () => {
    const { files } = applied(only('user', file(rule())), move('user', 'user'));
    expect(files.user).toStrictEqual(file(rule({ updatedAt: NOW })));
  });
});

describe('all or nothing', () => {
  it('names the change that failed and mutates nothing', () => {
    const files = deepFreeze(only('user', file(rule({ id: 'y' }))));
    const changes = deepFreeze<readonly AutoRuleChange[]>([add('user'), { kind: 'delete', scope: 'user', id: 'z' }]);
    expect(applyRuleChanges(files, changes, NOW)).toEqual(refused('not-found', 1));
    expect(files).toStrictEqual(only('user', file(rule({ id: 'y' }))));
  });

  it('lets a later change work on an earlier one', () => {
    expect(applied(NONE, add('user'), { kind: 'delete', scope: 'user', id: 'x' }).files.user).toStrictEqual(file());
  });

  it.each([
    ['another version', { version: 2, rules: [] }],
    ['no rules array', { version: 1, rules: { keep: 'me' } }],
  ])('does not write over a file with %s', (_name, raw) => {
    expect(applyRuleChanges(only('user', raw), [add('user')], NOW)).toEqual(refused('incomplete-rule'));
  });
});

describe('touchedScopes', () => {
  it('lists each source and target once, in scope order', () => {
    expect(touchedScopes([add('local'), { kind: 'move', scope: 'local', id: 'x', to: 'user' }])).toEqual(['user', 'local']);
  });
});

describe('newlyActive', () => {
  const statuses = (files: RawRuleFiles, untrusted?: AutoScope): readonly RuleWithStatus[] =>
    ruleStatuses(
      AUTO_SCOPES.flatMap((scope) => {
        const parsed = parseAutoRuleFile(files[scope]);
        return parsed instanceof Error ? [] : [{ scope, trusted: scope !== untrusted, rules: parsed.rules }];
      }),
    );
  const after = (files: RawRuleFiles, ...changes: readonly AutoRuleChange[]) =>
    newlyActive(statuses(files), statuses(applied(files, ...changes).files), changes);

  it('names a rule that a deleted off entry no longer hides', () => {
    const files: RawRuleFiles = { ...NONE, project: file(rule()), local: file({ id: 'x', enabled: false }) };
    expect(after(files, { kind: 'delete', scope: 'local', id: 'x' })).toEqual([{ scope: 'project', id: 'x' }]);
  });

  it('does not name the rule that the change turns on', () => {
    const files = only('user', file(rule({ enabled: false })));
    expect(after(files, { kind: 'edit', scope: 'user', id: 'X', set: { enabled: true } })).toEqual([]);
  });

  it('names a rule that a rename uncovers', () => {
    const files: RawRuleFiles = { ...NONE, user: file(rule()), local: file(rule()) };
    expect(after(files, { kind: 'edit', scope: 'local', id: 'x', set: { id: 'z' } })).toEqual([{ scope: 'user', id: 'x' }]);
  });

  it('does not name a moved rule with a new id', () => {
    const files = only('user', file(rule()));
    expect(after(files, { kind: 'move', scope: 'user', id: 'x', to: 'local', set: { id: 'z' } })).toEqual([]);
  });

  // A local off entry hides an enabled project rule.
  const hidden: RawRuleFiles = { ...NONE, project: file(rule()), local: file(rule({ enabled: false })) };
  const unhide: AutoRuleChange = { kind: 'delete', scope: 'local', id: 'x' };

  it.each(['user', 'project'] as const)('names a rule that a renamed off entry, moved to %s, no longer hides', (to) => {
    expect(after(hidden, { kind: 'move', scope: 'local', id: 'x', to, set: { id: 'y' } })).toEqual([{ scope: 'project', id: 'x' }]);
  });

  it('names a hidden rule that the batch edits without turning it on', () => {
    expect(after(hidden, { kind: 'edit', scope: 'project', id: 'x', set: { note: 'n' } }, unhide)).toEqual([{ scope: 'project', id: 'x' }]);
  });

  it('does not name a hidden rule that the batch turns on', () => {
    expect(after(hidden, { kind: 'edit', scope: 'project', id: 'X', set: { enabled: true } }, unhide)).toEqual([]);
  });

  it('does not name a renamed rule that was on', () => {
    expect(after(only('user', file(rule())), { kind: 'edit', scope: 'user', id: 'x', set: { id: 'Y' } })).toEqual([]);
  });

  it('names a hidden rule that a rename brings out', () => {
    const files: RawRuleFiles = { ...NONE, user: file(rule()), local: file(rule({ enabled: false })) };
    expect(after(files, { kind: 'edit', scope: 'user', id: 'x', set: { id: 'y' } })).toEqual([{ scope: 'user', id: 'y' }]);
  });

  // `x` is on; a local off entry hides the enabled `y`.
  const spare: RawRuleFiles = { ...NONE, user: file(rule(), rule({ id: 'y' })), local: file({ id: 'y', enabled: false }) };
  const remove = (id: string, scope: AutoScope = 'user'): AutoRuleChange => ({ kind: 'delete', scope, id });
  const rename = (id: string, to: string): AutoRuleChange => ({ kind: 'edit', scope: 'user', id, set: { id: to } });

  it.each<readonly [string, RawRuleFiles, readonly AutoRuleChange[], AutoScope, string]>([
    ['takes the id of a deleted rule', spare, [remove('x'), rename('y', 'X')], 'user', 'x'],
    ['takes the id of a renamed rule', spare, [rename('X', 'z'), rename('y', 'x')], 'user', 'x'],
    ['takes a used id and is renamed again', spare, [remove('x'), rename('y', 'x'), rename('x', 'w')], 'user', 'w'],
    [
      'moves to the id of a deleted rule',
      { ...NONE, project: file(rule()), local: file(rule()) },
      [remove('x', 'local'), { kind: 'move', scope: 'project', id: 'x', to: 'local' }],
      'local',
      'x',
    ],
    ['takes the id of a rule added and deleted', spare, [add('user', { id: 'q', enabled: false }), remove('q'), rename('y', 'q')], 'user', 'q'],
  ])('names a hidden rule that %s', (_name, files, changes, scope, id) => {
    expect(after(files, ...changes)).toEqual([{ scope, id }]);
  });

  it('does not name a rule that was on and is renamed twice', () => {
    expect(after(only('user', file(rule())), rename('x', 'y'), rename('Y', 'z'))).toEqual([]);
  });

  it('does not name a rule of an untrusted file', () => {
    const files: RawRuleFiles = { ...NONE, user: file(rule()), project: file(rule({ id: 'z' })) };
    const changes = [rename('x', 'z')];
    const result = applied(files, ...changes).files;
    expect(newlyActive(statuses(files, 'project'), statuses(result, 'project'), changes)).toEqual([]);
  });

  it('does not name a moved rule that was on', () => {
    expect(after(only('user', file(rule())), { kind: 'move', scope: 'user', id: 'x', to: 'local' })).toEqual([]);
  });
});

describe('an off entry with a text that phase 1 does not show', () => {
  const unseen: readonly (readonly [string, JsonRecord])[] = [
    ['no enabled', { id: 'x', when: 'UNSEEN TEXT', action: 'approve' }],
    ['a broken enabled', rule({ when: 'UNSEEN TEXT', enabled: 'no' })],
    ['a broken note', rule({ when: 'UNSEEN TEXT', enabled: false, note: 5 })],
  ];
  const kinds: readonly (readonly [string, (set: RulePatch) => AutoRuleChange])[] = [
    ['edit', (set) => ({ kind: 'edit', scope: 'user', id: 'x', set })],
    ['move', (set) => ({ kind: 'move', scope: 'user', id: 'x', to: 'local', set })],
  ];
  const cases = unseen.flatMap(([name, record]) => kinds.map(([kind, change]) => ({ name, record, kind, change })));

  it.each(cases)('$kind, $name: cannot turn it on without a new text', ({ record, change }) => {
    const files = only('user', file(record));
    for (const set of [{ enabled: true }, { enabled: true, note: 'n' }, { enabled: true, note: null }]) {
      expect(applyRuleChanges(files, [change(set)], NOW)).toEqual(refused('incomplete-rule'));
    }
  });

  it.each(cases)('$kind, $name: a new text turns it on', ({ record, change, kind }) => {
    const { files } = applied(only('user', file(record)), change({ enabled: true, when: 'seen', note: 'n' }));
    const target = files[kind === 'move' ? 'local' : 'user'];
    expect(parseAutoRuleFile(target)).toMatchObject({ rules: [{ id: 'x', when: 'seen', enabled: true }] });
  });

  it.each(cases)('$kind, $name: a note alone leaves the text in the file, and the rule off', ({ record, change, kind }) => {
    const { files } = applied(only('user', file(record)), change({ note: 'n' }));
    expect(files[kind === 'move' ? 'local' : 'user']).toStrictEqual(file({ ...record, note: 'n', updatedAt: NOW }));
  });

  it.each(cases)('$kind, $name: an earlier change in the same call does not make the text seen', ({ record, change, kind }) => {
    const scope = kind === 'move' ? 'local' : 'user';
    const repair = change({ enabled: false, note: null });
    const turnOn: AutoRuleChange = { kind: 'edit', scope, id: 'x', set: { enabled: true } };
    const files = only('user', file(record));
    expect(applyRuleChanges(files, [repair, turnOn], NOW)).toEqual(refused('incomplete-rule', 1));
    expect(applyRuleChanges(files, [repair, { ...turnOn, set: { note: 'n' } }, turnOn], NOW)).toEqual(refused('incomplete-rule', 2));
    expect(applyRuleChanges(files, [repair, { ...turnOn, set: { when: 'seen' } }, turnOn], NOW).ok).toBe(true);
  });
});

describe('unreadableCount', () => {
  it('counts what phase 1 drops, but no duplicate', () => {
    expect(unreadableCount(file(rule(), rule(), { id: 'y', enabled: false }, unreadable(), 'junk', { when: 'no id' }))).toBe(3);
    expect(unreadableCount({ version: 1 })).toBe(0);
  });
});

describe('isComplete', () => {
  it.each([
    ['a whole off rule', true, rule({ enabled: false })],
    ['a bare off entry', false, { id: 'x', enabled: false }],
    ['an empty when', false, rule({ when: '', enabled: false })],
    ['another action', false, unreadable({ enabled: false })],
    ['a text with no enabled', false, { id: 'x', when: 'UNSEEN TEXT', action: 'approve' }],
    ['a text with a broken enabled', false, rule({ when: 'UNSEEN TEXT', enabled: 'no' })],
    ['a text with a broken note', false, rule({ when: 'UNSEEN TEXT', enabled: false, note: 5 })],
  ])('%s: %s', (_name, expected, record) => {
    expect(isComplete(file(record), 'X')).toBe(expected);
  });

  it('looks at the used record, and is false for an unknown id', () => {
    expect(isComplete(file(rule(), { id: 'x', enabled: false }), 'x')).toBe(false);
    expect(isComplete(file(), 'x')).toBe(false);
  });
});

describe('completeIds', () => {
  it('gives the ids for which isComplete is true', () => {
    const raw = file(rule({ id: 'A' }), rule({ id: 'b', enabled: false }), { id: 'c', enabled: false }, rule({ id: 'd' }), { id: 'd', enabled: false }, unreadable({ id: 'e' }), 7);
    expect([...completeIds(raw)]).toEqual(['a', 'b']);
    for (const id of ['a', 'b', 'c', 'd', 'e']) expect(completeIds(raw).has(id)).toBe(isComplete(raw, id));
  });

  it('reads each record a fixed number of times, however many there are', () => {
    const readsPerRecord = (count: number): number => {
      let reads = 0;
      const records = Array.from({ length: count }, (_, index) => ({
        ...rule(),
        get id() {
          reads += 1;
          return `r${String(index)}`;
        },
      }));
      expect(completeIds(file(...records)).size).toBe(count);
      return reads / count;
    };
    expect(readsPerRecord(400)).toBe(readsPerRecord(4));
  });
});

describe('decide rules', () => {
  const decide = (over: JsonRecord = {}): JsonRecord => rule({ action: 'decide', how: 'h', ...over });
  const addDecide = (over: { readonly how?: string; readonly action?: 'approve' | 'decide'; readonly enabled?: boolean } = {}): AutoRuleChange => ({
    kind: 'add',
    scope: 'user',
    rule: { id: 'x', when: 'w', enabled: true, action: 'decide', ...over },
  });
  const edit = (set: RulePatch): AutoRuleChange => ({ kind: 'edit', scope: 'user', id: 'x', set });
  const run = (record: JsonRecord, ...changes: readonly AutoRuleChange[]) => applyRuleChanges(only('user', file(record)), changes, NOW);

  it('adds a decide rule with its trimmed how', () => {
    expect(applied(NONE, addDecide({ how: '  say yes ' })).files.user).toStrictEqual(
      file({ id: 'x', when: 'w', action: 'decide', enabled: true, how: 'say yes', createdAt: NOW, updatedAt: NOW }),
    );
  });

  it.each([
    ['bad-how', { how: 'a\u200bb' }],
    ['bad-how', { how: 'x'.repeat(301) }],
    ['incomplete-rule', { how: '  ' }],
    ['incomplete-rule', {}],
    ['incomplete-rule', { enabled: false }],
    ['incomplete-rule', { how: 'h', action: 'approve' }],
    ['incomplete-rule', { how: 'h', action: 'approve', enabled: false }],
  ] as const)('gives %s for an add with %j', (code, over) => {
    expect(applyRuleChanges(NONE, [addDecide(over)], NOW)).toEqual(refused(code));
  });

  it('changes an approve rule to decide and back, and back drops how', () => {
    const there = run(rule(), edit({ action: 'decide', how: 'h' }));
    expect(there.ok && there.files.user).toStrictEqual(file({ ...rule(), action: 'decide', how: 'h', updatedAt: NOW }));
    const back = run(decide(), edit({ action: 'approve', how: null }));
    expect(back.ok && back.files.user).toStrictEqual(file({ ...rule(), updatedAt: NOW }));
  });

  it.each([true, false])('refuses a patch that leaves a rule with enabled %s half changed', (enabled) => {
    expect(run(rule({ enabled }), edit({ action: 'decide' }))).toEqual(refused('incomplete-rule'));
    expect(run(decide({ enabled }), edit({ action: 'approve' }))).toEqual(refused('incomplete-rule'));
    expect(run(decide({ enabled }), edit({ how: null }))).toEqual(refused('incomplete-rule'));
  });

  it('keeps how through a move and through turn off and on', () => {
    const moved = run(decide(), { kind: 'move', scope: 'user', id: 'x', to: 'local' });
    expect(moved.ok && moved.files.local).toStrictEqual(file({ ...decide(), updatedAt: NOW }));
    const toggled = run(decide(), edit({ enabled: false }), edit({ enabled: true }));
    expect(toggled.ok && toggled.files.user).toStrictEqual(file({ ...decide(), updatedAt: NOW }));
  });

  // Records that show no how: an owner who turns one on has never read it.
  it.each([
    ['no when', { id: 'x', action: 'decide', how: 'UNSEEN', enabled: false }],
    ['a bad note', decide({ how: 'UNSEEN', note: 5, enabled: false })],
  ])('does not turn on a decide record with %s without a new how', (_name, record) => {
    const fix: RulePatch = { when: 'new', note: null };
    expect(run(record, edit({ ...fix, enabled: true }))).toEqual(refused('incomplete-rule'));
    expect(run(record, edit(fix), edit({ enabled: true }))).toEqual(refused('incomplete-rule', 1));
    expect(run(record, edit({ ...fix, how: 'seen', enabled: true })).ok).toBe(true);
    expect(run(record, edit(fix), edit({ how: 'seen', enabled: true })).ok).toBe(true);
  });

  it('counts a decide record with no how as not complete', () => {
    expect(isComplete(file(decide({ enabled: false })), 'x')).toBe(true);
    expect(isComplete(file(decide({ how: undefined, enabled: false })), 'x')).toBe(false);
  });
});

describe('waitSeconds', () => {
  const edit = (set: RulePatch): AutoRuleChange => ({ kind: 'edit', scope: 'user', id: 'x', set });
  const run = (record: JsonRecord, ...changes: readonly AutoRuleChange[]) => applyRuleChanges(only('user', file(record)), changes, NOW);
  const addWait = (waitSeconds?: number): AutoRuleChange => ({ kind: 'add', scope: 'user', rule: { id: 'x', when: 'w', enabled: true, ...(waitSeconds === undefined ? {} : { waitSeconds }) } });
  const stored = (result: ReturnType<typeof run>): unknown => (result.ok ? result.files.user : result);

  it('adds a wait, and no key for none', () => {
    expect(applied(NONE, addWait(30)).files.user).toStrictEqual(file({ id: 'x', when: 'w', action: 'approve', enabled: true, waitSeconds: 30, createdAt: NOW, updatedAt: NOW }));
    expect(JSON.stringify(applied(NONE, addWait()).files.user)).not.toContain('waitSeconds');
  });

  it.each([4, 601, 30.5])('gives bad-wait for %j in an add and in an edit', (wait) => {
    expect(applyRuleChanges(NONE, [addWait(wait)], NOW)).toEqual(refused('bad-wait'));
    expect(run(rule({ enabled: false }), edit({ waitSeconds: wait }))).toEqual(refused('bad-wait'));
  });

  it('sets and removes a wait, and a move and turn off and on keep it', () => {
    expect(stored(run(rule(), edit({ waitSeconds: 30 })))).toStrictEqual(file({ ...rule(), waitSeconds: 30, updatedAt: NOW }));
    expect(stored(run(rule({ waitSeconds: 30 }), edit({ waitSeconds: null })))).toStrictEqual(file({ ...rule(), updatedAt: NOW }));
    expect(stored(run(rule({ waitSeconds: 30 }), edit({ enabled: false }), edit({ enabled: true })))).toStrictEqual(file({ ...rule(), waitSeconds: 30, updatedAt: NOW }));
    const moved = run(rule({ waitSeconds: 30 }), { kind: 'move', scope: 'user', id: 'x', to: 'local' });
    expect(moved.ok && moved.files.local).toStrictEqual(file({ ...rule(), waitSeconds: 30, updatedAt: NOW }));
  });

  it('does not turn on a record with a wait that no caller was shown', () => {
    const record = rule({ waitSeconds: 5, note: 5, enabled: false });
    const fix: RulePatch = { when: 'new', note: null };
    expect(run(record, edit({ ...fix, enabled: true }))).toEqual(refused('incomplete-rule'));
    expect(run(record, edit(fix), edit({ enabled: true }))).toEqual(refused('incomplete-rule', 1));
    expect(run(record, edit({ ...fix, waitSeconds: 60, enabled: true })).ok).toBe(true);
    expect(run(record, edit({ ...fix, waitSeconds: null, enabled: true })).ok).toBe(true);
  });
});

describe('sensitivity', () => {
  const edit = (set: RulePatch): AutoRuleChange => ({ kind: 'edit', scope: 'user', id: 'x', set });
  const run = (record: JsonRecord, ...changes: readonly AutoRuleChange[]) => applyRuleChanges(only('user', file(record)), changes, NOW);
  const add = (over: Pick<NewRule, 'sensitivity'> = {}): AutoRuleChange => ({ kind: 'add', scope: 'user', rule: { id: 'x', when: 'w', enabled: true, ...over } });
  const stored = (result: ReturnType<typeof run>): unknown => (result.ok ? result.files.user : result);

  it('adds a level, and no key for none', () => {
    expect(applied(NONE, add({ sensitivity: 'balanced' })).files.user).toStrictEqual(file({ id: 'x', when: 'w', action: 'approve', enabled: true, sensitivity: 'balanced', createdAt: NOW, updatedAt: NOW }));
    expect(JSON.stringify(applied(NONE, add()).files.user)).not.toContain('sensitivity');
  });

  it('gives bad-sensitivity for an unknown level in an add and in an edit', () => {
    const bad: Pick<NewRule, 'sensitivity'> = {};
    Object.assign(bad, { sensitivity: 'loose' });
    expect(applyRuleChanges(NONE, [add(bad)], NOW)).toEqual(refused('bad-sensitivity'));
    expect(run(rule({ enabled: false }), edit(bad))).toEqual(refused('bad-sensitivity'));
  });

  it('sets and removes a level, and another edit, a move and turn off and on keep it and the unknown keys', () => {
    const relaxed = rule({ sensitivity: 'relaxed', extra: { a: 1 } });
    expect(stored(run(rule({ extra: 1 }), edit({ sensitivity: 'relaxed' })))).toStrictEqual(file({ ...rule({ extra: 1 }), sensitivity: 'relaxed', updatedAt: NOW }));
    expect(stored(run(relaxed, edit({ sensitivity: null })))).toStrictEqual(file({ ...rule({ extra: { a: 1 } }), updatedAt: NOW }));
    expect(stored(run(relaxed, edit({ when: 'new' })))).toStrictEqual(file({ ...relaxed, when: 'new', updatedAt: NOW }));
    expect(stored(run(relaxed, edit({ enabled: false }), edit({ enabled: true })))).toStrictEqual(file({ ...relaxed, updatedAt: NOW }));
    const moved = run(relaxed, { kind: 'move', scope: 'user', id: 'x', to: 'local' });
    expect(moved.ok && moved.files.local).toStrictEqual(file({ ...relaxed, updatedAt: NOW }));
  });

  it('writes no level when an old rule gets another text', () => {
    expect(JSON.stringify(stored(run(rule(), edit({ when: 'new' }))))).not.toContain('sensitivity');
  });

  it('does not turn on a record with a level that no caller was shown', () => {
    const record = rule({ sensitivity: 'relaxed', note: 5, enabled: false });
    const fix: RulePatch = { when: 'new', note: null };
    expect(run(record, edit({ ...fix, enabled: true }))).toEqual(refused('incomplete-rule'));
    expect(run(record, edit(fix), edit({ enabled: true }))).toEqual(refused('incomplete-rule', 1));
    expect(run(record, edit({ ...fix, sensitivity: 'strict', enabled: true })).ok).toBe(true);
    expect(run(record, edit({ ...fix, sensitivity: null, enabled: true })).ok).toBe(true);
  });

  it('keeps an unknown level as it is in the file when a save does not set one, and turns the rule on as strict', () => {
    const record = rule({ sensitivity: 'loose', enabled: false });
    expect(isComplete(file(record), 'x')).toBe(true);
    const on = stored(run(record, edit({ when: 'new', enabled: true })));
    expect(on).toStrictEqual(file({ ...record, when: 'new', enabled: true, updatedAt: NOW }));
    expect(parseAutoRuleFile(on)).toMatchObject({ rules: [{ enabled: true, sensitivity: 'strict' }] });
    expect(stored(run(record, edit({ sensitivity: 'balanced' })))).toStrictEqual(file({ ...record, sensitivity: 'balanced', updatedAt: NOW }));
  });
});
