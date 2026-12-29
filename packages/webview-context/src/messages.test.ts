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
    const data = { type: 'data', units: [{ ...unit, block: { user: 'unset', project: 'off' } }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0, scopeErrors: {}, undo: {}, userFile: '~/.claude/settings.json' };
    expect(parseToWebview(data)).toEqual(data);
  });

  test('accepts a unit with blockedBy, and rejects a bad one', () => {
    const data = { type: 'data', units: [{ ...unit, block: { user: 'off' }, blockedBy: { user: 'Skill(*)' } }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0, scopeErrors: {}, undo: {}, userFile: '~/.claude/settings.json' };
    expect(parseToWebview(data)).toEqual(data);
    expect(parseToWebview({ ...data, units: [{ ...unit, blockedBy: { user: 3 } }] })).toBeNull();
    expect(parseToWebview({ ...data, units: [{ ...unit, blockedBy: { nowhere: 'Skill' } }] })).toBeNull();
  });

  test('accepts a unit with web, and drops a web that is not a string', () => {
    const data = { type: 'data', units: [{ ...unit, web: 'https://github.com/o/r' }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0, scopeErrors: {}, undo: {}, userFile: '~/.claude/settings.json' };
    expect(parseToWebview(data)).toEqual(data);
    const bad = parseToWebview({ ...data, units: [{ ...unit, web: 3 }] });
    expect(bad?.type === 'data' ? bad.units[0] : undefined).not.toHaveProperty('web');
  });

  test('accepts data, ui and busy', () => {
    const data = { type: 'data', units: [unit], usage: { counts: { a: 1 }, partial: false }, repos: ['/r'], repo: '/r', notes: ['n'], refreshedAt: 5, scopeErrors: { project: 'bad json' }, undo: {}, userFile: '~/.claude/settings.json' };
    expect(parseToWebview(data)).toEqual(data);
    const { scopeErrors: _omitted, undo: _noUndo, ...bare } = data;
    expect(parseToWebview(bare)).toEqual({ ...bare, scopeErrors: {}, undo: {} });
    expect(parseToWebview({ type: 'data', units: [], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0, userFile: '/x/cfg/settings.json' })).not.toBeNull();
    expect(parseToWebview({ type: 'ui', ui })).toEqual({ type: 'ui', ui });
    expect(parseToWebview({ type: 'busy', unitId: 'x', busy: true })).toEqual({ type: 'busy', unitId: 'x', busy: true });
    const failed = { type: 'data', units: [{ ...unit, detailsError: true, hooks: ['SessionStart'] }], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0, scopeErrors: {}, undo: {}, userFile: '~/.claude/settings.json' };
    expect(parseToWebview(failed)).toEqual(failed);
  });
  test('a data message without a string userFile is rejected', () => {
    const data = { type: 'data', units: [], usage: null, repos: [], repo: null, notes: [], refreshedAt: 0, scopeErrors: {}, undo: {} };
    expect(parseToWebview(data)).toBeNull();
    expect(parseToWebview({ ...data, userFile: 3 })).toBeNull();
    expect(parseToWebview({ ...data, userFile: '/x/cfg/settings.json' })).toEqual({ ...data, userFile: '/x/cfg/settings.json' });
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
      { type: 'set', unitId: 'u', scope: 'local', target: 'unset', repo: '/r' },
      { type: 'set', unitId: 'u', scope: 'user', target: 'on', repo: null },
      { type: 'favorite', unitId: 'u' },
      { type: 'add', unitId: 'u', scope: 'project', repo: '/r' },
      { type: 'add', unitId: 'u', scope: 'user', repo: null },
      { type: 'repo', repo: null },
      { type: 'repo', repo: '/r' },
      { type: 'add-repo' },
      { type: 'refresh' },
      { type: 'import-usage' },
      { type: 'undo', unitId: 'x', repo: null },
      { type: 'undo', unitId: 'x', repo: '/r' },
    ];
    for (const m of ok) expect(parseFromWebview(m)).toEqual(m);
  });
  test('open-link carries a unit id only', () => {
    expect(parseFromWebview({ type: 'open-link', unitId: 'plugin:a@m' })).toEqual({ type: 'open-link', unitId: 'plugin:a@m' });
    expect(parseFromWebview({ type: 'open-link' })).toBeNull();
    const withUrl = parseFromWebview({ type: 'open-link', unitId: 'plugin:a@m', url: 'https://evil.example' });
    expect(withUrl).toEqual({ type: 'open-link', unitId: 'plugin:a@m' });
    expect(withUrl).not.toHaveProperty('url');
  });
  test('open-docs takes a known section only, and never an address', () => {
    expect(parseFromWebview({ type: 'open-docs', section: 'context', url: 'https://evil.example' })).toEqual({ type: 'open-docs', section: 'context' });
    for (const section of [undefined, 'nope', 'toString', 'https://evil.example', 3]) expect(parseFromWebview({ type: 'open-docs', section })).toBeNull();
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
    for (const m of [{ type: 'nope' }, { type: 'set', unitId: 'u', scope: 'managed', target: 'on', repo: null }, { type: 'set', unitId: 'u', scope: 'user', target: 'maybe', repo: null }, { type: 'set', unitId: 'u', scope: 'user', repo: null }, { type: 'set', unitId: 'u', scope: 'user', target: 'on' }, { type: 'set', unitId: 'u', scope: 'user', target: 'on', repo: 5 }, { type: 'add', unitId: 'u', scope: 'user' }, { type: 'repo' }, 5, null]) {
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

describe('undo', () => {
  const data = { type: 'data', units: [], usage: null, repos: [], repo: null, notes: [], refreshedAt: 1, scopeErrors: {}, userFile: '~/.claude/settings.json' };
  test('a data message with undo round-trips', () => {
    const undo = { u1: [{ scope: 'project', from: 'off', to: 'unset' }, { scope: 'user', from: 'on', to: 'off', cannot: 'why' }] };
    expect(parseToWebview({ ...data, undo })).toEqual({ ...data, undo });
  });
  test('a data message without undo has an empty map', () => {
    expect(parseToWebview(data)).toEqual({ ...data, undo: {} });
  });
  test('a bad value, scope or shape gives null', () => {
    for (const change of [{ scope: 'project', from: 'off', to: 'other' }, { scope: 'project', from: 'locked', to: 'on' }, { scope: 'managed', from: 'off', to: 'on' }, { scope: 'project', from: 'off', to: 'on', cannot: 5 }, { scope: 'project', from: 'off' }]) {
      expect(parseToWebview({ ...data, undo: { u1: [change] } })).toBeNull();
    }
    expect(parseToWebview({ ...data, undo: { u1: 'x' } })).toBeNull();
    expect(parseToWebview({ ...data, undo: [] })).toBeNull();
  });
  test('the host parses undo and rejects a missing unit id', () => {
    expect(parseFromWebview({ type: 'undo', unitId: 'x', repo: null })).toEqual({ type: 'undo', unitId: 'x', repo: null });
    expect(parseFromWebview({ type: 'undo', repo: null })).toBeNull();
    expect(parseFromWebview({ type: 'undo', unitId: 'x' })).toBeNull();
  });
});
