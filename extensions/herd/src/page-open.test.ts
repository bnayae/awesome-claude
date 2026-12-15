import { EMPTY_HERD, type Agent, type HerdState } from '@herd/model';
import { expect, test } from 'vitest';
import { openClaudePage, OPEN_PAGE_TIMEOUT_MS, type PageOpenDeps } from './page-open.js';

const URL_OK = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17';
const base = { repo: { name: 'api', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' }, startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [], activity: [] } as const;
const session: Agent = { ...base, id: 's1', kind: 'session', sessionId: 's1', name: 'x', monitorUrl: URL_OK };
const state: HerdState = { ...EMPTY_HERD, agents: { s1: session } };

interface Calls {
  readonly asked: { sessionId: string; choice: object; timeoutMs: number }[];
  readonly opened: string[];
  readonly warned: string[];
}

function deps(answer: { readonly ok: boolean; readonly message?: string }, s: HerdState = state): { deps: PageOpenDeps; calls: Calls } {
  const calls: Calls = { asked: [], opened: [], warned: [] };
  return {
    calls,
    deps: {
      openPage: (sessionId, choice, timeoutMs) => {
        calls.asked.push({ sessionId, choice, timeoutMs });
        return Promise.resolve(answer);
      },
      state: () => s,
      open: (url) => { calls.opened.push(url); },
      warn: (text) => { calls.warned.push(text); },
    },
  };
}

test('waits longer than the service lets Chrome start, so a cold start is not opened twice', () => {
  expect(OPEN_PAGE_TIMEOUT_MS).toBeGreaterThan(5_000);
});

test('asks the service with the choice and opens nothing itself when it worked', async () => {
  const { deps: d, calls } = deps({ ok: true });
  await openClaudePage(d, 's1', { profile: 'Default', remember: true });
  expect(calls.asked).toEqual([{ sessionId: 's1', choice: { profile: 'Default', remember: true }, timeoutMs: OPEN_PAGE_TIMEOUT_MS }]);
  expect(calls.opened).toEqual([]);
  expect(calls.warned).toEqual([]);
});

test.each(['Chrome not found', 'Herd service too old to open Chrome', 'Herd service not connected'])('chrome not found falls back to the plain open (%s)', async (message) => {
  const { deps: d, calls } = deps({ ok: false, message });
  await openClaudePage(d, 's1', {});
  expect(calls.opened).toEqual([URL_OK]);
  expect(calls.warned).toHaveLength(1);
  expect(calls.warned[0]).toContain(message);
});

test.each(['could not open Chrome', 'choose a profile', 'no answer from the Herd service'])('%s: shows the message and opens nothing', async (message) => {
  const { deps: d, calls } = deps({ ok: false, message });
  await openClaudePage(d, 's1', {});
  expect(calls.opened).toEqual([]);
  expect(calls.warned).toHaveLength(1);
  expect(calls.warned[0]).toContain(message);
});

test('the fallback URL comes from host state and is checked again', async () => {
  const bad: HerdState = { ...EMPTY_HERD, agents: { s1: { ...session, monitorUrl: 'javascript:alert(1)' } } };
  const { deps: d, calls } = deps({ ok: false, message: 'Chrome not found' }, bad);
  await openClaudePage(d, 's1', {});
  expect(calls.opened).toEqual([]);
  expect(calls.warned).toHaveLength(1);
});

test('an unknown agent asks nothing and says so', async () => {
  const { deps: d, calls } = deps({ ok: true });
  await openClaudePage(d, 'nope', {});
  expect(calls.asked).toEqual([]);
  expect(calls.opened).toEqual([]);
  expect(calls.warned).toEqual(['Herd: session not found.']);
});
