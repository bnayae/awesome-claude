import type { Agent, ShellJob } from './agent.js';
import type { TaskLink } from './agent-link.js';
import { isRecord, num, str } from './guards.js';
import { TOOL_KINDS, type ToolKind } from './activity.js';
import { TASK_STATES, type SessionTask, type StateChange, type TaskState } from './task-list.js';
import { MAX_RUNS, type MinuteDetail, type MinuteRun, type Timeline } from './timeline.js';

function taskState(value: string | undefined): TaskState | undefined {
  return TASK_STATES.find((state) => state === value);
}

function parseStates(value: unknown): StateChange[] {
  const out: StateChange[] = [];
  if (!Array.isArray(value)) return out;
  const items: readonly unknown[] = value;
  for (const item of items) {
    if (!Array.isArray(item) || item.length !== 2) continue;
    const pair: readonly unknown[] = item;
    const minute = pair[0];
    const state = taskState(typeof pair[1] === 'string' ? pair[1] : undefined);
    if (typeof minute === 'number' && Number.isFinite(minute) && state !== undefined) out.push([minute, state]);
  }
  return out.slice(-MAX_RUNS);
}

function parseTask(value: unknown): SessionTask | undefined {
  if (!isRecord(value)) return undefined;
  const id = str(value, 'id');
  const state = taskState(str(value, 'state'));
  const since = num(value, 'since');
  const reviewRounds = num(value, 'reviewRounds');
  if (id === undefined || state === undefined || since === undefined || reviewRounds === undefined) return undefined;
  const subject = str(value, 'subject');
  const doneAt = num(value, 'doneAt');
  const startedAt = num(value, 'startedAt');
  const endedAt = num(value, 'endedAt');
  const note = str(value, 'note');
  const blockedReason = str(value, 'blockedReason');
  const work = value['work'] === undefined ? undefined : parseRuns(value['work']).slice(-MAX_RUNS);
  const states = value['states'] === undefined ? undefined : parseStates(value['states']);
  return {
    id,
    state,
    since,
    reviewRounds,
    ...(subject === undefined ? {} : { subject }),
    ...(doneAt === undefined ? {} : { doneAt }),
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(endedAt === undefined ? {} : { endedAt }),
    ...(note === undefined ? {} : { note }),
    ...(blockedReason === undefined ? {} : { blockedReason }),
    ...(work === undefined ? {} : { work }),
    ...(states === undefined ? {} : { states }),
  };
}

/** The rows of a task list that parse; a bad row is dropped. */
export function parseTaskList(value: readonly unknown[]): SessionTask[] {
  return value.flatMap((row) => parseTask(row) ?? []);
}

function parseRun(value: unknown): MinuteRun | undefined {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const pair: readonly unknown[] = value;
  const first = pair[0];
  const last = pair[1];
  return typeof first === 'number' && typeof last === 'number' && Number.isFinite(first) && Number.isFinite(last) && first <= last ? [first, last] : undefined;
}

function parseRuns(value: unknown): MinuteRun[] {
  const runs: MinuteRun[] = [];
  if (!Array.isArray(value)) return runs;
  const items: readonly unknown[] = value;
  for (const item of items) {
    const run = parseRun(item);
    if (run !== undefined) runs.push(run);
  }
  return runs;
}

function parseKinds(value: unknown): Partial<Record<ToolKind, number>> {
  const kinds: Partial<Record<ToolKind, number>> = {};
  if (!isRecord(value)) return kinds;
  for (const kind of TOOL_KINDS) {
    const count = num(value, kind);
    if (count !== undefined && count > 0) kinds[kind] = count;
  }
  return kinds;
}

function parseDetail(value: unknown): MinuteDetail | undefined {
  if (!isRecord(value)) return undefined;
  const minute = num(value, 'minute');
  const agents = num(value, 'agents');
  if (minute === undefined || agents === undefined || agents < 0) return undefined;
  return { minute, kinds: parseKinds(value['kinds']), agents };
}

function parseDetails(value: unknown): MinuteDetail[] {
  if (!Array.isArray(value)) return [];
  const items: readonly unknown[] = value;
  return items
    .flatMap((item) => parseDetail(item) ?? [])
    .sort((a, b) => a.minute - b.minute)
    .slice(-MAX_RUNS);
}

function parseTimeline(value: unknown): Timeline | undefined {
  if (!isRecord(value)) return undefined;
  const base = { working: parseRuns(value['working']), waiting: parseRuns(value['waiting']) };
  return value['detail'] === undefined ? base : { ...base, detail: parseDetails(value['detail']) };
}


/** Parses an agent from outside data (an add-on, a saved file), or null when a required field is missing. */
export function parseAgent(value: unknown): Agent | null {
  if (!isRecord(value)) return null;
  const id = str(value, 'id');
  const sessionId = str(value, 'sessionId');
  const name = str(value, 'name');
  const kind = str(value, 'kind');
  const repo = value['repo'];
  const place = value['place'];
  const startedAt = num(value, 'startedAt');
  const lastStepAt = num(value, 'lastStepAt');
  const steps = value['recentSteps'];
  if (id === undefined || sessionId === undefined || name === undefined || (kind !== 'session' && kind !== 'subagent')) return null;
  if (!isRecord(repo) || str(repo, 'name') === undefined || str(repo, 'root') === undefined) return null;
  if (!isRecord(place) || str(place, 'path') === undefined || str(place, 'name') === undefined) return null;
  if (startedAt === undefined || lastStepAt === undefined || !Array.isArray(steps) || !steps.every((x) => typeof x === 'string')) return null;
  const placeKind = str(place, 'kind') === 'worktree' ? 'worktree' : 'branch';
  const tasks = value['tasks'];
  const done = isRecord(tasks) ? num(tasks, 'done') : undefined;
  const total = isRecord(tasks) ? num(tasks, 'total') : undefined;
  const taskListRaw = value['taskList'];
  const taskList = Array.isArray(taskListRaw) ? parseTaskList(taskListRaw) : undefined;
  const timeline = parseTimeline(value['timeline']);
  const commits = num(value, 'commits');
  const optional = {
    agentType: str(value, 'agentType'),
    cwd: str(value, 'cwd'),
    endedAt: num(value, 'endedAt'),
    currentStep: str(value, 'currentStep'),
    question: str(value, 'question'),
    waitingSince: num(value, 'waitingSince'),
    tokens: num(value, 'tokens'),
    model: str(value, 'model'),
    failReason: str(value, 'failReason'),
    closedAt: num(value, 'closedAt'),
    taskList,
    timeline,
    commits: commits !== undefined && commits >= 0 ? commits : undefined,
  };
  return {
    ...Object.fromEntries(Object.entries(optional).filter(([, v]) => v !== undefined)),
    ...(done === undefined || total === undefined ? {} : { tasks: { done, total } }),
    id,
    sessionId,
    name,
    startedAt,
    lastStepAt,
    kind,
    repo: { name: str(repo, 'name') ?? '', root: str(repo, 'root') ?? '' },
    place: { kind: placeKind, name: str(place, 'name') ?? '', path: str(place, 'path') ?? '' },
    toolCalls: num(value, 'toolCalls') ?? 0,
    errors: num(value, 'errors') ?? 0,
    recentSteps: steps,
    activity: [],
  };
}


function parseLink(value: unknown): TaskLink | undefined {
  if (!isRecord(value)) return undefined;
  const taskId = str(value, 'taskId');
  const by = str(value, 'by');
  return taskId !== undefined && (by === 'tag' || by === 'guess') ? { taskId, by } : undefined;
}

function jobState(value: string | undefined): ShellJob['state'] | undefined {
  return value === 'running' || value === 'done' || value === 'failed' || value === 'stopped' ? value : undefined;
}

function parseJob(value: unknown): ShellJob | undefined {
  if (!isRecord(value)) return undefined;
  const toolUseId = str(value, 'toolUseId');
  const label = str(value, 'label');
  const startedAt = num(value, 'startedAt');
  const state = jobState(str(value, 'state'));
  if (toolUseId === undefined || label === undefined || startedAt === undefined || state === undefined) return undefined;
  const jobId = str(value, 'jobId');
  const link = parseLink(value['link']);
  const endedAt = num(value, 'endedAt');
  const exitCode = num(value, 'exitCode');
  return {
    toolUseId,
    label,
    startedAt,
    state,
    ...(jobId === undefined ? {} : { jobId }),
    ...(link === undefined ? {} : { link }),
    ...(endedAt === undefined ? {} : { endedAt }),
    ...(exitCode === undefined ? {} : { exitCode }),
  };
}

/**
 * Parses an agent from the service's snapshot: `parseAgent`, plus the fields that live only in memory and that the
 * snapshot holds (`description`, `link`, `shellJobs`), so a task list can show the agents on each task. A field with a
 * wrong shape is left out; a bad shell job is dropped. `parseAgent` stays as it is: saved files never hold these.
 */
export function parseSnapshotAgent(value: unknown): Agent | null {
  const agent = parseAgent(value);
  if (agent === null || !isRecord(value)) return null;
  const description = str(value, 'description');
  const link = parseLink(value['link']);
  const rawJobs = value['shellJobs'];
  const shellJobs = Array.isArray(rawJobs) ? rawJobs.flatMap((job: unknown) => parseJob(job) ?? []) : undefined;
  return {
    ...agent,
    ...(description === undefined ? {} : { description }),
    ...(link === undefined ? {} : { link }),
    ...(shellJobs === undefined ? {} : { shellJobs }),
  };
}
