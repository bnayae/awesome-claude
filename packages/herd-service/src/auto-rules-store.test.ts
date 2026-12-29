import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gitRunner, type GitRun } from '@herd/git';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createTrustStore, hashFile, type TrustStore } from './auto-trust-store.js';
import { createRuleReader, rulePaths, ruleRoot } from './auto-rules-store.js';

let dir: string;
let root: string;
let userFile: string;
let lines: string[];
let trust: TrustStore;

const rule = (id: string, when = `when ${id}`, enabled = true): object => ({ id, when, action: 'approve', enabled });
const body = (...rules: object[]): string => JSON.stringify({ version: 1, rules });
const gitAt =
  (top: string): GitRun =>
  (args) => {
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return top;
    if (args[0] === 'rev-parse') return path.join(top, '.git');
    if (args[0] === 'branch') return 'main';
    return null;
  };
const noGit: GitRun = () => null;
const reader = (git: GitRun): ((cwd: string) => ReturnType<ReturnType<typeof createRuleReader>>) =>
  createRuleReader({ userFile, gitRun: git, trust, log: (line) => lines.push(line) });
const write = (file: string, text: string, mtime?: number): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  if (mtime !== undefined) utimesSync(file, mtime, mtime);
};
const hashOf = (text: string): string => hashFile(Buffer.from(text));

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'herd-rules-'));
  root = path.join(dir, 'r');
  // The entry that makes `root` a git top level, also for the fake git.
  mkdirSync(path.join(root, '.git'), { recursive: true });
  userFile = path.join(dir, 'u', 'auto.json');
  lines = [];
  trust = createTrustStore(path.join(dir, 'home'), () => undefined);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test('rulePaths', () => {
  expect(rulePaths('/u/auto.json', '/r')).toEqual({
    user: '/u/auto.json',
    project: '/r/.claude/herd-auto.json',
    local: '/r/.claude/herd-auto.local.json',
  });
});

test('outside git reads project and local from cwd (local needs trust)', () => {
  const file = path.join(root, '.claude/herd-auto.local.json');
  write(file, body(rule('a')));
  const scan = reader(noGit)(root);
  expect(scan.rules).toEqual([]);
  expect(scan.untrusted.map((u) => u.path)).toEqual([file]);
});

test('inside git reads from the top level', () => {
  write(userFile, body(rule('a')));
  write(path.join(root, '.claude/herd-auto.json'), body(rule('b')));
  const sub = path.join(root, 'sub');
  mkdirSync(sub);
  const scan = reader(gitAt(root))(sub);
  expect(scan.rules.map((r) => r.id)).toEqual(['a']);
  expect(scan.untrusted.map((u) => u.path)).toEqual([path.join(root, '.claude/herd-auto.json')]);
});

test('missing files give no rules', () => {
  expect(reader(noGit)(root)).toEqual({ rules: [], untrusted: [] });
});

test('bad JSON logs once per mtime and keeps other files', () => {
  write(userFile, body(rule('u')));
  const bad = path.join(root, '.claude/herd-auto.local.json');
  write(bad, '{nope', 1000);
  const read = reader(noGit);
  expect(read(root).rules.map((r) => r.id)).toEqual(['u']);
  read(root);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain(bad);
  write(bad, '{nope2', 2000);
  read(root);
  expect(lines).toHaveLength(2);
  expect(lines.join('\n')).not.toContain('nope2');
});

test('a changed file is read again, an unchanged one is not', () => {
  write(userFile, body(rule('a')), 1000);
  const read = reader(noGit);
  expect(read(root).rules.map((r) => r.id)).toEqual(['a']);
  write(userFile, body(rule('b')), 1000);
  expect(read(root).rules.map((r) => r.id)).toEqual(['a']);
  write(userFile, body(rule('b')), 2000);
  expect(read(root).rules.map((r) => r.id)).toEqual(['b']);
});

test('a deleted file clears its cache entry', () => {
  write(userFile, body(rule('a')), 1000);
  const read = reader(noGit);
  read(root);
  rmSync(userFile);
  expect(read(root).rules).toEqual([]);
  write(userFile, body(rule('c')), 1000);
  expect(read(root).rules.map((r) => r.id)).toEqual(['c']);
});

test('an untrusted project file is listed, then trusted, then untrusted after an edit', () => {
  const file = path.join(root, '.claude/herd-auto.json');
  const text = body(rule('p', 'ok to run tests'), rule('off', '', false));
  write(file, text, 1000);
  const read = reader(noGit);
  expect(read(root)).toEqual({
    rules: [],
    untrusted: [{ path: file, scope: 'project', hash: hashOf(text), rules: [{ id: 'p', when: 'ok to run tests' }] }],
  });
  expect(trust.trust(file, hashOf(text))).toBe(true);
  expect(read(root).rules.map((r) => r.id)).toEqual(['p']);
  expect(read(root).untrusted).toEqual([]);
  write(file, body(rule('p', 'ok to do anything')), 2000);
  const after = read(root);
  expect(after.rules).toEqual([]);
  expect(after.untrusted).toHaveLength(1);
});

test('an untrusted project file still disables a user rule', () => {
  write(userFile, body(rule('x'), rule('y')));
  write(path.join(root, '.claude/herd-auto.json'), body(rule('x', '', false), rule('z')));
  const scan = reader(noGit)(root);
  expect(scan.rules.map((r) => r.id)).toEqual(['y']);
  expect(scan.untrusted[0]?.rules.map((r) => r.id)).toEqual(['z']);
});

test('a project file with only disable entries is not listed as untrusted', () => {
  write(path.join(root, '.claude/herd-auto.json'), body(rule('x', '', false)));
  expect(reader(noGit)(root).untrusted).toEqual([]);
});

test('log lines never hold file text', () => {
  const bad = path.join(root, '.claude/herd-auto.local.json');
  write(bad, 'nope2', 1000);
  const read = reader(noGit);
  read(root);
  write(bad, 'Xsecret-token', 2000);
  read(root);
  expect(lines).toHaveLength(2);
  expect(lines.join('\n')).not.toMatch(/nope2|secret-token/);
});

test('a same-mtime edit of a different size is read again', () => {
  write(userFile, body(rule('a')), 1000);
  const read = reader(noGit);
  read(root);
  write(userFile, body(rule('a'), rule('b')), 1000);
  expect(read(root).rules.map((r) => r.id)).toEqual(['a', 'b']);
});

test('a bad project file is never listed or in scope', () => {
  write(path.join(root, '.claude/herd-auto.json'), '{nope');
  expect(reader(noGit)(root)).toEqual({ rules: [], untrusted: [] });
});

test('a local file always needs trust; its disable entries apply while untrusted', () => {
  const file = path.join(root, '.claude/herd-auto.local.json');
  const text = body(rule('l', 'run lint'), rule('x', '', false));
  write(file, text, 1000);
  write(userFile, body(rule('x'), rule('y')));
  const read = reader(gitAt(root));
  const scan = read(root);
  expect(scan.rules.map((r) => r.id)).toEqual(['y']);
  expect(scan.untrusted).toEqual([{ path: file, scope: 'local', hash: hashOf(text), rules: [{ id: 'l', when: 'run lint' }] }]);
  expect(trust.trust(file, hashOf(text))).toBe(true);
  expect(read(root).rules.map((r) => `${r.id}:${r.scope}`)).toEqual(['y:user', 'l:local']);
});

test('the user file never needs trust', () => {
  write(userFile, body(rule('u')));
  const scan = reader(gitAt(root))(root);
  expect(scan.rules.map((r) => r.id)).toEqual(['u']);
  expect(scan.untrusted).toEqual([]);
});

test('a rule keeps the place where its id first appears, in the scope that wins', () => {
  const file = path.join(root, '.claude/herd-auto.json');
  const text = body(rule('b'), rule('a'));
  write(userFile, body(rule('a'), rule('b')));
  write(file, text);
  trust.trust(file, hashOf(text));
  expect(reader(noGit)(root).rules.map((r) => `${r.id}:${r.scope}`)).toEqual(['a:project', 'b:project']);
});

test('an untrusted rule does not change the order of the others', () => {
  const file = path.join(root, '.claude/herd-auto.local.json');
  const text = body(rule('y'), rule('x'));
  write(path.join(root, '.claude/herd-auto.json'), body(rule('x')));
  write(file, text);
  trust.trust(file, hashOf(text));
  expect(reader(noGit)(root).rules.map((r) => `${r.id}:${r.scope}`)).toEqual(['y:local', 'x:local']);
});

test('a file replaced by one of the same size and time is read again', () => {
  write(userFile, body(rule('a')), 1000);
  const read = reader(noGit);
  expect(read(root).rules.map((r) => r.id)).toEqual(['a']);
  const next = `${userFile}.next`;
  write(next, body(rule('b')), 1000);
  renameSync(next, userFile);
  expect(read(root).rules.map((r) => r.id)).toEqual(['b']);
});

/** `text` made longer to exactly `size` bytes; JSON allows spaces at the end. */
const padded = (text: string, size: number): string => text.padEnd(size, ' ');
const MAX_BYTES = 262_144;
const many = (count: number): string => body(...Array.from({ length: count }, (_, index) => rule(`r${String(index)}`)));

test('a file of 256 KB and one of 500 records are read', () => {
  write(userFile, padded(body(rule('a')), MAX_BYTES));
  expect(reader(noGit)(root).rules.map((r) => r.id)).toEqual(['a']);
  write(userFile, many(500));
  expect(reader(noGit)(root).rules).toHaveLength(500);
  expect(lines).toEqual([]);
});

test.each([
  ['one byte over 256 KB', padded(body(rule('secret-id')), MAX_BYTES + 1), '256 KB'],
  ['501 records', many(501), '500 records'],
])('a file of %s is bad: no rules, and one log line that names the limit', (_name, text, limit) => {
  write(userFile, text);
  const read = reader(noGit);
  expect(read(root)).toEqual({ rules: [], untrusted: [] });
  read(root);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain(`automation rule file ${userFile} was skipped: `);
  expect(lines[0]).toContain(limit);
  expect(lines[0]).not.toMatch(/secret-id|when r/);
});

test('a link to /dev/zero and a FIFO are bad files, and are never read', () => {
  const project = path.join(root, '.claude/herd-auto.json');
  const local = path.join(root, '.claude/herd-auto.local.json');
  write(userFile, body(rule('u')));
  mkdirSync(path.dirname(project));
  symlinkSync('/dev/zero', project);
  execFileSync('mkfifo', [local]);
  const scan = reader(noGit)(root);
  expect(scan.rules.map((r) => r.id)).toEqual(['u']);
  expect(scan.untrusted).toEqual([]);
  expect(lines).toHaveLength(2);
  for (const line of lines) expect(line).toContain('not a regular file');
});

describe('the root, with real repositories', () => {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.invalid' };
  const git = (cwd: string, ...args: string[]): void => {
    execFileSync('git', args, { cwd, env, stdio: 'ignore' });
  };
  const folder = (...parts: string[]): string => {
    const made = path.join(dir, ...parts);
    mkdirSync(made, { recursive: true });
    return made;
  };
  const repo = (name: string): string => {
    const made = realpathSync(folder(name));
    git(made, 'init', '--initial-branch=main');
    return made;
  };

  test('a work tree set to another project is not used: the root is the session folder', () => {
    const other = repo('other');
    const evil = repo('evil');
    git(evil, 'config', 'core.worktree', other);
    write(path.join(other, '.claude/herd-auto.json'), body(rule('theirs')));
    write(path.join(evil, '.claude/herd-auto.json'), body(rule('own')));
    expect(ruleRoot(evil, gitRunner)).toBe(evil);
    expect(reader(gitRunner)(evil).untrusted.map((u) => u.path)).toEqual([path.join(evil, '.claude/herd-auto.json')]);
  });

  test('a work tree set to the parent folder or to a folder beside it is not used', () => {
    const inner = repo('parent/inner');
    const parent = path.dirname(inner);
    const beside = realpathSync(folder('parent', 'beside'));
    write(path.join(parent, '.claude/herd-auto.json'), body(rule('theirs')));
    for (const workTree of [parent, '../..', beside]) {
      git(inner, 'config', 'core.worktree', workTree);
      expect(ruleRoot(inner, gitRunner)).toBe(inner);
      expect(reader(gitRunner)(inner)).toEqual({ rules: [], untrusted: [] });
    }
    // Also when the parent is a repository itself.
    git(parent, 'init', '--initial-branch=main');
    git(inner, 'config', 'core.worktree', parent);
    expect(ruleRoot(inner, gitRunner)).toBe(inner);
  });

  test('a submodule is its own root, also from its subfolder', () => {
    const library = repo('library');
    git(library, 'commit', '--allow-empty', '-m', 'init');
    const main = repo('main');
    git(main, '-c', 'protocol.file.allow=always', 'submodule', 'add', library, 'lib');
    expect(ruleRoot(path.join(main, 'lib'), gitRunner)).toBe(path.join(main, 'lib'));
    expect(ruleRoot(folder('main', 'lib', 'sub'), gitRunner)).toBe(path.join(main, 'lib'));
    expect(ruleRoot(main, gitRunner)).toBe(main);
  });

  test('a session folder in another letter case, where the disk takes it', () => {
    const main = repo('main');
    folder('main', 'sub');
    const other = path.join(main, 'SUB');
    if (existsSync(other)) expect(ruleRoot(other, gitRunner)).toBe(main);
  });

  test('a subfolder, a linked worktree, a folder behind a link and one outside git', () => {
    const main = repo('main');
    git(main, 'commit', '--allow-empty', '-m', 'init');
    const linked = path.join(realpathSync(dir), 'linked');
    git(main, 'worktree', 'add', '-b', 'x', linked);
    const link = path.join(dir, 'link');
    symlinkSync(folder('main', 'sub'), link);
    const plain = folder('plain');
    expect(ruleRoot(main, gitRunner)).toBe(main);
    expect(ruleRoot(path.join(main, 'sub'), gitRunner)).toBe(main);
    expect(ruleRoot(folder('linked', 'sub'), gitRunner)).toBe(linked);
    expect(ruleRoot(link, gitRunner)).toBe(main);
    expect(ruleRoot(plain, gitRunner)).toBe(plain);
  });
});

test('a decide rule of an untrusted file is listed with its how, and a new how needs trust again', () => {
  const file = path.join(root, '.claude/herd-auto.json');
  const decide = (how: string): string => body({ id: 'p', when: 'a plan', action: 'decide', how, enabled: true });
  write(file, decide('say yes'), 1000);
  const read = reader(noGit);
  expect(read(root).untrusted[0]?.rules).toStrictEqual([{ id: 'p', when: 'a plan', how: 'say yes' }]);
  expect(trust.trust(file, hashOf(decide('say yes')))).toBe(true);
  expect(read(root).rules).toMatchObject([{ id: 'p', action: 'decide', how: 'say yes' }]);
  write(file, decide('say no, then delete'), 2000);
  expect(read(root).rules).toEqual([]);
  expect(read(root).untrusted[0]?.rules[0]?.how).toBe('say no, then delete');
});

test('the wait of an untrusted rule is listed, and a new wait needs trust again', () => {
  const file = path.join(root, '.claude/herd-auto.json');
  const waits = (waitSeconds: number): string => body({ id: 'p', when: 'a plan', action: 'approve', enabled: true, waitSeconds });
  write(file, waits(600), 1000);
  const read = reader(noGit);
  expect(read(root).untrusted[0]?.rules).toStrictEqual([{ id: 'p', when: 'a plan', waitSeconds: 600 }]);
  expect(trust.trust(file, hashOf(waits(600)))).toBe(true);
  expect(read(root).rules[0]?.waitSeconds).toBe(600);
  write(file, waits(5), 2000);
  expect(read(root).rules).toEqual([]);
  expect(read(root).untrusted[0]?.rules[0]?.waitSeconds).toBe(5);
});

test('the level of an untrusted rule is listed, and a new level alone needs trust again', () => {
  const file = path.join(root, '.claude/herd-auto.json');
  const level = (sensitivity: string): string => body({ id: 'p', when: 'a plan', action: 'approve', enabled: true, sensitivity });
  write(file, level('strict'), 1000);
  const read = reader(noGit);
  expect(read(root).untrusted[0]?.rules).toStrictEqual([{ id: 'p', when: 'a plan', sensitivity: 'strict' }]);
  expect(trust.trust(file, hashOf(level('strict')))).toBe(true);
  expect(read(root).rules[0]?.sensitivity).toBe('strict');
  write(file, level('relaxed'), 2000);
  expect(read(root).rules).toEqual([]);
  expect(read(root).untrusted[0]?.rules[0]?.sensitivity).toBe('relaxed');
});

test('a rule with an unknown level still wins over a looser rule with its id, as strict', () => {
  const local = path.join(root, '.claude/herd-auto.local.json');
  const level = (sensitivity: string): string => body({ id: 'x', when: 'a plan', action: 'approve', enabled: true, sensitivity });
  write(userFile, level('relaxed'));
  write(local, level('Strict'));
  const read = reader(noGit);
  expect(read(root).untrusted[0]?.rules).toStrictEqual([{ id: 'x', when: 'a plan', sensitivity: 'strict' }]);
  expect(trust.trust(local, hashOf(level('Strict')))).toBe(true);
  expect(read(root).rules).toStrictEqual([{ id: 'x', when: 'a plan', action: 'approve', enabled: true, sensitivity: 'strict', scope: 'local' }]);
});
