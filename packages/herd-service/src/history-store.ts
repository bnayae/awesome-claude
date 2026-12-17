import { parseAgent, type Agent, type JsonRecord } from '@herd/model';
import { loadVersioned, saveVersioned, type VersionedFile } from './versioned-file.js';

export const HISTORY_VERSION = 1;
const MIGRATIONS: readonly ((data: JsonRecord) => JsonRecord)[] = [(data) => data];
const SPEC: VersionedFile = { name: 'history.json', version: HISTORY_VERSION, migrations: MIGRATIONS };
const LIMIT = 50;

/** The history list (spec 5.1, 6.5 "history"), newest first, so it survives a service restart. */
export function loadHistory(home: string, log: (line: string) => void): { history: Agent[]; writable: boolean } {
  const { data, writable } = loadVersioned(home, SPEC, log);
  const raw = data === null ? [] : data['history'];
  const history = Array.isArray(raw) ? raw.map(parseAgent).filter((a): a is Agent => a !== null).slice(0, LIMIT) : [];
  return { history, writable };
}

/**
 * The history row needs state, name, repository, reason, and run time (spec 6.5), plus the folder and
 * session id to open it again. What a person typed or was asked (questions, steps with command text)
 * stays in memory only. Task rows keep their state, not their subject, note or blocked reason.
 */
function forDisk(agent: Agent): Agent {
  const { question: _q, waitingSince: _w, currentStep: _c, ask: _a, task: _t, ...kept } = agent;
  const taskList = kept.taskList?.map(({ subject: _s, note: _n, blockedReason: _b, ...row }) => row);
  return { ...kept, ...(taskList === undefined ? {} : { taskList }), recentSteps: [], activity: [] };
}

export function saveHistory(home: string, history: readonly Agent[]): void {
  saveVersioned(home, SPEC, { history: history.slice(0, LIMIT).map(forDisk) });
}
