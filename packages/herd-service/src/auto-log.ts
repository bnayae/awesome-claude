import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AutoScope } from '@herd/model';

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
