import { describe, expect, it } from 'vitest';
import {
  AUTO_CHANGES_MAX,
  type AutoRulesView,
  drawableText,
  parseAutoChangeAnswer,
  parseAutoChangeRequest,
  parseAutoListRequest,
  parseAutoRuleChange,
  parseAutoRulesView,
  parseAutoTrustRequest,
} from './auto-rules-api.js';

const HASH = 'a'.repeat(64);
const add = { kind: 'add', scope: 'user', rule: { id: 'plan-gate', when: 'plan is ready', enabled: true, note: 'n' } };
const edit = { kind: 'edit', scope: 'project', id: 'a', set: { id: 'b', when: 'w', enabled: false, note: null } };
const remove = { kind: 'delete', scope: 'local', id: 'a' };
const move = { kind: 'move', scope: 'user', id: 'a', to: 'local', set: { note: 'n' } };
const bareMove = { kind: 'move', scope: 'project', id: 'a', to: 'user' };

const request = (changes: readonly object[], expected: object = { user: HASH, project: null, local: HASH }): object => ({ cwd: '/r/sub', root: '/r', expected, changes });
const oneChange = (change: object): unknown => parseAutoChangeRequest(request([change]));

describe('parseAutoListRequest', () => {
  it('reads a good request and drops unknown keys', () => {
    expect(parseAutoListRequest({ cwd: '/r', extra: 1 })).toStrictEqual({ cwd: '/r' });
  });

  it.each(['C:\\repo', 'c:/repo', '\\\\host\\share'])('takes the Windows path %s', (cwd) => {
    expect(parseAutoListRequest({ cwd })).toEqual({ cwd });
  });

  it.each([null, 'x', [[]], {}, { cwd: '' }, { cwd: 'r/a' }, { cwd: './r' }, { cwd: 'C:r' }, { cwd: 7 }])('refuses %j', (json) => {
    expect(parseAutoListRequest(json)).toBeNull();
  });
});

describe('parseAutoChangeRequest', () => {
  it('reads every kind of change, and accept', () => {
    const good = { ...request([add, edit, remove, move, bareMove]), accept: [{ scope: 'project', id: 'a' }] };
    expect(parseAutoChangeRequest(good)).toStrictEqual(good);
  });

  it('takes an accepted rule of an untouched file when expected holds that file, also a missing one', () => {
    const good = { ...request([remove], { user: HASH, project: null, local: HASH }), accept: [{ scope: 'user', id: 'a' }, { scope: 'project', id: 'a' }] };
    expect(parseAutoChangeRequest(good)).toStrictEqual(good);
  });

  it('returns new objects with only the known keys', () => {
    const raw = {
      ...request([add], { user: HASH, other: 1 }),
      accept: [{ scope: 'user', id: 'a', x: 1 }],
      x: 1,
    };
    expect(parseAutoChangeRequest(raw)).toStrictEqual({ ...request([add], { user: HASH }), accept: [{ scope: 'user', id: 'a' }] });
  });

  it('leaves the check of ids and texts to the save', () => {
    const change = { kind: 'add', scope: 'user', rule: { id: 'bad id!', when: 'w'.repeat(301), enabled: true } };
    expect(oneChange(change)).toMatchObject({ changes: [change] });
  });

  it(`takes ${String(AUTO_CHANGES_MAX)} changes, not 0 and not one more`, () => {
    expect(AUTO_CHANGES_MAX).toBe(50);
    expect(parseAutoChangeRequest(request(Array.from({ length: 50 }, () => add)))).not.toBeNull();
    expect(parseAutoChangeRequest(request(Array.from({ length: 51 }, () => add)))).toBeNull();
    expect(parseAutoChangeRequest(request([]))).toBeNull();
  });

  it.each([
    ['an unknown kind', { ...remove, kind: 'drop' }],
    ['an unknown scope', { ...remove, scope: 'global' }],
    ['no id', { kind: 'delete', scope: 'local' }],
    ['an add with no rule', { kind: 'add', scope: 'user' }],
    ['an add with no when', { ...add, rule: { id: 'a', enabled: true } }],
    ['an add with a text enabled', { ...add, rule: { ...add.rule, enabled: 'yes' } }],
    ['an add with a null note', { ...add, rule: { ...add.rule, note: null } }],
    ['an edit with no set', { kind: 'edit', scope: 'project', id: 'a' }],
    ['a patch id of the wrong type', { ...edit, set: { id: 1 } }],
    ['a patch when of the wrong type', { ...edit, set: { when: null } }],
    ['a patch enabled of the wrong type', { ...edit, set: { enabled: 'yes' } }],
    ['a patch note of the wrong type', { ...edit, set: { note: 1 } }],
    ['an unknown patch key', { ...edit, set: { action: 'pick' } }],
    ['an unknown patch key on a move', { ...move, set: { action: 'pick' } }],
    ['a move to an unknown scope', { ...move, to: 'global' }],
    ['a move to its own scope', { ...move, to: 'user' }],
    ['an unknown key in the new rule', { ...add, rule: { ...add.rule, action: 'pick' } }],
    ['an unknown key on an add', { ...add, note: 'n' }],
    ['an unknown key on an edit', { ...edit, when: 'w' }],
    ['an unknown key on a delete', { ...remove, set: {} }],
    ['an unknown key on a move', { ...move, note: 'n' }],
  ])('refuses %s', (_name, change) => {
    expect(oneChange(change)).toBeNull();
  });

  it.each([
    ['a relative cwd', { ...request([add]), cwd: 'r' }],
    ['an empty cwd', { ...request([add]), cwd: '' }],
    ['no expected', { cwd: '/r', root: '/r', changes: [add] }],
    ['no root', { cwd: '/r', expected: { user: HASH }, changes: [add] }],
    ['a root of the wrong type', { ...request([add]), root: 7 }],
    ['an empty root', { ...request([add]), root: '' }],
    ['a relative root', { ...request([add]), root: 'r' }],
    ['changes that are no array', { ...request([add]), changes: add }],
    ['a short hash', request([add], { user: 'ab' })],
    ['an uppercase hash', request([add], { user: 'A'.repeat(64) })],
    ['a bad hash of an untouched scope', request([add], { user: HASH, local: 'x' })],
    ['an expected without a touched scope', request([add], { project: HASH })],
    ['an expected without the target of a move', request([move], { user: HASH })],
    ['an expected without the scope of an accepted rule', { ...request([remove], { local: HASH }), accept: [{ scope: 'local', id: 'b' }, { scope: 'user', id: 'a' }] }],
    ['an accept that is no array', { ...request([add]), accept: {} }],
    ['an accept with an unknown scope', { ...request([add]), accept: [{ scope: 'x', id: 'a' }] }],
    ['an accept with no id', { ...request([add]), accept: [{ scope: 'user' }] }],
  ])('refuses %s', (_name, json) => {
    expect(parseAutoChangeRequest(json)).toBeNull();
  });
});

describe('parseAutoRuleChange', () => {
  it.each([add, edit, remove, move, bareMove])('reads back $kind', (change) => {
    expect(parseAutoRuleChange(JSON.parse(JSON.stringify(change)))).toStrictEqual(change);
  });

  it.each([null, 'x', { ...remove, kind: 'drop' }, { ...remove, x: 1 }])('refuses %j', (json) => {
    expect(parseAutoRuleChange(json)).toBeNull();
  });
});

describe('parseAutoTrustRequest', () => {
  it.each(['project', 'local'])('reads a %s request', (scope) => {
    expect(parseAutoTrustRequest({ cwd: '/r/sub', root: '/r', scope, hash: HASH, x: 1 })).toStrictEqual({ cwd: '/r/sub', root: '/r', scope, hash: HASH });
  });

  it.each([
    { cwd: '/r', root: '/r', scope: 'user', hash: HASH },
    { cwd: '/r', root: '/r', scope: 'global', hash: HASH },
    { cwd: '/r', root: '/r', scope: 'local', hash: 'a'.repeat(63) },
    { cwd: '/r', root: '/r', scope: 'local' },
    { cwd: 'r', root: '/r', scope: 'local', hash: HASH },
    { cwd: '/r', scope: 'local', hash: HASH },
    { cwd: '/r', root: 7, scope: 'local', hash: HASH },
    { cwd: '/r', root: '', scope: 'local', hash: HASH },
    { cwd: '/r', root: 'r', scope: 'local', hash: HASH },
  ])('refuses %j', (json) => {
    expect(parseAutoTrustRequest(json)).toBeNull();
  });
});

const rule = { id: 'a', when: 'w', action: 'approve', enabled: true, status: 'on', complete: true } as const;
const offRule = { id: 'b', when: '', action: 'approve', enabled: false, note: 'n', createdAt: 'c', updatedAt: 'u', status: 'turned-off', by: 'local', complete: false } as const;
const file = { scope: 'user', path: '/u.json', state: 'ok', hash: HASH, trusted: true, rules: [rule, offRule], unreadable: 1 } as const;
const view: AutoRulesView = {
  root: '/r',
  engineOn: true,
  files: [file, { scope: 'local', path: '/l.json', state: 'missing', hash: null, trusted: true, gitIgnored: false, rules: [], unreadable: 0 }],
  recent: [{ at: 1, ruleId: 'a', scope: 'user', root: '/r' }],
};
const viewWithFile = (patch: object): object => ({ ...view, files: [{ ...file, ...patch }] });
const viewWithRule = (patch: object): object => viewWithFile({ rules: [{ ...rule, ...patch }] });

describe('parseAutoRulesView', () => {
  it('reads a good view back and drops unknown keys', () => {
    expect(parseAutoRulesView(view)).toStrictEqual(view);
    expect(parseAutoRulesView({ ...view, x: 1 })).toStrictEqual(view);
    expect(parseAutoRulesView(viewWithRule({ x: 1 }))).toStrictEqual(viewWithFile({ rules: [rule] }));
  });

  it.each([
    ['no root', { ...view, root: undefined }],
    ['a text engineOn', { ...view, engineOn: 'yes' }],
    ['files that are no array', { ...view, files: {} }],
    ['a bad recent entry', { ...view, recent: [{ at: '1', ruleId: 'a', scope: 'user', root: '/r' }] }],
    ['an unknown file scope', viewWithFile({ scope: 'global' })],
    ['an unknown file state', viewWithFile({ state: 'new' })],
    ['a missing hash', viewWithFile({ hash: undefined })],
    ['a text trusted', viewWithFile({ trusted: 'yes' })],
    ['a text gitIgnored', viewWithFile({ gitIgnored: 'yes' })],
    ['a text unreadable', viewWithFile({ unreadable: '0' })],
    ['a bad status', viewWithRule({ status: 'maybe' })],
    ['an unknown action', viewWithRule({ action: 'pick' })],
    ['an unknown by', viewWithRule({ by: 'global' })],
    ['a number note', viewWithRule({ note: 1 })],
    ['a number createdAt', viewWithRule({ createdAt: 1 })],
    ['no complete', viewWithRule({ complete: undefined })],
  ])('refuses %s', (_name, json) => {
    expect(parseAutoRulesView(json)).toBeNull();
  });
});

const refusal = { ok: false, code: 'activates', message: 'm', view, activates: [{ scope: 'project', id: 'a' }] } as const;

describe('parseAutoChangeAnswer', () => {
  it('reads an ok answer and refusals', () => {
    expect(parseAutoChangeAnswer({ ok: true, view, x: 1 })).toStrictEqual({ ok: true, view });
    expect(parseAutoChangeAnswer(refusal)).toStrictEqual(refusal);
    const partial = { ok: false, code: 'partial-write', message: 'm', view, change: 0, paths: ['/a'] };
    expect(parseAutoChangeAnswer(partial)).toStrictEqual(partial);
  });

  it.each([
    'duplicate-id', 'not-found', 'bad-id', 'bad-when', 'bad-note', 'incomplete-rule', 'unreadable-twin',
    'stale', 'untrusted', 'bad-file', 'activates', 'trust-not-saved', 'write-failed', 'partial-write', 'unsafe-path',
  ])('knows the code %s', (code) => {
    expect(parseAutoChangeAnswer({ ...refusal, code })).toMatchObject({ code });
  });

  it.each([
    ['no ok', { view }],
    ['a bad view', { ok: true, view: {} }],
    ['a rule with a bad status', { ok: true, view: viewWithRule({ status: 'maybe' }) }],
    ['an unknown code', { ...refusal, code: 'oops' }],
    ['a code from Object.prototype', { ...refusal, code: 'toString' }],
    ['no message', { ...refusal, message: undefined }],
    ['a text change', { ...refusal, change: '0' }],
    ['a bad activates', { ...refusal, activates: [{ scope: 'x', id: 'a' }] }],
    ['a bad path', { ...refusal, paths: [1] }],
  ])('refuses %s', (_name, json) => {
    expect(parseAutoChangeAnswer(json)).toBeNull();
  });
});

describe('drawableText', () => {
  it('replaces each hidden character', () => {
    expect(drawableText('/r/\u202Eabc')).toBe('/r/\uFFFDabc');
    expect(drawableText('a\u200Bb\nc\u2800\uD800')).toBe('a\uFFFDb\uFFFDc\uFFFD\uFFFD');
  });

  it('keeps other text, also outside the basic plane', () => {
    expect(drawableText('/Users/é 📁/x')).toBe('/Users/é 📁/x');
  });
});

describe('decide rules on the wire', () => {
  const addDecide = { kind: 'add', scope: 'user', rule: { id: 'a', when: 'w', enabled: true, action: 'decide', how: 'h' } };
  const editDecide = { kind: 'edit', scope: 'user', id: 'a', set: { action: 'decide', how: 'h' } };
  const moveBack = { kind: 'move', scope: 'user', id: 'a', to: 'local', set: { action: 'approve', how: null } };

  it.each([addDecide, editDecide, moveBack])('reads action and how of $kind', (change) => {
    expect(parseAutoRuleChange(change)).toStrictEqual(change);
  });

  it.each([
    { ...addDecide, rule: { ...addDecide.rule, action: 'pick' } },
    { ...addDecide, rule: { ...addDecide.rule, how: 5 } },
    { ...addDecide, rule: { ...addDecide.rule, how: null } },
    { ...editDecide, set: { action: 'pick' } },
    { ...editDecide, set: { how: 5 } },
  ])('refuses %j', (json) => {
    expect(parseAutoRuleChange(json)).toBeNull();
  });

  const listed = { id: 'a', when: 'w', action: 'decide', how: 'h', enabled: true, status: 'on', complete: true };
  const viewWith = (item: object): unknown => ({
    root: '/r', engineOn: true, recent: [],
    files: [{ scope: 'user', path: '/u.json', state: 'ok', hash: HASH, trusted: true, rules: [item], unreadable: 0 }],
  });

  it('reads a decide rule of the list with its how', () => {
    expect(parseAutoRulesView(viewWith(listed))?.files[0]?.rules).toStrictEqual([listed]);
  });

  it.each([{ how: 5 }, { how: undefined }, { action: 'approve' }, { action: 'pick' }])('refuses a listed rule with %j', (over) => {
    expect(parseAutoRulesView(viewWith({ ...listed, ...over }))).toBeNull();
  });
});

describe('waitSeconds on the wire', () => {
  const addWait = { kind: 'add', scope: 'user', rule: { id: 'a', when: 'w', enabled: true, waitSeconds: 30 } };
  const editWait = { kind: 'edit', scope: 'user', id: 'a', set: { waitSeconds: 30 } };
  const dropWait = { kind: 'edit', scope: 'user', id: 'a', set: { waitSeconds: null } };

  it.each([addWait, editWait, dropWait])('reads the wait of %j', (change) => {
    expect(parseAutoRuleChange(change)).toStrictEqual(change);
  });

  it.each([
    { ...addWait, rule: { ...addWait.rule, waitSeconds: '30' } },
    { ...addWait, rule: { ...addWait.rule, waitSeconds: null } },
    { ...editWait, set: { waitSeconds: '30' } },
  ])('refuses %j', (json) => {
    expect(parseAutoRuleChange(json)).toBeNull();
  });

  const listed = { id: 'a', when: 'w', action: 'approve', enabled: true, waitSeconds: 30, status: 'on', complete: true };
  const viewWith = (item: object): unknown => ({
    root: '/r', engineOn: true, recent: [],
    files: [{ scope: 'user', path: '/u.json', state: 'ok', hash: HASH, trusted: true, rules: [item], unreadable: 0 }],
  });

  it('reads a listed wait, and refuses one out of range', () => {
    expect(parseAutoRulesView(viewWith(listed))?.files[0]?.rules).toStrictEqual([listed]);
    for (const waitSeconds of [4, 601, '30', null]) expect(parseAutoRulesView(viewWith({ ...listed, waitSeconds }))).toBeNull();
  });
});

describe('sensitivity on the wire', () => {
  const add = { kind: 'add', scope: 'user', rule: { id: 'a', when: 'w', enabled: true, sensitivity: 'balanced' } };
  const edit = { kind: 'edit', scope: 'user', id: 'a', set: { sensitivity: 'relaxed' } };
  const move = { ...edit, kind: 'move', to: 'local' };
  const drop = { ...edit, set: { sensitivity: null } };

  it.each([add, edit, move, drop])('reads the level of %j', (change) => {
    expect(parseAutoRuleChange(change)).toStrictEqual(change);
  });

  it.each([
    { ...add, rule: { ...add.rule, sensitivity: 'loose' } },
    { ...add, rule: { ...add.rule, sensitivity: null } },
    { ...edit, set: { sensitivity: 'Relaxed' } },
    { ...move, set: { sensitivity: 1 } },
  ])('refuses %j', (json) => {
    expect(parseAutoRuleChange(json)).toBeNull();
  });

  const listed = { id: 'a', when: 'w', action: 'approve', enabled: true, sensitivity: 'relaxed', status: 'on', complete: true };
  const viewWith = (item: object): unknown => ({
    root: '/r', engineOn: true, recent: [],
    files: [{ scope: 'user', path: '/u.json', state: 'ok', hash: HASH, trusted: true, rules: [item], unreadable: 0 }],
  });

  it('reads a listed level, and refuses a bad one', () => {
    expect(parseAutoRulesView(viewWith(listed))?.files[0]?.rules).toStrictEqual([listed]);
    for (const sensitivity of ['loose', 'Strict', 1, null]) expect(parseAutoRulesView(viewWith({ ...listed, sensitivity }))).toBeNull();
  });

  it('reads the code of a refused level', () => {
    const answer = { ok: false, code: 'bad-sensitivity', message: 'm', view: viewWith(listed) };
    expect(parseAutoChangeAnswer(answer)).toStrictEqual(answer);
  });
});
