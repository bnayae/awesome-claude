import { EMPTY_HERD, type Agent, type HerdState } from '@herd/model';
import { expect, test } from 'vitest';
import { integratedBrowserArgs, openMonitor, pageUrlToOpen, type MonitorDeps } from './monitor-open.js';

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

test('an ended session (in history) opens its page', () => {
  const ended: HerdState = { ...EMPTY_HERD, history: [{ ...session, endedAt: 1 }] };
  expect(pageUrlToOpen(ended, { s1: page('s1') }, 's1')).toBe(page('s1'));
});

test('a subagent row whose session ended opens the session page', () => {
  const ended: HerdState = { ...EMPTY_HERD, history: [{ ...sub, endedAt: 2 }, { ...session, endedAt: 1 }] };
  expect(pageUrlToOpen(ended, { s1: page('s1') }, 's1:sub')).toBe(page('s1'));
});

function deps(over: Partial<MonitorDeps> & { connectsTo?: boolean } = {}): MonitorDeps & { opened: string[]; warned: string[]; waits: number[] } {
  const opened: string[] = [];
  const warned: string[] = [];
  const waits: number[] = [];
  let live = over.connectsTo === undefined;
  return {
    opened, warned, waits,
    connect: over.connect ?? ((ms) => {
      waits.push(ms);
      if (over.connectsTo === true) live = true;
      return Promise.resolve(live);
    }),
    state: over.state ?? (() => (live ? state : undefined)),
    pages: over.pages ?? (() => (live ? { s1: page('s1') } : {})),
    open: (url) => { opened.push(url); },
    warn: (text) => { warned.push(text); },
  };
}

test('connected: opens the page', async () => {
  const d = deps();
  await openMonitor(d, 's1');
  expect(d.opened).toEqual([page('s1')]);
  expect(d.warned).toEqual([]);
});

test('not connected: starts the service, waits up to 5 s, then opens with the fresh state', async () => {
  const d = deps({ connectsTo: true });
  await openMonitor(d, 's1');
  expect(d.waits).toEqual([5_000]);
  expect(d.opened).toEqual([page('s1')]);
  expect(d.warned).toEqual([]);
});

test('the service does not come up: a warning, nothing opened', async () => {
  const d = deps({ connectsTo: false });
  await openMonitor(d, 's1');
  expect(d.opened).toEqual([]);
  expect(d.warned).toEqual(['Herd service is not running.']);
});

test('connected but the service has no page for the session (older service): a warning, nothing opened', async () => {
  const d = deps({ pages: () => ({}) });
  await openMonitor(d, 's1');
  expect(d.opened).toEqual([]);
  expect(d.warned).toEqual(['No Herd page for this session. Update the Herd Claude plugin, then try again.']);
});

test('the integrated browser gets the page URL and reuses a tab already on that session page', () => {
  expect(integratedBrowserArgs('http://localhost:4242/m/s1?t=abc')).toEqual({ url: 'http://localhost:4242/m/s1?t=abc', reuseUrlFilter: 'http://localhost:4242/m/s1' });
});
