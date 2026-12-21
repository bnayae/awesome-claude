import { join, sep } from 'node:path';
import type { UserPlaces } from '@herd/claude-cli';
import { SCOPE_FILES, SCOPE_TITLES, type ScopeName, type Target, type Unit, type Usage } from '@herd/context-model';
import type { ToWebview, UndoChange } from '@herd/webview-context';

export type DataMessage = Extract<ToWebview, { type: 'data' }>;

export interface DataInput {
  readonly units: readonly Unit[];
  readonly notes: readonly string[];
  readonly refreshedAt: number;
  /** Unit ids. They win over the `favorite` flag the units came with. */
  readonly favorites: readonly string[];
  readonly usage: Usage | null;
  readonly repos: readonly string[];
  readonly repo: string | null;
  /** When the stored usage import ran. Set only while the usage shown is partial. */
  readonly importedAt: number | undefined;
  readonly scopeErrors: Partial<Record<ScopeName, string>>;
  /** Unit id to the scopes Undo would restore. */
  readonly undo: Readonly<Record<string, readonly UndoChange[]>>;
  /** The user settings file as the webview shows it. See `userFileText`. */
  readonly userFile: string;
}

/** The user settings file for display: `~/.claude/settings.json` by default, else the real path with a leading home folder shown as `~`. */
export function userFileText(user: UserPlaces): string {
  if (user.configDir === join(user.home, '.claude')) return SCOPE_FILES.user;
  const file = join(user.configDir, 'settings.json');
  return file.startsWith(user.home + sep) ? `~${file.slice(user.home.length)}` : file;
}

/** The data message for the webview: favorites applied, and the partial-usage note replaced by one with the import date. */
export function dataMessage(input: DataInput): DataMessage {
  const { favorites, importedAt } = input;
  const units = input.units.map((u) => (u.favorite === favorites.includes(u.id) ? u : { ...u, favorite: favorites.includes(u.id) }));
  const kept = input.notes.filter((n) => !n.startsWith('Usage: partial'));
  const notes = importedAt === undefined ? kept : [...kept, `Usage: partial, imported ${new Date(importedAt).toLocaleDateString()}`];
  return { type: 'data', units, usage: input.usage, repos: input.repos, repo: input.repo, notes, refreshedAt: input.refreshedAt, scopeErrors: input.scopeErrors, undo: input.undo, userFile: input.userFile };
}

const VALUE_WORDS: Readonly<Record<Target, string>> = { on: 'on', off: 'off', unset: 'not set' };
/** A plugin skill is blocked, not off. */
const BLOCK_WORDS: Readonly<Record<Target, string>> = { on: 'on', off: 'blocked', unset: 'not set' };

/** The row note after a successful change, such as "Project: blocked". */
export function noteText(unit: Unit, scope: ScopeName, target: Target): string {
  return `${SCOPE_TITLES[scope]}: ${(unit.block === undefined ? VALUE_WORDS : BLOCK_WORDS)[target]}`;
}
