import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { isRecord, num, str } from '@fleet/model';

/** Where the service file lives: `$FLEET_HOME`, else `~/.claude-fleet`. */
export function fleetHome(env: NodeJS.ProcessEnv): string {
  const fromEnv = env['FLEET_HOME'];
  return fromEnv !== undefined && fromEnv !== '' ? fromEnv : path.join(homedir(), '.claude-fleet');
}

export interface ServiceInfo {
  readonly port: number;
  /** Sent by clients on every request. */
  readonly token: string;
  /** Signs permission answers. Never sent over the network: only readers of this 0600 file know it. */
  readonly answerKey: string;
  readonly pid: number;
  readonly protocol: number;
}

const FILE = 'service.json';

/** Writes the service file with mode 0600, by rename so readers never see half a file. */
export function writeServiceInfo(home: string, info: ServiceInfo): void {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const tmp = path.join(home, `${FILE}.${String(process.pid)}.tmp`);
  writeFileSync(tmp, JSON.stringify(info), { mode: 0o600 });
  renameSync(tmp, path.join(home, FILE));
}

export function readServiceInfo(home: string): ServiceInfo | null {
  try {
    const json: unknown = JSON.parse(readFileSync(path.join(home, FILE), 'utf8'));
    if (!isRecord(json)) return null;
    const port = num(json, 'port');
    const token = str(json, 'token');
    const answerKey = str(json, 'answerKey');
    const pid = num(json, 'pid');
    const protocol = num(json, 'protocol');
    if (port === undefined || token === undefined || answerKey === undefined || pid === undefined || protocol === undefined) return null;
    return { port, token, answerKey, pid, protocol };
  } catch {
    return null;
  }
}

/** Removes the service file only when it still names this process. */
export function removeServiceInfo(home: string, pid: number): void {
  if (readServiceInfo(home)?.pid === pid) rmSync(path.join(home, FILE), { force: true });
}
