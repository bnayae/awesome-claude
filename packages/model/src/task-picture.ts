import type { Agent, ShellJob } from './agent.js';
import { isFinished, splitSubject, type PastGroup, type SessionTask, type TaskState } from './task-list.js';

/** A subagent or background shell job, as the task picture shows it. */
export type PictureAgent = {
  readonly id: string;
  readonly kind: 'agent' | 'shell';
  readonly label: string;
  readonly state: 'running' | 'done' | 'failed' | 'stopped';
  /** The link to its task is a guess, not a tag. */
  readonly guessed: boolean;
  readonly startedAt: number;
  readonly endedAt?: number;
  /** Shell jobs only, when the job ended with one. */
  readonly exitCode?: number;
};

export type PictureTask = {
  readonly task: SessionTask;
  /** The subject without its group. */
  readonly title: string;
  /** The live main session works on this task. */
  readonly main: boolean;
  /** Oldest first. */
  readonly running: readonly PictureAgent[];
  /** Oldest first. */
  readonly finished: readonly PictureAgent[];
};

export type PictureMilestone = {
  readonly name: string;
  readonly tasks: readonly PictureTask[];
  readonly done: number;
  readonly total: number;
  readonly counts: Readonly<Record<TaskState, number>>;
};

export type TaskPicture = {
  /** In order of first appearance in the task list. */
  readonly milestones: readonly PictureMilestone[];
  /** The group of the most recently active task. */
  readonly current?: string;
  /** Finished groups that are not current, then the session's kept past groups. */
  readonly earlier: readonly PastGroup[];
  /** Agents with no link, or linked to a task not in the list. */
  readonly unlinked: { readonly running: readonly PictureAgent[]; readonly finished: readonly PictureAgent[] };
  /** Running subagents plus running shell jobs. */
  readonly workingCount: number;
};

/** The milestone of a task with no group. */
const NO_GROUP = 'Tasks';
const WORKING: readonly TaskState[] = ['running', 'review', 'fixing'];

const groupOf = (task: SessionTask): string => splitSubject(task.subject ?? '').group ?? NO_GROUP;

function fromJob(job: ShellJob): PictureAgent {
  return {
    id: job.jobId ?? job.toolUseId,
    kind: 'shell',
    label: job.label,
    state: job.state,
    guessed: job.link?.by === 'guess',
    startedAt: job.startedAt,
    ...(job.endedAt === undefined ? {} : { endedAt: job.endedAt }),
    ...(job.exitCode === undefined ? {} : { exitCode: job.exitCode }),
  };
}

function fromSubagent(agent: Agent): PictureAgent {
  const state = agent.endedAt === undefined ? 'running' : agent.failReason === undefined ? 'done' : 'failed';
  return {
    id: agent.id,
    kind: 'agent',
    label: agent.description ?? agent.name,
    state,
    guessed: agent.link?.by === 'guess',
    startedAt: agent.startedAt,
    ...(agent.endedAt === undefined ? {} : { endedAt: agent.endedAt }),
  };
}

type Split = { running: PictureAgent[]; finished: PictureAgent[] };

function split(agents: readonly PictureAgent[]): Split {
  const sorted = [...agents].sort((a, b) => a.startedAt - b.startedAt);
  return { running: sorted.filter((a) => a.state === 'running'), finished: sorted.filter((a) => a.state !== 'running') };
}

/** The group of the working task that started last; with none working, the group of the task that changed last. */
function currentGroup(tasks: readonly SessionTask[]): string | undefined {
  const newest = (rows: readonly SessionTask[], at: (row: SessionTask) => number): SessionTask | undefined =>
    rows.reduce<SessionTask | undefined>((best, row) => (best === undefined || at(row) > at(best) ? row : best), undefined);
  const working = newest(tasks.filter((task) => WORKING.includes(task.state)), (task) => task.startedAt ?? task.since);
  const found = working ?? newest(tasks, (task) => task.since);
  return found === undefined ? undefined : groupOf(found);
}

/** What the band above the prompt shows of a task list. */
export type BandTasks = {
  /** The current milestone; none when its tasks have no group. */
  readonly milestone?: { readonly name: string; readonly done: number; readonly total: number };
  /** Tasks in running, review or fixing state, in list order. */
  readonly working: readonly { readonly id: string; readonly state: TaskState }[];
  /** Ids of blocked tasks, in list order. */
  readonly blocked: readonly string[];
};

/** The band's view of a task list: the current milestone's progress, the working tasks and the blocked tasks. */
export function bandTasks(tasks: readonly SessionTask[]): BandTasks {
  const current = currentGroup(tasks);
  const inGroup = tasks.filter((task) => groupOf(task) === current);
  const grouped = inGroup.some((task) => splitSubject(task.subject ?? '').group !== undefined);
  return {
    ...(current !== undefined && grouped ? { milestone: { name: current, done: inGroup.filter((task) => isFinished(task.state)).length, total: inGroup.length } } : {}),
    working: tasks.filter((task) => WORKING.includes(task.state)).map((task) => ({ id: task.id, state: task.state })),
    blocked: tasks.filter((task) => task.state === 'blocked').map((task) => task.id),
  };
}

/** The session's tasks by milestone, with the subagents and shell jobs linked to each. `subagents` holds the session's running and finished subagents. */
export function taskPicture(session: Agent, subagents: readonly Agent[]): TaskPicture {
  const tasks = session.taskList ?? [];
  const agents = [...(session.shellJobs ?? []).map((job) => ({ agent: fromJob(job), link: job.link })), ...subagents.map((agent) => ({ agent: fromSubagent(agent), link: agent.link }))];
  const known = new Set(tasks.map((task) => task.id));
  const byTask = new Map<string, PictureAgent[]>();
  const unlinked: PictureAgent[] = [];
  for (const { agent, link } of agents) {
    if (link === undefined || !known.has(link.taskId)) unlinked.push(agent);
    else byTask.set(link.taskId, [...(byTask.get(link.taskId) ?? []), agent]);
  }

  const live = session.endedAt === undefined;
  const groups = new Map<string, PictureTask[]>();
  for (const task of tasks) {
    const name = groupOf(task);
    const row: PictureTask = { task, title: splitSubject(task.subject ?? task.id).title, main: live && WORKING.includes(task.state), ...split(byTask.get(task.id) ?? []) };
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }

  const current = currentGroup(tasks);
  const milestones: PictureMilestone[] = [];
  const earlier: PastGroup[] = [];
  for (const [name, rows] of groups) {
    const done = rows.filter((row) => isFinished(row.task.state)).length;
    const hasRunning = rows.some((row) => row.running.length > 0);
    if (name !== current && done === rows.length && !hasRunning) {
      earlier.push({ name, done, total: rows.length });
      continue;
    }
    const counts: Record<TaskState, number> = { done: 0, skipped: 0, running: 0, review: 0, fixing: 0, blocked: 0, failed: 0, pending: 0 };
    for (const row of rows) counts[row.task.state] += 1;
    milestones.push({ name, tasks: rows, done, total: rows.length, counts });
  }
  earlier.push(...(session.pastGroups ?? []).filter((group) => !groups.has(group.name)));

  const all = agents.map(({ agent }) => agent);
  return {
    milestones,
    ...(current === undefined ? {} : { current }),
    earlier,
    unlinked: split(unlinked),
    workingCount: all.filter((agent) => agent.state === 'running').length,
  };
}
