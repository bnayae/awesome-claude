import { describe, expect, test } from 'vitest';
import type { Agent } from './agent.js';
import { parseChromeInfo, parseOpenPageResult } from './chrome-profile.js';
import { parsePageClientMessage, parsePageServerMessage, parseSessionSensitivity } from './page-protocol.js';

const agent: Agent = {
  id: 's1',
  kind: 'session',
  sessionId: 's1',
  name: 'Work',
  repo: { name: 'r', root: '/r' },
  place: { kind: 'branch', name: 'main', path: '/r' },
  startedAt: 1,
  lastStepAt: 2,
  toolCalls: 0,
  errors: 0,
  recentSteps: [],
  activity: [],
};

const sub: Agent = { ...agent, id: 's1/a1', kind: 'subagent', name: 'Explore', endedAt: 4 };
const page = { type: 'page', session: agent, subagents: [], finished: [sub], ask: null, nowMs: 5, live: true };

test('server message round trip', () => {
  expect(parsePageServerMessage(JSON.parse(JSON.stringify(page)))).toEqual(page);
  expect(parsePageServerMessage({ ...page, session: null })).toMatchObject({ session: null });
});

test('finished: the session\'s ended subagents; missing reads as none, a bad one rejects the message', () => {
  expect(parsePageServerMessage(JSON.parse(JSON.stringify(page)))?.finished).toEqual([sub]);
  const { finished: _f, ...older } = page;
  expect(parsePageServerMessage(older)).toMatchObject({ finished: [] });
  expect(parsePageServerMessage({ ...page, finished: {} })).toBeNull();
  expect(parsePageServerMessage({ ...page, finished: [1] })).toBeNull();
});

test('server message rejects wrong type, non-array subagents, bad nowMs', () => {
  expect(parsePageServerMessage({ ...page, live: undefined })).toMatchObject({ live: false });
  expect(parsePageServerMessage({ ...page, type: 'state' })).toBeNull();
  expect(parsePageServerMessage({ ...page, subagents: {} })).toBeNull();
  expect(parsePageServerMessage({ ...page, subagents: [1] })).toBeNull();
  expect(parsePageServerMessage({ ...page, nowMs: 'x' })).toBeNull();
  expect(parsePageServerMessage({ ...page, session: 3 })).toBeNull();
  expect(parsePageServerMessage({ ...page, ask: 'x' })).toBeNull();
  expect(parsePageServerMessage(null)).toBeNull();
});

test('client message parses answer and ask-answer', () => {
  expect(parsePageClientMessage({ type: 'ask-answer', askId: 'a', answer: { kind: 'text', text: 'x' } })).toEqual({ type: 'ask-answer', askId: 'a', answer: { kind: 'text', text: 'x' } });
});

test('client message rejects wrong type or fields', () => {
  expect(parsePageClientMessage({ type: 'stop' })).toBeNull();
  expect(parsePageClientMessage({ type: 'answer', requestId: 'r', behavior: 'allow' })).toBeNull();
  expect(parsePageClientMessage({ type: 'ask-answer', answer: 1 })).toBeNull();
  expect(parsePageClientMessage('x')).toBeNull();
});

test('the page message has no permissions field', () => {
  expect('permissions' in (parsePageServerMessage(page) ?? {})).toBe(false);
});

test('client message keeps only ask-answer: page-request, open-page and set-chrome-profile are null', () => {
  expect(parsePageClientMessage({ type: 'page-request' })).toBeNull();
  expect(parsePageClientMessage({ type: 'open-page' })).toBeNull();
  expect(parsePageClientMessage({ type: 'open-page', profile: 'Default', remember: true })).toBeNull();
  expect(parsePageClientMessage({ type: 'set-chrome-profile', profile: 'Default' })).toBeNull();
  expect(parsePageClientMessage({ type: 'set-chrome-profile', profile: null })).toBeNull();
});

const chrome = { profiles: [{ dir: 'Default', name: 'Work', email: 'w@x.io' }, { dir: 'Profile 1', name: 'Home' }], defaultProfile: 'Default' };

test('a page message has no chrome field: an old service that sends one still parses, without it', () => {
  expect(parsePageServerMessage({ ...page, chrome })).toEqual(page);
  expect(parsePageServerMessage({ ...page, chrome: { profiles: 'x' } })).toEqual(page);
  expect('chrome' in (parsePageServerMessage({ ...page, chrome }) ?? {})).toBe(false);
});

test('parseChromeInfo checks profiles and drops a default that is not listed', () => {
  expect(parseChromeInfo(chrome)).toEqual(chrome);
  expect(parseChromeInfo({ profiles: [] })).toEqual({ profiles: [] });
  expect(parseChromeInfo({ ...chrome, defaultProfile: 'Gone' })).toEqual({ profiles: chrome.profiles });
  expect(parseChromeInfo({ profiles: [{ dir: 'Default' }] })).toBeUndefined();
  expect(parseChromeInfo({ profiles: [{ dir: 'Default', name: 'W', email: 1 }] })).toBeUndefined();
  expect(parseChromeInfo(null)).toBeUndefined();
});

test('open-page-result parses ok, message and session id', () => {
  expect(parseOpenPageResult({ type: 'open-page-result', sessionId: 's1', ok: true })).toEqual({ type: 'open-page-result', sessionId: 's1', ok: true });
  expect(parseOpenPageResult({ type: 'open-page-result', sessionId: 's1', ok: false, message: 'choose a profile' })).toEqual({ type: 'open-page-result', sessionId: 's1', ok: false, message: 'choose a profile' });
  expect(parseOpenPageResult({ type: 'open-page-result', sessionId: 's1' })).toBeNull();
  expect(parseOpenPageResult({ type: 'page', sessionId: 's1', ok: true })).toBeNull();
});

describe('trust-rules page message', () => {
  const hash = 'a'.repeat(64);
  test('a path and a 64 hex hash parse', () => {
    expect(parsePageClientMessage({ type: 'trust-rules', path: '/r/.claude/herd-auto.json', hash })).toEqual({ type: 'trust-rules', path: '/r/.claude/herd-auto.json', hash });
  });
  test('a bad path or hash is refused', () => {
    for (const bad of [{ path: '', hash }, { path: 5, hash }, { path: '/x', hash: 'A'.repeat(64) }, { path: '/x', hash: 'a'.repeat(63) }, { path: '/x' }]) {
      expect(parsePageClientMessage({ type: 'trust-rules', ...bad })).toBeNull();
    }
  });
});

describe('untrusted rule files', () => {
  const file = { path: '/r/.claude/herd-auto.json', scope: 'project', hash: 'c'.repeat(64), rules: [{ id: 'plan-gate', when: 'the plan is approved' }] };

  test('kept as sent, the exact path and hash; missing (older service) stays missing', () => {
    expect(parsePageServerMessage(JSON.parse(JSON.stringify({ ...page, untrusted: [file] })))?.untrusted).toEqual([file]);
    expect(parsePageServerMessage(JSON.parse(JSON.stringify(page)))).not.toHaveProperty('untrusted');
  });

  test('the how of a rule is kept, and a how that is no string drops the entry', () => {
    const decide = { ...file, rules: [{ id: 'a', when: 'w', how: 'say yes' }] };
    const bad = { ...file, rules: [{ id: 'a', when: 'w', how: 5 }] };
    expect(parsePageServerMessage({ ...page, untrusted: [bad, decide] })?.untrusted).toEqual([decide]);
  });

  test('the wait of a rule is kept, and a bad one drops the entry', () => {
    const waits = { ...file, rules: [{ id: 'a', when: 'w', waitSeconds: 30 }] };
    const bad = ['30', 4, 601].map((waitSeconds) => ({ ...file, rules: [{ id: 'a', when: 'w', waitSeconds }] }));
    expect(parsePageServerMessage({ ...page, untrusted: [...bad, waits] })?.untrusted).toEqual([waits]);
  });

  test('the level of a rule is kept, and a bad one drops the entry', () => {
    const level = { ...file, rules: [{ id: 'a', when: 'w', sensitivity: 'relaxed' }] };
    const bad = ['loose', 'Strict', 1, null].map((sensitivity) => ({ ...file, rules: [{ id: 'a', when: 'w', sensitivity }] }));
    expect(parsePageServerMessage({ ...page, untrusted: [...bad, level] })?.untrusted).toEqual([level]);
  });

  test('a bad entry is dropped, the good ones stay; a field that is not a list reads as none', () => {
    const bad = [
      { ...file, scope: 'user' },
      { ...file, scope: 'team' },
      { ...file, path: 5 },
      { ...file, hash: 'not-hex' },
      { ...file, rules: [{ id: 'x' }] },
      { ...file, rules: 'none' },
      null,
    ];
    expect(parsePageServerMessage({ ...page, untrusted: [...bad, file] })?.untrusted).toEqual([file]);
    expect(parsePageServerMessage({ ...page, untrusted: 'x' })?.untrusted).toEqual([]);
  });
});

describe('auto-hold page message', () => {
  test('takes only the wait: a session id from the page is dropped', () => {
    expect(parsePageClientMessage({ type: 'auto-hold', waitId: 'w1', sessionId: 's2' })).toEqual({ type: 'auto-hold', waitId: 'w1' });
  });
  test.each([[{}], [{ waitId: '' }], [{ waitId: 7 }]])('%j is refused', (body) => {
    expect(parsePageClientMessage({ type: 'auto-hold', ...body })).toBeNull();
  });
});

describe('undo and close page messages', () => {
  test('take only the answer and the text: a session id from the page is dropped', () => {
    expect(parsePageClientMessage({ type: 'auto-undo', answerId: 'a1', text: ' Stop. ', sessionId: 's2' })).toEqual({ type: 'auto-undo', answerId: 'a1', text: ' Stop. ' });
    expect(parsePageClientMessage({ type: 'auto-close', answerId: 'a1', sessionId: 's2' })).toEqual({ type: 'auto-close', answerId: 'a1' });
  });
  test.each([[{ text: 'x' }], [{ answerId: '', text: 'x' }], [{ answerId: 'a1' }], [{ answerId: 'a1', text: ' ' }], [{ answerId: 'a1', text: '/clear' }], [{ answerId: 'a1', text: 7 }]])('the undo %j is refused', (body) => {
    expect(parsePageClientMessage({ type: 'auto-undo', ...body })).toBeNull();
  });
  test('a close with no answer is refused', () => {
    expect(parsePageClientMessage({ type: 'auto-close' })).toBeNull();
  });
});

describe('auto-sensitivity page message', () => {
  const message = { type: 'auto-sensitivity', itemId: 'x1', sensitivity: 'relaxed' };
  test('takes the item and a known level', () => {
    for (const sensitivity of ['strict', 'balanced', 'relaxed']) expect(parsePageClientMessage({ ...message, sensitivity })).toEqual({ ...message, sensitivity });
  });
  test.each([[{ itemId: '' }], [{ itemId: 7 }], [{ sensitivity: 'loose' }], [{ sensitivity: undefined }], [{ sensitivity: null }], [{ sessionId: 's2' }], [{ scope: 'user' }], [{ ruleId: 'r' }], [{ path: '/x' }], [{ accept: [] }]])('with %j it is refused', (over) => {
    expect(parsePageClientMessage({ ...message, ...over })).toBeNull();
  });
  test('the form with a session needs one, and takes no other key', () => {
    const full = { ...message, sessionId: 's1' };
    expect(parseSessionSensitivity(full)).toEqual({ sessionId: 's1', itemId: 'x1', sensitivity: 'relaxed' });
    for (const bad of [message, { ...full, sessionId: '' }, { ...full, sensitivity: 'loose' }, { ...full, root: '/r' }, null, []]) expect(parseSessionSensitivity(bad)).toBeNull();
  });
});

describe('turn reply and dismiss page messages', () => {
  const reply = { type: 'turn-reply', turn: 5, picks: [0, null], text: 'And tests.' };
  test('take only the turn, the picks and the text: a session id or a text of an option from the page is dropped', () => {
    expect(parsePageClientMessage({ ...reply, sessionId: 's2', options: ['Red'], prompt: 'x' })).toEqual(reply);
    expect(parsePageClientMessage({ ...reply, picks: [], text: '' })).toEqual({ ...reply, picks: [], text: '' });
    expect(parsePageClientMessage({ ...reply, picks: [0, 1, 2, 3] })).toEqual({ ...reply, picks: [0, 1, 2, 3] });
    expect(parsePageClientMessage({ type: 'turn-dismiss', turn: 5, sessionId: 's2' })).toEqual({ type: 'turn-dismiss', turn: 5 });
  });
  test.each<[object]>([[{ turn: undefined }], [{ turn: '5' }], [{ turn: 1.5 }], [{ turn: null }]])('with %j both are refused', (over) => {
    expect(parsePageClientMessage({ ...reply, ...over })).toBeNull();
    expect(parsePageClientMessage({ type: 'turn-dismiss', ...over })).toBeNull();
  });
  test.each([
    [{ picks: undefined }], [{ picks: 0 }], [{ picks: { 0: 0 } }], [{ picks: [0, 0, 0, 0, 0] }], [{ picks: ['Red'] }], [{ picks: [0.5] }], [{ picks: [-1] }], [{ picks: [undefined] }],
    [{ text: undefined }], [{ text: 7 }],
  ])('the reply with %j is refused', (over) => {
    expect(parsePageClientMessage({ ...reply, ...over })).toBeNull();
  });
});
