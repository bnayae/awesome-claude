import { describe, expect, it } from 'vitest';
import type { Unit } from './unit.js';
import { webFor } from './web.js';

const unit = (over: Partial<Unit> & Pick<Unit, 'id' | 'kind' | 'name'>): Unit => ({ description: '', installed: true, segments: {}, effective: true, switchable: 'yes', usageKey: over.id, favorite: false, ...over });
const plugin = unit({ id: 'plugin:caveman@mk', kind: 'plugin', name: 'caveman', marketplace: 'mk', web: 'https://github.com/JuliusBrussee/caveman' });
const part = unit({ id: 'skill:caveman@mk/review', kind: 'skill', name: 'review', plugin: 'caveman', marketplace: 'mk' });
const twin = unit({ id: 'plugin:caveman@other', kind: 'plugin', name: 'caveman', marketplace: 'other', web: 'https://other.example/' });
const own = unit({ id: 'skill:own/user/pr', kind: 'skill', name: 'pr' });

describe('webFor', () => {
  it('a plugin gives its own page, a part its plugin page of the same marketplace', () => {
    expect(webFor(plugin, [twin, plugin, part])).toBe('https://github.com/JuliusBrussee/caveman');
    expect(webFor(part, [twin, plugin, part])).toBe('https://github.com/JuliusBrussee/caveman');
  });
  it('an own unit, and a part whose plugin is not listed, give none', () => {
    expect(webFor(own, [plugin, own])).toBeUndefined();
    expect(webFor(part, [part, twin])).toBeUndefined();
  });
});
