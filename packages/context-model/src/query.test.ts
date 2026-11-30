import { describe, expect, it } from 'vitest';
import { formatQuery, parseQuery } from './query.js';

describe('parseQuery and formatQuery', () => {
  it('round-trip', () => {
    const line = 'review type:skill,agent is:active plugin:caveman';
    const q = parseQuery(line);
    expect(q).toEqual({ text: 'review', kinds: ['skill', 'agent'], states: ['active'], plugin: 'caveman', favOnly: false });
    expect(formatQuery(q)).toBe(line);
  });

  it('reads is:fav, marketplace and scope, and joins states with commas', () => {
    const q = parseQuery('is:inactive,not-installed,fav marketplace:official scope:local');
    expect(q).toEqual({ text: '', kinds: [], states: ['inactive', 'not-installed'], marketplace: 'official', scope: 'local', favOnly: true });
    expect(formatQuery(q)).toBe('is:inactive,not-installed,fav marketplace:official scope:local');
  });

  it('keeps unknown keys and invalid values in the text', () => {
    const q = parseQuery('foo:bar type:nothing hello');
    expect(q.text).toBe('foo:bar type:nothing hello');
    expect(q.kinds).toEqual([]);
  });
});
