import type { ScopeName } from '@fleet/claude-cli';
import type { Kind } from './unit.js';

export type StateChip = 'active' | 'inactive' | 'not-installed';

export interface Query {
  readonly text: string;
  readonly kinds: readonly Kind[];
  readonly states: readonly StateChip[];
  readonly plugin?: string;
  readonly marketplace?: string;
  readonly scope?: ScopeName;
  readonly favOnly: boolean;
}

const KINDS: readonly Kind[] = ['plugin', 'skill', 'mcp', 'agent'];
const STATES: readonly StateChip[] = ['active', 'inactive', 'not-installed'];
const SCOPES: readonly ScopeName[] = ['user', 'project', 'local'];

function isKind(v: string): v is Kind {
  return KINDS.some((k) => k === v);
}
function isState(v: string): v is StateChip {
  return STATES.some((s) => s === v);
}
function isScope(v: string): v is ScopeName {
  return SCOPES.some((s) => s === v);
}

function values(raw: string): string[] {
  return raw.split(',').filter((v) => v !== '');
}

/**
 * Reads typed filters (`type:`, `is:`, `plugin:`, `marketplace:`, `scope:`) out of a search line.
 * Commas join values. A token with an unknown key or an invalid value stays in the text.
 */
export function parseQuery(line: string): Query {
  const text: string[] = [];
  const kinds: Kind[] = [];
  const states: StateChip[] = [];
  let plugin: string | undefined;
  let marketplace: string | undefined;
  let scope: ScopeName | undefined;
  let favOnly = false;
  for (const token of line.split(/\s+/)) {
    if (token === '') continue;
    const colon = token.indexOf(':');
    const key = colon < 0 ? '' : token.slice(0, colon);
    const vals = colon < 0 ? [] : values(token.slice(colon + 1));
    if (vals.length === 0) {
      text.push(token);
    } else if (key === 'type' && vals.every(isKind)) {
      for (const v of vals) if (isKind(v) && !kinds.includes(v)) kinds.push(v);
    } else if (key === 'is' && vals.every((v) => isState(v) || v === 'fav')) {
      for (const v of vals) {
        if (v === 'fav') favOnly = true;
        else if (isState(v) && !states.includes(v)) states.push(v);
      }
    } else if (key === 'plugin' && vals.length === 1) {
      plugin = vals[0];
    } else if (key === 'marketplace' && vals.length === 1) {
      marketplace = vals[0];
    } else if (key === 'scope' && vals.length === 1 && vals.every(isScope)) {
      scope = SCOPES.find((s) => s === vals[0]);
    } else {
      text.push(token);
    }
  }
  return {
    text: text.join(' '),
    kinds,
    states,
    ...(plugin === undefined ? {} : { plugin }),
    ...(marketplace === undefined ? {} : { marketplace }),
    ...(scope === undefined ? {} : { scope }),
    favOnly,
  };
}

/** The inverse of `parseQuery`, so chips and the search line stay in sync. */
export function formatQuery(q: Query): string {
  const parts: string[] = [];
  if (q.text !== '') parts.push(q.text);
  if (q.kinds.length > 0) parts.push(`type:${q.kinds.join(',')}`);
  const is = [...q.states, ...(q.favOnly ? ['fav'] : [])];
  if (is.length > 0) parts.push(`is:${is.join(',')}`);
  if (q.plugin !== undefined) parts.push(`plugin:${q.plugin}`);
  if (q.marketplace !== undefined) parts.push(`marketplace:${q.marketplace}`);
  if (q.scope !== undefined) parts.push(`scope:${q.scope}`);
  return parts.join(' ');
}
