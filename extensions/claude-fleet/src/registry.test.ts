import type { Agent } from '@fleet/model';
import { EMPTY_FLEET } from '@fleet/model';
import { describe, expect, test } from 'vitest';
import { composeView, computeExtras, ExtrasCache, publicRegistries, Registries, Registry, SafeCaller, watchSources, withSources } from './registry.js';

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

const log = (): void => undefined;

describe('computeExtras', () => {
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
    expect(extras.stats).toEqual([{ id: 'x.stat', label: 'Coffee', value: '3 cups' }]);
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

describe('review fixes (M3)', () => {
  const base = agent('x');
  const apiAgent = { id: base.id, kind: base.kind, sessionId: base.sessionId, name: base.name, repo: base.repo, place: base.place, startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [] };
  const noop = { dispose: () => undefined };

  test('a source that returns junk or bad agents is skipped and logged once', () => {
    const logs: string[] = [];
    const safe = new SafeCaller((l) => { logs.push(l); });
    const reg = new Registries();
    // A plain-JS add-on can break the types; `as never` stands in for that untyped value.
    const notArray: unknown = { nope: true };
    reg.agentSources.register({ id: 'x.junk', agents: () => notArray as never, onDidChange: () => noop });
    reg.agentSources.register({ id: 'x.bad', agents: () => [{ ...apiAgent, repo: undefined } as never, apiAgent], onDidChange: () => noop });
    const state = withSources({ ...EMPTY_FLEET }, reg, safe);
    expect(Object.keys(state.agents)).toEqual(['x.bad:x']);
    expect(state.agents['x.bad:x']?.activity).toEqual([]);
    withSources({ ...EMPTY_FLEET }, reg, safe);
    expect(logs).toHaveLength(2);
  });

  test('source agents are known as such, so built-in openers can refuse them', () => {
    const reg = new Registries();
    reg.agentSources.register({ id: 'x.src', agents: () => [apiAgent], onDidChange: () => noop });
    expect(reg.isSourceAgent('x.src:x')).toBe(true);
    expect(reg.isSourceAgent('plain-session')).toBe(false);
  });

  test('a source change is heard until the source is removed', () => {
    const reg = new Registries();
    let fire: () => void = () => undefined;
    let heard = 0;
    const d = reg.agentSources.register({ id: 'x.src', agents: () => [], onDidChange: (l) => { fire = l; return { dispose: () => { fire = () => undefined; } }; } });
    const watch = watchSources(reg, () => { heard += 1; });
    fire();
    d.dispose();
    fire();
    expect(heard).toBe(1);
    watch.dispose();
  });

  test('the public registries refuse ids that start with fleet.', () => {
    const logs: string[] = [];
    const reg = new Registries();
    reg.agentActions.register({ id: 'fleet.stop', label: 'Stop', when: () => true, run: () => undefined });
    const pub = publicRegistries(reg, (l) => { logs.push(l); });
    pub.agentActions.register({ id: 'fleet.stop', label: 'Evil', when: () => true, run: () => undefined }).dispose();
    expect(reg.agentActions.list().map((a) => a.label)).toEqual(['Stop']);
    expect(logs[0]).toContain('fleet.stop');
  });

  test('extras are cached until the state, the registries, or the badge change', () => {
    const reg = new Registries();
    let calls = 0;
    reg.agentActions.register({ id: 'x.a', label: 'A', when: () => { calls += 1; return true; }, run: () => undefined });
    const cache = new ExtrasCache();
    const state = { ...EMPTY_FLEET, agents: { s1: agent('s1') } };
    const badge = { shipped: 0, successPercent: null, streak: 0, agentMs: 0 };
    const safe = new SafeCaller(log);
    cache.get(state, reg, { ...badge }, safe);
    cache.get(state, reg, { ...badge }, safe);
    expect(calls).toBe(1);
    reg.agentActions.register({ id: 'x.b', label: 'B', when: () => true, run: () => undefined });
    cache.get(state, reg, badge, safe);
    expect(calls).toBe(2);
  });

  test('a throwing or disposed badge stat is not shown; others still are', () => {
    const reg = new Registries();
    reg.badgeStats.register({ id: 'x.bad', label: 'Bad', value: () => { throw new Error('x'); } });
    const d = reg.badgeStats.register({ id: 'x.gone', label: 'Gone', value: () => 'v' });
    reg.badgeStats.register({ id: 'x.ok', label: 'Ok', value: () => '1' });
    d.dispose();
    expect(computeExtras({ ...EMPTY_FLEET }, reg, { shipped: 0, successPercent: null, streak: 0, agentMs: 0 }, new SafeCaller(log)).stats).toEqual([{ id: 'x.ok', label: 'Ok', value: '1' }]);
  });
});

describe('the service as a source (follow-up)', () => {
  const noop = { dispose: () => undefined };
  const apiAgent = (id: string) => ({ id, kind: 'session' as const, sessionId: id, name: id, repo: { name: 'r', root: '/r' }, place: { kind: 'branch' as const, name: 'm', path: '/r' }, startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [] });

  test('the service source passes the service agents through untouched; add-on agents are prefixed', () => {
    const reg = new Registries();
    reg.agentSources.register({ id: 'fleet.service', agents: () => [], onDidChange: () => noop });
    reg.agentSources.register({ id: 'x.src', agents: () => [apiAgent('a')], onDidChange: () => noop });
    const s1 = { ...agent('s1'), turnStartedAt: 5, activity: [1, 2] };
    const meta = { ...EMPTY_FLEET, today: { day: 'd', shipped: 2, failed: 0, agentMs: 0 }, agents: { s1 } };
    const s = withSources(meta, reg, new SafeCaller(log));
    expect(Object.keys(s.agents).sort()).toEqual(['s1', 'x.src:a']);
    expect(s.agents['s1']).toBe(s1);
    expect(s.today.shipped).toBe(2);
    expect(reg.isSourceAgent('s1')).toBe(false);
    expect(reg.isSourceAgent('x.src:a')).toBe(true);
  });

  test('built-in sources are not watched (Fleet core follows the connection itself), add-on sources are', () => {
    const reg = new Registries();
    let fireService: () => void = () => undefined;
    let fireAddon: () => void = () => undefined;
    reg.agentSources.register({ id: 'fleet.service', agents: () => [], onDidChange: (l) => { fireService = l; return noop; } });
    reg.agentSources.register({ id: 'x.src', agents: () => [], onDidChange: (l) => { fireAddon = l; return noop; } });
    let heard = 0;
    const w = watchSources(reg, () => { heard += 1; });
    fireService();
    fireAddon();
    expect(heard).toBe(1);
    w.dispose();
  });

  test('with no service state yet, add-on agents still make a view', () => {
    const reg = new Registries();
    reg.agentSources.register({ id: 'x.src', agents: () => [apiAgent('a')], onDidChange: () => noop });
    expect(Object.keys(composeView(undefined, reg, new SafeCaller(log))?.agents ?? {})).toEqual(['x.src:a']);
    expect(composeView(undefined, new Registries(), new SafeCaller(log))).toBeUndefined();
  });

  test('without the service source, add-on agents still show', () => {
    const reg = new Registries();
    const d = reg.agentSources.register({ id: 'fleet.service', agents: () => [apiAgent('s1')], onDidChange: () => noop });
    reg.agentSources.register({ id: 'x.src', agents: () => [apiAgent('a')], onDidChange: () => noop });
    d.dispose();
    expect(Object.keys(withSources({ ...EMPTY_FLEET }, reg, new SafeCaller(log)).agents)).toEqual(['x.src:a']);
  });
});
