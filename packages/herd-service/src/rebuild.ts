import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { applyTaskChange, capJobLabel, isHerdJob, isRecord, linkAgent, parseTaskItems, str, taskChange, type JsonRecord, type Rebuilt, type RebuiltSubagent, type SessionTask, type ShellJob, type TaskChange, type TaskLink } from '@herd/model';
import { parseTranscriptLine } from './transcript.js';

/** A `tasks.mjs` call: the script, the session id, then the single-quoted JSON list. */
const TASKS_CALL = /\bherd\b[^\s"']*[\\/]scripts[\\/]tasks\.mjs["']?\s+(?:"[^"]*"|'[^']*'|\S+)\s+'([^']*)'/;
const TASK_TOOLS: ReadonlySet<string> = new Set(['TaskCreate', 'TaskUpdate', 'TodoWrite']);
/** A `SessionStart` hook line of a new Claude process. A compact (`SessionStart:compact`) keeps the process. */
const PROCESS_START = /^SessionStart:(?:startup|resume)$/;

interface Call {
  readonly name: string;
  readonly input: JsonRecord;
}

type Job = { -readonly [K in keyof ShellJob]: ShellJob[K] };
type Sub = { -readonly [K in keyof RebuiltSubagent]: RebuiltSubagent[K] };

/** Label and link for an agent, as live: an empty label falls back to the raw description, then to `fallback`. */
function labelled(description: string, fallback: string, tasks: readonly SessionTask[]): { readonly label: string; readonly link?: TaskLink } {
  const { label, link } = linkAgent(description, tasks);
  const shown = label !== '' ? label : description !== '' ? description : fallback;
  return link === undefined ? { label: shown } : { label: shown, link };
}

/** The items of a `tasks.mjs` call, or undefined for any other command or a list that does not parse. */
function tasksItems(command: string): TaskChange | undefined {
  const json = TASKS_CALL.exec(command)?.[1];
  if (json === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return undefined;
  }
  const items = parseTaskItems(value);
  return items === null ? undefined : { kind: 'items', items };
}

/** The content list of a line's message; empty when the message has none. */
function contentOf(line: JsonRecord): readonly unknown[] {
  const message = line['message'];
  const content = isRecord(message) ? message['content'] : undefined;
  return Array.isArray(content) ? content : [];
}

/** Folds transcript lines, in order, into the task picture they tell. */
function createBuilder(): { readonly add: (line: string) => void; readonly result: () => Rebuilt } {
  const changes: { at: number; change: TaskChange }[] = [];
  const jobs: Job[] = [];
  const subs: Sub[] = [];
  const calls = new Map<string, Call>();
  let tasks: SessionTask[] = [];
  let last = 0;
  /** When the newest Claude process started, by its `SessionStart` hook line; undefined with no such line. */
  let processStart: number | undefined;

  const change = (at: number, next: TaskChange): void => {
    changes.push({ at, change: next });
    tasks = applyTaskChange(tasks, next, at);
  };

  const onCall = (at: number, id: string, name: string, input: JsonRecord): void => {
    calls.set(id, { name, input });
    if (name === 'Bash') {
      const command = str(input, 'command') ?? '';
      const items = tasksItems(command);
      if (items !== undefined) change(at, items);
      if (input['run_in_background'] !== true || isHerdJob(command)) return;
      const { label, link } = labelled(str(input, 'description') ?? command, command, tasks);
      jobs.push({ toolUseId: id, label: capJobLabel(label), ...(link === undefined ? {} : { link }), startedAt: at, state: 'running' });
    } else if (name === 'Agent') {
      const subagentType = str(input, 'subagent_type') || 'general-purpose';
      subs.push({ toolUseId: id, subagentType, ...labelled(str(input, 'description') ?? '', subagentType, tasks), startedAt: at });
    } else if (name === 'TaskStop') {
      const job = jobs.find((j) => j.jobId !== undefined && j.jobId === str(input, 'task_id') && j.state === 'running');
      if (job === undefined) return;
      job.state = 'stopped';
      job.endedAt = at;
    }
  };

  const onResult = (at: number, line: JsonRecord, raw: string): void => {
    const first = contentOf(line)[0];
    const id = isRecord(first) ? str(first, 'tool_use_id') : undefined;
    const call = id === undefined ? undefined : calls.get(id);
    if (id === undefined || call === undefined) return;
    calls.delete(id);
    const failed = isRecord(first) && first['is_error'] === true;
    const result = isRecord(line['toolUseResult']) ? line['toolUseResult'] : {};
    if (TASK_TOOLS.has(call.name)) {
      const found = failed ? undefined : taskChange(call.name, { tool_input: call.input, tool_response: result });
      if (found !== undefined) change(at, found);
    } else if (call.name === 'Bash' && failed) {
      const index = jobs.findIndex((job) => job.toolUseId === id && job.jobId === undefined);
      if (index >= 0) jobs.splice(index, 1);
    } else if (call.name === 'Agent') {
      const index = subs.findIndex((sub) => sub.toolUseId === id);
      const sub = subs[index];
      if (sub === undefined) return;
      if (failed) {
        subs.splice(index, 1);
        return;
      }
      const agentId = str(result, 'agentId');
      if (agentId !== undefined) sub.agentId = agentId;
      // A foreground call returns when the subagent ends; a background one ends with its notification.
      if (result['isAsync'] !== true) sub.endedAt = at;
    }
    for (const fact of parseTranscriptLine(raw)) {
      if (fact.kind !== 'job-id') continue;
      const job = jobs.find((j) => j.toolUseId === fact.toolUseId);
      if (job !== undefined) job.jobId = fact.jobId;
    }
  };

  const onQueue = (at: number, raw: string): void => {
    for (const fact of parseTranscriptLine(raw)) {
      if (fact.kind === 'job-end') {
        const job = jobs.find((j) => j.jobId === fact.jobId && j.state === 'running');
        if (job === undefined) continue;
        job.state = fact.state;
        job.endedAt = at;
        if (fact.exitCode !== undefined) job.exitCode = fact.exitCode;
      } else if (fact.kind === 'agent-end') {
        // A resumed session names the agent only by its id; a `SendMessage` that woke it names that call's id.
        const sub = subs.find((s) => (fact.agentId !== undefined && s.agentId === fact.agentId) || (fact.toolUseId !== undefined && s.toolUseId === fact.toolUseId));
        if (sub !== undefined) sub.endedAt = at;
      }
    }
  };

  const add = (raw: string): void => {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      return;
    }
    // A subagent's own lines: its tools are not the session's.
    if (!isRecord(value) || value['isSidechain'] === true) return;
    const parsed = Date.parse(str(value, 'timestamp') ?? '');
    const at = Number.isNaN(parsed) ? last : parsed;
    last = at;
    const type = str(value, 'type');
    if (type === 'assistant') {
      for (const item of contentOf(value)) {
        if (!isRecord(item) || str(item, 'type') !== 'tool_use') continue;
        const id = str(item, 'id');
        const name = str(item, 'name');
        const input = item['input'];
        if (id !== undefined && name !== undefined) onCall(at, id, name, isRecord(input) ? input : {});
      }
    } else if (type === 'user' && value['toolUseResult'] !== undefined) {
      onResult(at, value, raw);
    } else if (type === 'queue-operation') {
      onQueue(at, raw);
    } else if (type === 'attachment') {
      const attachment = value['attachment'];
      if (isRecord(attachment) && str(attachment, 'hookEvent') === 'SessionStart' && PROCESS_START.test(str(attachment, 'hookName') ?? '')) processStart = at;
    }
  };

  /**
   * A job the transcript still shows running, as the service takes it. One with no job id (its call has no result
   * line) can never be matched to its end: it stops at its start. One an earlier Claude process started died with
   * that process: it stops when the newest process started.
   */
  const settled = (job: Job): ShellJob => {
    if (job.state !== 'running') return { ...job };
    if (processStart !== undefined && job.startedAt < processStart) return { ...job, state: 'stopped', endedAt: processStart };
    if (job.jobId === undefined) return { ...job, state: 'stopped', endedAt: job.startedAt };
    return { ...job };
  };

  const result = (): Rebuilt => ({ changes: [...changes], jobs: jobs.map(settled), subagents: subs.map((sub): RebuiltSubagent => ({ ...sub })) });
  return { add, result };
}

/**
 * Reads a session transcript from the start, as a stream (a transcript can be tens of MB), and rebuilds its task
 * picture: task tool calls and `tasks.mjs` calls in order, background shell jobs and `Agent` calls with their ends.
 * A job still running there is stopped when it has no job id, or when an earlier Claude process started it.
 * Each job and subagent is linked against the task list as it stood at its call. A path that is not a regular file,
 * or a read error, comes back as an Error.
 */
export async function rebuildFromTranscript(path: string): Promise<Rebuilt | Error> {
  try {
    // Never open what is not a regular file: a FIFO with no writer would block the read.
    if (!(await stat(path)).isFile()) return new Error(`not a regular file: ${path}`);
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
  const builder = createBuilder();
  return new Promise((resolve) => {
    const stream = createReadStream(path, { encoding: 'utf8' });
    const lines = createInterface({ input: stream, crlfDelay: Number.POSITIVE_INFINITY });
    // readline passes the stream's error on to the interface: without a listener there it would throw.
    const fail = (error: Error): void => {
      resolve(error);
      lines.close();
    };
    stream.on('error', fail);
    lines.on('error', fail);
    lines.on('line', (line) => {
      builder.add(line);
    });
    lines.on('close', () => {
      resolve(builder.result());
    });
  });
}
