import { describe, expect, it } from 'vitest';
import { defaultStates, listView, type Usage } from './list.js';
import { parseQuery } from './query.js';
import type { ScopeSettings } from '@herd/claude-cli';
import { buildUnits, type Kind, type Unit } from './unit.js';

const EMPTY: ScopeSettings = { enabledPlugins: {}, skillOverrides: {}, deniedAgents: [], deniedSkills: [], widerSkillRules: [] };

function unit(over: Partial<Unit> & { name: string }): Unit {
  const kind: Kind = over.kind ?? 'skill';
  return { id: `${kind}:${over.name}`, kind, description: '', installed: true, segments: { user: 'on' }, effective: true, switchable: 'yes', usageKey: `${kind}:${over.name}`, favorite: false, ...over };
}

declare const performance: { now(): number };

const q = (line: string) => parseQuery(line);
const ALL = ['active', 'inactive', 'not-installed'] as const;
const names = (rows: readonly { unit: Unit }[]) => rows.map((r) => r.unit.name);
const withStates = (line: string) => ({ ...q(line), states: [...ALL] });

describe('listView', () => {
  it('a hook name finds its plugin', () => {
    const units = [unit({ name: 'superpowers', kind: 'plugin', hooks: ['SessionStart'] }), unit({ name: 'other', kind: 'plugin' })];
    expect(names(listView(units, withStates('SessionStart'), null, null).rest)).toEqual(['superpowers']);
    expect(defaultStates(units, 'sessionstart')).toEqual(['active', 'inactive']);
  });

  it('own units on by default count as Active', () => {
    const units = buildUnits(
      { installed: [], available: [], details: {}, scopes: { user: EMPTY, project: EMPTY, local: EMPTY }, ownSkills: [{ name: 'pr', description: '', scope: 'user', path: '/h/s/pr/SKILL.md' }], ownAgents: [{ name: 'helper', description: '', scope: 'user', path: '/h/a/helper.md' }], ownMcp: [], disabledMcp: [], favorites: [], web: { marketplaces: new Map(), manifests: new Map() } },
      'per-entry',
    );
    const view = listView(units, q(''), null, null);
    expect(view.counts.states.active).toBe(2);
    expect(view.counts.states.inactive).toBe(0);
    expect(names(listView(units, q('is:active'), null, null).rest)).toEqual(['helper', 'pr']);
  });

  it('non-matching units are gone', () => {
    const units = [unit({ name: 'review' }), unit({ name: 'other', description: 'something' })];
    const view = listView(units, withStates('jibrish'), null, null);
    expect(view.rest).toHaveLength(0);
    expect(view.favorites).toHaveLength(0);
  });

  it('best match: exact 100, prefix 80, substring 60, description word 30, ties to favorites then active', () => {
    const units = [
      unit({ name: 'my-review-tool' }),
      unit({ name: 'reviewer' }),
      unit({ name: 'review' }),
      unit({ name: 'zzz', description: 'Does a review of code' }),
      unit({ name: 'aaa-review', effective: false }),
      unit({ name: 'bbb-review' }),
    ];
    const view = listView(units, withStates('review'), null, null);
    expect(view.sort).toBe('best');
    expect(view.rest.map((r) => [r.unit.name, r.score])).toEqual([
      ['review', 100],
      ['reviewer', 80],
      ['bbb-review', 60],
      ['my-review-tool', 60],
      ['aaa-review', 60],
      ['zzz', 30],
    ]);
    const fav = [unit({ name: 'x-review' }), unit({ name: 'a-review', favorite: true, effective: false })];
    const tie = listView(fav, withStates('review'), 'best', null);
    expect(names(tie.favorites)).toEqual(['a-review']);
    expect(names(tie.rest)).toEqual(['x-review']);
  });

  it('multi-word text matches hyphenated names by token', () => {
    const units = [unit({ name: 'code-review' })];
    const score = (text: string) => listView(units, withStates(text), null, null).rest.map((r) => r.score);
    expect(score('code review')).toEqual([50]);
    expect(score('review code')).toEqual([50]);
    expect(score('code jibrish')).toEqual([]);
  });

  it('multi-word text spread over name tokens and description scores 30', () => {
    const units = [unit({ name: 'code-tool', description: 'Helps with review' })];
    expect(listView(units, withStates('code review'), null, null).rest.map((r) => r.score)).toEqual([30]);
  });

  it('chip counts ignore their own group', () => {
    const units = [
      unit({ name: 'a', kind: 'skill' }),
      unit({ name: 'b', kind: 'agent' }),
      unit({ name: 'c', kind: 'skill', effective: false }),
      unit({ name: 'd', kind: 'plugin', installed: false, effective: null, segments: {} }),
    ];
    const view = listView(units, { ...q('type:skill'), states: ['active'] }, null, null);
    expect(names(view.rest)).toEqual(['a']);
    expect(view.counts.kinds).toEqual({ all: 2, plugin: 0, skill: 1, mcp: 0, agent: 1 });
    expect(view.counts.states).toEqual({ active: 1, inactive: 1, 'not-installed': 0 });
  });

  it('an empty kinds list means All', () => {
    const units = [unit({ name: 'a' }), unit({ name: 'b', kind: 'agent' })];
    expect(listView(units, withStates(''), null, null).rest).toHaveLength(2);
  });

  it('plugin: filter narrows skills to that plugin', () => {
    const units = [
      unit({ name: 'caveman', kind: 'plugin' }),
      unit({ name: 'compress', plugin: 'caveman' }),
      unit({ name: 'other', plugin: 'superpowers' }),
      unit({ name: 'mine' }),
    ];
    const view = listView(units, withStates('plugin:caveman'), 'az', null);
    expect(names(view.rest)).toEqual(['caveman', 'compress']);
  });

  it('marketplace: filter narrows skills by their plugin marketplace', () => {
    const units = [
      unit({ name: 'caveman', kind: 'plugin', marketplace: 'official' }),
      unit({ name: 'compress', plugin: 'caveman' }),
      unit({ name: 'sp', kind: 'plugin', marketplace: 'other' }),
      unit({ name: 'plan', plugin: 'sp', marketplace: 'other' }),
      unit({ name: 'mine' }),
    ];
    const view = listView(units, withStates('marketplace:official'), 'az', null);
    expect(names(view.rest)).toEqual(['caveman', 'compress']);
  });

  it('scope: filter keeps units with an on, off or locked segment in that scope', () => {
    const units = [
      unit({ name: 'a', segments: { user: 'on', project: 'off' } }),
      unit({ name: 'b', segments: { user: 'on', project: 'unset' } }),
      unit({ name: 'c', segments: { project: 'locked' } }),
    ];
    expect(names(listView(units, withStates('scope:project'), 'az', null).rest)).toEqual(['a', 'c']);
  });

  it('favorites split out and follow the same order', () => {
    const units = [unit({ name: 'c' }), unit({ name: 'b', favorite: true }), unit({ name: 'a', favorite: true }), unit({ name: 'd' })];
    const view = listView(units, withStates(''), 'az', null);
    expect(names(view.favorites)).toEqual(['a', 'b']);
    expect(names(view.rest)).toEqual(['c', 'd']);
    expect(names(listView(units, withStates('is:fav'), 'az', null).rest)).toEqual([]);
    expect(names(listView(units, withStates('is:fav'), 'az', null).favorites)).toEqual(['a', 'b']);
  });

  it('az sorts by name with no metric; default without text is az', () => {
    const units = [unit({ name: 'b' }), unit({ name: 'A' }), unit({ name: 'c' })];
    const view = listView(units, withStates(''), null, null);
    expect(view.sort).toBe('az');
    expect(names(view.rest)).toEqual(['A', 'b', 'c']);
  });

  it('popularity: counts desc, skills use their plugin count, missing last with a dash', () => {
    const units = [
      unit({ name: 'none' }),
      unit({ name: 'small', kind: 'plugin', installCount: 12 }),
      unit({ name: 'big', kind: 'plugin', installCount: 3474 }),
      unit({ name: 'part', plugin: 'big' }),
    ];
    const rows = listView(units, withStates(''), 'popularity', null).rest;
    expect(rows.map((r) => [r.unit.name, r.metric])).toEqual([
      ['big', '3,474 installs'],
      ['part', '3,474 installs'],
      ['small', '12 installs'],
      ['none', '—'],
    ]);
  });

  it('most-used: a plugin sums its parts and its own key; null usage shows a dash', () => {
    const units = [
      unit({ name: 'caveman', kind: 'plugin', usageKey: 'plugin:caveman' }),
      unit({ name: 'compress', plugin: 'caveman', usageKey: 'skill:caveman:compress' }),
      unit({ name: 'review', plugin: 'caveman', usageKey: 'skill:caveman:review' }),
      unit({ name: 'solo', usageKey: 'skill:solo' }),
    ];
    const usage: Usage = { counts: { 'skill:caveman:compress': 5, 'skill:caveman:review': 4, 'plugin:caveman': 3, 'skill:solo': 7 }, partial: false };
    const rows = listView(units, withStates(''), 'most-used', usage).rest;
    expect(rows.map((r) => [r.unit.name, r.metric])).toEqual([
      ['caveman', '12 calls'],
      ['solo', '7 calls'],
      ['compress', '5 calls'],
      ['review', '4 calls'],
    ]);
    const none = listView(units, withStates(''), 'most-used', null).rest;
    expect(none.every((r) => r.metric === '—')).toBe(true);
  });

  it('cost: heaviest first, missing last, metric in tokens', () => {
    const units = [unit({ name: 'none' }), unit({ name: 'small', cost: 850 }), unit({ name: 'big', cost: 1234 })];
    const rows = listView(units, withStates(''), 'cost', null).rest;
    expect(rows.map((r) => [r.unit.name, r.metric])).toEqual([['big', '~1.2k tok'], ['small', '~850 tok'], ['none', '—']]);
  });

  it('least-used: active units with 0 calls only, heaviest cost first', () => {
    const units = [
      unit({ name: 'light', cost: 10, usageKey: 'skill:light' }),
      unit({ name: 'heavy', cost: 900, usageKey: 'skill:heavy' }),
      unit({ name: 'used', cost: 500, usageKey: 'skill:used' }),
      unit({ name: 'off', cost: 999, effective: false, usageKey: 'skill:off' }),
    ];
    const usage: Usage = { counts: { 'skill:used': 2 }, partial: false };
    const rows = listView(units, withStates(''), 'least-used', usage).rest;
    expect(rows.map((r) => [r.unit.name, r.metric])).toEqual([['heavy', '~900 tok'], ['light', '~10 tok']]);
    expect(listView(units, withStates(''), 'least-used', null).rest).toHaveLength(0);
  });

  it('recent: addedAt newest first with the date as metric', () => {
    const units = [
      unit({ name: 'old', addedAt: '2026-01-02T00:00:00Z' }),
      unit({ name: 'new', addedAt: '2026-11-28T10:00:00Z' }),
      unit({ name: 'never' }),
    ];
    const rows = listView(units, withStates(''), 'recent', null).rest;
    expect(rows.map((r) => [r.unit.name, r.metric])).toEqual([['new', '2026-11-28'], ['old', '2026-01-02'], ['never', '—']]);
  });

  it('not-installed turns on when no installed match', () => {
    const units = [unit({ name: 'review' }), unit({ name: 'zebra', installed: false, effective: null, segments: {} })];
    expect(defaultStates(units, 'review')).toEqual(['active', 'inactive']);
    expect(defaultStates(units, '')).toEqual(['active', 'inactive']);
    expect(defaultStates(units, 'zebra')).toEqual(['active', 'inactive', 'not-installed']);
  });

  it('6,000 units filter, score and sort under 50 ms', () => {
    const units: Unit[] = [];
    for (let i = 0; i < 6000; i++) {
      const kind: Kind = (['plugin', 'skill', 'mcp', 'agent'] as const)[i % 4] ?? 'skill';
      units.push(unit({ name: `unit-${String(i)}-review`, kind, description: `Helps with task number ${String(i)} and code review`, ...(i % 3 === 0 ? { plugin: `p${String(i % 50)}` } : {}), usageKey: `${kind}:u${String(i)}`, cost: i, installCount: i }));
    }
    const usage: Usage = { counts: Object.fromEntries(units.slice(0, 2000).map((u) => [u.usageKey, 3])), partial: false };
    const query = withStates('review');
    const times: number[] = [];
    for (let run = 0; run < 5; run++) {
      const start = performance.now();
      listView(units, query, 'most-used', usage);
      listView(units, query, null, usage);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    expect(times[2]).toBeLessThan(50);
  });
});
