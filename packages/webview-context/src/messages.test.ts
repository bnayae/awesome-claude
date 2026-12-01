import type { Unit } from '@fleet/context-model';
import { describe, expect, test } from 'vitest';
import { parseFromWebview, parseToWebview } from './messages.js';

const unit: Unit = {
  id: 'plugin:caveman@marketplace',
  kind: 'plugin',
  name: 'caveman',
  description: 'Short answers',
  marketplace: 'marketplace',
  installed: true,
  segments: { user: 'on', project: 'unset' },
  effective: true,
  switchable: 'yes',
  cost: 120,
  usageKey: 'plugin:caveman',
  favorite: false,
};
const ui = { line: 'type:skill', sort: 'az', favoritesOpen: true, expanded: null };

describe('parseToWebview', () => {
  test('accepts data, ui and busy', () => {
    const data = { type: 'data', units: [unit], usage: { counts: { a: 1 }, partial: false }, repos: ['/r'], repo: '/r', notes: ['n'], refreshedAt: 5 };
    expect(parseToWebview(data)).toEqual(data);
    expect(parseToWebview({ type: 'data', units: [], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 })).not.toBeNull();
    expect(parseToWebview({ type: 'ui', ui })).toEqual({ type: 'ui', ui });
    expect(parseToWebview({ type: 'busy', unitId: 'x', busy: true })).toEqual({ type: 'busy', unitId: 'x', busy: true });
    const placesMsg = { type: 'places', unitId: 'x', places: [{ scope: 'project', repo: '/r', installed: true, enabled: null, action: 'claude plugin uninstall p@m --scope project' }], notes: ['n'] };
    expect(parseToWebview(placesMsg)).toEqual(placesMsg);
    const failed = { type: 'data', units: [{ ...unit, detailsError: true, hooks: ['SessionStart'] }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 };
    expect(parseToWebview(failed)).toEqual(failed);
  });
  test('rejects unknown types and malformed bodies', () => {
    expect(parseToWebview({ type: 'nope' })).toBeNull();
    expect(parseToWebview(null)).toBeNull();
    expect(parseToWebview('data')).toBeNull();
    expect(parseToWebview({ type: 'ui', ui: { ...ui, sort: 'bogus' } })).toBeNull();
    expect(parseToWebview({ type: 'ui', ui: { line: 1 } })).toBeNull();
    expect(parseToWebview({ type: 'busy', unitId: 'x' })).toBeNull();
    expect(parseToWebview({ type: 'places', unitId: 'x', places: [{ scope: 'user', repo: null, installed: 'yes', enabled: null, action: 'a' }], notes: [] })).toBeNull();
    expect(parseToWebview({ type: 'places', unitId: 'x', places: [], notes: null })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [{ ...unit, kind: 'hook' }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [{ ...unit, segments: { user: 'maybe' } }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [], usage: null, repos: [1], repo: null, notes: [], refreshedAt: 0 })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [{ ...unit, hooks: [1] }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 })).toBeNull();
  });
});

describe('parseFromWebview', () => {
  test('accepts every message of the contract', () => {
    const ok: unknown[] = [
      { type: 'ready' },
      { type: 'ui', ui },
      { type: 'toggle', unitId: 'u', scope: 'local' },
      { type: 'favorite', unitId: 'u' },
      { type: 'add', unitId: 'u', scope: 'project', repo: '/r' },
      { type: 'add', unitId: 'u', scope: 'user', repo: null },
      { type: 'move', unitId: 'u', from: 'user', to: 'project', repo: '/r' },
      { type: 'clear', unitId: 'u', places: [{ scope: 'user', repo: null }, { scope: 'local', repo: '/r' }] },
      { type: 'places', unitId: 'u' },
      { type: 'repo', repo: null },
      { type: 'repo', repo: '/r' },
      { type: 'add-repo' },
      { type: 'refresh' },
      { type: 'import-usage' },
    ];
    for (const m of ok) expect(parseFromWebview(m)).toEqual(m);
  });
  test('rejects unknown types and bad fields', () => {
    for (const m of [{ type: 'clear', unitId: 'u' }, { type: 'clear', unitId: 'u', places: [{ scope: 'managed', repo: null }] }, { type: 'clear', unitId: 'u', places: [{ scope: 'user' }] }, { type: 'places' }, { type: 'nope' }, { type: 'toggle', unitId: 'u', scope: 'managed' }, { type: 'toggle', scope: 'user' }, { type: 'move', unitId: 'u', from: 'user' }, { type: 'move', unitId: 'u', from: 'user', to: 'local' }, { type: 'add', unitId: 'u', scope: 'user' }, { type: 'repo' }, 5, null]) {
      expect(parseFromWebview(m)).toBeNull();
    }
  });
});
