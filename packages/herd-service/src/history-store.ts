import { parseAgent, type Agent, type JsonRecord, type ShellJob } from '@herd/model';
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

/** A history row as saved: shell jobs keep their link, times, state and exit code, not their label. */
type DiskAgent = Omit<Agent, 'shellJobs' | 'agentCalls' | 'description' | 'pastGroups' | 'stoppedAt' | 'turnQuestion' | 'dialogQuestion' | 'autoContinues' | 'autoStops' | 'autoSincePrompt' | 'autoWait' | 'undoReady' | 'replyReady'> & { readonly shellJobs?: readonly Omit<ShellJob, 'label'>[] };

/**
 * The history row needs state, name, repository, reason, and run time (spec 6.5), plus the folder and
 * session id to open it again. What a person typed or was asked (questions, steps with command text)
 * stays in memory only. Task rows keep their state, not their subject, note or blocked reason. Agent descriptions,
 * `Agent` calls, shell job labels (commands) and past task group names stay in memory too. So do the `Stop` stamp,
 * the chat question with its card, the dialog mark, the auto-continues, their count, the questions left for the owner,
 * an open wait and the marks of the mod.
 */
function forDisk(agent: Agent): DiskAgent {
  const { question: _q, waitingSince: _w, currentStep: _c, ask: _a, task: _t, agentCalls: _calls, description: _d, pastGroups: _p, stoppedAt: _st, turnQuestion: _tq, dialogQuestion: _dq, autoContinues: _ac, autoStops: _ast, autoSincePrompt: _as, autoWait: _aw, undoReady: _ur, replyReady: _rr, shellJobs: jobs, ...kept } = agent;
  const taskList = kept.taskList?.map(({ subject: _s, note: _n, blockedReason: _b, ...row }) => row);
  const shellJobs = jobs?.map(({ label: _l, ...job }) => job);
  return { ...kept, ...(taskList === undefined ? {} : { taskList }), ...(shellJobs === undefined ? {} : { shellJobs }), recentSteps: [], activity: [] };
}

export function saveHistory(home: string, history: readonly Agent[]): void {
  saveVersioned(home, SPEC, { history: history.slice(0, LIMIT).map(forDisk) });
}
