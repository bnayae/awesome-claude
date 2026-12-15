import { applyHookEvent, EMPTY_HERD, PAGE_REASK_MS, requestPage, type HerdState, type HookEvent, type PlaceResolver } from '@herd/model';
import { expect, test } from 'vitest';
import { createPageRequests } from './page-requests.js';

const resolve: PlaceResolver = (cwd) => ({ repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: cwd } });
const b = { sessionId: 's1', cwd: '/r/api' } as const;
const prompt: HookEvent = { event: 'UserPromptSubmit', ...b };
const apply = (state: HerdState, event: HookEvent, now: number): HerdState => applyHookEvent(state, event, now, resolve);

test('carries a request once; an idle session keeps its entry, so a revive does not carry it again', () => {
  const requests = createPageRequests();
  let s = requestPage(apply(EMPTY_HERD, { event: 'SessionStart', ...b }, 1), 's1', 2);
  s = apply(s, prompt, 3);
  expect(requests.take(s, prompt)).toBe(true);
  expect(requests.take(s, prompt)).toBe(false);
  s = apply(s, { event: 'Stop', ...b }, 4);
  requests.prune(s);
  expect(requests.size).toBe(1);
  s = apply(s, prompt, 5);
  expect(requests.take(s, prompt)).toBe(false);
});

test('Ask again: a newer request is carried once more', () => {
  const requests = createPageRequests();
  let s = requestPage(apply(EMPTY_HERD, { event: 'SessionStart', ...b }, 1), 's1', 2);
  expect(requests.take(s, prompt)).toBe(true);
  s = requestPage(s, 's1', 2 + PAGE_REASK_MS);
  expect(requests.take(s, prompt)).toBe(true);
  expect(requests.take(s, prompt)).toBe(false);
});

test('prune forgets a session that left the state', () => {
  const requests = createPageRequests();
  const s = requestPage(apply(EMPTY_HERD, { event: 'SessionStart', ...b }, 1), 's1', 2);
  expect(requests.take(s, prompt)).toBe(true);
  requests.prune(EMPTY_HERD);
  expect(requests.size).toBe(0);
});
