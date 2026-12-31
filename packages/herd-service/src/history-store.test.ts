import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyHookEvent, applyRebuild, EMPTY_HERD, type Agent, type AutoContinue, type AutoStop, type HerdState, type HookEvent, type Rebuilt, type TurnCard } from '@herd/model';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { HISTORY_VERSION, loadHistory, saveHistory } from './history-store.js';

let home: string;
const log = (): void => undefined;
const file = (): string => path.join(home, 'history.json');
const ended = (id: string): Agent => ({
  id, kind: 'session', sessionId: id, name: id, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
  startedAt: 1, endedAt: 2, lastStepAt: 2, toolCalls: 3, errors: 0, recentSteps: ['Bash: ls'], activity: [],
});

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-history-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test('round trip, newest first, mode 0600', () => {
  saveHistory(home, [ended('b'), ended('a')]);
  expect(statSync(file()).mode & 0o777).toBe(0o600);
  // Step text is not saved (see the privacy test below), so the round trip drops it.
  const saved = (id: string): Agent => ({ ...ended(id), recentSteps: [] });
  expect(loadHistory(home, log)).toEqual({ history: [saved('b'), saved('a')], writable: true });
});

test('task text is not saved', () => {
  saveHistory(home, [{ ...ended('a'), task: 'fix the secret bug' }]);
  expect(readFileSync(file(), 'utf8')).not.toContain('secret');
  expect(loadHistory(home, log).history[0]?.task).toBeUndefined();
});

test('at most 50 entries are kept', () => {
  saveHistory(home, Array.from({ length: 60 }, (_, i) => ended(`s${String(i)}`)));
  expect(loadHistory(home, log).history).toHaveLength(50);
});

test('corrupt file: .bad copy, empty; malformed entries dropped', () => {
  writeFileSync(file(), 'nope');
  expect(loadHistory(home, log)).toEqual({ history: [], writable: true });
  expect(readFileSync(`${file()}.bad`, 'utf8')).toBe('nope');
  writeFileSync(file(), JSON.stringify({ version: HISTORY_VERSION, history: [{ id: 'x' }, ended('ok')] }));
  expect(loadHistory(home, log).history.map((a) => a.id)).toEqual(['ok']);
});

test('a newer version is never overwritten', () => {
  writeFileSync(file(), JSON.stringify({ version: HISTORY_VERSION + 1, history: [] }));
  expect(loadHistory(home, log).writable).toBe(false);
});

test('what a person typed or was asked is not written to disk', () => {
  saveHistory(home, [{ ...ended('a'), question: 'Allow Bash: export TOKEN=abc?', waitingSince: 1, currentStep: 'Bash: curl -H secret', recentSteps: ['Bash: echo secret'] }]);
  const text = readFileSync(file(), 'utf8');
  expect(text).not.toContain('secret');
  expect(text).not.toContain('TOKEN');
  expect(loadHistory(home, log).history[0]).toMatchObject({ id: 'a', recentSteps: [] });
});

test('an open ask is not written to disk', () => {
  saveHistory(home, [{ ...ended('a'), ask: { id: 'a1', spec: { kind: 'text', question: 'secret?' }, openedAt: 1 } }]);
  const text = readFileSync(file(), 'utf8');
  expect(text).not.toContain('"ask"');
  expect(text).not.toContain('secret?');
});

test('task rows keep state and counts but not typed or asked text; timeline and commits stay', () => {
  const taskList = [{ id: '1', subject: 'secret subject', state: 'blocked' as const, since: 5, startedAt: 2, endedAt: 4, reviewRounds: 2, note: 'secret note', blockedReason: 'secret reason' }];
  const timeline = { working: [[1, 3]] as [number, number][], waiting: [] };
  saveHistory(home, [{ ...ended('a'), taskList, timeline, commits: 4 }]);
  expect(readFileSync(file(), 'utf8')).not.toContain('secret');
  expect(loadHistory(home, log).history[0]).toMatchObject({ taskList: [{ id: '1', state: 'blocked', since: 5, startedAt: 2, endedAt: 4, reviewRounds: 2 }], timeline, commits: 4 });
});

test('an old file without task facts loads', () => {
  writeFileSync(file(), JSON.stringify({ version: HISTORY_VERSION, history: [ended('old')] }));
  const loaded = loadHistory(home, log).history[0];
  expect(loaded?.id).toBe('old');
  expect(loaded?.taskList).toBeUndefined();
});

test('a saved session leaves out its past groups', () => {
  saveHistory(home, [{ ...ended('a'), pastGroups: [{ name: 'secret group', done: 2, total: 2 }] }]);
  const text = readFileSync(file(), 'utf8');
  expect(text).not.toContain('"pastGroups"');
  expect(text).not.toContain('secret group');
});

test('a saved session keeps its jobs without their label, and no Agent calls or subagent description', () => {
  const job = { toolUseId: 'u1', jobId: 'j1', label: 'secret label', link: { taskId: 'T6', by: 'tag' as const }, startedAt: 1, endedAt: 2, state: 'done' as const, exitCode: 0 };
  const call = { toolUseId: 'a1', label: 'secret call', subagentType: 'Explore', at: 1 };
  saveHistory(home, [{ ...ended('a'), shellJobs: [job], agentCalls: [call] }, { ...ended('b'), kind: 'subagent', description: 'secret description', link: { taskId: 'T6', by: 'guess' } }]);
  const text = readFileSync(file(), 'utf8');
  expect(text).not.toContain('secret');
  expect(text).not.toContain('"label"');
  expect(text).not.toContain('"agentCalls"');
  expect(text).not.toContain('"description"');
  expect(text).toContain('"jobId":"j1"');
  expect(text).toContain('"exitCode":0');
  expect(text).toContain('"taskId":"T6"');
});

test('a session that went through a rebuild after its turn ended saves no label, description, call or group name', () => {
  const resolve = (cwd: string): { repo: Agent['repo']; place: Agent['place'] } => ({ repo: { name: 'api', root: cwd }, place: { kind: 'branch', name: 'main', path: cwd } });
  const events: readonly HookEvent[] = [{ event: 'SessionStart', sessionId: 's1', cwd: '/r/api' }, { event: 'Stop', sessionId: 's1', cwd: '/r/api' }];
  const ended = events.reduce<HerdState>((state, event) => applyHookEvent(state, event, 1000, resolve), EMPTY_HERD);
  const withCall: HerdState = { ...ended, history: ended.history.map((h) => ({ ...h, agentCalls: [{ toolUseId: 'a9', label: 'secret call', subagentType: 'Explore', at: 1 }] })) };
  const rebuilt: Rebuilt = {
    changes: [
      { at: 1, change: { kind: 'native', id: '1', status: 'pending', subject: 'M5 · secret old' } },
      { at: 2, change: { kind: 'native', id: '1', status: 'deleted' } },
      { at: 3, change: { kind: 'native', id: '2', status: 'pending', subject: 'M6 · secret subject' } },
    ],
    jobs: [{ toolUseId: 'u1', jobId: 'j1', label: 'secret command', startedAt: 1, state: 'running' }],
    subagents: [{ toolUseId: 'a1', agentId: 'x1', subagentType: 'Explore', label: 'secret description', link: { taskId: '2', by: 'guess' }, startedAt: 1, endedAt: 2 }],
  };
  const state = applyRebuild(withCall, 's1', rebuilt, 5000);
  // The rebuild did fill the picture in memory.
  expect(state.history.find((h) => h.id === 's1')).toMatchObject({ pastGroups: [{ name: 'M5' }], shellJobs: [{ label: 'secret command' }], agentCalls: [{ label: 'secret call' }] });
  expect(state.history.find((h) => h.id === 's1/x1')).toMatchObject({ description: 'secret description' });
  saveHistory(home, state.history);
  const text = readFileSync(file(), 'utf8');
  expect(text).not.toContain('secret');
  expect(text).not.toContain('M5');
  expect(text).not.toContain('"agentCalls"');
  expect(text).not.toContain('"pastGroups"');
});

test('the stamp, the chat question and the dialog mark are not saved', () => {
  saveHistory(home, [{ ...ended('a'), stoppedAt: 5, turnQuestion: { text: 'the secret question', endedAt: 2, counted: true }, dialogQuestion: true }]);
  const saved = readFileSync(file(), 'utf8');
  for (const word of ['secret', 'stoppedAt', 'turnQuestion', 'dialogQuestion']) expect(saved).not.toContain(word);
});

test('no card of a turn end is saved, nor the reply to it', () => {
  const cards: readonly TurnCard[] = [
    { kind: 'questions', asks: [{ question: 'Is the secret red?', options: ['A secret yes'] }] },
    { kind: 'next', done: 'The secret stage is done.', suggestion: 'Build the secret page.' },
  ];
  saveHistory(home, cards.map((card, i) => ({ ...ended(`s${String(i)}`), turnQuestion: { text: 'the secret question', endedAt: 2, counted: true, card, reply: 'failed' } })));
  const text = readFileSync(file(), 'utf8');
  for (const word of ['secret', 'turnQuestion', '"card"', '"reply"']) expect(text).not.toContain(word);
  expect(loadHistory(home, log).history).toHaveLength(2);
});

test('auto-continues, the auto count and an open wait are not saved', () => {
  const item: AutoContinue = { id: 'c1', at: 1, kind: 'chat', ruleId: 'plan-gate', scope: 'project', question: 'Approve the secret plan?', answer: 'The secret one', why: 'A secret reason.' };
  const stop: AutoStop = { id: 'x1', at: 1, kind: 'chat', question: 'Overwrite the secret file?', stop: { by: 'word', word: 'secret', ruleId: 'plan-gate' }, scope: 'project', sensitivity: 'strict' };
  saveHistory(home, [{ ...ended('a'), autoContinues: [item], autoStops: [stop], autoSincePrompt: 2, autoWait: { id: 'w1', openedAt: 1, endsAt: 2 }, undoReady: true, replyReady: true }]);
  const text = readFileSync(file(), 'utf8');
  expect(text).not.toContain('secret');
  expect(text).not.toContain('autoContinues');
  expect(text).not.toContain('autoStops');
  expect(text).not.toContain('autoSincePrompt');
  expect(text).not.toContain('autoWait');
  expect(text).not.toContain('undoReady');
  expect(text).not.toContain('replyReady');
  expect(loadHistory(home, log).history[0]?.autoContinues).toBeUndefined();
});
