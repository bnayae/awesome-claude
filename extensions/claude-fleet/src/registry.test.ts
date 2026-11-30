import type { Agent } from '@fleet/model';
import { EMPTY_FLEET } from '@fleet/model';
import { describe, expect, test } from 'vitest';
import { computeExtras, Registries, Registry, SafeCaller } from './registry.js';

const agent = (id: string, over: Partial<Agent> = {}): Agent => ({
  id, kind: 'session', sessionId: id, name: id, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
  startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [], activity: [], ...over,
});

describe('Registry', () => {
  test('register, list, dispose, change events', () => {
    const r = new Registry<{ id: string; n: number }>();
    let changes = 0;
    r.onDidChange(() => { changes += 1; });
    const d = r.register({ id: 'a', n: 1 });
    r.register({ id: 'b', n: 2 });
    expect(r.list().map((x) => x.id)).toEqual(['a', 'b']);
    d.dispose();
    expect(r.list().map((x) => x.id)).toEqual(['b']);
    expect(changes).toBe(3);
  });
  test('the same id replaces; disposing the old handle keeps the new item', () => {
    const r = new Registry<{ id: string; n: number }>();
    const old = r.register({ id: 'a', n: 1 });
    r.register({ id: 'a', n: 2 });
    old.dispose();
    expect(r.list()).toEqual([{ id: 'a', n: 2 }]);
  });
});

describe('SafeCaller', () => {
  test('a throwing callback gives the fallback and logs once', () => {
    const logs: string[] = [];
    const safe = new SafeCaller((l) => { logs.push(l); });
    const boom = (): string => { throw new Error('boom'); };
    expect(safe.call('x.avatar', boom, 'fallback')).toBe('fallback');
    expect(safe.call('x.avatar', boom, 'fallback')).toBe('fallback');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('x.avatar');
  });
  test('an async callback that never settles is given up after the limit', async () => {
    const logs: string[] = [];
    const safe = new SafeCaller((l) => { logs.push(l); }, 20);
    await safe.run('x.open', () => new Promise<void>(() => undefined));
    expect(logs[0]).toContain('x.open');
  });
});

describe('computeExtras', () => {
  const log = (): void => undefined;
  test('actions for matching agents, openers past the default, avatars with add-ons first, a throwing one skipped', () => {
    const reg = new Registries();
    reg.agentActions.register({ id: 'x.copy', label: 'Copy id', when: (a) => a.kind === 'session', run: () => undefined });
    reg.agentActions.register({ id: 'x.bad', label: 'Bad', when: () => { throw new Error('x'); }, run: () => undefined });
    reg.sessionOpeners.register({ id: 'fleet.chat', label: 'Chat', priority: 100, canOpen: () => true, open: () => undefined });
    reg.sessionOpeners.register({ id: 'x.finder', label: 'Finder', canOpen: () => true, open: () => undefined });
    reg.avatars.register({ id: 'fleet.builtin', avatar: () => '🤖' });
    reg.avatars.register({ id: 'x.av', avatar: (a) => (a.id === 's1' ? '🦊' : undefined) });
    reg.badgeStats.register({ id: 'x.stat', label: 'Coffee', value: () => '3 cups' });
    reg.badgeStats.register({ id: 'x.hidden', label: 'Hidden', value: () => undefined });
    const state = { ...EMPTY_FLEET, agents: { s1: agent('s1'), s2: agent('s2') } };
    const extras = computeExtras(state, reg, { shipped: 1, successPercent: 100, streak: 1, agentMs: 0 }, new SafeCaller(log));
    expect(extras.actions['s1']).toEqual([{ id: 'x.copy', label: 'Copy id', danger: false }]);
    expect(extras.openers['s1']).toEqual([{ id: 'x.finder', label: 'Finder' }]);
    expect(extras.avatars).toEqual({ s1: '🦊', s2: '🤖' });
    expect(extras.stats).toEqual([{ label: 'Coffee', value: '3 cups' }]);
  });

  test('a disposed action is gone from the next extras', () => {
    const reg = new Registries();
    const d = reg.agentActions.register({ id: 'x.copy', label: 'Copy id', when: () => true, run: () => undefined });
    const state = { ...EMPTY_FLEET, agents: { s1: agent('s1') } };
    d.dispose();
    expect(computeExtras(state, reg, { shipped: 0, successPercent: null, streak: 0, agentMs: 0 }, new SafeCaller(log)).actions['s1']).toEqual([]);
  });

  test('the default opener is the highest priority that can open', () => {
    const reg = new Registries();
    reg.sessionOpeners.register({ id: 'a', label: 'A', priority: 1, canOpen: () => true, open: () => undefined });
    reg.sessionOpeners.register({ id: 'b', label: 'B', priority: 5, canOpen: () => false, open: () => undefined });
    reg.sessionOpeners.register({ id: 'c', label: 'C', priority: 3, canOpen: () => true, open: () => undefined });
    expect(reg.defaultOpener(agent('s1'), new SafeCaller(log))?.id).toBe('c');
  });
});
