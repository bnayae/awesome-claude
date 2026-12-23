import { describe, expect, it } from 'vitest';
import { DEFAULT_UI } from '@herd/webview-context';
import { CatalogStore, type Memento } from './store.js';

function memento(): Memento & { readonly data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: (key) => data.get(key),
    update: (key, value) => {
      data.set(key, JSON.parse(JSON.stringify(value)));
      return Promise.resolve();
    },
  };
}

describe('CatalogStore', () => {
  it('starts with defaults', () => {
    const store = new CatalogStore(memento());
    expect(store.favorites()).toEqual([]);
    expect(store.ui()).toEqual(DEFAULT_UI);
    expect(store.repos()).toEqual([]);
    expect(store.availableCache().get()).toBeUndefined();
    expect(store.detailsCache().get('x@1')).toBeUndefined();
  });

  it('keeps favorites, ui and repos, with the context. key prefix', () => {
    const m = memento();
    const store = new CatalogStore(m);
    expect(store.toggleFavorite('plugin:a@m')).toEqual(['plugin:a@m']);
    expect(store.toggleFavorite('plugin:a@m')).toEqual([]);
    store.toggleFavorite('skill:own/user/pr');
    store.setUi({ line: 'git', sort: 'az', favoritesOpen: false, expanded: null });
    store.addRepo('/r/a');
    store.addRepo('/r/a');
    expect(store.favorites()).toEqual(['skill:own/user/pr']);
    expect(store.ui()).toEqual({ line: 'git', sort: 'az', favoritesOpen: false, expanded: null });
    expect(store.repos()).toEqual(['/r/a']);
    expect([...m.data.keys()].every((k) => k.startsWith('context.'))).toBe(true);
  });

  it('round-trips the available list and plugin details', () => {
    const store = new CatalogStore(memento());
    store.availableCache().set(5, [{ id: 'a@m', name: 'a', description: 'd', marketplace: 'm', installCount: 3 }]);
    expect(store.availableCache().get()).toEqual({ at: 5, list: [{ id: 'a@m', name: 'a', description: 'd', marketplace: 'm', installCount: 3 }] });
    const details = { name: 'a', version: '1', description: 'd', skills: ['s'], agents: [], hooks: [], mcpServers: [], alwaysOn: 10, parts: { s: { alwaysOn: 10, onInvoke: 20 } } };
    store.detailsCache().set('a@m@1', details);
    expect(store.detailsCache().get('a@m@1')).toEqual(details);
  });

  it('keeps web in the available list, and reads an older record as missing', () => {
    const m = memento();
    const store = new CatalogStore(m);
    const row = { id: 'a@m', name: 'a', description: 'd', marketplace: 'm', web: 'https://github.com/o/a' };
    store.availableCache().set(5, [row]);
    expect(store.availableCache().get()).toEqual({ at: 5, list: [row] });
    m.data.set('context.available', { at: 5, list: [row] });
    expect(store.availableCache().get()).toBeUndefined();
  });

  it('drops a stored web that is not https', () => {
    const m = memento();
    const base = { name: 'a', description: 'd', marketplace: 'm' };
    m.data.set('context.available', {
      v: 2,
      at: 5,
      list: [
        { id: 'a@m', ...base, web: 'http://x.y' },
        { id: 'b@m', ...base, web: 'javascript:alert(1)' },
      ],
    });
    const store = new CatalogStore(m);
    expect(store.availableCache().get()).toEqual({
      at: 5,
      list: [
        { id: 'a@m', ...base },
        { id: 'b@m', ...base },
      ],
    });
  });

  it('treats a damaged value as missing', () => {
    const m = memento();
    m.data.set('context.available', { at: 'x', list: 3 });
    m.data.set('context.ui', 'junk');
    m.data.set('context.details.a@m@1', { name: 1 });
    const store = new CatalogStore(m);
    expect(store.availableCache().get()).toBeUndefined();
    expect(store.ui()).toEqual(DEFAULT_UI);
    expect(store.detailsCache().get('a@m@1')).toBeUndefined();
  });

  it('moves an old part favorite when exactly one unit matches', () => {
    const m = memento();
    m.data.set('context.favorites', ['skill:mp/wizard', 'plugin:mp@official', 'skill:own/user/pr']);
    const store = new CatalogStore(m);
    const moved = ['skill:mp@official/wizard', 'plugin:mp@official', 'skill:own/user/pr'];
    expect(store.migrateFavorites(['plugin:mp@official', 'skill:mp@official/wizard'])).toEqual(moved);
    expect(store.favorites()).toEqual(moved);
  });

  it('keeps an old part favorite when two units match, or none', () => {
    const m = memento();
    m.data.set('context.favorites', ['skill:mp/wizard']);
    const store = new CatalogStore(m);
    expect(store.migrateFavorites(['skill:mp@official/wizard', 'skill:mp@other/wizard'])).toEqual(['skill:mp/wizard']);
    expect(store.migrateFavorites([])).toEqual(['skill:mp/wizard']);
    expect(store.favorites()).toEqual(['skill:mp/wizard']);
  });

  it('matches the part name exactly, also when it holds a slash', () => {
    const m = memento();
    m.data.set('context.favorites', ['skill:mp/a/b']);
    const store = new CatalogStore(m);
    expect(store.migrateFavorites(['skill:mp@official/x/a/b', 'skill:mp@official/a/b'])).toEqual(['skill:mp@official/a/b']);
  });
});
