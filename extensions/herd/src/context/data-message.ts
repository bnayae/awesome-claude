import type { ScopeName, Unit, Usage } from '@herd/context-model';
import type { ToWebview } from '@herd/webview-context';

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
}

/** The data message for the webview: favorites applied, and the partial-usage note replaced by one with the import date. */
export function dataMessage(input: DataInput): DataMessage {
  const { favorites, importedAt } = input;
  const units = input.units.map((u) => (u.favorite === favorites.includes(u.id) ? u : { ...u, favorite: favorites.includes(u.id) }));
  const kept = input.notes.filter((n) => !n.startsWith('Usage: partial'));
  const notes = importedAt === undefined ? kept : [...kept, `Usage: partial, imported ${new Date(importedAt).toLocaleDateString()}`];
  return { type: 'data', units, usage: input.usage, repos: input.repos, repo: input.repo, notes, refreshedAt: input.refreshedAt, scopeErrors: input.scopeErrors };
}
