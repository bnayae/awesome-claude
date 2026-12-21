import type { ScopeName } from '@herd/claude-cli';
import { describeOption, scopeOptions, type Target, type Unit } from '@herd/context-model';
import type { UndoChange } from '@herd/webview-context';

const SCOPES: readonly ScopeName[] = ['user', 'project', 'local'];

/** The value a scope holds. A unit with `block` reads it from the block; a scope not in view counts as not set. */
function valueOf(unit: Unit, scope: ScopeName): Target | 'locked' {
  return (unit.block === undefined ? unit.segments[scope] : unit.block[scope]) ?? 'unset';
}

/** Two rows that share one block rule share one record. */
function rowKey(unit: Unit): string {
  return unit.block === undefined ? unit.id : `rule:${unit.plugin ?? ''}:${unit.name}`;
}

interface RecordEntry {
  readonly row: string;
  readonly value: Target;
}

/**
 * The value of each scope of a row before its first change, for Undo. Lives as long as the panel.
 * User scope records are keyed by row. Project and local records are keyed by repository and row.
 */
export class RowRecords {
  private readonly records = new Map<string, RecordEntry>();

  private key(row: string, scope: ScopeName, repo: string | null): string | undefined {
    if (scope === 'user') return `${row}\u0000user`;
    return repo === null ? undefined : `${row}\u0000${scope}\u0000${repo}`;
  }

  /** Keeps the scope's value before its first change. A later call for the same row and scope changes nothing. */
  remember(unit: Unit, scope: ScopeName, repo: string | null): void {
    const row = rowKey(unit);
    const key = this.key(row, scope, repo);
    const value = valueOf(unit, scope);
    if (key === undefined || value === 'locked' || this.records.has(key)) return;
    this.records.set(key, { row, value });
  }

  /** The scopes whose value now differs from the record. A scope that matches again is forgotten. */
  changes(unit: Unit, repo: string | null): { readonly scope: ScopeName; readonly from: Target; readonly to: Target }[] {
    const row = rowKey(unit);
    const out: { scope: ScopeName; from: Target; to: Target }[] = [];
    for (const scope of SCOPES) {
      const key = this.key(row, scope, repo);
      const record = key === undefined ? undefined : this.records.get(key);
      const now = valueOf(unit, scope);
      if (key === undefined || record === undefined || now === 'locked') continue;
      if (record.value === now) this.records.delete(key);
      else out.push({ scope, from: now, to: record.value });
    }
    return out;
  }

  /** Drops every record of a unit, in every repository. */
  forget(unit: Unit): void {
    const row = rowKey(unit);
    for (const [key, record] of this.records) if (record.row === row) this.records.delete(key);
  }
}

/** What Undo would do for a row: its changes, each with the reason when the recorded value cannot be written now. */
export function undoPlan(records: RowRecords, unit: Unit, repo: string | null, scopeErrors: Partial<Record<ScopeName, string>>): UndoChange[] {
  return records.changes(unit, repo).map((change) => {
    const fileError = scopeErrors[change.scope];
    const ctx = { hasRepo: repo !== null, busy: false, ...(fileError === undefined ? {} : { fileError }) };
    const option = scopeOptions(unit, change.scope, ctx).find((o) => o.target === change.to);
    if (option?.refusal === undefined) return change;
    return { ...change, cannot: describeOption(unit, change.scope, option, ctx).why ?? `${unit.name} cannot be changed here` };
  });
}
