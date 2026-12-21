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
