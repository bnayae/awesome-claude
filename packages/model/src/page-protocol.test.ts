import { expect, test } from 'vitest';
import type { Agent } from './agent.js';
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
