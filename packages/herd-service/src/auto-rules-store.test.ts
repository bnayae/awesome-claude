import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { GitRun } from '@herd/git';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createTrustStore, hashFile, type TrustStore } from './auto-trust-store.js';
import { createRuleReader, rulePaths } from './auto-rules-store.js';

let dir: string;
let root: string;
let userFile: string;
let lines: string[];
let trust: TrustStore;
let tracked: string[];

const rule = (id: string, when = `when ${id}`, enabled = true): object => ({ id, when, action: 'approve', enabled });
const body = (...rules: object[]): string => JSON.stringify({ version: 1, rules });
const gitAt =
  (top: string): GitRun =>
  (args, cwd) => {
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return top;
    if (args[0] === 'rev-parse') return path.join(top, '.git');
    if (args[0] === 'branch') return 'main';
    if (args[0] === 'ls-files') return cwd !== top ? null : tracked.includes(args[2] ?? '') ? (args[2] ?? '') : '';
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
  mkdirSync(root);
  userFile = path.join(dir, 'u', 'auto.json');
  lines = [];
  tracked = [];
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

test('outside git reads project and local from cwd (local needs trust: git cannot say untracked)', () => {
  const file = path.join(root, '.claude/herd-auto.local.json');
  write(file, body(rule('a')));
  const scan = reader(noGit)(root);
  expect(scan.rules).toEqual([]);
  expect(scan.untrusted.map((u) => u.path)).toEqual([file]);
});

test('inside git reads from the top level', () => {
  write(path.join(root, '.claude/herd-auto.local.json'), body(rule('a')));
  const sub = path.join(root, 'sub');
  mkdirSync(sub);
  expect(reader(gitAt(root))(sub).rules.map((r) => r.scope)).toEqual(['local']);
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

test('local file needs trust only when git tracks it', () => {
  const file = path.join(root, '.claude/herd-auto.local.json');
  write(file, body(rule('l')));
  const git = gitAt(root);
  expect(reader(git)(root).rules.map((r) => r.id)).toEqual(['l']);
  tracked = [file];
  const scan = reader(git)(root);
  expect(scan.rules).toEqual([]);
  expect(scan.untrusted.map((u) => u.scope)).toEqual(['local']);
});

test('a failing ls-files means the local file needs trust', () => {
  write(path.join(root, '.claude/herd-auto.local.json'), body(rule('l')));
  const failing: GitRun = (args, cwd) => (args[0] === 'ls-files' ? null : gitAt(root)(args, cwd));
  const scan = reader(failing)(root);
  expect(scan.rules).toEqual([]);
  expect(scan.untrusted).toHaveLength(1);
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

test('the user file never needs trust', () => {
  write(userFile, body(rule('u')));
  const scan = reader(gitAt(root))(root);
  expect(scan.rules.map((r) => r.id)).toEqual(['u']);
  expect(scan.untrusted).toEqual([]);
});
