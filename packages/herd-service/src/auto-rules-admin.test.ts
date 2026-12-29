import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gitRunner, type GitRun } from '@herd/git';
import { touchedScopes, type AutoChangeAnswer, type AutoChangeRequest, type AutoFileView, type AutoRuleChange, type AutoSensitivity, type AutoRulesView, type AutoScope } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { appendAutoLog } from './auto-log.js';
import { createRuleAdmin, type RuleAdmin } from './auto-rules-admin.js';
import { createRuleReader } from './auto-rules-store.js';
import { createTrustStore, hashFile, type TrustStore } from './auto-trust-store.js';

let dir: string;
let root: string;
let home: string;
let userFile: string;
let projectFile: string;
let localFile: string;
let lines: string[];
let trust: TrustStore;

const NOW = Date.UTC(2026, 11, 27);
const NOW_ISO = '2026-12-27T00:00:00.000Z';

const rule = (id: string, when = `when ${id}`, enabled = true): object => ({ id, when, action: 'approve', enabled });
const body = (...rules: object[]): string => JSON.stringify({ version: 1, rules });
const gitAt =
  (top: string, checkIgnore: string | null = null): GitRun =>
  (args) => {
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return top;
    if (args[0] === 'rev-parse') return path.join(top, '.git');
    if (args[0] === 'branch') return 'main';
    if (args[0] === 'check-ignore') return checkIgnore;
    return null;
  };
const noGit: GitRun = () => null;
const write = (file: string, text: string): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const hashOf = (text: string): string => hashFile(Buffer.from(text));
const admin = (options: { gitRun?: GitRun; trust?: TrustStore; engineOn?: boolean; rename?: (from: string, to: string) => void } = {}): RuleAdmin =>
  createRuleAdmin({ userFile, home, engineOn: true, gitRun: noGit, trust, now: () => NOW, log: (line) => lines.push(line), ...options });
const viewOf = (cwd: string, gitRun: GitRun = noGit): AutoRulesView => {
  const view = admin({ gitRun }).list(cwd);
  if (view === null) throw new Error('no view');
  return view;
};
const fileOf = (view: AutoRulesView | undefined, scope: AutoScope): AutoFileView => {
  const found = view?.files.find((file) => file.scope === scope);
  if (found === undefined) throw new Error(`no ${scope} file`);
  return found;
};
const statusesOf = (view: AutoRulesView | undefined, scope: AutoScope): string[] =>
  fileOf(view, scope).rules.map((item) => `${item.id}:${item.status}`);

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'herd-rules-admin-'));
  root = path.join(dir, 'r');
  // The entry that makes `root` a git top level, also for the fake git.
  mkdirSync(path.join(root, '.git'), { recursive: true });
  home = path.join(dir, 'home');
  userFile = path.join(dir, 'u', 'auto.json');
  projectFile = path.join(root, '.claude', 'herd-auto.json');
  localFile = path.join(root, '.claude', 'herd-auto.local.json');
  lines = [];
  trust = createTrustStore(home, () => undefined);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test('no files: three missing files, trusted, with no rules', () => {
  const missing = (scope: AutoScope, file: string) => ({ scope, path: file, state: 'missing', hash: null, trusted: true, rules: [], unreadable: 0 });
  expect(viewOf(root)).toEqual({
    root,
    engineOn: true,
    files: [missing('user', userFile), missing('project', projectFile), missing('local', localFile)],
    recent: [],
  });
});

test('the engine switch is passed on', () => {
  expect(admin({ engineOn: false }).list(root)?.engineOn).toBe(false);
});

test('a subfolder of the git root reads from the top level', () => {
  write(projectFile, body(rule('p')));
  const sub = path.join(root, 'sub');
  mkdirSync(sub);
  const view = viewOf(sub, gitAt(root));
  expect(view.root).toBe(root);
  expect(fileOf(view, 'project').path).toBe(projectFile);
  expect(fileOf(view, 'local').path).toBe(localFile);
  expect(fileOf(view, 'project').state).toBe('ok');
});

test('an untrusted project file lists all its rules; trust with the shown hash turns them on', () => {
  const text = body(rule('a'), rule('b', 'when b', false));
  write(projectFile, text);
  const before = viewOf(root);
  expect(fileOf(before, 'project')).toMatchObject({ state: 'ok', hash: hashOf(text), trusted: false });
  expect(statusesOf(before, 'project')).toEqual(['a:untrusted', 'b:off']);

  const answer = admin().trust({ cwd: root, root, scope: 'project', hash: hashOf(text) });
  expect(answer?.ok).toBe(true);
  expect(fileOf(answer?.view, 'project').trusted).toBe(true);
  expect(statusesOf(answer?.view, 'project')).toEqual(['a:on', 'b:off']);
});

test.each([
  ['only off entries', body(rule('a', '', false))],
  ['no rules', body()],
])('an untrusted file with %s is not trusted, and can be trusted', (_name, text) => {
  write(localFile, text);
  expect(fileOf(viewOf(root), 'local').trusted).toBe(false);
  expect(admin().trust({ cwd: root, root, scope: 'local', hash: hashOf(text) })?.ok).toBe(true);
  expect(fileOf(viewOf(root), 'local').trusted).toBe(true);
});

test('the user file is trusted, and a narrower scope is shown as the winner', () => {
  write(userFile, body(rule('a'), rule('b')));
  const local = body(rule('a'), rule('b', '', false));
  write(localFile, local);
  trust.trust(localFile, hashOf(local));
  const view = viewOf(root);
  expect(fileOf(view, 'user').trusted).toBe(true);
  expect(fileOf(view, 'user').rules.map(({ status, by }) => [status, by])).toEqual([
    ['overridden', 'local'],
    ['turned-off', 'local'],
  ]);
});

test('trust with an old hash is stale and saves nothing', () => {
  const text = body(rule('a'));
  write(projectFile, text);
  const old = hashOf(body(rule('old')));
  const answer = admin().trust({ cwd: root, root, scope: 'project', hash: old });
  expect(answer).toMatchObject({ ok: false, code: 'stale' });
  expect(trust.isTrusted(projectFile, old)).toBe(false);
  expect(trust.isTrusted(projectFile, hashOf(text))).toBe(false);
});

test('trust of a missing file is stale', () => {
  expect(admin().trust({ cwd: root, root, scope: 'local', hash: hashOf('x') })).toMatchObject({ ok: false, code: 'stale' });
});

test('trust of a bad file is bad-file and saves nothing', () => {
  write(projectFile, '{secret-text');
  const answer = admin().trust({ cwd: root, root, scope: 'project', hash: hashOf('{secret-text') });
  expect(answer).toMatchObject({ ok: false, code: 'bad-file' });
  expect(answer?.ok === false && answer.message).toContain(projectFile);
  expect(JSON.stringify(answer)).not.toContain('secret-text');
  expect(trust.isTrusted(projectFile, hashOf('{secret-text'))).toBe(false);
});

test('a record that cannot be saved is trust-not-saved', () => {
  const text = body(rule('a'));
  write(projectFile, text);
  const failing: TrustStore = { isTrusted: () => false, trust: () => false, trustAhead: () => null };
  const answer = admin({ trust: failing }).trust({ cwd: root, root, scope: 'project', hash: hashOf(text) });
  expect(answer).toMatchObject({ ok: false, code: 'trust-not-saved' });
});

test('a file that changes before the save is stale', () => {
  const text = body(rule('a'));
  write(projectFile, text);
  const racing: TrustStore = {
    isTrusted: (file, hash) => trust.isTrusted(file, hash),
    trust: (file, hash) => {
      write(projectFile, body(rule('b')));
      return trust.trust(file, hash);
    },
    trustAhead: (files) => trust.trustAhead(files),
  };
  const answer = admin({ trust: racing }).trust({ cwd: root, root, scope: 'project', hash: hashOf(text) });
  expect(answer).toMatchObject({ ok: false, code: 'stale' });
});

test.each([
  ['0 bytes', ''],
  ['bad JSON', '{nope'],
  ['version 2', JSON.stringify({ version: 2, rules: [rule('a')] })],
])('a file of %s is bad, with a hash and no rules', (_name, text) => {
  write(projectFile, text);
  expect(fileOf(viewOf(root), 'project')).toEqual({
    scope: 'project',
    path: projectFile,
    state: 'bad',
    hash: hashOf(text),
    trusted: false,
    rules: [],
    unreadable: 0,
  });
  trust.trust(projectFile, hashOf(text));
  expect(fileOf(viewOf(root), 'project').trusted).toBe(true);
});

test('a folder in place of the file is bad with no hash', () => {
  mkdirSync(projectFile, { recursive: true });
  expect(fileOf(viewOf(root), 'project')).toMatchObject({ state: 'bad', hash: null, trusted: false, rules: [] });
  expect(lines.join('\n')).toContain(projectFile);
  expect(admin().trust({ cwd: root, root, scope: 'project', hash: hashOf('') })).toMatchObject({ ok: false, code: 'stale' });
});

test('an unreadable record is counted, and an off entry with no text is not complete', () => {
  write(userFile, body(rule('good'), { id: 'broken', enabled: true }, { id: 'off', enabled: false }));
  const user = fileOf(viewOf(root), 'user');
  expect(user.unreadable).toBe(1);
  expect(user.rules.map(({ id, complete }) => [id, complete])).toEqual([
    ['good', true],
    ['off', false],
  ]);
});

test('an off entry with a text the list does not show is not complete, and turns on only with a new text', () => {
  const hidden = { id: 'a', when: 'UNSEEN TEXT', action: 'approve', enabled: 'no' };
  write(userFile, body(hidden));
  expect(fileOf(viewOf(root), 'user').rules).toEqual([{ id: 'a', when: '', action: 'approve', enabled: false, status: 'off', complete: false }]);
  const answer = expectNoWrite(() => change([{ kind: 'edit', scope: 'user', id: 'a', set: { enabled: true } }]), 'incomplete-rule');
  expect(JSON.stringify(answer)).not.toContain('UNSEEN');
  expect(statusesOf(change([{ kind: 'edit', scope: 'user', id: 'a', set: { enabled: true, when: 'seen' } }]).view, 'user')).toEqual(['a:on']);
});

test.each([
  ['ignored', '', true],
  ['not ignored', null, false],
])('a local file that is %s', (_name, output, expected) => {
  const calls: { args: readonly string[]; cwd: string }[] = [];
  const sub = path.join(root, 'sub');
  mkdirSync(sub);
  const git = gitAt(root, output);
  const view = viewOf(sub, (args, cwd) => {
    if (args[0] === 'check-ignore') calls.push({ args, cwd });
    return git(args, cwd);
  });
  expect(view.files.map((file) => file.gitIgnored)).toEqual([undefined, undefined, expected]);
  expect(calls).toEqual([{ args: ['check-ignore', '-q', '--', localFile], cwd: root }]);
});

test('outside git there is no gitIgnored', () => {
  expect(fileOf(viewOf(root), 'local')).not.toHaveProperty('gitIgnored');
});

test('a cwd that is not an existing absolute folder gives null and creates nothing', () => {
  const gone = path.join(dir, 'gone');
  write(userFile, body());
  for (const cwd of [gone, userFile, '.']) {
    expect(admin().list(cwd)).toBeNull();
    expect(admin().trust({ cwd, root: cwd, scope: 'project', hash: hashOf('x') })).toBeNull();
  }
  expect(existsSync(gone)).toBe(false);
});

test('recent has at most 10 entries, newest first, without sessionId', () => {
  for (let i = 0; i < 12; i += 1) appendAutoLog(home, { at: i, sessionId: 's', root: '/other', ruleId: 'plan-gate', scope: 'user', kind: 'chat', event: 'answer' });
  const { recent } = viewOf(root);
  expect(recent.map((item) => item.at)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  expect(recent[0]).toEqual({ at: 11, root: '/other', ruleId: 'plan-gate', scope: 'user' });
});

test('an undo is not one more answer in recent, and takes no place in it', () => {
  for (let i = 0; i < 12; i += 1) for (const event of ['answer', 'undo'] as const) appendAutoLog(home, { at: i, sessionId: 's', root, ruleId: 'plan-gate', scope: 'user', kind: 'chat', event });
  expect(viewOf(root).recent.map((item) => item.at)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
});

test('trust from a subfolder of the git root trusts the file at the root', () => {
  const text = body(rule('a'));
  write(projectFile, text);
  const sub = path.join(root, 'sub');
  mkdirSync(sub);
  expect(admin({ gitRun: gitAt(root) }).trust({ cwd: sub, root, scope: 'project', hash: hashOf(text) })?.ok).toBe(true);
  expect(trust.isTrusted(projectFile, hashOf(text))).toBe(true);
});

const textOf = (file: string): string | null => (existsSync(file) ? readFileSync(file, 'utf8') : null);
const recordText = (): string | null => textOf(path.join(home, 'auto-trust.json'));
const writeTrusted = (file: string, text: string): void => {
  write(file, text);
  trust.trust(file, hashOf(text));
};
/** The hashes a caller sees now, for the files that the changes touch and those of the accepted rules. */
const shown = (changes: readonly AutoRuleChange[], accept: AutoChangeRequest['accept'] = []): AutoChangeRequest['expected'] => {
  const view = viewOf(root);
  return Object.fromEntries([...touchedScopes(changes), ...accept.map(({ scope }) => scope)].map((scope) => [scope, fileOf(view, scope).hash]));
};
const change = (
  changes: readonly AutoRuleChange[],
  request: Partial<AutoChangeRequest> = {},
  options: Parameters<typeof admin>[0] = {},
): AutoChangeAnswer => {
  const answer = admin(options).change({ cwd: root, root, expected: shown(changes, request.accept), changes, ...request });
  if (answer === null) throw new Error('no answer');
  return answer;
};
const add = (scope: AutoScope, id: string, when = `when ${id}`): AutoRuleChange => ({ kind: 'add', scope, rule: { id, when, enabled: true } });
const added = (id: string): object => ({ id, when: `when ${id}`, action: 'approve', enabled: true, createdAt: NOW_ISO, updatedAt: NOW_ISO });
/** Runs the change, and checks that it is refused and that no file, no trust and no folder changed. */
const expectNoWrite = (run: () => AutoChangeAnswer, code: string): AutoChangeAnswer => {
  const state = (): unknown => [[userFile, projectFile, localFile].map(textOf), recordText(), readdirSync(root)];
  const before = state();
  const answer = run();
  expect(answer).toMatchObject({ ok: false, code });
  expect(state()).toEqual(before);
  return answer;
};

test('a change to a trusted project file: 2-space JSON, still trusted, and the judge gets the rule', () => {
  writeTrusted(projectFile, JSON.stringify({ version: 1, rules: [rule('a')], extra: 'kept' }));
  const read = createRuleReader({ userFile, gitRun: noGit, trust, log: () => undefined });
  expect(read(root).rules.map((item) => item.id)).toEqual(['a']);
  const answer = change([add('project', 'b')]);
  expect(answer.ok).toBe(true);
  expect(textOf(projectFile)).toBe(`${JSON.stringify({ version: 1, rules: [rule('a'), added('b')], extra: 'kept' }, null, 2)}\n`);
  expect(fileOf(answer.view, 'project').trusted).toBe(true);
  expect(statusesOf(answer.view, 'project')).toEqual(['a:on', 'b:on']);
  expect(read(root)).toMatchObject({ rules: [{ id: 'a' }, { id: 'b', scope: 'project' }], untrusted: [] });
});

test('a first rule in a missing local file makes a trusted file', () => {
  const answer = change([add('local', 'a')]);
  expect(answer.ok).toBe(true);
  expect(fileOf(answer.view, 'local')).toMatchObject({ state: 'ok', trusted: true });
  expect(trust.isTrusted(localFile, hashOf(textOf(localFile) ?? ''))).toBe(true);
  expect(statSync(localFile).mode & 0o777).toBe(0o600);
});

test('a change from a subfolder writes the file at the root', () => {
  const sub = path.join(root, 'sub');
  mkdirSync(sub);
  expect(change([add('project', 'a')], { cwd: sub }, { gitRun: gitAt(root) }).ok).toBe(true);
  expect(existsSync(projectFile)).toBe(true);
  expect(readdirSync(sub)).toEqual([]);
});

test('a change of the user file alone needs no trust record', () => {
  write(path.join(home, 'auto-trust.json'), JSON.stringify({ version: 99 }));
  // An empty .claude may stay after a refusal, so it is there from the start.
  mkdirSync(path.dirname(projectFile));
  expectNoWrite(() => change([add('project', 'a')]), 'trust-not-saved');
  expect(change([add('user', 'a')]).ok).toBe(true);
  expect(textOf(userFile)).toContain('when a');
});

test('a move writes both files and keeps both trusted', () => {
  writeTrusted(projectFile, body(rule('a'), rule('b')));
  const answer = change([{ kind: 'move', scope: 'project', id: 'a', to: 'local' }]);
  expect(answer.ok).toBe(true);
  expect(statusesOf(answer.view, 'project')).toEqual(['b:on']);
  expect(statusesOf(answer.view, 'local')).toEqual(['a:on']);
});

test.each<[string, AutoRuleChange]>([
  ['an edit of', { kind: 'edit', scope: 'project', id: 'a', set: { note: 'n' } }],
  ['a move into', { kind: 'move', scope: 'user', id: 'u', to: 'project' }],
])('%s an untrusted file is untrusted', (_name, item) => {
  write(userFile, body(rule('u')));
  write(projectFile, body(rule('a')));
  writeTrusted(localFile, body());
  expectNoWrite(() => change([item]), 'untrusted');
});

test('the second of two calls with the same hash is stale, with a fresh view', () => {
  writeTrusted(projectFile, body());
  const expected = shown([add('project', 'a')]);
  expect(change([add('project', 'a')], { expected }).ok).toBe(true);
  const answer = expectNoWrite(() => change([add('project', 'b')], { expected }), 'stale');
  expect(statusesOf(answer.view, 'project')).toEqual(['a:on']);
});

test.each<[string, AutoChangeRequest['expected']]>([
  ['a file that is there now', { project: null }],
  ['a touched file with no hash given', {}],
])('stale comes first, for %s', (_name, expected) => {
  write(projectFile, '{bad');
  expectNoWrite(() => change([add('project', 'a')], { expected }), 'stale');
});

test('a file that is gone is stale', () => {
  expectNoWrite(() => change([add('local', 'a')], { expected: { local: hashOf('x') } }), 'stale');
});

test.each<[AutoScope, string]>([
  ['user', '{secret-text'],
  ['project', '{secret-text'],
  ['user', JSON.stringify({ version: 2, rules: [] })],
])('a bad %s file is bad-file', (scope, text) => {
  writeTrusted(scope === 'user' ? userFile : projectFile, text);
  const answer = expectNoWrite(() => change([add(scope, 'a')]), 'bad-file');
  expect(JSON.stringify(answer)).not.toContain('secret-text');
});

test('a folder in place of the user file is bad-file', () => {
  mkdirSync(userFile, { recursive: true });
  expect(change([add('user', 'a')])).toMatchObject({ ok: false, code: 'bad-file' });
  expect(statSync(userFile).isDirectory()).toBe(true);
});

test('a linked project file is unsafe-path, also when the link leads nowhere', () => {
  const real = path.join(dir, 'real.json');
  mkdirSync(path.dirname(projectFile));
  symlinkSync(real, projectFile);
  expectNoWrite(() => change([add('project', 'a')]), 'unsafe-path');
  expect(existsSync(real)).toBe(false);
  writeTrusted(real, body());
  trust.trust(projectFile, hashOf(body()));
  expectNoWrite(() => change([add('project', 'a')]), 'unsafe-path');
  expect(textOf(real)).toBe(body());
});

test('a user file link: the target is written and the link stays', () => {
  const real = path.join(dir, 'dotfiles.json');
  write(real, body());
  mkdirSync(path.dirname(userFile));
  symlinkSync(real, userFile);
  expect(change([add('user', 'a')]).ok).toBe(true);
  expect(textOf(real)).toContain('when a');
  expect(readdirSync(path.dirname(userFile), { withFileTypes: true }).map((entry) => entry.isSymbolicLink())).toEqual([true]);
  rmSync(real);
  expectNoWrite(() => change([add('user', 'b')]), 'unsafe-path');
});

test('with .claude linked inside the root, the trust is kept for the path the reader uses', () => {
  mkdirSync(path.join(root, 'config'));
  symlinkSync(path.join(root, 'config'), path.dirname(projectFile));
  const answer = change([add('project', 'a')]);
  expect(answer.ok).toBe(true);
  expect(statusesOf(answer.view, 'project')).toEqual(['a:on']);
});

describe('a change that turns on another rule', () => {
  const removeOff: AutoRuleChange = { kind: 'delete', scope: 'local', id: 'a' };
  beforeEach(() => {
    writeTrusted(projectFile, body(rule('a')));
    writeTrusted(localFile, body(rule('a', '', false)));
  });

  test('is refused, and names that rule', () => {
    const answer = expectNoWrite(() => change([removeOff]), 'activates');
    expect(answer).toMatchObject({ activates: [{ scope: 'project', id: 'a' }] });
  });

  test('is done when accept names it, without case', () => {
    const answer = change([removeOff], { accept: [{ scope: 'project', id: 'A' }] });
    expect(answer.ok).toBe(true);
    expect(statusesOf(answer.view, 'project')).toEqual(['a:on']);
  });

  test.each<[string, AutoChangeRequest['accept']]>([
    ['another id', [{ scope: 'project', id: 'b' }]],
    ['another scope', [{ scope: 'user', id: 'a' }]],
    ['nothing', []],
  ])('is refused when accept names %s', (_name, accept) => {
    expectNoWrite(() => change([removeOff], accept === undefined ? {} : { accept }), 'activates');
  });

  test('gives the full list when accept names only a part of it', () => {
    write(userFile, body(rule('b')));
    writeTrusted(localFile, body(rule('a', '', false), rule('b', '', false)));
    const answer = expectNoWrite(
      () => change([removeOff, { kind: 'delete', scope: 'local', id: 'b' }], { accept: [{ scope: 'project', id: 'a' }] }),
      'activates',
    );
    expect(answer).toMatchObject({ activates: [{ scope: 'user', id: 'b' }, { scope: 'project', id: 'a' }] });
  });

  describe('in the user file', () => {
    const accept: AutoChangeRequest['accept'] = [{ scope: 'user', id: 'b' }];
    const removeB: AutoRuleChange = { kind: 'delete', scope: 'project', id: 'b' };
    beforeEach(() => {
      write(userFile, body(rule('b', 'the text that was shown')));
      writeTrusted(projectFile, body(rule('b', '', false)));
    });

    test('is stale when its text changed since it was shown', () => {
      const expected = shown([removeB], accept);
      write(userFile, body(rule('b', 'ANOTHER TEXT')));
      const answer = expectNoWrite(() => change([removeB], { expected, accept }), 'stale');
      expect(answer).toMatchObject({ message: `what is at ${userFile} now is not what was shown` });
    });

    test('is stale when the request names no hash for its file', () => {
      expectNoWrite(() => change([removeB], { expected: shown([removeB]), accept }), 'stale');
    });

    test('is done when its text is the one that was shown, and its file is not written', () => {
      const answer = change([removeB], { accept });
      expect(answer.ok).toBe(true);
      expect(statusesOf(answer.view, 'user')).toEqual(['b:on']);
      expect(textOf(userFile)).toBe(body(rule('b', 'the text that was shown')));
    });
  });

  test('only the hash is checked for a file that no change touches: an accept of an untrusted or a bad file refuses nothing', () => {
    write(projectFile, body(rule('a')));
    write(userFile, '{nope');
    expect(change([removeOff], { accept: [{ scope: 'project', id: 'a' }, { scope: 'user', id: 'a' }] }).ok).toBe(true);
  });

  test('is done when the other rule is in an untrusted file, as it stays off', () => {
    write(projectFile, body(rule('a'), rule('new')));
    const answer = change([removeOff]);
    expect(answer.ok).toBe(true);
    expect(statusesOf(answer.view, 'project')).toEqual(['a:untrusted', 'new:untrusted']);
  });
});

test.each<[string, AutoRuleChange, { scope: AutoScope; id: string }]>([
  ['rename', { kind: 'edit', scope: 'user', id: 'a', set: { id: 'b' } }, { scope: 'user', id: 'b' }],
  ['move', { kind: 'move', scope: 'user', id: 'a', to: 'local' }, { scope: 'local', id: 'a' }],
])('a %s that turns on the overridden rule itself needs an accept of its new place', (_name, moved, ref) => {
  write(userFile, body(rule('a', 'the user text')));
  writeTrusted(projectFile, body(rule('a')));
  const refused = expectNoWrite(() => change([moved]), 'activates');
  expect(refused).toMatchObject({ activates: [ref] });
  expect(statusesOf(refused.view, 'user')).toEqual(['a:overridden']);
  const answer = change([moved], { accept: [ref] });
  expect(answer.ok).toBe(true);
  expect(fileOf(answer.view, ref.scope).rules).toMatchObject([{ id: ref.id, when: 'the user text', status: 'on' }]);
});

test('a refused change gives its code and index, and no change is written', () => {
  writeTrusted(projectFile, body(rule('a')));
  const answer = expectNoWrite(() => change([add('project', 'b'), { kind: 'delete', scope: 'project', id: 'nope' }]), 'not-found');
  expect(answer).toMatchObject({ change: 1 });
});

test('a failed rename is write-failed: the old file is back and trusted', () => {
  writeTrusted(projectFile, body(rule('a')));
  const rename = (from: string, to: string): void => {
    if (to === localFile) throw new Error('rename failed');
    renameSync(from, to);
  };
  const answer = expectNoWrite(() => change([add('project', 'b'), add('local', 'c')], {}, { rename }), 'write-failed');
  expect(statusesOf(answer.view, 'project')).toEqual(['a:on']);
  expect(readdirSync(path.dirname(projectFile))).toEqual(['herd-auto.json']);
});

test('a failed rollback is partial-write, with the path', () => {
  writeTrusted(projectFile, body(rule('a')));
  let calls = 0;
  const rename = (from: string, to: string): void => {
    calls += 1;
    if (calls > 1) throw new Error('rename failed');
    renameSync(from, to);
  };
  expect(change([add('project', 'b'), add('local', 'c')], {}, { rename })).toMatchObject({
    ok: false,
    code: 'partial-write',
    paths: [projectFile],
  });
});

test('no message and no log line holds the text of a rule', () => {
  const secret = 'secret-when';
  writeTrusted(projectFile, body(rule('a', secret)));
  writeTrusted(localFile, body(rule('a', '', false)));
  const rename = (): void => {
    throw new Error(secret);
  };
  const answers = [
    change([add('project', 'a', secret)]),
    change([add('project', 'b', `${secret}\u200b`)]),
    change([{ kind: 'delete', scope: 'local', id: 'a' }]),
    change([add('project', 'b', secret)], { expected: { project: null } }),
    change([add('project', 'b', secret)], {}, { rename }),
  ];
  expect(answers.map((answer) => (answer.ok ? 'ok' : answer.code))).toEqual(['duplicate-id', 'bad-when', 'activates', 'stale', 'write-failed']);
  for (const answer of answers) expect(answer.ok ? '' : answer.message).not.toMatch(/secret-when|^$/);
  expect(lines.join('\n')).toContain('write-failed');
  expect(lines.join('\n')).not.toContain(secret);
});

test('a change in a folder that does not exist gives null', () => {
  const gone = path.join(dir, 'gone');
  for (const cwd of [gone, '.']) expect(admin().change({ cwd, root: cwd, expected: { project: null }, changes: [add('project', 'a')] })).toBeNull();
  expect(existsSync(gone)).toBe(false);
});

describe.each<[string, AutoScope]>([
  ['project', 'project'],
  ['local', 'local'],
])('a user file that is a link to the %s file', (_name, scope) => {
  const linked = (): string => (scope === 'project' ? projectFile : localFile);
  beforeEach(() => {
    writeTrusted(linked(), body(rule('a')));
    mkdirSync(path.dirname(userFile));
    symlinkSync(linked(), userFile);
  });

  test.each<[string, AutoRuleChange[]]>([
    ['both scopes', [add('user', 'u1'), add(scope, 'p1')]],
    ['the user scope alone', [add('user', 'u1')]],
    ['the linked scope alone', [add(scope, 'p1')]],
    ['the third scope alone', [add(scope === 'project' ? 'local' : 'project', 'x')]],
  ])('refuses a change of %s, and still lists', (_change, changes) => {
    const answer = expectNoWrite(() => change(changes), 'unsafe-path');
    expect(statusesOf(answer.view, scope)).toEqual(['a:on']);
  });
});

test('a user link to a project file that is not there yet refuses a project change', () => {
  mkdirSync(path.dirname(projectFile));
  mkdirSync(path.dirname(userFile));
  symlinkSync(projectFile, userFile);
  expectNoWrite(() => change([add('project', 'a')]), 'unsafe-path');
});

test('after a failed rollback each file has the trust of its bytes, and no broader rule turns on', () => {
  write(userFile, body(rule('a', 'broad')));
  writeTrusted(projectFile, body(rule('a')));
  writeTrusted(localFile, body(rule('l')));
  const oldLocal = textOf(localFile);
  let calls = 0;
  const rename = (from: string, to: string): void => {
    calls += 1;
    if (calls > 1) throw new Error('rename failed');
    renameSync(from, to);
  };
  const answer = change([{ kind: 'edit', scope: 'project', id: 'a', set: { note: 'n' } }, add('local', 'c')], {}, { rename });
  expect(answer).toMatchObject({ ok: false, code: 'partial-write', paths: [projectFile] });
  expect(fileOf(answer.view, 'project').trusted).toBe(true);
  expect(statusesOf(answer.view, 'project')).toEqual(['a:on']);
  expect(statusesOf(answer.view, 'user')).toEqual(['a:overridden']);
  expect(textOf(localFile)).toBe(oldLocal);
  expect(statusesOf(answer.view, 'local')).toEqual(['l:on']);
});

test.each<[string, AutoScope, AutoScope]>([
  ['project file is a link to the local file', 'project', 'local'],
  ['local file is a link to the project file', 'local', 'project'],
])('when the %s, a change of the target alone is refused, and the list still works', (_name, link, target) => {
  const files = { user: userFile, project: projectFile, local: localFile };
  const text = body(rule('a'));
  write(userFile, body(rule('a', 'broad')));
  writeTrusted(files[target], text);
  symlinkSync(files[target], files[link]);
  trust.trust(files[link], hashOf(text));
  const answer = expectNoWrite(() => change([add(target, 'x')]), 'unsafe-path');
  expect(answer.ok ? '' : answer.message).toContain(`${projectFile} and ${localFile}`);
  expect(statusesOf(answer.view, 'local')).toEqual(['a:on']);
  expect(statusesOf(answer.view, 'user')).toEqual(['a:overridden']);
});

describe('a session that moved to another project', () => {
  let other: string;
  const filesOf = (project: string): string[] => ['herd-auto.json', 'herd-auto.local.json'].map((name) => path.join(project, '.claude', name));
  const state = (): unknown => [[userFile, ...filesOf(root), ...filesOf(other)].map(textOf), recordText(), readdirSync(root), readdirSync(other)];
  const expectMoved = (run: () => AutoChangeAnswer | null): void => {
    const before = state();
    const answer = run();
    expect(answer).toMatchObject({ ok: false, code: 'stale', view: { root: other } });
    const message = answer === null || answer.ok ? '' : answer.message;
    expect(message).toContain('another project');
    expect(message).toContain(`${other},`);
    expect(message).toContain(root);
    expect(state()).toEqual(before);
  };
  beforeEach(() => {
    other = path.join(dir, 'other');
    mkdirSync(other);
  });

  test('a change is stale when no project has a rule file', () => {
    expectMoved(() => admin().change({ cwd: other, root, expected: { project: null }, changes: [add('project', 'a')] }));
    // A user rule is in the same file for both, but what it does in the other project was not shown.
    expectMoved(() => admin().change({ cwd: other, root, expected: { user: null }, changes: [add('user', 'a')] }));
  });

  test('a change is stale when both projects have an equal, trusted file', () => {
    const text = body(rule('a'));
    for (const project of [root, other]) for (const file of filesOf(project)) writeTrusted(file, text);
    expectMoved(() => admin().change({ cwd: other, root, expected: { project: hashOf(text) }, changes: [{ kind: 'delete', scope: 'project', id: 'a' }] }));
  });

  test('a trust is stale, with equal files and with none', () => {
    const text = body(rule('a'));
    expectMoved(() => admin().trust({ cwd: other, root, scope: 'local', hash: hashOf(text) }));
    for (const project of [root, other]) for (const file of filesOf(project)) write(file, text);
    expectMoved(() => admin().trust({ cwd: other, root, scope: 'project', hash: hashOf(text) }));
    expect(filesOf(other).some((file) => trust.isTrusted(file, hashOf(text)))).toBe(false);
  });

  test('it is said before any other reason to refuse', () => {
    write(path.join(other, '.claude', 'herd-auto.json'), '{bad');
    expectMoved(() => admin().change({ cwd: other, root, expected: { project: hashOf('{bad') }, changes: [add('project', 'a')] }));
    expectMoved(() => admin().trust({ cwd: other, root, scope: 'project', hash: hashOf('{bad') }));
  });
});

describe('the limits of a rule file', () => {
  const MAX_BYTES = 262_144;
  const many = (count: number): string => body(...Array.from({ length: count }, (_, index) => rule(`r${String(index)}`)));

  test('a file of 256 KB and one of 500 records are listed', () => {
    write(userFile, body(rule('a')).padEnd(MAX_BYTES, ' '));
    write(projectFile, many(500));
    const view = viewOf(root);
    expect(statusesOf(view, 'user')).toEqual(['a:on']);
    expect(fileOf(view, 'project')).toMatchObject({ state: 'ok', unreadable: 0 });
    expect(fileOf(view, 'project').rules).toHaveLength(500);
  });

  test('a file over a limit is bad: it is listed with no rules, and takes no trust and no change', () => {
    write(userFile, body(rule('a')).padEnd(MAX_BYTES + 1, ' '));
    write(projectFile, many(501));
    const view = viewOf(root);
    expect(fileOf(view, 'user')).toMatchObject({ state: 'bad', hash: null, rules: [] });
    expect(fileOf(view, 'project')).toMatchObject({ state: 'bad', hash: hashOf(many(501)), rules: [] });
    expectNoWrite(() => change([add('user', 'b')]), 'bad-file');
    expect(admin().trust({ cwd: root, root, scope: 'project', hash: hashOf(many(501)) })).toMatchObject({ ok: false, code: 'bad-file' });
  });

  test('a link to /dev/zero and a FIFO are bad files, and are never read', () => {
    mkdirSync(path.dirname(projectFile));
    symlinkSync('/dev/zero', projectFile);
    execFileSync('mkfifo', [localFile]);
    const view = viewOf(root);
    expect(fileOf(view, 'project')).toMatchObject({ state: 'bad', hash: null, trusted: false });
    expect(fileOf(view, 'local')).toMatchObject({ state: 'bad', hash: null, trusted: false });
  });

  test('a save may fill a file to 500 records, and no further', () => {
    writeTrusted(projectFile, many(499));
    expect(change([add('project', 'last')]).ok).toBe(true);
    const answer = expectNoWrite(() => change([add('project', 'more')]), 'bad-file');
    expect(answer.ok ? '' : answer.message).toContain('500 records');
    expect(answer.ok ? '' : answer.message).toContain(projectFile);
  });

  test('a save may fill a file to 256 KB, and no further', () => {
    const saved = (pad: string): string => `${JSON.stringify({ version: 1, pad, rules: [added('b')] }, null, 2)}\n`;
    const pad = 'p'.repeat(MAX_BYTES - saved('').length);
    writeTrusted(projectFile, JSON.stringify({ version: 1, pad: `${pad}p`, rules: [] }));
    const answer = expectNoWrite(() => change([add('project', 'b')]), 'bad-file');
    expect(answer.ok ? '' : answer.message).toContain('256 KB');
    expect(answer.ok ? '' : answer.message).not.toContain('ppp');
    writeTrusted(projectFile, JSON.stringify({ version: 1, pad, rules: [] }));
    expect(change([add('project', 'b')]).ok).toBe(true);
    expect(statSync(projectFile).size).toBe(MAX_BYTES);
    expect(statusesOf(viewOf(root), 'project')).toEqual(['b:on']);
  });

  test('a move into a full file changes neither file, so no broader rule turns on', () => {
    write(userFile, body(rule('a', 'broad')));
    writeTrusted(projectFile, body(rule('a')));
    writeTrusted(localFile, many(500));
    const answer = expectNoWrite(() => change([{ kind: 'move', scope: 'project', id: 'a', to: 'local' }]), 'bad-file');
    expect(statusesOf(answer.view, 'user')).toEqual(['a:overridden']);
  });
});

describe('the code of a failed write is in the log, and never the text of the error', () => {
  const failWith = (code: string, from = 1): ((from: string, to: string) => void) => {
    let calls = 0;
    return (source, target) => {
      calls += 1;
      if (calls >= from) throw Object.assign(new Error('SECRET text'), { code: calls === from ? code : 'EIO' });
      renameSync(source, target);
    };
  };

  test('write-failed', () => {
    const answer = expectNoWrite(() => change([add('user', 'a')], {}, { rename: failWith('ENOSPC') }), 'write-failed');
    expect(Object.keys(answer).sort()).toEqual(['code', 'message', 'ok', 'view']);
    expect(lines.join('\n')).toContain('write-failed (ENOSPC)');
    expect(lines.join('\n')).not.toContain('SECRET');
  });

  test('partial-write', () => {
    writeTrusted(projectFile, body(rule('a')));
    const answer = change([add('project', 'b'), add('local', 'c')], {}, { rename: failWith('ENOSPC', 2) });
    expect(answer).toMatchObject({ ok: false, code: 'partial-write' });
    expect(lines.join('\n')).toContain('partial-write (ENOSPC, EIO)');
    expect(lines.join('\n')).not.toContain('SECRET');
  });

  test('trust-not-saved, for a change and for a trust', () => {
    write(projectFile, body(rule('a')));
    mkdirSync(home, { recursive: true });
    chmodSync(home, 0o500);
    try {
      const locked = createTrustStore(home, (line) => lines.push(line));
      expect(change([add('local', 'b')], {}, { trust: locked })).toMatchObject({ ok: false, code: 'trust-not-saved' });
      expect(lines.filter((line) => line.includes('EACCES'))).toHaveLength(1);
      lines = [];
      expect(admin({ trust: locked }).trust({ cwd: root, root, scope: 'project', hash: hashOf(body(rule('a'))) })).toMatchObject({ ok: false, code: 'trust-not-saved' });
      expect(lines.filter((line) => line.includes('EACCES'))).toHaveLength(1);
    } finally {
      chmodSync(home, 0o700);
    }
  });
});

test('a repository whose git config names another project as its work tree: that project is not read and not written', () => {
  const git = (cwd: string, ...args: string[]): void => {
    execFileSync('git', args, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, stdio: 'ignore' });
  };
  const [other, evil] = ['other', 'evil'].map((name) => {
    const made = path.join(dir, name);
    mkdirSync(made);
    git(made, 'init', '--initial-branch=main');
    return realpathSync(made);
  });
  if (other === undefined || evil === undefined) throw new Error('no repositories');
  git(evil, 'config', 'core.worktree', other);
  const theirs = path.join(other, '.claude', 'herd-auto.json');
  write(theirs, body(rule('theirs')));
  const rules = admin({ gitRun: gitRunner });
  const view = rules.list(evil);
  expect(view?.root).toBe(evil);
  expect(fileOf(view ?? undefined, 'project').state).toBe('missing');
  expect(fileOf(view ?? undefined, 'local')).not.toHaveProperty('gitIgnored');
  expect(rules.change({ cwd: evil, root: evil, expected: { project: null }, changes: [add('project', 'mine')] })?.ok).toBe(true);
  expect(textOf(path.join(evil, '.claude', 'herd-auto.json'))).toContain('when mine');
  expect(textOf(theirs)).toBe(body(rule('theirs')));
  expect(rules.trust({ cwd: evil, root: other, scope: 'project', hash: hashOf(body(rule('theirs'))) })).toMatchObject({ ok: false, code: 'stale' });
});

test.each([true, false])('an edit of how keeps the trust of a project file only when it was trusted: %s', (wasTrusted) => {
  const file = path.join(root, '.claude/herd-auto.json');
  const text = body({ id: 'a', when: 'w', action: 'decide', how: 'old', enabled: true });
  write(file, text);
  if (wasTrusted) admin().trust({ cwd: root, root, scope: 'project', hash: hashOf(text) });
  const answer = admin().change({ cwd: root, root, expected: { project: hashOf(text) }, changes: [{ kind: 'edit', scope: 'project', id: 'a', set: { how: 'new' } }] });
  expect(answer?.ok).toBe(wasTrusted);
  expect(fileOf(answer?.view, 'project').trusted).toBe(wasTrusted);
  expect(fileOf(answer?.view, 'project').rules[0]?.how).toBe(wasTrusted ? 'new' : 'old');
});

test('a bad how is refused with a text that does not repeat it', () => {
  const answer = admin().change({ cwd: root, root, expected: { user: null }, changes: [{ kind: 'add', scope: 'user', rule: { id: 'a', when: 'w', enabled: true, action: 'decide', how: 'secret\u200B' } }] });
  expect(answer).toMatchObject({ ok: false, code: 'bad-how' });
  expect(JSON.stringify(answer)).not.toContain('secret');
});

test('a bad wait is refused and nothing is written', () => {
  const answer = admin().change({ cwd: root, root, expected: { user: null }, changes: [{ kind: 'add', scope: 'user', rule: { id: 'a', when: 'w', enabled: true, waitSeconds: 4 } }] });
  expect(answer).toMatchObject({ ok: false, code: 'bad-wait', message: 'the wait must be a whole number of seconds from 5 to 600' });
  expect(fileOf(answer?.view, 'user').state).toBe('missing');
});

test('a bad level is refused with its own text and nothing is written', () => {
  const rule: { readonly id: string; readonly when: string; readonly enabled: boolean; readonly sensitivity?: AutoSensitivity } = { id: 'a', when: 'w', enabled: true };
  Object.assign(rule, { sensitivity: 'loose' });
  const answer = admin().change({ cwd: root, root, expected: { user: null }, changes: [{ kind: 'add', scope: 'user', rule }] });
  expect(answer).toMatchObject({ ok: false, code: 'bad-sensitivity', message: 'the sensitivity must be strict, balanced or relaxed' });
  expect(fileOf(answer?.view, 'user').state).toBe('missing');
});

test('a level is saved and listed', () => {
  const answer = admin().change({ cwd: root, root, expected: { user: null }, changes: [{ kind: 'add', scope: 'user', rule: { id: 'a', when: 'w', enabled: true, sensitivity: 'balanced' } }] });
  expect(answer?.ok).toBe(true);
  expect(fileOf(answer?.view, 'user').rules[0]?.sensitivity).toBe('balanced');
});

test('an unknown level in the file is listed as strict, for a rule that is on and one that is off', () => {
  const rules = [true, false].map((enabled) => ({ id: enabled ? 'on' : 'off', when: 'w', action: 'approve', enabled, sensitivity: 'loose' }));
  mkdirSync(path.dirname(userFile), { recursive: true });
  writeFileSync(userFile, JSON.stringify({ version: 1, rules }));
  const user = fileOf(admin().list(root) ?? undefined, 'user');
  expect(user.unreadable).toBe(0);
  expect(user.rules).toMatchObject([{ id: 'on', status: 'on', sensitivity: 'strict' }, { id: 'off', status: 'off', sensitivity: 'strict', complete: true }]);
});
