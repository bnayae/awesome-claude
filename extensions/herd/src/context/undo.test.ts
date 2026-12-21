import type { Unit } from '@herd/context-model';
import { describe, expect, it } from 'vitest';
import { RowRecords, undoPlan } from './undo.js';

function plugin(over: Partial<Unit> = {}): Unit {
  return { id: 'plugin:p@mk', kind: 'plugin', name: 'p', description: '', installed: true, segments: { user: 'on', project: 'unset', local: 'unset' }, effective: true, switchable: 'yes', usageKey: 'plugin:p', favorite: false, ...over };
}

function skillOf(id: string, block: NonNullable<Unit['block']>): Unit {
  return { id, kind: 'skill', name: 'wizard', plugin: 'mp', description: '', installed: true, segments: { user: 'on' }, effective: true, switchable: 'plugin-only', usageKey: 'skill:mp:wizard', favorite: false, block };
}

describe('RowRecords', () => {
  it('keeps the first value of a scope and reports the difference', () => {
    const r = new RowRecords();
    r.remember(plugin({ segments: { user: 'on', project: 'unset', local: 'unset' } }), 'project', '/r');
    r.remember(plugin({ segments: { user: 'on', project: 'off', local: 'unset' } }), 'project', '/r');
    expect(r.changes(plugin({ segments: { user: 'on', project: 'on', local: 'unset' } }), '/r')).toEqual([{ scope: 'project', from: 'on', to: 'unset' }]);
  });

  it('a row that matches its record again has no changes, and the record is gone', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    expect(r.changes(plugin({ segments: { user: 'on', project: 'off', local: 'unset' } }), '/r')).toHaveLength(1);
    expect(r.changes(plugin(), '/r')).toEqual([]);
    expect(r.changes(plugin({ segments: { user: 'on', project: 'on', local: 'unset' } }), '/r')).toEqual([]);
  });

  it('reports scopes in the order user, project, local', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'local', '/r');
    r.remember(plugin(), 'user', '/r');
    r.remember(plugin(), 'project', '/r');
    const now = plugin({ segments: { user: 'off', project: 'off', local: 'off' } });
    expect(r.changes(now, '/r').map((c) => c.scope)).toEqual(['user', 'project', 'local']);
  });

  it('a user scope record shows in every repository; a project record only in its own', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'user', '/r');
    r.remember(plugin(), 'project', '/r');
    const now = plugin({ segments: { user: 'off', project: 'off', local: 'unset' } });
    expect(r.changes(now, '/r').map((c) => c.scope)).toEqual(['user', 'project']);
    expect(r.changes(now, '/other').map((c) => c.scope)).toEqual(['user']);
    expect(r.changes(now, null).map((c) => c.scope)).toEqual(['user']);
  });

  it('records a block from unit.block, and two rows that share one rule report the same change', () => {
    const r = new RowRecords();
    const a = (project: 'off' | 'unset') => skillOf('skill:mp@a/wizard', { project });
    const b = (project: 'off' | 'unset') => skillOf('skill:mp@b/wizard', { project });
    r.remember(a('unset'), 'project', '/r');
    expect(r.changes(a('off'), '/r')).toEqual([{ scope: 'project', from: 'off', to: 'unset' }]);
    expect(r.changes(b('off'), '/r')).toEqual([{ scope: 'project', from: 'off', to: 'unset' }]);
  });

  it('a block scope missing from the block counts as not set', () => {
    const r = new RowRecords();
    r.remember(skillOf('skill:mp@a/wizard', {}), 'project', '/r');
    expect(r.changes(skillOf('skill:mp@a/wizard', { project: 'off' }), '/r')).toEqual([{ scope: 'project', from: 'off', to: 'unset' }]);
  });

  it('never records a locked value', () => {
    const r = new RowRecords();
    r.remember(plugin({ segments: { user: 'locked' } }), 'user', '/r');
    expect(r.changes(plugin({ segments: { user: 'off' } }), '/r')).toEqual([]);
  });

  it('forget drops a unit in every repository', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    r.remember(plugin(), 'project', '/other');
    r.remember(plugin(), 'user', '/r');
    r.forget(plugin());
    const now = plugin({ segments: { user: 'off', project: 'off', local: 'unset' } });
    expect(r.changes(now, '/r')).toEqual([]);
    expect(r.changes(now, '/other')).toEqual([]);
  });

  it('a record made before + Add is gone after forget, so Undo offers nothing', () => {
    const r = new RowRecords();
    const notInstalled = plugin({ installed: false, segments: {}, effective: null });
    r.remember(notInstalled, 'user', '/r');
    r.forget(notInstalled);
    expect(r.changes(plugin(), '/r')).toEqual([]);
  });

  it('forgetting one unit leaves the records of others', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'user', '/r');
    r.remember(plugin({ id: 'plugin:q@mk', name: 'q' }), 'user', '/r');
    r.forget(plugin());
    expect(r.changes(plugin({ id: 'plugin:q@mk', name: 'q', segments: { user: 'off' } }), '/r')).toHaveLength(1);
  });
});

describe('undoPlan', () => {
  it('adds the reason for a recorded value that cannot be written now', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    const now = plugin({ switchable: 'read-only', segments: { user: 'on', project: 'off', local: 'unset' } });
    const plan = undoPlan(r, now, '/r', {});
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ scope: 'project', from: 'off', to: 'unset' });
    expect(plan[0]?.cannot).toEqual(expect.any(String));
  });

  it('a block recorded as blocked at user scope cannot be restored, a project one can', () => {
    const r = new RowRecords();
    const before = skillOf('skill:mp@a/wizard', { user: 'off', project: 'off' });
    r.remember(before, 'user', '/r');
    r.remember(before, 'project', '/r');
    const now = skillOf('skill:mp@a/wizard', { user: 'unset', project: 'unset' });
    const plan = undoPlan(r, now, '/r', {});
    expect(plan.map((c) => [c.scope, c.cannot !== undefined])).toEqual([
      ['user', true],
      ['project', false],
    ]);
  });

  it('a scope file error is a reason', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    const now = plugin({ segments: { user: 'on', project: 'off', local: 'unset' } });
    expect(undoPlan(r, now, '/r', { project: 'Cannot change project settings: bad json' })[0]?.cannot).toContain('bad json');
  });
});
