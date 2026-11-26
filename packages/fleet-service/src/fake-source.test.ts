import { applyHookEvent, deriveState, EMPTY_FLEET, type FleetState, type HookEvent } from '@fleet/model';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { FAKE_TICK_MS, startFakeSource } from './fake-source.js';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 10, 26, 10, 0, 0) });
});
afterEach(() => {
  vi.useRealTimers();
});

const resolve = (cwd: string) => ({ repo: { name: cwd.split('/').at(-1) ?? cwd, root: cwd }, place: { kind: 'branch' as const, name: 'main', path: cwd } });

test('after a few ticks there is a session that needs you, one near done, and a subagent', () => {
  let state: FleetState = EMPTY_FLEET;
  const stop = startFakeSource((e: HookEvent) => {
    state = applyHookEvent(state, e, Date.now(), resolve);
  });
  vi.advanceTimersByTime(FAKE_TICK_MS * 12);
  const states = Object.values(state.agents).map((a) => deriveState(a, Date.now()));
  expect(states).toContain('needs-you');
  expect(states).toContain('near');
  expect(Object.values(state.agents).some((a) => a.kind === 'subagent')).toBe(true);
  expect(new Set([...Object.values(state.agents), ...state.history].map((a) => a.repo.name))).toEqual(new Set(['api', 'web', 'infra']));
  stop();
});

test('the cycle keeps shipping turns', () => {
  let state: FleetState = EMPTY_FLEET;
  const stop = startFakeSource((e) => {
    state = applyHookEvent(state, e, Date.now(), resolve);
  });
  vi.advanceTimersByTime(FAKE_TICK_MS * 60);
  expect(state.today.shipped).toBeGreaterThan(0);
  stop();
});

test('stop ends the events', () => {
  let count = 0;
  const stop = startFakeSource(() => {
    count += 1;
  });
  vi.advanceTimersByTime(FAKE_TICK_MS * 3);
  stop();
  const after = count;
  vi.advanceTimersByTime(FAKE_TICK_MS * 10);
  expect(count).toBe(after);
});
