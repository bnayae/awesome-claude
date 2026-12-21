import type { ScopeName } from '@herd/claude-cli';
import type { Seg, Unit } from './unit.js';

export type Target = 'on' | 'off' | 'unset';
/** Why an item cannot be picked. */
export type Refusal = 'saving' | 'read-only' | 'plugin-only' | 'not-installed' | 'no-repo' | 'file-error' | 'locked' | 'agent-on' | 'skill-on' | 'not-verified';

export interface ScopeOption {
  readonly target: Target;
  /** The scope holds this value now. A current item is not picked again. */
  readonly current: boolean;
  readonly refusal?: Refusal;
}

export interface OptionContext {
  readonly hasRepo: boolean;
  readonly busy: boolean;
  /** Why this scope's settings file cannot be changed: it does not parse, or it is not writable. */
  readonly fileError?: string;
}

/** One name per scope. The webview and the host use these, so the words stay the same everywhere. */
export const SCOPE_TITLES: Readonly<Record<ScopeName, string>> = { user: 'User', project: 'Project', local: 'Local' };
export const SCOPE_REACH: Readonly<Record<ScopeName, string>> = { user: 'everywhere', project: 'for this repository, for everyone', local: 'for this repository, just for you' };
export const SCOPE_FILES: Readonly<Record<ScopeName, string>> = { user: '~/.claude/settings.json', project: '.claude/settings.json', local: '.claude/settings.local.json' };

function segmentOf(unit: Unit, scope: ScopeName): Seg {
  return unit.segments[scope] ?? 'unset';
}

/** The refusal that holds for all three items of the scope, if any. */
function commonRefusal(unit: Unit, scope: ScopeName, ctx: OptionContext): Refusal | undefined {
  if (ctx.busy) return 'saving';
  if (unit.switchable === 'read-only') return 'read-only';
  if (unit.switchable === 'plugin-only') return 'plugin-only';
  if (!unit.installed) return 'not-installed';
  if (scope !== 'user' && !ctx.hasRepo) return 'no-repo';
  if (ctx.fileError !== undefined) return 'file-error';
  if (segmentOf(unit, scope) === 'locked') return 'locked';
  return undefined;
}

/** The three items of one scope, always in the order on, off, unset. */
export function scopeOptions(unit: Unit, scope: ScopeName, ctx: OptionContext): readonly [ScopeOption, ScopeOption, ScopeOption] {
  const common = commonRefusal(unit, scope, ctx);
  const seg = segmentOf(unit, scope);
  const make = (target: Target): ScopeOption => {
    const refusal = common ?? (target === 'on' && unit.kind === 'agent' ? 'agent-on' : undefined);
    return { target, current: seg === target, ...(refusal === undefined ? {} : { refusal }) };
  };
  return [make('on'), make('off'), make('unset')];
}

/** The stronger scope that holds on or off, if any: local for project, local or project for user. */
export function winner(unit: Unit, scope: ScopeName): ScopeName | undefined {
  const stronger: readonly ScopeName[] = scope === 'user' ? ['local', 'project'] : scope === 'project' ? ['local'] : [];
  return stronger.find((s) => {
    const seg = unit.segments[s];
    return seg === 'on' || seg === 'off';
  });
}

function whyRefused(unit: Unit, refusal: Refusal, ctx: OptionContext): string {
  switch (refusal) {
    case 'saving':
      return 'Saving.';
    case 'read-only':
      return unit.readOnlyReason ?? 'This item is read-only.';
    case 'plugin-only':
      return 'It turns on and off with its plugin.';
    case 'not-installed':
      return 'Not installed. Use "+ Add".';
    case 'no-repo':
      return 'Choose a repository first.';
    case 'file-error':
      return ctx.fileError ?? 'The settings file cannot be changed.';
    case 'locked':
      return 'The file holds a value Herd does not change.';
    case 'agent-on':
      return 'Claude Code has no setting that forces an agent on. "Not set" removes the block.';
    case 'skill-on':
    case 'not-verified':
      return 'This value is not available.';
  }
}

function doesText(unit: Unit, scope: ScopeName, target: Target): string {
  const { name } = unit;
  const reach = SCOPE_REACH[scope];
  const file = SCOPE_FILES[scope];
  if (unit.kind === 'agent') {
    if (target === 'off') return `Turns ${name} off ${reach}. Adds Agent(${name}) to permissions.deny in ${file}.`;
    if (target === 'unset') return `Removes Agent(${name}) from permissions.deny in ${file}.`;
    return `Would force ${name} on ${reach}.`;
  }
  if (target === 'unset') {
    const none = unit.kind === 'plugin' ? 'With no entry in any scope a plugin is off.' : 'With no entry the skill is on.';
    return `Removes the entry from ${file}. The other scopes then decide. ${none}`;
  }
  return `Turns ${name} ${target} ${reach}. Writes ${file}.`;
}

/** What an item does, and for a refused item why. Plain sentences for the tooltip and the row note. */
export function describeOption(unit: Unit, scope: ScopeName, option: ScopeOption, ctx: OptionContext): { readonly does: string; readonly why?: string } {
  let does = doesText(unit, scope, option.target);
  if (unit.kind !== 'agent' && option.target !== 'unset') {
    const stronger = winner(unit, scope);
    if (stronger !== undefined) does += ` ${SCOPE_TITLES[stronger]} is set to ${segmentOf(unit, stronger) === 'on' ? 'on' : 'off'} and wins in this repository.`;
  }
  if (option.current) does += ' This is the current value.';
  return option.refusal === undefined ? { does } : { does, why: whyRefused(unit, option.refusal, ctx) };
}
