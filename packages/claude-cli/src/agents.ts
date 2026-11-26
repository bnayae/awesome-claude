import { isRecord, num, str, type PolledAgent } from '@fleet/model';
import { claudeJson, type Exec } from './run.js';

/** Parses `claude agents --json --all`. Rows with missing fields are dropped. */
export function parseAgentsList(json: unknown): PolledAgent[] {
  if (!Array.isArray(json)) return [];
  const out: PolledAgent[] = [];
  for (const row of json) {
    if (!isRecord(row)) continue;
    const sessionId = str(row, 'sessionId');
    const cwd = str(row, 'cwd');
    const pid = num(row, 'pid');
    const startedAt = num(row, 'startedAt');
    if (sessionId === undefined || cwd === undefined || pid === undefined || startedAt === undefined) continue;
    out.push({ sessionId, cwd, name: str(row, 'name') ?? sessionId, status: str(row, 'status') ?? 'unknown', startedAt, pid, kind: str(row, 'kind') ?? 'unknown' });
  }
  return out;
}

export function listAgents(exec: Exec): Promise<PolledAgent[] | Error> {
  return claudeJson(exec, ['agents', '--json', '--all'], parseAgentsList);
}
