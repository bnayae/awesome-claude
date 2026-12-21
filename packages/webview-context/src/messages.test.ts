import type { Unit } from '@herd/context-model';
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
  test('accepts a unit with block', () => {
    const data = { type: 'data', units: [{ ...unit, block: { user: 'unset', project: 'off' } }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0, scopeErrors: {} };
    expect(parseToWebview(data)).toEqual(data);
  });

  test('accepts data, ui and busy', () => {
    const data = { type: 'data', units: [unit], usage: { counts: { a: 1 }, partial: false }, repos: ['/r'], repo: '/r', notes: ['n'], refreshedAt: 5, scopeErrors: { project: 'bad json' } };
    expect(parseToWebview(data)).toEqual(data);
    const { scopeErrors: _omitted, ...bare } = data;
    expect(parseToWebview(bare)).toEqual({ ...bare, scopeErrors: {} });
    expect(parseToWebview({ type: 'data', units: [], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 })).not.toBeNull();
    expect(parseToWebview({ type: 'ui', ui })).toEqual({ type: 'ui', ui });
    expect(parseToWebview({ type: 'busy', unitId: 'x', busy: true })).toEqual({ type: 'busy', unitId: 'x', busy: true });
    const failed = { type: 'data', units: [{ ...unit, detailsError: true, hooks: ['SessionStart'] }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0, scopeErrors: {} };
    expect(parseToWebview(failed)).toEqual(failed);
  });
  test('rejects unknown types and malformed bodies', () => {
    expect(parseToWebview({ type: 'nope' })).toBeNull();
    expect(parseToWebview(null)).toBeNull();
    expect(parseToWebview('data')).toBeNull();
    expect(parseToWebview({ type: 'ui', ui: { ...ui, sort: 'bogus' } })).toBeNull();
    expect(parseToWebview({ type: 'ui', ui: { line: 1 } })).toBeNull();
    expect(parseToWebview({ type: 'busy', unitId: 'x' })).toBeNull();
    expect(parseToWebview({ type: 'places', unitId: 'x', places: [], notes: [] })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [{ ...unit, kind: 'hook' }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [{ ...unit, segments: { user: 'maybe' } }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0, scopeErrors: { project: 3 } })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [], usage: null, repos: [1], repo: null, notes: [], refreshedAt: 0 })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [{ ...unit, block: { project: 'on' } }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [{ ...unit, block: { nowhere: 'off' } }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 })).toBeNull();
    expect(parseToWebview({ type: 'data', units: [{ ...unit, hooks: [1] }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0 })).toBeNull();
  });
});

describe('parseFromWebview', () => {
  test('accepts every message of the contract', () => {
    const ok: unknown[] = [
      { type: 'ready' },
      { type: 'ui', ui },
      { type: 'set', unitId: 'u', scope: 'local', target: 'unset' },
      { type: 'favorite', unitId: 'u' },
      { type: 'add', unitId: 'u', scope: 'project', repo: '/r' },
      { type: 'add', unitId: 'u', scope: 'user', repo: null },
      { type: 'repo', repo: null },
      { type: 'repo', repo: '/r' },
      { type: 'add-repo' },
      { type: 'refresh' },
      { type: 'import-usage' },
    ];
    for (const m of ok) expect(parseFromWebview(m)).toEqual(m);
  });
  test('rejects the removed Move, Places and Clear messages', () => {
    expect(parseFromWebview({ type: 'move', unitId: 'x', from: 'user', to: 'project', repo: null })).toBeNull();
    expect(parseFromWebview({ type: 'places', unitId: 'x' })).toBeNull();
    expect(parseFromWebview({ type: 'clear', unitId: 'x', places: [] })).toBeNull();
  });
  test('rejects the removed toggle message', () => {
    expect(parseFromWebview({ type: 'toggle', unitId: 'u', scope: 'user' })).toBeNull();
  });
  test('rejects unknown types and bad fields', () => {
    for (const m of [{ type: 'nope' }, { type: 'set', unitId: 'u', scope: 'managed', target: 'on' }, { type: 'set', unitId: 'u', scope: 'user', target: 'maybe' }, { type: 'set', unitId: 'u', scope: 'user' }, { type: 'add', unitId: 'u', scope: 'user' }, { type: 'repo' }, 5, null]) {
      expect(parseFromWebview(m)).toBeNull();
    }
  });
});

describe('note message', () => {
  test('parses an ok or error note', () => {
    const note = { type: 'note', unitId: 'x', kind: 'ok', text: 't' };
    expect(parseToWebview(note)).toEqual(note);
    expect(parseToWebview({ ...note, kind: 'error' })).toEqual({ ...note, kind: 'error' });
  });
  test('rejects an unknown kind or a missing field', () => {
    expect(parseToWebview({ type: 'note', unitId: 'x', kind: 'loud', text: 't' })).toBeNull();
    expect(parseToWebview({ type: 'note', kind: 'ok', text: 't' })).toBeNull();
    expect(parseToWebview({ type: 'note', unitId: 'x', kind: 'ok' })).toBeNull();
  });
});

describe('dropped message', () => {
  test('the host parses it', () => {
    expect(parseFromWebview({ type: 'dropped', messageType: 'data' })).toEqual({ type: 'dropped', messageType: 'data' });
    expect(parseFromWebview({ type: 'dropped' })).toBeNull();
  });
});
