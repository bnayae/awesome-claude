import { EMPTY_HERD, type Agent, type HerdState } from '@herd/model';
import { expect, test } from 'vitest';
import { pageUrlToOpen } from './monitor-open.js';

const TOKEN = 'a'.repeat(64);
const base = { repo: { name: 'api', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' }, startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [], activity: [] } as const;
const session: Agent = { ...base, id: 's1', kind: 'session', sessionId: 's1', name: 'x' };
const sub: Agent = { ...base, id: 's1:sub', kind: 'subagent', sessionId: 's1', name: 'sub' };
const state: HerdState = { ...EMPTY_HERD, agents: { s1: session, 's1:sub': sub } };
const page = (id: string, port = 4000) => `http://localhost:${String(port)}/m/${id}?t=${TOKEN}`;

test('opens the session page for a session', () => {
  expect(pageUrlToOpen(state, { s1: page('s1') }, 's1')).toBe(page('s1'));
});

test('a subagent row opens its session page', () => {
  expect(pageUrlToOpen(state, { s1: page('s1') }, 's1:sub')).toBe(page('s1'));
});

test('the 127.0.0.1 fallback host opens too', () => {
  const u = `http://127.0.0.1:4000/m/s1?t=${TOKEN}`;
  expect(pageUrlToOpen(state, { s1: u }, 's1')).toBe(u);
});

test('returns the parsed form that was checked, not the raw string', () => {
  expect(pageUrlToOpen(state, { s1: `HTTP://localhost:4000/m/s1?t=${TOKEN}` }, 's1')).toBe(page('s1'));
});

test.each([
  ['https://evil.test/m/s1', 'wrong host and scheme'],
  [`https://localhost:4000/m/s1?t=${TOKEN}`, 'https'],
  [`http://[::1]:4000/m/s1?t=${TOKEN}`, 'other loopback name'],
  [`http://evil.test:4000/m/s1?t=${TOKEN}`, 'other host'],
  [`http://user@localhost:4000/m/s1?t=${TOKEN}`, 'credentials'],
  [`http://localhost:1/m/s2?t=${TOKEN}`, 'another session page'],
  ['javascript:alert(1)', 'not http'],
])('refuses %s (%s)', (u) => {
  expect(pageUrlToOpen(state, { s1: u }, 's1')).toBeNull();
});

test('no page, unknown agent, or no state: nothing to open', () => {
  expect(pageUrlToOpen(state, {}, 's1')).toBeNull();
  expect(pageUrlToOpen(state, { s1: page('s1') }, 'other')).toBeNull();
  expect(pageUrlToOpen(undefined, { s1: page('s1') }, 's1')).toBeNull();
});
