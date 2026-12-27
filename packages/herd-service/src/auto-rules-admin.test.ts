import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { GitRun } from '@herd/git';
import type { AutoFileView, AutoRulesView, AutoScope } from '@herd/model';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { appendAutoLog } from './auto-log.js';
import { createRuleAdmin, type RuleAdmin } from './auto-rules-admin.js';
import { createTrustStore, hashFile, type TrustStore } from './auto-trust-store.js';

let dir: string;
let root: string;
let home: string;
let userFile: string;
let projectFile: string;
let localFile: string;
let lines: string[];
let trust: TrustStore;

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
const admin = (options: { gitRun?: GitRun; trust?: TrustStore; engineOn?: boolean } = {}): RuleAdmin =>
  createRuleAdmin({ userFile, home, engineOn: true, gitRun: noGit, trust, log: (line) => lines.push(line), ...options });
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
  mkdirSync(root);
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

  const answer = admin().trust({ cwd: root, scope: 'project', hash: hashOf(text) });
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
  expect(admin().trust({ cwd: root, scope: 'local', hash: hashOf(text) })?.ok).toBe(true);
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
  const answer = admin().trust({ cwd: root, scope: 'project', hash: old });
  expect(answer).toMatchObject({ ok: false, code: 'stale' });
  expect(trust.isTrusted(projectFile, old)).toBe(false);
  expect(trust.isTrusted(projectFile, hashOf(text))).toBe(false);
});

test('trust of a missing file is stale', () => {
  expect(admin().trust({ cwd: root, scope: 'local', hash: hashOf('x') })).toMatchObject({ ok: false, code: 'stale' });
});

test('trust of a bad file is bad-file and saves nothing', () => {
  write(projectFile, '{secret-text');
  const answer = admin().trust({ cwd: root, scope: 'project', hash: hashOf('{secret-text') });
  expect(answer).toMatchObject({ ok: false, code: 'bad-file' });
  expect(answer?.ok === false && answer.message).toContain(projectFile);
  expect(JSON.stringify(answer)).not.toContain('secret-text');
  expect(trust.isTrusted(projectFile, hashOf('{secret-text'))).toBe(false);
});

test('a record that cannot be saved is trust-not-saved', () => {
  const text = body(rule('a'));
  write(projectFile, text);
  const failing: TrustStore = { isTrusted: () => false, trust: () => false };
  const answer = admin({ trust: failing }).trust({ cwd: root, scope: 'project', hash: hashOf(text) });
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
  };
  const answer = admin({ trust: racing }).trust({ cwd: root, scope: 'project', hash: hashOf(text) });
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
  expect(admin().trust({ cwd: root, scope: 'project', hash: hashOf('') })).toMatchObject({ ok: false, code: 'stale' });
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
    expect(admin().trust({ cwd, scope: 'project', hash: hashOf('x') })).toBeNull();
  }
  expect(existsSync(gone)).toBe(false);
});

test('recent has at most 10 entries, newest first, without sessionId', () => {
  for (let i = 0; i < 12; i += 1) appendAutoLog(home, { at: i, sessionId: 's', root: '/other', ruleId: 'plan-gate', scope: 'user' });
  const { recent } = viewOf(root);
  expect(recent.map((item) => item.at)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  expect(recent[0]).toEqual({ at: 11, root: '/other', ruleId: 'plan-gate', scope: 'user' });
});
