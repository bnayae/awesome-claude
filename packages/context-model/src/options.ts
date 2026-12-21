import type { ScopeName } from '@herd/claude-cli';
import type { Seg, Unit } from './unit.js';

export type Target = 'on' | 'off' | 'unset';
/** Why an item cannot be picked. */
export type Refusal = 'saving' | 'read-only' | 'plugin-only' | 'not-installed' | 'no-repo' | 'file-error' | 'locked' | 'agent-on' | 'skill-on' | 'wider-rule';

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
  /** The user settings file as the host names it, when `CLAUDE_CONFIG_DIR` moves it. Default `SCOPE_FILES.user`. */
  readonly userFile?: string;
}

/** One name per scope. The webview and the host use these, so the words stay the same everywhere. */
export const SCOPE_TITLES: Readonly<Record<ScopeName, string>> = { user: 'User', project: 'Project', local: 'Local' };
export const SCOPE_REACH: Readonly<Record<ScopeName, string>> = { user: 'everywhere', project: 'for this repository, for everyone', local: 'for this repository, just for you' };
export const SCOPE_FILES: Readonly<Record<ScopeName, string>> = { user: '~/.claude/settings.json', project: '.claude/settings.json', local: '.claude/settings.local.json' };

/** The value a scope holds. A unit with `block` reads it from the block; a scope not in view counts as unset. */
function segmentOf(unit: Unit, scope: ScopeName): Seg {
  if (unit.block !== undefined) return unit.block[scope] ?? 'unset';
  return unit.segments[scope] ?? 'unset';
}

/** The refusal that holds for all three items of the scope, if any. */
function commonRefusal(unit: Unit, scope: ScopeName, ctx: OptionContext): Refusal | undefined {
  if (ctx.busy) return 'saving';
  if (unit.blockedBy?.[scope] !== undefined) return 'wider-rule';
  if (unit.block !== undefined) {
    if (scope !== 'user' && !ctx.hasRepo) return 'no-repo';
    return ctx.fileError === undefined ? undefined : 'file-error';
  }
  if (unit.switchable === 'read-only') return 'read-only';
  if (unit.switchable === 'plugin-only') return 'plugin-only';
  if (!unit.installed) return 'not-installed';
  if (scope !== 'user' && !ctx.hasRepo) return 'no-repo';
  if (ctx.fileError !== undefined) return 'file-error';
  if (segmentOf(unit, scope) === 'locked') return 'locked';
  return undefined;
}

/** The refusal of one item when the whole scope is open. */
function itemRefusal(unit: Unit, target: Target): Refusal | undefined {
  if (unit.block !== undefined) {
    // Herd checked a Skill(<plugin>:<skill>) deny rule blocks the skill at User, Project and Local scope (Claude Code 2.1.351).
    return target === 'on' ? 'skill-on' : undefined;
  }
  return target === 'on' && unit.kind === 'agent' ? 'agent-on' : undefined;
}

/** The three items of one scope, always in the order on, off, unset. */
export function scopeOptions(unit: Unit, scope: ScopeName, ctx: OptionContext): readonly [ScopeOption, ScopeOption, ScopeOption] {
  const common = commonRefusal(unit, scope, ctx);
  const seg = segmentOf(unit, scope);
  const make = (target: Target): ScopeOption => {
    const refusal = common ?? itemRefusal(unit, target);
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

/** The settings file of a scope as the tooltips name it. */
function fileText(scope: ScopeName, ctx: OptionContext): string {
  return scope === 'user' ? (ctx.userFile ?? SCOPE_FILES.user) : SCOPE_FILES[scope];
}

function whyRefused(unit: Unit, scope: ScopeName, refusal: Refusal, ctx: OptionContext): string {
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
      return 'A plugin skill turns on with its plugin. Here it can only be blocked.';
    case 'wider-rule':
      return `Blocked by the rule ${unit.blockedBy?.[scope] ?? 'Skill'} in ${fileText(scope, ctx)}. Herd does not change that rule.`;
  }
}

function doesText(unit: Unit, scope: ScopeName, target: Target, ctx: OptionContext): string {
  const { name } = unit;
  const reach = SCOPE_REACH[scope];
  const file = fileText(scope, ctx);
  if (unit.block !== undefined) {
    if (target === 'off') return `Claude cannot run this skill ${reach}. It stays listed and still costs context. Adds Skill(${unit.plugin ?? ''}:${name}) to permissions.deny in ${file}.`;
    if (target === 'unset') return `Removes the block from ${file}.`;
    return `Would force ${name} on ${reach}.`;
  }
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
  let does = doesText(unit, scope, option.target, ctx);
  if (unit.kind !== 'agent' && unit.block === undefined && option.target !== 'unset') {
    const stronger = winner(unit, scope);
    if (stronger !== undefined) does += ` ${SCOPE_TITLES[stronger]} is set to ${segmentOf(unit, stronger) === 'on' ? 'on' : 'off'} and wins in this repository.`;
  }
  if (option.current) does += ' This is the current value.';
  return option.refusal === undefined ? { does } : { does, why: whyRefused(unit, scope, option.refusal, ctx) };
}
