import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AUTO_SCOPES, isRecord, num, str, type AutoScope } from '@herd/model';

/** Most lines the auto-continue log keeps; the oldest go first. */
export const AUTO_LOG_MAX = 1_000;
const FILE = 'auto-log.jsonl';

export interface AutoLogEntry {
  readonly at: number;
  readonly sessionId: string;
  readonly root: string;
  readonly ruleId: string;
  readonly scope: AutoScope;
}

/**
 * Appends one auto-continue to `<home>/auto-log.jsonl`, at most `AUTO_LOG_MAX` lines, 0600. A trim writes the file again atomically.
 * Only the five keys are written: never message text. Throws when the file cannot be written.
 */
export function appendAutoLog(home: string, entry: AutoLogEntry): void {
  const file = path.join(home, FILE);
  let lines: string[] = [];
  try {
    lines = readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');
  } catch {
    // No log yet.
  }
  const line = JSON.stringify({ at: entry.at, sessionId: entry.sessionId, root: entry.root, ruleId: entry.ruleId, scope: entry.scope });
  mkdirSync(home, { recursive: true });
  if (lines.length < AUTO_LOG_MAX) {
    appendFileSync(file, `${line}\n`, { mode: 0o600 });
    return;
  }
  // Full: the oldest lines go, and the file is written again whole.
  const kept = [...lines, line].slice(-AUTO_LOG_MAX);
  const tmp = `${file}.${String(process.pid)}.tmp`;
  writeFileSync(tmp, `${kept.join('\n')}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

function parseLine(line: string): AutoLogEntry | null {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(json)) return null;
  const at = num(json, 'at');
  const sessionId = str(json, 'sessionId');
  const root = str(json, 'root');
  const ruleId = str(json, 'ruleId');
  const scope = AUTO_SCOPES.find((known) => known === json['scope']);
  if (at === undefined || sessionId === undefined || root === undefined || ruleId === undefined || scope === undefined) return null;
  return { at, sessionId, root, ruleId, scope };
}

/** At most `limit` entries, newest first. A missing or unreadable file gives none; a broken line is skipped. */
export function readAutoLog(home: string, limit: number): readonly AutoLogEntry[] {
  let text: string;
  try {
    text = readFileSync(path.join(home, FILE), 'utf8');
  } catch {
    return [];
  }
  const entries = text.split('\n').flatMap((line) => parseLine(line) ?? []);
  return entries.reverse().slice(0, limit);
}
