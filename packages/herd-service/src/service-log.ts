import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Most lines the log keeps. */
export const SERVICE_LOG_MAX = 500;
const FILE = 'service.log';

export interface ServiceLogLine {
  readonly at: number;
  readonly pid: number;
  /** `left`: another service runs, so this one did not start. */
  readonly event: 'start' | 'takeover' | 'left' | 'stop';
  readonly reason: 'first' | TakeoverReason | 'running' | StopReason;
  /** The pid of the other service. */
  readonly from?: number;
}

/** Why the service in the file does not count: its process is gone, its port is closed, a stranger has the port, or it gave no answer in time. */
export type TakeoverReason = 'dead' | 'refused' | 'stranger' | 'no-answer';
/** `asked`: over `/shutdown`. `replaced`: the file names another service. */
export type StopReason = 'asked' | 'idle' | 'replaced' | 'signal';

/**
 * Adds one line to `<home>/service.log` (0600): why the service started or stopped. The service runs detached, so its
 * output goes nowhere. Codes and pids only. Never throws: the log must not stop a start or a stop.
 */
export function logService(home: string, line: ServiceLogLine): void {
  const file = path.join(home, FILE);
  try {
    appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
    const lines = readFileSync(file, 'utf8').split('\n').filter((one) => one !== '');
    if (lines.length <= SERVICE_LOG_MAX) return;
    const tmp = `${file}.${String(process.pid)}.tmp`;
    writeFileSync(tmp, `${lines.slice(-SERVICE_LOG_MAX).join('\n')}\n`, { mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    // No log then.
  }
}
