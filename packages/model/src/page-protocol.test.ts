import { expect, test } from 'vitest';
import type { Agent } from './agent.js';
import { parseChromeInfo, parseOpenPageResult } from './chrome-profile.js';
import { parsePageClientMessage, parsePageServerMessage } from './page-protocol.js';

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

const page = { type: 'page', session: agent, subagents: [], ask: null, nowMs: 5, live: true };

test('server message round trip', () => {
  expect(parsePageServerMessage(JSON.parse(JSON.stringify(page)))).toEqual(page);
  expect(parsePageServerMessage({ ...page, session: null })).toMatchObject({ session: null });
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

test('client message parses page-request and drops any extra session id', () => {
  expect(parsePageClientMessage({ type: 'page-request' })).toEqual({ type: 'page-request' });
  expect(parsePageClientMessage({ type: 'page-request', sessionId: 's2' })).toEqual({ type: 'page-request' });
  expect(parsePageClientMessage({ type: 'page-requests' })).toBeNull();
});

const chrome = { profiles: [{ dir: 'Default', name: 'Work', email: 'w@x.io' }, { dir: 'Profile 1', name: 'Home' }], defaultProfile: 'Default' };

test('client message parses open-page without a session id or url', () => {
  expect(parsePageClientMessage({ type: 'open-page' })).toEqual({ type: 'open-page' });
  expect(parsePageClientMessage({ type: 'open-page', profile: 'Default', remember: true, sessionId: 's2', url: 'https://evil.example/' })).toEqual({ type: 'open-page', profile: 'Default', remember: true });
  expect(parsePageClientMessage({ type: 'open-page', profile: 3 })).toBeNull();
  expect(parsePageClientMessage({ type: 'open-page', remember: 'yes' })).toBeNull();
});

test('client message parses set-chrome-profile with a string or null, never a missing profile', () => {
  expect(parsePageClientMessage({ type: 'set-chrome-profile', profile: 'Default' })).toEqual({ type: 'set-chrome-profile', profile: 'Default' });
  expect(parsePageClientMessage({ type: 'set-chrome-profile', profile: null })).toEqual({ type: 'set-chrome-profile', profile: null });
  expect(parsePageClientMessage({ type: 'set-chrome-profile' })).toBeNull();
  expect(parsePageClientMessage({ type: 'set-chrome-profile', profile: 1 })).toBeNull();
});

test('page message keeps a valid chrome field and drops a bad one', () => {
  expect(parsePageServerMessage({ ...page, chrome })).toEqual({ ...page, chrome });
  expect(parsePageServerMessage({ ...page, chrome: { profiles: 'x' } })).toEqual(page);
  expect('chrome' in (parsePageServerMessage(page) ?? {})).toBe(false);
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
