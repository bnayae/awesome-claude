import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gitRunner } from '@herd/git';
import { applyAutoAnswer, applyAutoStop, applyHookEvent, EMPTY_HERD, isRecord, type AutoChangeRequest, type AutoContinue, type AutoScope, type AutoSensitivity, type AutoStop, type HerdState, type ScopedRule } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createLevels, type Levels } from './auto-levels.js';
import { createRuleAdmin, type RuleAdmin } from './auto-rules-admin.js';
import { createRuleReader, ruleRoot } from './auto-rules-store.js';
import { createTrustStore, hashFile, type TrustStore } from './auto-trust-store.js';

const NOW = Date.UTC(2026, 11, 29);
const noGit = (): null => null;

let dir: string;
let trust: TrustStore;
let logs: string[];
let requests: AutoChangeRequest[];
let state: HerdState;
let levels: Levels;
let admin: RuleAdmin;

/** The file of a scope, in the project of that name. */
const fileOf = (scope: AutoScope, project = 'a'): string => (scope === 'user' ? path.join(dir, 'user', 'auto.json') : path.join(dir, project, '.claude', scope === 'project' ? 'herd-auto.json' : 'herd-auto.local.json'));
const rule = (over: object = {}): object => ({ id: 'gate', when: 'SECRET when', action: 'decide', how: 'SECRET how', enabled: true, ...over });
const textOf = (...rules: object[]): string => JSON.stringify({ version: 1, more: { kept: 1 }, rules });
function write(file: string, text: string, trusted = true): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  if (trusted) expect(trust.trust(file, hashFile(Buffer.from(text)))).toBe(true);
}
const rulesIn = (file: string): readonly unknown[] => {
  const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
  return isRecord(json) && Array.isArray(json['rules']) ? json['rules'] : [];
};
/** The level that the judge reads for the rule. */
const levelNow = (project = 'a', id = 'gate'): AutoSensitivity | undefined =>
  createRuleReader({ userFile: fileOf('user'), gitRun: noGit, trust, log: () => undefined })(path.join(dir, project)).rules.find((found) => found.id === id)?.sensitivity;

const scoped = (scope: AutoScope, over: Partial<ScopedRule> = {}): ScopedRule => ({ id: 'gate', when: 'SECRET when', action: 'decide', how: 'SECRET how', enabled: true, scope, ...over });
const stopOf = (id: string, scope: AutoScope): AutoStop => ({ id, at: 1, kind: 'dialog', question: 'May I overwrite it?', stop: { by: 'word', word: 'overwrite', ruleId: 'gate' }, scope, sensitivity: 'balanced' });
/** A rule of the scope left a question of the session to the owner. */
function stopped(sessionId: string, id: string, { scope = 'project', project = 'a', over = {} }: { scope?: AutoScope; project?: string; over?: Partial<ScopedRule> } = {}): void {
  state = applyAutoStop(state, sessionId, stopOf(id, scope));
  levels.remember(sessionId, id, path.join(dir, project), scoped(scope, over));
}
const itemOf = (sessionId: string, id: string): AutoStop | undefined => state.agents[sessionId]?.autoStops?.find((stop) => stop.id === id);
const createWith = (over: Partial<Parameters<typeof createLevels>[0]> = {}): Levels =>
  createLevels({ admin, home: path.join(dir, 'home'), rootOf: (cwd) => ruleRoot(cwd, noGit), state: () => state, update: (next) => { state = next; }, log: (line) => { logs.push(line); }, ...over });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'herd-levels-'));
  for (const folder of ['a', 'b', 'home']) mkdirSync(path.join(dir, folder));
  logs = [];
  requests = [];
  trust = createTrustStore(path.join(dir, 'home'), (line) => { logs.push(line); });
  const real = createRuleAdmin({ userFile: fileOf('user'), home: path.join(dir, 'home'), engineOn: true, gitRun: noGit, trust, now: () => NOW, log: (line) => { logs.push(line); } });
  admin = { ...real, change: (request) => { requests.push(request); return real.change(request); } };
  state = ['s1', 's2', 's3'].reduce<HerdState>((from, sessionId) => applyHookEvent(from, { event: 'UserPromptSubmit', sessionId, cwd: path.join(dir, 'a'), prompt: 'go' }, 1, (cwd) => ({ repo: { name: 'r', root: cwd }, place: { kind: 'branch', name: 'main', path: cwd } })), EMPTY_HERD);
  levels = createWith();
});
afterEach(() => {
  // Whatever a test did: no word, reason or text of a rule in the log.
  expect(logs.join('\n')).not.toMatch(/overwrite|SECRET/);
  rmSync(dir, { recursive: true, force: true });
});

describe('a change that is written', () => {
  test.each<AutoScope>(['user', 'project', 'local'])('in the %s file: only the level and the time of that rule, with the hash of now, and still trusted', (scope) => {
    const file = fileOf(scope);
    const rules = [rule({ other: [1], waitSeconds: 30, note: 'n' }), rule({ id: 'second' })];
    write(file, textOf(...rules));
    stopped('s1', 'x', { scope });
    const hash = hashFile(readFileSync(file));
    levels.set('s1', 'x', 'relaxed');
    expect(rulesIn(file)).toEqual([{ ...rules[0], sensitivity: 'relaxed', updatedAt: new Date(NOW).toISOString() }, rules[1]]);
    expect(readFileSync(file, 'utf8')).toContain('"kept": 1');
    const root = path.join(dir, 'a');
    expect(requests).toEqual([{ cwd: root, root, expected: { [scope]: hash }, changes: [{ kind: 'edit', scope, id: 'gate', set: { sensitivity: 'relaxed' } }] }]);
    expect(levelNow()).toBe('relaxed');
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', scope), sensitivity: 'relaxed' });
  });

  test('every item of that rule shows it, in all sessions of the root, and no other item', () => {
    for (const project of ['a', 'b']) write(fileOf('project', project), textOf(rule(), rule({ id: 'second' })));
    stopped('s1', 'x');
    stopped('s1', 'x2');
    stopped('s2', 'y');
    stopped('s2', 'local', { scope: 'local' });
    stopped('s3', 'elsewhere', { project: 'b' });
    stopped('s3', 'second', { over: { id: 'second' } });
    stopped('s3', 'older', { over: { when: 'other words' } });
    const answer: AutoContinue = { id: 'answer', at: 2, kind: 'dialog', ruleId: 'gate', scope: 'project', question: 'Which?', answer: 'Blue', why: '', sensitivity: 'balanced' };
    state = applyAutoAnswer(state, 's2', answer);
    levels.remember('s2', 'answer', path.join(dir, 'a'), scoped('project'));
    levels.set('s1', 'x', 'strict');
    const shown = ['s1', 's2', 's3'].flatMap((id) => [...(state.agents[id]?.autoStops ?? []), ...(state.agents[id]?.autoContinues ?? []).filter((item) => item.id !== undefined)]).map((item) => [item.id, item.sensitivity]);
    expect(Object.fromEntries(shown)).toEqual({ x: 'strict', x2: 'strict', y: 'strict', answer: 'strict', local: 'balanced', elsewhere: 'balanced', second: 'balanced', older: 'balanced' });
    expect(levelNow('b')).toBeUndefined();
  });

  test('a rule of the user file is one rule in every project', () => {
    write(fileOf('user'), textOf(rule()));
    stopped('s1', 'x', { scope: 'user' });
    stopped('s2', 'y', { scope: 'user', project: 'b' });
    levels.set('s1', 'x', 'relaxed');
    expect(itemOf('s2', 'y')?.sensitivity).toBe('relaxed');
  });

  test('a rule of the user file whose project folder is gone, as after a removed worktree', () => {
    write(fileOf('user'), textOf(rule()));
    stopped('s1', 'x', { scope: 'user' });
    stopped('s2', 'y', { scope: 'user', project: 'b' });
    rmSync(path.join(dir, 'a'), { recursive: true });
    levels.set('s1', 'x', 'relaxed');
    expect(rulesIn(fileOf('user'))).toEqual([expect.objectContaining({ sensitivity: 'relaxed' })]);
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', 'user'), sensitivity: 'relaxed' });
    expect(itemOf('s2', 'y')?.sensitivity).toBe('relaxed');
    write(fileOf('user'), textOf(rule({ when: 'SECRET other' })));
    levels.set('s1', 'x', 'strict');
    expect(itemOf('s1', 'x')?.levelRefused).toBe('gone');
  });

  test.each<[string, object, AutoSensitivity]>([
    ['relaxed', { sensitivity: 'relaxed' }, 'relaxed'],
    ['strict, as the file names no level', {}, 'strict'],
  ])('the level that the rule already has (%s): nothing is written, the items show it, and an old refusal goes', (_name, over, level) => {
    const text = textOf(rule(over));
    write(fileOf('project'), `${text}\n`, false);
    stopped('s1', 'x');
    stopped('s2', 'y');
    levels.set('s1', 'x', level);
    expect(itemOf('s1', 'x')?.levelRefused).toBe('untrusted');
    write(fileOf('project'), text);
    levels.set('s1', 'x', level);
    expect(requests).toEqual([]);
    expect(readFileSync(fileOf('project'), 'utf8')).toBe(text);
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', 'project'), sensitivity: level });
    expect(itemOf('s2', 'y')?.sensitivity).toBe(level);
  });

  test('two quick changes, from two sessions: the last one counts everywhere', () => {
    write(fileOf('project'), textOf(rule()));
    stopped('s1', 'x');
    stopped('s2', 'y');
    levels.set('s1', 'x', 'relaxed');
    levels.set('s2', 'y', 'strict');
    expect(levelNow()).toBe('strict');
    expect([itemOf('s1', 'x')?.sensitivity, itemOf('s2', 'y')?.sensitivity]).toEqual(['strict', 'strict']);
  });

  test('the project is the one of the decision, wherever the session is now', () => {
    for (const project of ['a', 'b']) write(fileOf('project', project), textOf(rule()));
    stopped('s1', 'x', { project: 'b' });
    levels.set('s1', 'x', 'relaxed');
    expect([levelNow('a'), levelNow('b')]).toEqual([undefined, 'relaxed']);
  });

  test('with git: a session in a folder of the repository changes the file at its top', () => {
    execFileSync('git', ['init', '-q', path.join(dir, 'a')]);
    mkdirSync(path.join(dir, 'a', 'src'));
    const rootOf = (cwd: string): string => ruleRoot(cwd, gitRunner);
    // The path as git names it: the trust is kept by it.
    const file = path.join(rootOf(path.join(dir, 'a', 'src')), '.claude', 'herd-auto.json');
    write(file, textOf(rule()));
    admin = createRuleAdmin({ userFile: fileOf('user'), home: path.join(dir, 'home'), engineOn: true, gitRun: gitRunner, trust, now: () => NOW, log: (line) => { logs.push(line); } });
    levels = createWith({ rootOf });
    state = applyAutoStop(state, 's1', stopOf('x', 'project'));
    levels.remember('s1', 'x', path.join(dir, 'a', 'src'), scoped('project'));
    levels.set('s1', 'x', 'relaxed');
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', 'project'), sensitivity: 'relaxed' });
    expect(rulesIn(file)).toEqual([expect.objectContaining({ sensitivity: 'relaxed' })]);
    expect(trust.isTrusted(file, hashFile(readFileSync(file)))).toBe(true);
  });

  test('a folder below the root that is gone since does not matter', () => {
    write(fileOf('project'), textOf(rule()));
    state = applyAutoStop(state, 's1', stopOf('x', 'project'));
    levels = createWith({ rootOf: () => path.join(dir, 'a') });
    levels.remember('s1', 'x', path.join(dir, 'a', 'gone'), scoped('project'));
    levels.set('s1', 'x', 'relaxed');
    expect(levelNow()).toBe('relaxed');
  });
});

describe('a change that is refused', () => {
  /** Nothing was asked of the writer, and the item keeps its level. */
  function refused(why: AutoStop['levelRefused']): void {
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', 'project'), levelRefused: why });
    expect(requests).toEqual([]);
  }

  test('a file that is not trusted', () => {
    write(fileOf('project'), textOf(rule()));
    stopped('s1', 'x');
    const text = `${textOf(rule())}\n`;
    write(fileOf('project'), text, false);
    levels.set('s1', 'x', 'relaxed');
    refused('untrusted');
    expect(readFileSync(fileOf('project'), 'utf8')).toBe(text);
  });

  test.each<[string, string | null]>([
    ['deleted', textOf(rule({ id: 'second' }))],
    ['renamed', textOf(rule({ id: 'gate-2' }))],
    ['given another when', textOf(rule({ when: 'SECRET other' }))],
    ['given another how', textOf(rule({ how: 'SECRET other' }))],
    ['given another action', textOf({ id: 'gate', when: 'SECRET when', action: 'approve', enabled: true })],
    ['in a file that is gone', null],
  ])('a rule that was %s is gone, trusted or not', (_name, text) => {
    for (const trusted of [true, false]) {
      requests = [];
      write(fileOf('project'), textOf(rule()));
      // The same id in another file must not take its place.
      write(fileOf('local'), textOf(rule()));
      stopped('s1', 'x');
      if (text === null) rmSync(fileOf('project'));
      else write(fileOf('project'), text, trusted);
      levels.set('s1', 'x', 'relaxed');
      expect(itemOf('s1', 'x')?.levelRefused).toBe('gone');
      expect(requests).toEqual([]);
      if (text !== null) expect(readFileSync(fileOf('project'), 'utf8')).toBe(text);
      expect(readFileSync(fileOf('local'), 'utf8')).toBe(textOf(rule()));
      state = { ...state, agents: Object.fromEntries(Object.entries(state.agents).map(([id, { autoStops: _stops, ...agent }]) => [id, agent])) };
    }
  });

  test('a project folder that is gone, or that now belongs to another root', () => {
    write(fileOf('project'), textOf(rule()));
    stopped('s1', 'x');
    renameSync(path.join(dir, 'a'), path.join(dir, 'c'));
    levels.set('s1', 'x', 'relaxed');
    refused('gone');
    renameSync(path.join(dir, 'c'), path.join(dir, 'a'));
    const real = admin;
    admin = { ...real, list: (cwd) => { const view = real.list(cwd); return view === null ? null : { ...view, root: dir }; } };
    levels = createWith();
    levels.remember('s1', 'x', path.join(dir, 'a'), scoped('project'));
    levels.set('s1', 'x', 'relaxed');
    refused('gone');
  });

  test('an item with no record, as after a restart of the service, is gone', () => {
    write(fileOf('project'), textOf(rule()));
    state = applyAutoStop(state, 's1', stopOf('x', 'project'));
    levels.set('s1', 'x', 'relaxed');
    refused('gone');
  });

  test('an unknown item, an item of another session and a stop by the agent change nothing', () => {
    write(fileOf('project'), textOf(rule()));
    stopped('s1', 'x');
    state = applyAutoStop(state, 's1', { id: 'g', at: 1, kind: 'chat', question: 'Delete it?', stop: { by: 'agent', why: 'SECRET why' } });
    const was = state;
    for (const [sessionId, id] of [['s1', 'y'], ['s2', 'x'], ['s9', 'x'], ['s1', 'g'], ['__proto__', 'x']] as const) levels.set(sessionId, id, 'relaxed');
    expect(state).toBe(was);
    expect(requests).toEqual([]);
  });

  test('a file that Herd cannot read', () => {
    write(fileOf('project'), textOf(rule()));
    stopped('s1', 'x');
    write(fileOf('project'), '{ SECRET');
    levels.set('s1', 'x', 'relaxed');
    refused('failed');
  });

  test('a link in the place of the file: the writer refuses it', () => {
    const other = path.join(dir, 'other.json');
    write(other, textOf(rule()), false);
    mkdirSync(path.dirname(fileOf('project')), { recursive: true });
    symlinkSync(other, fileOf('project'));
    trust.trust(fileOf('project'), hashFile(readFileSync(other)));
    stopped('s1', 'x');
    levels.set('s1', 'x', 'relaxed');
    expect(itemOf('s1', 'x')?.levelRefused).toBe('failed');
    expect(readFileSync(other, 'utf8')).toBe(textOf(rule()));
  });

  test.each(['list', 'change'] as const)('a %s that throws is logged by its code only', (method) => {
    write(fileOf('project'), textOf(rule()));
    const fail = (): never => { throw Object.assign(new Error('SECRET overwrite'), { code: 'EACCES' }); };
    admin = { ...admin, [method]: fail };
    levels = createWith();
    stopped('s1', 'x');
    levels.set('s1', 'x', 'relaxed');
    expect(itemOf('s1', 'x')?.levelRefused).toBe('failed');
    expect(logs.join('\n')).toContain('EACCES');
  });

  test('a service that cannot write rule files, and a root that cannot be read', () => {
    levels = createWith({ admin: undefined });
    stopped('s1', 'x');
    levels.set('s1', 'x', 'relaxed');
    refused('failed');
    levels = createWith({ rootOf: () => { throw new Error('SECRET'); } });
    stopped('s2', 'y');
    levels.set('s2', 'y', 'relaxed');
    expect(itemOf('s2', 'y')?.levelRefused).toBe('gone');
  });

  test('a later change that is written ends the refusal', () => {
    write(fileOf('project'), textOf(rule()));
    stopped('s1', 'x');
    write(fileOf('project'), `${textOf(rule())}\n`, false);
    levels.set('s1', 'x', 'relaxed');
    refused('untrusted');
    trust.trust(fileOf('project'), hashFile(readFileSync(fileOf('project'))));
    levels.set('s1', 'x', 'relaxed');
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', 'project'), sensitivity: 'relaxed' });
    expect(existsSync(fileOf('local'))).toBe(false);
  });
});

/** The owner changed the rule files of the project in Herd. */
function refresh(project = 'a'): void {
  const view = admin.list(path.join(dir, project));
  if (view === null) throw new Error('no view');
  levels.refresh(view);
}

describe('a rule that is not in use', () => {
  /** The scope of the item, and the files that take its rule out of use. */
  const cases: readonly [string, AutoScope, () => void][] = [
    ['another rule with its id is in use', 'user', () => { write(fileOf('project'), textOf(rule({ when: 'SECRET other', sensitivity: 'relaxed' }))); }],
    ['a narrower file turns its id off', 'project', () => { write(fileOf('local'), textOf({ id: 'gate', enabled: false })); }],
    ['a narrower file turns its id off, with no trust', 'project', () => { write(fileOf('local'), textOf({ id: 'gate', enabled: false }), false); }],
    ['it is off itself', 'project', () => { write(fileOf('project'), textOf(rule({ enabled: false }))); }],
  ];

  test.each(cases)('%s: a pick writes nothing, and the item says so', (_name, scope, takeOut) => {
    write(fileOf(scope), textOf(rule()));
    stopped('s1', 'x', { scope });
    takeOut();
    const text = readFileSync(fileOf(scope), 'utf8');
    // Strict is the level that the file has already.
    for (const level of ['relaxed', 'strict'] as const) {
      levels.set('s1', 'x', level);
      expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', scope), levelRefused: 'inactive' });
    }
    expect(requests).toEqual([]);
    expect(readFileSync(fileOf(scope), 'utf8')).toBe(text);
  });

  test.each(cases)('%s: after that change the item takes no level and says so, until the rule is in use again', (_name, scope, takeOut) => {
    write(fileOf(scope), textOf(rule({ sensitivity: 'relaxed' })));
    stopped('s1', 'x', { scope });
    const text = readFileSync(fileOf(scope), 'utf8');
    takeOut();
    refresh();
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', scope), levelRefused: 'inactive' });
    for (const other of ['project', 'local'] as const) rmSync(fileOf(other), { force: true });
    write(fileOf(scope), text);
    refresh();
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', scope), sensitivity: 'relaxed' });
  });

  test('an item takes the place of its rule in its own project only', () => {
    write(fileOf('user'), textOf(rule()));
    write(fileOf('project'), textOf(rule({ when: 'SECRET other', sensitivity: 'relaxed' })));
    stopped('s1', 'x', { scope: 'user' });
    stopped('s2', 'y', { scope: 'user', project: 'b' });
    levels.set('s2', 'y', 'relaxed');
    const shown = [{ ...stopOf('x', 'user'), levelRefused: 'inactive' }, { ...stopOf('y', 'user'), sensitivity: 'relaxed' }];
    expect([itemOf('s1', 'x'), itemOf('s2', 'y')]).toEqual(shown);
    for (const project of ['a', 'b']) {
      refresh(project);
      expect([itemOf('s1', 'x'), itemOf('s2', 'y')]).toEqual(shown);
    }
  });

  test('many items of a rule of the user file: the files of each project are read once', () => {
    write(fileOf('user'), textOf(rule()));
    stopped('s1', 'x', { scope: 'user' });
    const items = Array.from({ length: 20 }, (_, at) => `y${String(at)}`);
    const real = admin;
    const listed: string[] = [];
    admin = { ...real, list: (cwd) => { listed.push(path.basename(cwd)); return real.list(cwd); } };
    levels = createWith();
    levels.remember('s1', 'x', path.join(dir, 'a'), scoped('user'));
    for (const id of items) stopped('s2', id, { scope: 'user', project: 'b' });
    levels.set('s1', 'x', 'relaxed');
    expect(listed).toEqual(['a', 'b']);
    expect(items.map((id) => itemOf('s2', id)?.sensitivity)).toEqual(items.map(() => 'relaxed'));
    listed.length = 0;
    refresh();
    // The first one is the view that `refresh` gets.
    expect(listed).toEqual(['a', 'b']);
  });

  test.each<[string, string | null, AutoStop['levelRefused']]>([
    ['deleted', textOf(), undefined],
    ['given another text', textOf(rule({ when: 'SECRET other' })), undefined],
    ['in a file that is gone', null, undefined],
    ['in a file that cannot be read', '{ SECRET', 'inactive'],
  ])('an item of a rule that was off and is now %s', (_name, text, why) => {
    write(fileOf('project'), textOf(rule({ enabled: false })));
    stopped('s1', 'x');
    refresh();
    expect(itemOf('s1', 'x')?.levelRefused).toBe('inactive');
    if (text === null) rmSync(fileOf('project'));
    else write(fileOf('project'), text);
    refresh();
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', 'project'), ...(why === undefined ? {} : { levelRefused: why }) });
  });

  test('any other refusal stays when the rule is gone', () => {
    write(fileOf('project'), textOf());
    stopped('s1', 'x');
    levels.set('s1', 'x', 'relaxed');
    refresh();
    expect(itemOf('s1', 'x')?.levelRefused).toBe('gone');
  });

  test('a file with no trust keeps its own refusal', () => {
    write(fileOf('project'), textOf(rule()));
    stopped('s1', 'x');
    write(fileOf('project'), textOf(rule({ enabled: false })), false);
    write(fileOf('local'), textOf(rule()));
    levels.set('s1', 'x', 'relaxed');
    expect(itemOf('s1', 'x')?.levelRefused).toBe('untrusted');
  });

  test('an item that comes after the change says so when it is checked; one with its rule in use shows the level', () => {
    write(fileOf('project'), textOf(rule({ sensitivity: 'relaxed' })));
    stopped('s1', 'x');
    levels.check('s1', 'x');
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', 'project'), sensitivity: 'relaxed' });
    write(fileOf('local'), textOf({ id: 'gate', enabled: false }));
    stopped('s2', 'y');
    levels.check('s2', 'y');
    levels.check('s2', 'unknown');
    expect(itemOf('s2', 'y')).toEqual({ ...stopOf('y', 'project'), levelRefused: 'inactive' });
  });

  test('a project that cannot be read keeps its items as they are, and the log names no text', () => {
    write(fileOf('user'), textOf(rule({ sensitivity: 'relaxed' })));
    stopped('s1', 'x', { scope: 'user' });
    stopped('s2', 'y', { scope: 'user', project: 'b' });
    const real = admin;
    const isB = (cwd: string): boolean => cwd === path.join(dir, 'b');
    admin = { ...real, list: (cwd) => { if (isB(cwd)) throw Object.assign(new Error('SECRET'), { code: 'EACCES' }); return real.list(cwd); } };
    levels = createWith();
    levels.remember('s1', 'x', path.join(dir, 'a'), scoped('user'));
    levels.remember('s2', 'y', path.join(dir, 'b'), scoped('user'));
    refresh();
    expect([itemOf('s1', 'x')?.sensitivity, itemOf('s2', 'y')]).toEqual(['relaxed', stopOf('y', 'user')]);
    expect(logs.join('\n')).toContain('EACCES');
  });
});

describe('rule files that changed in another way', () => {

  test('the items show the level of the file now: only those of the same rule and root', () => {
    for (const project of ['a', 'b']) write(fileOf('project', project), textOf(rule({ sensitivity: 'relaxed' }), rule({ id: 'second' })));
    stopped('s1', 'x');
    stopped('s2', 'y');
    stopped('s2', 'local', { scope: 'local' });
    stopped('s2', 'second', { over: { id: 'second' } });
    stopped('s3', 'elsewhere', { project: 'b' });
    stopped('s3', 'older', { over: { when: 'other words' } });
    stopped('s3', 'deleted', { over: { id: 'third' } });
    refresh();
    const shown = ['s1', 's2', 's3'].flatMap((id) => state.agents[id]?.autoStops ?? []).map(({ id, sensitivity }) => [id, sensitivity]);
    expect(Object.fromEntries(shown)).toEqual({ x: 'relaxed', y: 'relaxed', local: 'balanced', second: 'strict', elsewhere: 'balanced', older: 'balanced', deleted: 'balanced' });
  });

  test('a rule of the user file, from any project', () => {
    write(fileOf('user'), textOf(rule({ sensitivity: 'relaxed' })));
    stopped('s1', 'x', { scope: 'user' });
    refresh('b');
    expect(itemOf('s1', 'x')?.sensitivity).toBe('relaxed');
  });

  test('a level that could not be written stays refused, until the file has another level', () => {
    const other = path.join(dir, 'other.json');
    const fill = (sensitivity: AutoSensitivity): void => {
      write(other, textOf(rule({ sensitivity })), false);
      trust.trust(fileOf('project'), hashFile(readFileSync(other)));
    };
    mkdirSync(path.dirname(fileOf('project')), { recursive: true });
    symlinkSync(other, fileOf('project'));
    fill('balanced');
    stopped('s1', 'x');
    levels.set('s1', 'x', 'relaxed');
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', 'project'), levelRefused: 'failed' });
    refresh();
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', 'project'), levelRefused: 'failed' });
    fill('strict');
    refresh();
    expect(itemOf('s1', 'x')).toEqual({ ...stopOf('x', 'project'), sensitivity: 'strict' });
  });

  test('a file that is trusted again, or that has the rule again, ends the refusal', () => {
    const text = textOf(rule({ sensitivity: 'balanced' }));
    write(fileOf('project'), text);
    stopped('s1', 'x');
    for (const [now, trusted, why] of [[`${text}\n`, false, 'untrusted'], [textOf(), true, 'gone']] as const) {
      write(fileOf('project'), now, trusted);
      levels.set('s1', 'x', 'relaxed');
      expect(itemOf('s1', 'x')?.levelRefused).toBe(why);
      write(fileOf('project'), text);
      refresh();
      expect(itemOf('s1', 'x')).toEqual(stopOf('x', 'project'));
    }
  });

  test('a file that is not trusted counts as nothing', () => {
    write(fileOf('project'), textOf(rule({ sensitivity: 'relaxed' })), false);
    stopped('s1', 'x');
    refresh();
    expect(itemOf('s1', 'x')).toEqual(stopOf('x', 'project'));
  });
});
