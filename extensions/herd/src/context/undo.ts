import type { ScopeName } from '@herd/claude-cli';
import { describeOption, SCOPE_TITLES, scopeOptions, type Target, type Unit } from '@herd/context-model';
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

  /** The scopes whose value now differs from the record. Pure: it never drops a record. */
  changes(unit: Unit, repo: string | null): { readonly scope: ScopeName; readonly from: Target; readonly to: Target }[] {
    const row = rowKey(unit);
    const out: { scope: ScopeName; from: Target; to: Target }[] = [];
    for (const scope of SCOPES) {
      const key = this.key(row, scope, repo);
      const record = key === undefined ? undefined : this.records.get(key);
      const now = valueOf(unit, scope);
      if (record === undefined || now === 'locked' || record.value === now) continue;
      out.push({ scope, from: now, to: record.value });
    }
    return out;
  }

  /**
   * Drops the record of each scope that is back at its recorded value. Call it only with freshly loaded units.
   * A scope with a scope error is kept: a file that does not parse reads as not set, which is not the truth.
   */
  prune(unit: Unit, repo: string | null, scopeErrors: Partial<Record<ScopeName, string>>): void {
    const row = rowKey(unit);
    for (const scope of SCOPES) {
      const key = this.key(row, scope, repo);
      if (key === undefined || scopeErrors[scope] !== undefined) continue;
      if (this.records.get(key)?.value === valueOf(unit, scope)) this.records.delete(key);
    }
  }

  /** Drops every record of a unit, in every repository. */
  forget(unit: Unit): void {
    const row = rowKey(unit);
    for (const [key, record] of this.records) if (record.row === row) this.records.delete(key);
  }
}

/**
 * What Undo would do for a row: its changes, each with the reason when the recorded value cannot be written now.
 * `userFile` is the user settings file as the panel shows it (see `userFileText`).
 */
export function undoPlan(records: RowRecords, unit: Unit, repo: string | null, scopeErrors: Partial<Record<ScopeName, string>>, userFile?: string): UndoChange[] {
  return records.changes(unit, repo).map((change) => {
    const fileError = scopeErrors[change.scope];
    const ctx = { hasRepo: repo !== null, busy: false, ...(userFile === undefined ? {} : { userFile }), ...(fileError === undefined ? {} : { fileError }) };
    const option = scopeOptions(unit, change.scope, ctx).find((o) => o.target === change.to);
    if (option?.refusal === undefined) return change;
    return { ...change, cannot: describeOption(unit, change.scope, option, ctx).why ?? `${unit.name} cannot be changed here` };
  });
}

/**
 * The `undo` map of a data message. The rule: freshly loaded units (`kept` is undefined) first drop the records they
 * match again (see `RowRecords.prune`), then recompute the map. Data that is not freshly loaded (a resend of old units,
 * or the old units after a failed load) keeps the previous map. Judging old values against the records would forget a
 * record too early.
 */
export function undoMapFor(records: RowRecords, units: readonly Unit[], repo: string | null, scopeErrors: Partial<Record<ScopeName, string>>, kept: Readonly<Record<string, readonly UndoChange[]>> | undefined, userFile?: string): Readonly<Record<string, readonly UndoChange[]>> {
  if (kept !== undefined) return kept;
  const out: Record<string, UndoChange[]> = {};
  for (const unit of units) {
    records.prune(unit, repo, scopeErrors);
    const plan = undoPlan(records, unit, repo, scopeErrors, userFile);
    if (plan.length > 0) out[unit.id] = plan;
  }
  return out;
}

export interface UndoResult {
  readonly restored: readonly ScopeName[];
  readonly failed: readonly { readonly scope: ScopeName; readonly message: string }[];
  readonly note: { readonly kind: 'ok' | 'error'; readonly text: string };
}

/** Writes each change that can be written, in order, and does not stop at an error. */
export function applyUndo(plan: readonly UndoChange[], write: (scope: ScopeName, target: Target) => Error | undefined): UndoResult {
  const restored: ScopeName[] = [];
  const failed: { scope: ScopeName; message: string }[] = [];
  for (const change of plan) {
    const error = change.cannot === undefined ? write(change.scope, change.to) : new Error(change.cannot);
    if (error === undefined) restored.push(change.scope);
    else failed.push({ scope: change.scope, message: error.message });
  }
  const first = failed[0];
  const note: UndoResult['note'] =
    first === undefined ? { kind: 'ok', text: 'Row restored' } : { kind: 'error', text: `Could not restore ${failed.map((f) => SCOPE_TITLES[f.scope]).join(', ')}: ${first.message.split('\n')[0] ?? ''}` };
  return { restored, failed, note };
}
