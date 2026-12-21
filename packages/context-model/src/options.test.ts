import { describe, expect, it } from 'vitest';
import { describeOption, scopeOptions, winner, type OptionContext } from './options.js';
import type { Unit } from './unit.js';

const ctx: OptionContext = { hasRepo: true, busy: false };

function unitOf(over: Partial<Unit> & Pick<Unit, 'id' | 'kind' | 'name'>): Unit {
  return { description: '', installed: true, segments: { user: 'unset', project: 'unset', local: 'unset' }, effective: null, switchable: 'yes', usageKey: 'k', favorite: false, ...over };
}
const plugin = (over: Partial<Unit> = {}): Unit => unitOf({ id: 'plugin:p@m', kind: 'plugin', name: 'p', ...over });
const agent = (over: Partial<Unit> = {}): Unit => unitOf({ id: 'agent:own/user/r', kind: 'agent', name: 'r', ...over });
const skill = (over: Partial<Unit> = {}): Unit => unitOf({ id: 'skill:own/user/s', kind: 'skill', name: 's', ...over });
const refusals = (u: Unit, scope: 'user' | 'project' | 'local', c: OptionContext = ctx): (string | undefined)[] => scopeOptions(u, scope, c).map((x) => x.refusal);

describe('scopeOptions', () => {
  it('a plugin can take every value, and the current one is marked', () => {
    const o = scopeOptions(plugin({ segments: { user: 'on', project: 'unset', local: 'unset' } }), 'user', ctx);
    expect(o.map((x) => [x.target, x.current, x.refusal])).toEqual([['on', true, undefined], ['off', false, undefined], ['unset', false, undefined]]);
  });
  it('a missing segment counts as unset', () => {
    const o = scopeOptions(plugin({ segments: { user: 'on' } }), 'project', ctx);
    expect(o.map((x) => x.current)).toEqual([false, false, true]);
  });
  it('no repository refuses project and local, not user', () => {
    const u = plugin({ segments: { user: 'on' } });
    const none = { hasRepo: false, busy: false };
    expect(refusals(u, 'project', none)).toEqual(['no-repo', 'no-repo', 'no-repo']);
    expect(refusals(u, 'local', none)).toEqual(['no-repo', 'no-repo', 'no-repo']);
    expect(refusals(u, 'user', none)).toEqual([undefined, undefined, undefined]);
  });
  it('an own agent refuses On only', () => {
    expect(refusals(agent({ segments: { user: 'unset' } }), 'user')).toEqual(['agent-on', undefined, undefined]);
  });
  it('refuses all three, in order of priority', () => {
    const all = (r: string): string[] => [r, r, r];
    const busy = { hasRepo: true, busy: true };
    expect(refusals(plugin({ switchable: 'read-only' }), 'user', busy)).toEqual(all('saving'));
    expect(refusals(plugin({ switchable: 'read-only', segments: { user: 'locked' } }), 'user', { ...ctx, fileError: 'x' })).toEqual(all('read-only'));
    expect(refusals(skill({ switchable: 'plugin-only', installed: false }), 'user')).toEqual(all('plugin-only'));
    expect(refusals(plugin({ installed: false }), 'project', { hasRepo: false, busy: false })).toEqual(all('not-installed'));
    expect(refusals(plugin(), 'user', { ...ctx, fileError: 'bad json' })).toEqual(all('file-error'));
    expect(refusals(plugin({ segments: { user: 'locked' } }), 'user', { ...ctx, fileError: 'bad json' })).toEqual(all('file-error'));
    expect(refusals(plugin({ segments: { user: 'locked' } }), 'user')).toEqual(all('locked'));
  });
});

describe('describeOption', () => {
  it('describes a plugin Off on project, and names the scope that wins', () => {
    const u = plugin({ name: 'hookify', segments: { user: 'on', project: 'unset', local: 'off' } });
    const [, off] = scopeOptions(u, 'project', ctx);
    expect(describeOption(u, 'project', off, ctx)).toEqual({ does: 'Turns hookify off for this repository, for everyone. Writes .claude/settings.json. Local is set to off and wins in this repository.' });
  });
  it('describes Not set for a plugin and a skill, and marks the current value', () => {
    const u = plugin({ segments: { user: 'unset' } });
    const [, , unset] = scopeOptions(u, 'user', ctx);
    expect(describeOption(u, 'user', unset, ctx).does).toBe('Removes the entry from ~/.claude/settings.json. The other scopes then decide. With no entry in any scope a plugin is off. This is the current value.');
    const s = skill();
    const [on] = scopeOptions(s, 'local', ctx);
    expect(describeOption(s, 'local', on, ctx).does).toBe('Turns s on for this repository, just for you. Writes .claude/settings.local.json.');
    const [, , sUnset] = scopeOptions(s, 'user', ctx);
    expect(describeOption(s, 'user', sUnset, ctx).does).toContain('With no entry the skill is on.');
  });
  it('describes the agent items and the reason of a refused one', () => {
    const a = agent({ name: 'rev' });
    const [on, off, unset] = scopeOptions(a, 'user', ctx);
    expect(describeOption(a, 'user', on, ctx)).toEqual({ does: 'Would force rev on everywhere.', why: 'Claude Code has no setting that forces an agent on. "Not set" removes the block.' });
    expect(describeOption(a, 'user', off, ctx).does).toBe('Turns rev off everywhere. Adds Agent(rev) to permissions.deny in ~/.claude/settings.json.');
    expect(describeOption(a, 'user', unset, ctx).does).toBe('Removes Agent(rev) from permissions.deny in ~/.claude/settings.json. This is the current value.');
  });
  it('names the user file the context gives, and keeps the Project and Local files', () => {
    const a = agent({ name: 'rev' });
    const c: OptionContext = { ...ctx, userFile: '/x/cfg/settings.json' };
    expect(describeOption(a, 'user', scopeOptions(a, 'user', c)[1], c).does).toBe('Turns rev off everywhere. Adds Agent(rev) to permissions.deny in /x/cfg/settings.json.');
    expect(describeOption(a, 'project', scopeOptions(a, 'project', c)[1], c).does).toContain('permissions.deny in .claude/settings.json.');
    expect(describeOption(a, 'local', scopeOptions(a, 'local', c)[1], c).does).toContain('permissions.deny in .claude/settings.local.json.');
  });
  it('gives the why text for each refusal', () => {
    const why = (u: Unit, c: OptionContext = ctx): string | undefined => describeOption(u, 'user', scopeOptions(u, 'user', c)[0], c).why;
    expect(why(plugin(), { ...ctx, busy: true })).toBe('Saving.');
    expect(why(plugin({ switchable: 'read-only', readOnlyReason: 'managed' }))).toBe('managed');
    expect(why(plugin({ switchable: 'plugin-only' }))).toBe('It turns on and off with its plugin.');
    expect(why(plugin({ installed: false }))).toBe('Not installed. Use "+ Add".');
    expect(why(plugin(), { ...ctx, fileError: 'bad json' })).toBe('bad json');
    expect(why(plugin({ segments: { user: 'locked' } }))).toBe('The file holds a value Herd does not change.');
    const none = { hasRepo: false, busy: false };
    const p = plugin();
    expect(describeOption(p, 'local', scopeOptions(p, 'local', none)[0], none).why).toBe('Choose a repository first.');
  });
});

describe('winner', () => {
  it('local for project, local then project for user, none for local', () => {
    const u = plugin({ segments: { user: 'on', project: 'off', local: 'on' } });
    expect(winner(u, 'project')).toBe('local');
    expect(winner(u, 'user')).toBe('local');
    expect(winner(u, 'local')).toBeUndefined();
    expect(winner(plugin({ segments: { user: 'on', project: 'off', local: 'unset' } }), 'user')).toBe('project');
    expect(winner(plugin({ segments: { user: 'on', project: 'unset', local: 'unset' } }), 'user')).toBeUndefined();
    expect(winner(plugin({ segments: { user: 'on', project: 'locked', local: 'unset' } }), 'user')).toBeUndefined();
  });
});

describe('a plugin skill with block', () => {
  const part = (block: NonNullable<Unit['block']>): Unit => unitOf({ id: 'skill:mp@m/wizard', kind: 'skill', name: 'wizard', plugin: 'mp', marketplace: 'm', switchable: 'plugin-only', block });
  const items = (u: Unit, scope: 'user' | 'project' | 'local', c: OptionContext = ctx): (string | boolean | undefined)[][] => scopeOptions(u, scope, c).map((o) => [o.target, o.current, o.refusal]);

  it('reads the value from block, refuses On, and ignores plugin-only', () => {
    expect(items(part({ user: 'unset', project: 'off' }), 'project')).toEqual([['on', false, 'skill-on'], ['off', true, undefined], ['unset', false, undefined]]);
    expect(items(part({ user: 'unset', project: 'off' }), 'local')).toEqual([['on', false, 'skill-on'], ['off', false, undefined], ['unset', true, undefined]]);
  });
  it('still refuses with no repository, a busy row and a file error', () => {
    const u = part({ user: 'unset' });
    expect(refusals(u, 'project', { hasRepo: false, busy: false })).toEqual(['no-repo', 'no-repo', 'no-repo']);
    expect(refusals(u, 'project', { hasRepo: true, busy: true })).toEqual(['saving', 'saving', 'saving']);
    expect(refusals(u, 'project', { hasRepo: true, busy: false, fileError: 'bad' })).toEqual(['file-error', 'file-error', 'file-error']);
  });
  it('describes Off with the block wording and the rule', () => {
    const u = part({ user: 'unset', project: 'off' });
    const [on, off, unset] = scopeOptions(u, 'project', ctx);
    expect(describeOption(u, 'project', off, ctx).does).toContain('It stays listed and still costs context.');
    expect(describeOption(u, 'project', off, ctx).does).toContain('Skill(mp:wizard)');
    expect(describeOption(u, 'project', unset, ctx).does).toBe('Removes the block from .claude/settings.json.');
    expect(describeOption(u, 'project', on, ctx)).toEqual({ does: 'Would force wizard on for this repository, for everyone.', why: 'A plugin skill turns on with its plugin. Here it can only be blocked.' });
  });
  it('a scope blocked by a wider rule refuses every item with the rule and the file', () => {
    const u = unitOf({ id: 'skill:mp@m/wizard', kind: 'skill', name: 'wizard', plugin: 'mp', marketplace: 'm', switchable: 'plugin-only', block: { user: 'off', project: 'unset', local: 'off' }, blockedBy: { user: 'Skill', local: 'Skill(mp:*)' } });
    expect(items(u, 'local')).toEqual([['on', false, 'wider-rule'], ['off', true, 'wider-rule'], ['unset', false, 'wider-rule']]);
    for (const option of scopeOptions(u, 'local', ctx)) {
      expect(describeOption(u, 'local', option, ctx).why).toBe('Blocked by the rule Skill(mp:*) in .claude/settings.local.json. Herd does not change that rule.');
    }
    const moved: OptionContext = { ...ctx, userFile: '~/cfg/settings.json' };
    const [, off] = scopeOptions(u, 'user', moved);
    expect(describeOption(u, 'user', off, moved).why).toBe('Blocked by the rule Skill in ~/cfg/settings.json. Herd does not change that rule.');
    expect(describeOption(u, 'user', off, ctx).why).toBe('Blocked by the rule Skill in ~/.claude/settings.json. Herd does not change that rule.');
    expect(refusals(u, 'project')).toEqual(['skill-on', undefined, undefined]);
    expect(refusals(u, 'local', { ...ctx, busy: true })).toEqual(['saving', 'saving', 'saving']);
  });
  it('offers Blocked at User scope for a plugin skill, with no refusal from a scope guard', () => {
    const u = part({ user: 'unset', project: 'unset' });
    expect(refusals(u, 'user')).toEqual(['skill-on', undefined, undefined]);
    const off = scopeOptions(u, 'user', ctx)[1];
    expect(describeOption(u, 'user', off, ctx).does).toContain('Skill(mp:wizard)');
    expect(refusals(u, 'project')).toEqual(['skill-on', undefined, undefined]);
  });
});
