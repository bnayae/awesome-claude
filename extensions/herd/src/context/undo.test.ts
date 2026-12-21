import type { Unit } from '@herd/context-model';
import { describe, expect, it } from 'vitest';
import type { UndoChange } from '@herd/webview-context';
import { applyUndo, RowRecords, undoMapFor, undoPlan } from './undo.js';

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

  it('a row that matches its record again has no changes, and a prune drops the record', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    expect(r.changes(plugin({ segments: { user: 'on', project: 'off', local: 'unset' } }), '/r')).toHaveLength(1);
    expect(r.changes(plugin(), '/r')).toEqual([]);
    r.prune(plugin(), '/r', {});
    expect(r.changes(plugin({ segments: { user: 'on', project: 'on', local: 'unset' } }), '/r')).toEqual([]);
  });

  it('changes never drops a record', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    expect(r.changes(plugin(), '/r')).toEqual([]);
    expect(r.changes(plugin({ segments: { user: 'on', project: 'off', local: 'unset' } }), '/r')).toHaveLength(1);
  });

  it('prune keeps the record of a scope with a scope error, and of another repository', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    r.remember(plugin(), 'local', '/r');
    r.prune(plugin(), '/r', { project: 'Cannot change project settings: bad json' });
    r.prune(plugin(), '/other', {});
    const now = plugin({ segments: { user: 'on', project: 'off', local: 'off' } });
    expect(r.changes(now, '/r').map((c) => c.scope)).toEqual(['project']);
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

  it('a block recorded at user scope can be restored, like a project one', () => {
    const r = new RowRecords();
    const before = skillOf('skill:mp@a/wizard', { user: 'off', project: 'off' });
    r.remember(before, 'user', '/r');
    r.remember(before, 'project', '/r');
    const now = skillOf('skill:mp@a/wizard', { user: 'unset', project: 'unset' });
    const plan = undoPlan(r, now, '/r', {});
    expect(plan.map((c) => [c.scope, c.cannot !== undefined])).toEqual([
      ['user', false],
      ['project', false],
    ]);
  });

  it('is pure: a unit that matches the record keeps the record', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    expect(undoPlan(r, plugin(), '/r', {})).toEqual([]);
    expect(r.changes(plugin({ segments: { user: 'on', project: 'off', local: 'unset' } }), '/r')).toHaveLength(1);
  });

  it('a scope a wider Skill rule blocks cannot be restored, with the rule and the file', () => {
    const r = new RowRecords();
    const before = skillOf('skill:mp@a/wizard', { user: 'unset', project: 'unset', local: 'unset' });
    r.remember(before, 'user', '/r');
    r.remember(before, 'local', '/r');
    const now: Unit = { ...skillOf('skill:mp@a/wizard', { user: 'off', project: 'unset', local: 'off' }), blockedBy: { user: 'Skill(*)', local: 'Skill(mp:*)' } };
    expect(undoPlan(r, now, '/r', {}, '~/cfg/settings.json')).toEqual([
      { scope: 'user', from: 'off', to: 'unset', cannot: 'Blocked by the rule Skill(*) in ~/cfg/settings.json. Herd does not change that rule.' },
      { scope: 'local', from: 'off', to: 'unset', cannot: 'Blocked by the rule Skill(mp:*) in .claude/settings.local.json. Herd does not change that rule.' },
    ]);
    expect(undoMapFor(r, [now], '/r', {}, undefined, '~/cfg/settings.json')[now.id]?.[0]?.cannot).toBe('Blocked by the rule Skill(*) in ~/cfg/settings.json. Herd does not change that rule.');
    expect(undoPlan(r, now, '/r', {})[0]?.cannot).toBe('Blocked by the rule Skill(*) in ~/.claude/settings.json. Herd does not change that rule.');
  });

  it('a scope file error is a reason', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    const now = plugin({ segments: { user: 'on', project: 'off', local: 'unset' } });
    expect(undoPlan(r, now, '/r', { project: 'Cannot change project settings: bad json' })[0]?.cannot).toContain('bad json');
  });
});

describe('applyUndo', () => {
  const plan: UndoChange[] = [
    { scope: 'user', from: 'off', to: 'on' },
    { scope: 'project', from: 'off', to: 'unset' },
    { scope: 'local', from: 'on', to: 'unset', cannot: 'Choose a repository first.' },
  ];

  it('restores what it can, does not stop at an error, and names the failed scopes', () => {
    const written: string[] = [];
    const result = applyUndo(plan, (scope, target) => {
      written.push(`${scope}:${target}`);
      return scope === 'project' ? new Error('Cannot change project settings: bad json\nmore') : undefined;
    });
    expect(written).toEqual(['user:on', 'project:unset']);
    expect(result.restored).toEqual(['user']);
    expect(result.failed).toEqual([
      { scope: 'project', message: 'Cannot change project settings: bad json\nmore' },
      { scope: 'local', message: 'Choose a repository first.' },
    ]);
    expect(result.note).toEqual({ kind: 'error', text: 'Could not restore Project, Local: Cannot change project settings: bad json' });
  });

  it('says Row restored when every scope is written', () => {
    const result = applyUndo(plan.slice(0, 2), () => undefined);
    expect(result.restored).toEqual(['user', 'project']);
    expect(result.failed).toEqual([]);
    expect(result.note).toEqual({ kind: 'ok', text: 'Row restored' });
  });

  it('after a partial restore the failed scope keeps its record and the restored one does not', () => {
    const r = new RowRecords();
    r.remember(plugin({ segments: { user: 'on', project: 'on', local: 'unset' } }), 'user', '/r');
    r.remember(plugin({ segments: { user: 'on', project: 'on', local: 'unset' } }), 'project', '/r');
    // The user changed both scopes to off. Undo restores user (now on), the project write fails (still off).
    const after = plugin({ segments: { user: 'on', project: 'off', local: 'unset' } });
    expect(r.changes(after, '/r')).toEqual([{ scope: 'project', from: 'off', to: 'on' }]);
    // The reload after the Undo prunes: the restored user record goes, the failed project record stays.
    r.prune(after, '/r', {});
    const later = plugin({ segments: { user: 'off', project: 'off', local: 'unset' } });
    expect(r.changes(later, '/r')).toEqual([{ scope: 'project', from: 'off', to: 'on' }]);
  });
});

describe('undoMapFor', () => {
  const changed = plugin({ segments: { user: 'on', project: 'off', local: 'unset' } });

  it('freshly loaded units recompute the map from the records', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    expect(undoMapFor(r, [changed], '/r', {}, undefined)).toEqual({ [changed.id]: [{ scope: 'project', from: 'off', to: 'unset' }] });
  });

  it('a fresh load drops the record of a scope that matches again, so its Undo goes away', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    expect(undoMapFor(r, [plugin()], '/r', {}, undefined)).toEqual({});
    expect(undoMapFor(r, [changed], '/r', {}, undefined)).toEqual({});
  });

  it('a record survives a load where its scope has a scope error, and Undo comes back once the error is gone', () => {
    const r = new RowRecords();
    // Recorded Not set; the owner picked On; then the file broke, so the scope reads Not set.
    r.remember(plugin(), 'project', '/r');
    const broken = { project: 'Cannot change project settings: bad json' };
    expect(undoMapFor(r, [plugin()], '/r', broken, undefined)).toEqual({});
    const repaired = plugin({ segments: { user: 'on', project: 'on', local: 'unset' } });
    expect(undoMapFor(r, [repaired], '/r', {}, undefined)).toEqual({ [repaired.id]: [{ scope: 'project', from: 'on', to: 'unset' }] });
  });

  it('data that is not freshly loaded keeps the old map and leaves the records alone', () => {
    const r = new RowRecords();
    r.remember(plugin(), 'project', '/r');
    const kept = { [changed.id]: [{ scope: 'project' as const, from: 'off' as const, to: 'unset' as const }] };
    // Old units that match the record would make a recompute forget it.
    expect(undoMapFor(r, [plugin()], '/r', {}, kept)).toBe(kept);
    expect(r.changes(changed, '/r')).toHaveLength(1);
  });
});
