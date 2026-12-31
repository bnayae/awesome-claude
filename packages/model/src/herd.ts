import type { Agent, AgentCall, AutoContinue, AutoStop, AutoWait, LevelRefusal, ShellJob, TurnQuestion, TurnReplyState } from './agent.js';
import { AUTO_CONTINUES_MAX, type AutoSensitivity } from './auto-rules.js';
import { ROW_WORDS } from './design-tokens.js';
import { isHerdJob, linkAgent, type TaskLink } from './agent-link.js';
import type { Ask } from './ask.js';
import { isRecord } from './guards.js';
import { dayKey, type DayStats } from './stats.js';
import { promptExcerpt, SUMMARY_MAX } from './prompt-excerpt.js';
import { isOwnerPrompt, summarizeTool, type HookEvent, type ToolInput } from './hook-event.js';
import { isUpkeep, toolKind, type ToolKind } from './activity.js';
import { applyTaskChange, keepPastGroups, markTaskWork, MAX_PAST, taskCounts, type PastGroup, type SessionTask, type TaskChange, type TaskItem, type TaskState } from './task-list.js';
import { addWaiting, markWork, minuteOf } from './timeline.js';
import { cardText, type TurnCard } from './turn-card.js';

/** Where an agent works. Resolved from its `cwd` by the caller (git lookup lives outside the model). */
export interface Place {
  readonly repo: Agent['repo'];
  readonly place: Agent['place'];
}
export type PlaceResolver = (cwd: string) => Place;

/** One row of `claude agents --json --all`. */
export interface PolledAgent {
  readonly sessionId: string;
  readonly cwd: string;
  readonly name: string;
  /** `busy` or `idle` today; other values are kept as given. */
  readonly status: string;
  readonly startedAt: number;
  readonly pid: number;
  readonly kind: string;
}

export interface HerdState {
  /** Agents that still run, keyed by id. Subagent ids are `<sessionId>/<agentId>`. */
  readonly agents: Readonly<Record<string, Agent>>;
  /** Ended agents, newest first, at most 50. */
  readonly history: readonly Agent[];
  /** Counts since local midnight. `day` is the local date the counts belong to. */
  readonly today: DayStats & { readonly day: string };
  /** Which source created each running session. Hook data wins over poll data. */
  readonly sources: Readonly<Record<string, 'hook' | 'poll'>>;
  /** Process ids from the poll, by session id. */
  readonly pids: Readonly<Record<string, number>>;
  /** Sessions whose turn ended (`Stop`) while subagents still ran. They end when the last subagent stops. */
  readonly turnEnded: Readonly<Record<string, true>>;
  /** Session kind from the poll (`interactive`, `background`, ...). Stop is offered only for `background`. */
  readonly kinds: Readonly<Record<string, string>>;
}

export const EMPTY_HERD: HerdState = { agents: {}, history: [], today: { day: '', shipped: 0, failed: 0, agentMs: 0 }, sources: {}, pids: {}, turnEnded: {}, kinds: {} };

const HISTORY_LIMIT = 50;
const RECENT_STEPS = 6;
const QUIET_WITH_DEAD_PROCESS_MS = 10 * 60_000;
const QUIET_WITHOUT_PROCESS_MS = 60 * 60_000;
const QUESTION_TYPES: ReadonlySet<string> = new Set(['permission_prompt', 'elicitation_dialog', 'agent_needs_input']);
/** Events that start new work, so they may bring an ended turn back (spec 5.2). Others leave history alone. */
const REVIVERS: ReadonlySet<HookEvent['event']> = new Set(['SessionStart', 'UserPromptSubmit', 'PreToolUse']);
/** The monitor skill, as the user types it and as the Skill tool names it. */
const MONITOR_SKILL = 'herd:monitor';
/** The command as typed (`/herd:monitor args`), or in the `<command-name>` form Claude Code stores for a typed command. */
const MONITOR_COMMAND = new RegExp(`^\\s*/${MONITOR_SKILL}(\\s|$)|<command-name>/${MONITOR_SKILL}</command-name>`);

/** The session's own event loads the monitor skill: the user typed `/herd:monitor`, or Claude called the Skill tool with it. */
function opensMonitor(event: HookEvent): boolean {
  if (event.agentId !== undefined) return false;
  if (event.event === 'UserPromptSubmit') return event.prompt !== undefined && MONITOR_COMMAND.test(event.prompt);
  return event.event === 'PreToolUse' && event.toolName === 'Skill' && event.toolInput['skill'] === MONITOR_SKILL;
}


function baseName(p: string): string {
  return p.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? p;
}

function newAgent(id: string, kind: Agent['kind'], sessionId: string, name: string, place: Place, now: number, cwd?: string): Agent {
  return { id, kind, sessionId, name, repo: place.repo, place: place.place, ...(cwd === undefined || cwd === '' ? {} : { cwd }), startedAt: now, lastStepAt: now, toolCalls: 0, errors: 0, recentSteps: [], activity: [] };
}

function withoutKey<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

function rollDay(state: HerdState, now: number): HerdState {
  const day = dayKey(now);
  return state.today.day === day ? state : { ...state, today: { day, shipped: 0, failed: 0, agentMs: 0 } };
}

function put(state: HerdState, agent: Agent): HerdState {
  return { ...state, agents: { ...state.agents, [agent.id]: agent } };
}

/** The running session for an event, created when unknown, or revived from history. */
function session(state: HerdState, event: HookEvent, now: number, resolve: PlaceResolver): { state: HerdState; agent: Agent } {
  const running = state.agents[event.sessionId];
  // A hook always takes the session over from the poll (hook data wins, whichever came first).
  if (running !== undefined) {
    return { state: state.sources[event.sessionId] === 'hook' ? state : { ...state, sources: { ...state.sources, [event.sessionId]: 'hook' } }, agent: running };
  }
  const ended = state.history.find((h) => h.id === event.sessionId);
  const title = 'sessionTitle' in event ? event.sessionTitle : undefined;
  const agent: Agent =
    ended !== undefined
      ? reopen(ended, now)
      : newAgent(event.sessionId, 'session', event.sessionId, title ?? baseName(event.cwd), resolve(event.cwd), now, event.cwd);
  const next: HerdState = {
    ...state,
    history: state.history.filter((h) => h.id !== event.sessionId),
    sources: { ...state.sources, [event.sessionId]: 'hook' },
  };
  return { state: put(next, agent), agent };
}

function reopen(ended: Agent, now: number): Agent {
  const { endedAt: _ended, failReason: _reason, question: _question, waitingSince: _since, currentStep: _step, closedAt: _closed, stoppedAt: _stopped, dialogQuestion: _dialog, ...rest } = ended;
  return { ...rest, lastStepAt: now, turnStartedAt: now, ...(rest.shellJobs === undefined ? {} : { shellJobs: capJobs(rest.shellJobs) }) };
}

/**
 * A new turn began: the stamp of the last `Stop` no longer names the newest turn end. A chat question is answered:
 * it goes, and its wait goes on the timeline. A turn that was already counted starts now, so the wait is not run time.
 */
function newTurn(agent: Agent, now: number): Agent {
  const { stoppedAt: _stopped, ...rest } = agent;
  const marker = rest.turnQuestion;
  if (marker === undefined) return rest;
  const plain = leaveChat(rest, now);
  return marker.counted ? { ...plain, turnStartedAt: now } : plain;
}

/** Ends a chat wait: the question and the marker go, and the wait goes on the timeline. */
function leaveChat(agent: Agent, now: number): Agent {
  const { turnQuestion: _marker, ...rest } = clearQuestion(agent, now);
  return rest;
}

function dropSession(state: HerdState, sessionId: string): HerdState {
  const ids = new Set(Object.values(state.agents).filter((a) => a.sessionId === sessionId).map((a) => a.id));
  return {
    ...state,
    agents: Object.fromEntries(Object.entries(state.agents).filter(([id]) => !ids.has(id))),
    sources: Object.fromEntries(Object.entries(state.sources).filter(([id]) => !ids.has(id))),
    turnEnded: withoutKey(state.turnEnded, sessionId),
  };
}

/** Moves an agent to history and counts it. Ending a session also drops its subagents, uncounted. */
function end(state: HerdState, agent: Agent, now: number, failReason?: string): HerdState {
  // An `Agent` call no subagent took by now can never pair: a later turn must not inherit it.
  const { ask: _ask, agentCalls: _calls, ...plain } = stopJobs(closeWait(agent, now), now);
  const done: Agent = failReason === undefined ? { ...plain, endedAt: now } : { ...plain, endedAt: now, failReason };
  const base = agent.kind === 'session' ? dropSession(state, agent.id) : state;
  return {
    ...base,
    agents: withoutKey(base.agents, agent.id),
    sources: withoutKey(base.sources, agent.id),
    history: [done, ...state.history.filter((h) => h.id !== agent.id)].slice(0, HISTORY_LIMIT),
    today: countEnd(state.today, now - (agent.turnStartedAt ?? agent.startedAt), failReason === undefined),
  };
}

/**
 * The turn ended, and its last running work ended now. With no chat question the session ends. With one, the turn
 * is counted now and the session stays, still waiting on the chat question.
 */
function finishDeferred(state: HerdState, agent: Agent, now: number): HerdState {
  const marker = agent.turnQuestion;
  if (marker === undefined) return end(state, agent, now);
  // As in `end()`: an `Agent` call no subagent took by now can never pair, so a later turn must not inherit it.
  const { agentCalls: _calls, ...rest } = agent;
  const waiting = settleQuestion({ ...rest, turnQuestion: { ...marker, endedAt: now, counted: true } }, now);
  return { ...put(state, waiting), turnEnded: withoutKey(state.turnEnded, agent.id), today: countEnd(state.today, now - (agent.turnStartedAt ?? agent.startedAt), true) };
}

/**
 * Drops a live session and its subagents, uncounted. A session with a running shell job goes to history instead,
 * its running jobs stopped, so the picture still shows them. A session waiting on a chat question goes to history
 * too, with the end time of its turn and without the question. `closedAt` marks a session that `SessionEnd` closed.
 */
function retire(state: HerdState, sessionId: string, now: number, closedAt?: number): HerdState {
  const live = state.agents[sessionId];
  const dropped = dropSession(state, sessionId);
  if (live?.kind !== 'session' || (!hasRunningJob(live) && live.turnQuestion === undefined)) return dropped;
  const marker = live.turnQuestion;
  const { ask: _ask, agentCalls: _calls, ...plain } = stopJobs(marker === undefined ? closeWait(live, now) : leaveChat(live, now), now);
  const entry: Agent = { ...plain, endedAt: marker?.endedAt ?? now, ...(closedAt === undefined ? {} : { closedAt }) };
  return { ...dropped, history: [entry, ...dropped.history.filter((h) => h.id !== sessionId)].slice(0, HISTORY_LIMIT) };
}

function isRunning(job: ShellJob): boolean {
  return job.state === 'running';
}

function hasRunningJob(agent: Agent | undefined): boolean {
  return agent?.shellJobs?.some(isRunning) ?? false;
}

/** The longest shell job label kept. A label falls back to the command, which can be KBs (a heredoc). */
const MAX_JOB_LABEL = 200;

/** A shell job label cut to `MAX_JOB_LABEL` characters, at a word boundary, ending with `…`. A label that fits is kept whole. */
export function capJobLabel(label: string): string {
  return cutAtWord(label, MAX_JOB_LABEL);
}

/** All running jobs and the `MAX_PAST` finished ones that ended last, in their order. */
function capJobs(jobs: readonly ShellJob[]): readonly ShellJob[] {
  const finished = jobs.filter((job) => !isRunning(job));
  if (finished.length <= MAX_PAST) return jobs;
  const kept = new Set(finished.sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt)).slice(0, MAX_PAST));
  return jobs.filter((job) => isRunning(job) || kept.has(job));
}

/** Running shell jobs end as `stopped` now, with no exit code. */
function stopJobs(agent: Agent, now: number): Agent {
  if (agent.shellJobs === undefined || !hasRunningJob(agent)) return agent;
  return { ...agent, shellJobs: capJobs(agent.shellJobs.map((job): ShellJob => (isRunning(job) ? { ...job, state: 'stopped', endedAt: now } : job))) };
}

function text(input: ToolInput, key: string): string {
  const value = input[key];
  return typeof value === 'string' ? value : '';
}

/** Label and link for a new agent. An empty label falls back to the raw description, then to `fallback`. */
function labelled(description: string, fallback: string, agent: Agent): { readonly label: string; readonly link?: TaskLink } {
  const { label, link } = linkAgent(description, agent.taskList ?? []);
  const shown = label !== '' ? label : description !== '' ? description : fallback;
  return link === undefined ? { label: shown } : { label: shown, link };
}

/** Keeps the session's background shell jobs and `Agent` calls, and stops a job that `TaskStop` names. */
function track(agent: Agent, toolName: string, input: ToolInput, toolUseId: string | undefined, now: number): Agent {
  if (toolName === 'Bash' && input['run_in_background'] === true && toolUseId !== undefined) {
    const command = text(input, 'command');
    if (isHerdJob(command)) return agent;
    const description = input['description'];
    const { label, link } = labelled(typeof description === 'string' ? description : command, command, agent);
    const job: ShellJob = { toolUseId, label: capJobLabel(label), ...(link === undefined ? {} : { link }), startedAt: now, state: 'running' };
    return { ...agent, shellJobs: capJobs([...(agent.shellJobs ?? []), job]) };
  }
  if (toolName === 'Agent') {
    const subagentType = text(input, 'subagent_type') || 'general-purpose';
    const call: AgentCall = { toolUseId: toolUseId ?? '', ...labelled(text(input, 'description'), subagentType, agent), subagentType, at: now };
    return { ...agent, agentCalls: [...(agent.agentCalls ?? []), call] };
  }
  if (toolName === 'TaskStop') {
    const taskId = text(input, 'task_id');
    const jobs = agent.shellJobs;
    if (jobs === undefined || !jobs.some((job) => job.jobId === taskId && isRunning(job))) return agent;
    return { ...agent, shellJobs: capJobs(jobs.map((job): ShellJob => (job.jobId === taskId && isRunning(job) ? { ...job, state: 'stopped', endedAt: now } : job))) };
  }
  return agent;
}

/**
 * Forgets a call that never ran: a denied or failed `Bash` or `Agent` call of the session leaves no shell job
 * (one with no job id yet) and no `Agent` call behind. Other ids change nothing.
 */
function untrack(agent: Agent, event: HookEvent & { readonly toolUseId?: string }): Agent {
  const id = event.toolUseId;
  if (event.agentId !== undefined || id === undefined) return agent;
  const jobs = agent.shellJobs;
  const calls = agent.agentCalls;
  const dropJob = jobs?.some((job) => job.toolUseId === id && job.jobId === undefined) ?? false;
  const dropCall = calls?.some((call) => call.toolUseId === id) ?? false;
  if (!dropJob && !dropCall) return agent;
  return {
    ...agent,
    ...(jobs === undefined || !dropJob ? {} : { shellJobs: jobs.filter((job) => job.toolUseId !== id || job.jobId !== undefined) }),
    ...(calls === undefined || !dropCall ? {} : { agentCalls: calls.filter((call) => call.toolUseId !== id) }),
  };
}

function countEnd(today: HerdState['today'], runMs: number, shipped: boolean): HerdState['today'] {
  const agentMs = today.agentMs + Math.max(0, runMs);
  if (!shipped) return { ...today, failed: today.failed + 1, agentMs };
  const fastestMs = today.fastestMs === undefined ? runMs : Math.min(today.fastestMs, runMs);
  return { ...today, shipped: today.shipped + 1, agentMs, fastestMs: Math.max(0, fastestMs) };
}

/** Adds the wait that began at `waitingSince` and ends now to the timeline. No wait, no change. */
function closeWait(agent: Agent, now: number): Agent {
  return agent.waitingSince === undefined ? agent : { ...agent, timeline: addWaiting(agent.timeline, agent.waitingSince, now) };
}

function clearQuestion(agent: Agent, now: number): Agent {
  const { question: _question, waitingSince: _since, dialogQuestion: _dialog, ...rest } = closeWait(agent, now);
  return rest;
}

/** Marks the minute as worked, with the tool kind and the session's subagent count, and on every running task. */
function work(agent: Agent, now: number, kind: ToolKind | undefined, agents: number): Agent {
  const marked = { ...agent, timeline: markWork(agent.timeline, now, { ...(kind === undefined ? {} : { kind }), agents }) };
  return agent.taskList === undefined ? marked : { ...marked, taskList: markTaskWork(agent.taskList, minuteOf(now)) };
}

function subagentCount(state: HerdState, sessionId: string): number {
  return Object.values(state.agents).filter((a) => a.kind === 'subagent' && a.sessionId === sessionId).length;
}

/** Applies a task change to a session. Its `tasks` counts follow the list from then on. */
function withTaskChange(agent: Agent, change: TaskChange, now: number): Agent {
  const before = agent.taskList ?? [];
  const taskList = applyTaskChange(before, change, now);
  const pastGroups = keepPastGroups(before, taskList, agent.pastGroups);
  return { ...agent, taskList, tasks: taskCounts(taskList), ...(pastGroups === undefined ? {} : { pastGroups }) };
}

/**
 * Ends a wait that Claude moved past. An open ask still waits for the user, so its question stays (or comes back).
 * A chat question also still waits: it comes back from its marker.
 */
function settleQuestion(agent: Agent, now: number): Agent {
  // The wait counts from when the ask opened, also after a permission prompt set its own start.
  if (agent.ask !== undefined) return { ...withoutDialogMark(agent), question: agent.ask.spec.question, waitingSince: agent.ask.openedAt };
  // A chat wait counts from the turn end.
  const marker = agent.turnQuestion;
  if (marker !== undefined) return { ...withoutDialogMark(agent), question: marker.text, waitingSince: agent.stoppedAt ?? marker.endedAt };
  return clearQuestion(agent, now);
}

/** The agent without the mark of a dialog question: the question is about to change. */
function withoutDialogMark(agent: Agent): Agent {
  const { dialogQuestion: _dialog, ...rest } = agent;
  return rest;
}

function subagentId(sessionId: string, agentId: string): string {
  return `${sessionId}/${agentId}`;
}

function hasRunningSubagent(state: HerdState, sessionId: string): boolean {
  return Object.values(state.agents).some((a) => a.kind === 'subagent' && a.sessionId === sessionId);
}

/** A subagent or a running shell job keeps the session's turn open. */
export function hasRunningWork(state: HerdState, sessionId: string): boolean {
  return hasRunningSubagent(state, sessionId) || hasRunningJob(state.agents[sessionId]);
}

function step(agent: Agent, summary: string, now: number): Agent {
  return {
    ...settleQuestion(agent, now),
    currentStep: summary,
    lastStepAt: now,
    toolCalls: agent.toolCalls + 1,
    recentSteps: [...agent.recentSteps, summary].slice(-RECENT_STEPS),
  };
}

/** Applies one hook event (spec 5.2 table). Unknown sessions are created from the event. */
export function applyHookEvent(input: HerdState, event: HookEvent, now: number, resolve: PlaceResolver): HerdState {
  const rolled = rollDay(input, now);
  if (event.event === 'SessionEnd') {
    // An idle session sits in history: mark it closed, so nothing offers it a next turn.
    const history = rolled.history.map((h) => (h.id === event.sessionId && h.closedAt === undefined ? { ...h, closedAt: now } : h));
    return { ...retire({ ...rolled, history }, event.sessionId, now, now), pids: withoutKey(rolled.pids, event.sessionId) };
  }
  // Events that change nothing must not create or revive a session.
  if (event.event === 'Notification' && (event.notificationType === undefined || !QUESTION_TYPES.has(event.notificationType))) return rolled;
  if (event.event === 'SubagentStop' && (event.agentId === undefined || rolled.agents[subagentId(event.sessionId, event.agentId)] === undefined)) return rolled;
  // A finished tool call changes nothing for a session Herd does not track: it must not create or revive one.
  if (event.event === 'PostToolUse' && rolled.agents[event.sessionId] === undefined) return rolled;
  const endedTurn = rolled.agents[event.sessionId] === undefined && rolled.history.some((h) => h.id === event.sessionId);
  // A second `Stop` of an ended turn only stamps the entry, when it is not closed and not failed. It counts nothing.
  if (endedTurn && event.event === 'Stop' && event.agentId === undefined) {
    const history = rolled.history.map((h) => (h.id === event.sessionId && h.closedAt === undefined && h.failReason === undefined ? { ...h, stoppedAt: now } : h));
    return { ...rolled, history };
  }
  if (endedTurn && !REVIVERS.has(event.event)) return rolled;
  const { state, agent: found } = session(rolled, event, now, resolve);
  const agent: Agent = opensMonitor(event) && found.taskGuide === undefined ? { ...found, taskGuide: true } : found;
  switch (event.event) {
    case 'SessionStart':
      return put(state, { ...agent, lastStepAt: now, ...(event.sessionTitle === undefined ? {} : { name: event.sessionTitle }) });
    case 'UserPromptSubmit': {
      // A new prompt means running again: no question (but an open ask still waits), and a pending end of turn is void.
      const next = { ...state, turnEnded: withoutKey(state.turnEnded, event.sessionId) };
      // Only the user's own prompt sets the task: a subagent's prompt does not, and an empty one keeps the old text.
      const excerpt = event.agentId === undefined && event.byHerd !== true && event.prompt !== undefined ? promptExcerpt(event.prompt).text : '';
      const turn = event.agentId === undefined ? newTurn(agent, now) : agent;
      // The user's own prompt also starts the auto-continue count again.
      const own = isOwnerPrompt(event) ? withoutAutoCount(turn) : turn;
      return put(next, work({ ...settleQuestion(own, now), lastStepAt: now, ...(excerpt === '' ? {} : { task: excerpt }), ...(event.sessionTitle === undefined ? {} : { name: event.sessionTitle }) }, now, undefined, subagentCount(next, event.sessionId)));
    }
    case 'PreToolUse': {
      const summary = summarizeTool(event.toolName, event.toolInput);
      const kind = isUpkeep(event.toolName, event.toolInput) ? undefined : toolKind(event.toolName);
      const mark = (target: Agent, from: HerdState): Agent => (kind === undefined ? target : work(target, now, kind, subagentCount(from, event.sessionId)));
      if (event.agentId === undefined) return put(state, mark(track(step(newTurn(agent, now), summary, now), event.toolName, event.toolInput, event.toolUseId, now), state));
      const id = subagentId(event.sessionId, event.agentId);
      const sub = state.agents[id] ?? newAgent(id, 'subagent', event.sessionId, event.agentType ?? 'agent', agent, now);
      const withSub = put(state, { ...step(sub, summary, now), ...(event.agentType === undefined ? {} : { agentType: event.agentType }) });
      return put(withSub, mark({ ...agent, lastStepAt: now }, withSub));
    }
    case 'PostToolUse': {
      // A subagent's task tools are its own; the session's list changes only for the session's own calls.
      return put(state, event.taskChange === undefined || event.agentId !== undefined ? agent : withTaskChange(agent, event.taskChange, now));
    }
    case 'PostToolUseFailure': {
      const failed = { ...untrack(agent, event), errors: agent.errors + 1 };
      return put(state, isUpkeep(event.toolName, event.toolInput) ? failed : work(failed, now, undefined, subagentCount(state, event.sessionId)));
    }
    case 'PermissionRequest':
      // The question dialog and plan approval show their own question, and the notification does not replace it.
      if (event.dialogQuestion !== undefined) return put(state, { ...agent, question: shownQuestion(event.dialogQuestion), waitingSince: now, dialogQuestion: true });
      return put(state, { ...withoutDialogMark(agent), question: `Allow ${summarizeTool(event.toolName, event.toolInput)}?`, waitingSince: now });
    case 'Notification':
      // A question notification does not replace the dialog question or the chat question.
      if (agent.dialogQuestion === true) return state;
      if (agent.turnQuestion !== undefined && agent.question === agent.turnQuestion.text) return state;
      return put(state, { ...agent, question: event.message ?? ROW_WORDS.waiting, waitingSince: agent.waitingSince ?? now });
    case 'PermissionDenied':
      return put(state, settleQuestion(untrack(agent, event), now));
    case 'SubagentStart': {
      if (event.agentId === undefined) return state;
      const id = subagentId(event.sessionId, event.agentId);
      const base = newAgent(id, 'subagent', event.sessionId, event.agentType ?? 'agent', agent, now);
      const sub = event.agentType === undefined ? base : { ...base, agentType: event.agentType };
      // The oldest `Agent` call of the same type started this subagent: it gives the description and the link.
      const calls = agent.agentCalls ?? [];
      const index = calls.findIndex((c) => c.subagentType === event.agentType);
      const call = calls[index];
      if (call === undefined) {
        const { link } = linkAgent('', agent.taskList ?? []);
        return put(state, link === undefined ? sub : { ...sub, link });
      }
      const withSession = put(state, { ...agent, agentCalls: calls.filter((_, i) => i !== index) });
      return put(withSession, { ...sub, description: call.label, ...(call.link === undefined ? {} : { link: call.link }) });
    }
    case 'SubagentStop': {
      const sub = event.agentId === undefined ? undefined : state.agents[subagentId(event.sessionId, event.agentId)];
      if (sub === undefined) return state;
      const next = end(state, sub, now);
      const session = next.agents[event.sessionId];
      // The turn already ended and this was its last subagent: the session ends now.
      if (session !== undefined && next.turnEnded[event.sessionId] && !hasRunningWork(next, event.sessionId)) return finishDeferred(next, session, now);
      return next;
    }
    case 'TaskCreated': {
      if (agent.taskList !== undefined) return state;
      const tasks = agent.tasks ?? { done: 0, total: 0 };
      return put(state, { ...agent, tasks: { ...tasks, total: tasks.total + 1 } });
    }
    case 'TaskCompleted': {
      if (agent.taskList !== undefined) return state;
      const tasks = agent.tasks ?? { done: 0, total: 0 };
      return put(state, { ...agent, tasks: { done: tasks.done + 1, total: Math.max(tasks.total, tasks.done + 1) } });
    }
    case 'Stop': {
      // A turn with no prompt and no tool call ends a chat wait. The new last message gets its own verdict.
      const marker = agent.turnQuestion;
      const left = marker === undefined ? agent : leaveChat(agent, now);
      // The main session's `Stop` stamps the session, so a verdict on its last message can find this turn end.
      const stamped: Agent = event.agentId === undefined ? { ...left, stoppedAt: now } : left;
      // An open ask also defers the end: the user still has a card to answer.
      if (hasRunningWork(state, event.sessionId) || agent.ask !== undefined) return { ...put(state, stamped), turnEnded: { ...state.turnEnded, [event.sessionId]: true } };
      // A turn counted when it first ended goes back to history uncounted.
      if (marker?.counted === true) return { ...end(state, stamped, now), today: state.today };
      return end(state, stamped, now);
    }
    case 'StopFailure':
      return end(state, newTurn(agent, now), now, event.error ?? 'failed');
  }
}

/** Sets the job id on the session's shell job of a `Bash` call. Unknown session or call: the same state. */
export function applyShellJobId(state: HerdState, sessionId: string, toolUseId: string, jobId: string): HerdState {
  const agent = state.agents[sessionId];
  const jobs = agent?.shellJobs;
  if (agent?.kind !== 'session' || jobs === undefined || !jobs.some((job) => job.toolUseId === toolUseId)) return state;
  return put(state, { ...agent, shellJobs: jobs.map((job) => (job.toolUseId === toolUseId ? { ...job, jobId } : job)) });
}

/**
 * Ends a running shell job. A job that already ended, or an unknown session or job, gives the same state.
 * If the turn ended and this was the last running work, the session ends now.
 */
export function applyShellJobEnd(state: HerdState, sessionId: string, jobId: string, jobEnd: { readonly state: 'done' | 'failed' | 'stopped'; readonly exitCode?: number }, now: number): HerdState {
  const agent = state.agents[sessionId];
  const jobs = agent?.shellJobs;
  if (agent?.kind !== 'session' || jobs === undefined || !jobs.some((job) => job.jobId === jobId && isRunning(job))) return state;
  const ended = (job: ShellJob): ShellJob => ({ ...job, state: jobEnd.state, endedAt: now, ...(jobEnd.exitCode === undefined ? {} : { exitCode: jobEnd.exitCode }) });
  const updated: Agent = { ...agent, shellJobs: capJobs(jobs.map((job) => (job.jobId === jobId && isRunning(job) ? ended(job) : job))) };
  const next = put(state, updated);
  return next.turnEnded[sessionId] && !hasRunningWork(next, sessionId) && updated.ask === undefined ? finishDeferred(next, updated, now) : next;
}

/** A subagent the transcript shows: its `Agent` call, and its end when the transcript has one. */
export interface RebuiltSubagent {
  readonly toolUseId: string;
  /** From the call's result. Live hooks name the subagent `<sessionId>/<agentId>`. */
  readonly agentId?: string;
  readonly subagentType: string;
  readonly label: string;
  readonly link?: TaskLink;
  readonly startedAt: number;
  readonly endedAt?: number;
}

/** A session's task picture as its transcript tells it: task changes in order, shell jobs and subagents. */
export interface Rebuilt {
  readonly changes: readonly { readonly at: number; readonly change: TaskChange }[];
  readonly jobs: readonly ShellJob[];
  readonly subagents: readonly RebuiltSubagent[];
}

/**
 * The service lacks the session's task picture: the session is unknown (Herd started late), or it came back from
 * history with no task titles (a restart), and it has no labelled shell job, no `Agent` call and no described
 * subagent. A job has an empty label only when its call had no description and no command (jobs saved to disk are not
 * read back), and a subagent that only its own hooks made (it ran across a restart) has no description: neither counts.
 */
export function pictureMissing(state: HerdState, sessionId: string): boolean {
  const session = state.agents[sessionId] ?? state.history.find((h) => h.id === sessionId);
  if (session === undefined) return true;
  if (session.kind !== 'session') return false;
  const noTitles = (session.taskList ?? []).every((row) => row.subject === undefined);
  const noJobs = !(session.shellJobs ?? []).some((job) => job.label !== '');
  const noSubagents = !Object.values(state.agents).some((a) => a.kind === 'subagent' && a.sessionId === sessionId && a.description !== undefined);
  return noTitles && noJobs && (session.agentCalls ?? []).length === 0 && noSubagents;
}

/**
 * The rebuilt list in its order, merged with the session's rows by id. A row with a subject was set live and keeps
 * everything. A row with none came from disk: it takes the rebuilt row (subject, state, note, times) and keeps only
 * its worked minutes. Session rows the rebuilt list lacks come after.
 */
function mergeTasks(live: readonly SessionTask[] | undefined, rebuilt: readonly SessionTask[]): readonly SessionTask[] {
  if (live === undefined) return rebuilt;
  const overlaid = rebuilt.map((from): SessionTask => {
    const row = live.find((r) => r.id === from.id);
    if (row === undefined) return from;
    if (row.subject !== undefined) return row;
    return row.work === undefined ? from : { ...from, work: row.work };
  });
  return [...overlaid, ...live.filter((row) => !rebuilt.some((r) => r.id === row.id))];
}

/** Inserts `entry` before the first entry that ended earlier, so history stays newest first. */
function insertHistory(history: readonly Agent[], entry: Agent): Agent[] {
  const endedAt = entry.endedAt ?? Number.POSITIVE_INFINITY;
  const at = history.findIndex((h) => (h.endedAt ?? 0) < endedAt);
  return at < 0 ? [...history, entry] : [...history.slice(0, at), entry, ...history.slice(at)];
}

/** Adds the parts a known subagent lacks (description, link). Live wins for the rest. */
function fillSubagent(agent: Agent, sub: RebuiltSubagent): Agent {
  return {
    ...agent,
    ...(agent.description === undefined ? { description: sub.label } : {}),
    ...(agent.link === undefined && sub.link !== undefined ? { link: sub.link } : {}),
  };
}

/**
 * Fills a session's missing task picture from its transcript (spec "A complete picture at any time"). Live wins:
 * a task row set live (it has a subject) keeps everything; a row from disk takes the rebuilt row; a job or subagent already known is kept,
 * a subagent only takes a missing description and link. Finished subagents go to history. A running subagent runs
 * only when its agent id is known and the session holds no `Agent` call for it: otherwise the live hooks bring it.
 * A session whose turn ended meanwhile (in history) takes it as `end()` would: running jobs stop now, running
 * subagents are left out. An unknown session gives the same state.
 */
export function applyRebuild(state: HerdState, sessionId: string, rebuilt: Rebuilt, now: number): HerdState {
  const running = state.agents[sessionId];
  const session = running ?? state.history.find((h) => h.id === sessionId);
  if (session?.kind !== 'session') return state;
  let list: SessionTask[] = [];
  let past: readonly PastGroup[] | undefined;
  for (const { at, change } of rebuilt.changes) {
    const next = applyTaskChange(list, change, at);
    past = keepPastGroups(list, next, past);
    list = next;
  }
  const taskList = mergeTasks(session.taskList, list);
  // A live job with an empty label (its call had no description and no command) takes the rebuilt label and keeps its
  // own state and times. Jobs saved to disk are not read back, so none comes from there.
  const liveJobs = (session.shellJobs ?? []).map((job): ShellJob => {
    const label = job.label === '' ? rebuilt.jobs.find((r) => r.toolUseId === job.toolUseId)?.label : undefined;
    return label === undefined ? job : { ...job, label: capJobLabel(label) };
  });
  const jobs = capJobs([...rebuilt.jobs.filter((job) => !liveJobs.some((j) => j.toolUseId === job.toolUseId)), ...liveJobs].sort((a, b) => a.startedAt - b.startedAt));
  const pastGroups = session.pastGroups ?? past;
  const merged: Agent = {
    ...session,
    ...(taskList.length === 0 && session.taskList === undefined ? {} : { taskList, tasks: taskCounts(taskList) }),
    ...(jobs.length === 0 ? {} : { shellJobs: jobs }),
    ...(pastGroups === undefined ? {} : { pastGroups }),
  };
  const updated = running === undefined ? stopJobs(merged, now) : merged;
  let next: HerdState = running === undefined ? { ...state, history: state.history.map((h) => (h === session ? updated : h)) } : put(state, updated);
  const calls = running?.agentCalls ?? [];
  for (const sub of rebuilt.subagents) {
    const id = subagentId(sessionId, sub.agentId ?? sub.toolUseId);
    const live = next.agents[id];
    if (live !== undefined) {
      next = put(next, fillSubagent(live, sub));
      continue;
    }
    if (next.history.some((h) => h.id === id)) {
      next = { ...next, history: next.history.map((h) => (h.id === id ? fillSubagent(h, sub) : h)) };
      continue;
    }
    const base = newAgent(id, 'subagent', sessionId, sub.subagentType, session, sub.startedAt);
    const agent: Agent = { ...base, agentType: sub.subagentType, description: sub.label, ...(sub.link === undefined ? {} : { link: sub.link }), lastStepAt: sub.endedAt ?? now };
    if (sub.endedAt !== undefined) {
      next = { ...next, history: insertHistory(next.history, { ...agent, endedAt: sub.endedAt }).slice(0, HISTORY_LIMIT) };
      continue;
    }
    // Only a running subagent whose stop the live hooks can name, and that no held call will pair with, runs.
    if (running === undefined || sub.agentId === undefined || calls.some((call) => call.toolUseId === sub.toolUseId)) continue;
    next = put(next, agent);
  }
  return next;
}

/** Sets the monitor page on a session. Null when the session is not running here. The caller checks the URL. */
export function applyMonitorLink(state: HerdState, sessionId: string, url: string): HerdState | null {
  const agent = state.agents[sessionId];
  if (agent === undefined || agent.kind !== 'session') return null;
  return put(state, { ...agent, monitorUrl: url });
}

/** Marks a session, running or idle in history, as guided (`Agent.taskGuide`). Any other id gives the same state. */
export function applyTaskGuide(state: HerdState, sessionId: string): HerdState {
  const running = state.agents[sessionId];
  if (running !== undefined) return running.kind === 'session' && running.taskGuide === undefined ? put(state, { ...running, taskGuide: true }) : state;
  const entry = state.history.find((h) => h.id === sessionId);
  if (entry === undefined || entry.kind !== 'session' || entry.taskGuide !== undefined) return state;
  return { ...state, history: state.history.map((h) => (h === entry ? { ...h, taskGuide: true as const } : h)) };
}

/** Sets a task's state from a report. Null when the session is not running here. */
export function applyTaskReport(state: HerdState, sessionId: string, taskId: string, taskState: TaskState, note: string | undefined, now: number): HerdState | null {
  const agent = state.agents[sessionId];
  if (agent === undefined || agent.kind !== 'session') return null;
  const change: TaskChange = { kind: 'report', id: taskId, state: taskState, ...(note === undefined ? {} : { note }) };
  return put(state, withTaskChange(agent, change, now));
}

/**
 * Applies task items from a script. Gives 'unknown-session' when the session is not
 * running here; 'resend' (nothing applied) when a live item has no title and the row cannot supply
 * one, because subjects never reach disk and an idle session comes back without them.
 */
export function applyTaskItems(state: HerdState, sessionId: string, items: readonly TaskItem[], now: number): HerdState | 'unknown-session' | 'resend' {
  const agent = state.agents[sessionId];
  if (agent === undefined || agent.kind !== 'session') return 'unknown-session';
  const list = agent.taskList ?? [];
  const needsTitle = items.some((item) => item.status !== 'deleted' && item.title === undefined && list.find((row) => row.id === item.id)?.subject === undefined);
  if (needsTitle) return 'resend';
  return put(state, withTaskChange(agent, { kind: 'items', items }, now));
}

/**
 * `text` cut to at most `max` characters: at the last word boundary that leaves room for `…`, or inside a word longer
 * than the room. Never splits a surrogate pair and leaves no whitespace before the `…`. Text that fits is kept whole.
 */
function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  let room = text.slice(0, max - 1);
  // A high surrogate at the end is half of a pair: drop it.
  if (/[\uD800-\uDBFF]$/.test(room)) room = room.slice(0, -1);
  const boundary = Math.max(room.lastIndexOf(' '), room.lastIndexOf('\n'));
  const kept = (boundary > 0 ? room.slice(0, boundary) : room).trimEnd();
  return `${kept}…`;
}

/**
 * Sets `task` on a running session, or on its history entry. The text is trimmed, cut to 2 non-empty
 * lines and `SUMMARY_MAX` characters (at a word boundary, ending with `…`). An empty text or an unknown session changes nothing.
 */
export function applyTaskSummary(state: HerdState, sessionId: string, text: string): HerdState {
  const task = cutAtWord(text.split('\n').map((line) => line.trim()).filter((line) => line !== '').slice(0, 2).join('\n'), SUMMARY_MAX);
  if (task === '') return state;
  const running = state.agents[sessionId];
  if (running !== undefined) return running.kind === 'session' ? put(state, { ...running, task }) : state;
  const entry = state.history.find((h) => h.id === sessionId);
  if (entry === undefined || entry.kind !== 'session') return state;
  return { ...state, history: state.history.map((h) => (h === entry ? { ...h, task } : h)) };
}

/** The longest chat or dialog question shown. */
const TURN_QUESTION_MAX = 140;
/** The question shown when the verdict gives no text. */
const TURN_QUESTION_FALLBACK = 'Claude is waiting for you';

/** The question as shown: its first non-empty line, cut to 140 characters. No text gives the fallback. */
function shownQuestion(question: string): string {
  const line = question.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
  return line === '' ? TURN_QUESTION_FALLBACK : cutAtWord(line, TURN_QUESTION_MAX);
}

/**
 * Applies a "waiting" verdict on the last message of the turn that ended at `stoppedAt` (spec Part 1, step 5).
 * The question is its first non-empty line, cut to 140 characters. An ended session comes back to `agents`,
 * already counted. A session whose end is deferred gets the question, not counted yet. Any other case is a late
 * verdict: the same state comes back.
 */
export function applyTurnQuestion(state: HerdState, sessionId: string, question: string, stoppedAt: number): HerdState {
  return waitOnTurn(state, sessionId, question, stoppedAt);
}

function waitOnTurn(state: HerdState, sessionId: string, question: string, stoppedAt: number, card?: TurnCard): HerdState {
  const text = shownQuestion(question);
  const shown = { text, ...(card === undefined ? {} : { card }) };
  const running = state.agents[sessionId];
  if (running !== undefined) {
    if (running.kind !== 'session' || running.stoppedAt !== stoppedAt || state.turnEnded[sessionId] !== true || running.ask !== undefined || running.turnQuestion !== undefined) return state;
    return put(state, { ...withoutDialogMark(running), question: text, waitingSince: stoppedAt, turnQuestion: { ...shown, endedAt: stoppedAt, counted: false } });
  }
  const entry = state.history.find((h) => h.id === sessionId);
  if (entry === undefined || entry.kind !== 'session' || entry.stoppedAt !== stoppedAt || entry.failReason !== undefined || entry.closedAt !== undefined) return state;
  // The turn is already in today's counts: it comes back as it ended, only without its end time.
  const { endedAt, ...rest } = entry;
  const back: Agent = { ...withoutDialogMark(rest), question: text, waitingSince: stoppedAt, turnQuestion: { ...shown, endedAt: endedAt ?? stoppedAt, counted: true } };
  const next: HerdState = { ...state, history: state.history.filter((h) => h.id !== sessionId), sources: { ...state.sources, [sessionId]: 'hook' } };
  return put(next, back);
}

/**
 * Shows the card of the turn that ended at `stoppedAt`: as `applyTurnQuestion` with the card in one line. When the
 * question of that turn shows already, a `questions` card is only added to it, and a `next` card changes nothing.
 */
export function applyTurnCard(state: HerdState, sessionId: string, card: TurnCard, stoppedAt: number): HerdState {
  const marker = turnQuestionAt(state, sessionId, stoppedAt);
  if (marker === undefined) return waitOnTurn(state, sessionId, cardText(card), stoppedAt, card);
  return marker.card !== undefined || card.kind !== 'questions' ? state : withTurnQuestion(state, sessionId, { ...marker, card });
}

/** Says how the owner's answer to the turn that ended at `stoppedAt` goes. The same state when its question does not show. */
export function applyTurnReply(state: HerdState, sessionId: string, stoppedAt: number, reply: TurnReplyState): HerdState {
  const marker = turnQuestionAt(state, sessionId, stoppedAt);
  return marker === undefined || marker.reply === reply ? state : withTurnQuestion(state, sessionId, { ...marker, reply });
}

/**
 * The owner does not answer the question, or wants no next step, after the turn that ended at `stoppedAt`. A counted
 * session goes back to history as it was, with the wait on its timeline. It stays while it has running work, or a
 * permission prompt or dialog over the card. The stamp goes, so nothing late finds this turn end. The same state when
 * nothing of that turn end shows.
 */
export function applyTurnDismiss(state: HerdState, sessionId: string, stoppedAt: number, now: number): HerdState {
  const agent = state.agents[sessionId];
  const marker = turnQuestionAt(state, sessionId, stoppedAt);
  if (agent === undefined || marker === undefined) return state;
  const { turnQuestion: _marker, stoppedAt: _stopped, ...rest } = { ...agent, timeline: addWaiting(agent.timeline, stoppedAt, now) };
  const { question: _question, waitingSince: _since, dialogQuestion: _dialog, ...idle } = rest;
  // Another question can sit over the card. It still waits, with its own start.
  const isCovered = agent.question !== marker.text || agent.dialogQuestion === true;
  const left = isCovered ? rest : idle;
  if (!marker.counted) return put(state, left);
  // As in `newTurn`: a counted turn is over, so what runs now counts from here. The session ends with its last work.
  if (hasRunningWork(state, sessionId)) return { ...put(state, { ...left, turnStartedAt: now }), turnEnded: { ...state.turnEnded, [sessionId]: true } };
  if (isCovered) return put(state, { ...left, turnStartedAt: now });
  const dropped = dropSession(state, sessionId);
  return { ...dropped, history: insertHistory(dropped.history, { ...idle, endedAt: marker.endedAt }).slice(0, HISTORY_LIMIT) };
}

/** The chat question that a session shows for the turn that ended at `stoppedAt`. */
function turnQuestionAt(state: HerdState, sessionId: string, stoppedAt: number): TurnQuestion | undefined {
  const agent = state.agents[sessionId];
  return agent?.stoppedAt === stoppedAt ? agent.turnQuestion : undefined;
}

function withTurnQuestion(state: HerdState, sessionId: string, turnQuestion: TurnQuestion): HerdState {
  const agent = state.agents[sessionId];
  return agent === undefined ? state : put(state, { ...agent, turnQuestion });
}

/** The agent without its auto-continue count: the user typed a prompt. */
function withoutAutoCount(agent: Agent): Agent {
  const { autoSincePrompt: _count, ...rest } = agent;
  return rest;
}

/** The agent with one more auto-continue: the item appended (oldest dropped past the cap) and the count up by 1. */
function withAutoContinue(agent: Agent, item: AutoContinue): Agent {
  const shown: AutoContinue = { ...item, question: shownQuestion(item.question) };
  return { ...agent, autoContinues: [...(agent.autoContinues ?? []), shown].slice(-AUTO_CONTINUES_MAX), autoSincePrompt: (agent.autoSincePrompt ?? 0) + 1 };
}

/**
 * A rule let the session go on after the turn that ended at `stoppedAt` (auto-continue spec, section 6). The `Stop`
 * was applied and counted before. An ended session comes back to `agents` running, as a new turn from `item.at`.
 * A session whose end is deferred stays and is no longer ending: like a typed prompt, its turn goes on. Either way
 * the stamp goes, so a late turn-end verdict is dropped. The chat question may show already: it goes too. Checks as
 * `applyTurnQuestion`; any other case gives the same state.
 */
export function applyAutoContinue(state: HerdState, sessionId: string, item: AutoContinue, stoppedAt: number): HerdState {
  const running = state.agents[sessionId];
  if (running !== undefined) {
    // A session is still here after its turn end when work holds that end back, or when its chat question shows.
    const ended = state.turnEnded[sessionId] === true || running.turnQuestion !== undefined;
    if (running.kind !== 'session' || running.stoppedAt !== stoppedAt || !ended || running.ask !== undefined) return state;
    const next = clearQuestion(newTurn(running, item.at), item.at);
    return { ...put(state, withAutoContinue({ ...next, lastStepAt: item.at }, item)), turnEnded: withoutKey(state.turnEnded, sessionId) };
  }
  const entry = state.history.find((h) => h.id === sessionId);
  if (entry === undefined || entry.kind !== 'session' || entry.stoppedAt !== stoppedAt || entry.failReason !== undefined || entry.closedAt !== undefined) return state;
  const { turnQuestion: _marker, ...back } = withoutDialogMark(reopen(entry, item.at));
  const next: HerdState = { ...state, history: state.history.filter((h) => h.id !== sessionId), sources: { ...state.sources, [sessionId]: 'hook' } };
  return put(next, withAutoContinue(back, item));
}

/**
 * A rule answered a dialog, a plan or a page question. Claude goes on, so a dialog question goes. An open ask stays
 * until `applyAskClose`. A session that does not run gives the same state: the answer was not counted, so do not give it.
 */
export function applyAutoAnswer(state: HerdState, sessionId: string, item: AutoContinue): HerdState {
  const running = state.agents[sessionId];
  if (running?.kind !== 'session') return state;
  return put(state, withAutoContinue({ ...settleQuestion(running, item.at), lastStepAt: item.at }, item));
}

/**
 * Changes the count of automatic answers of a session, running or in history, when something is known late. `item`: an
 * answer that Claude got, and that is not shown yet. The question stays as it is.
 */
export function applyAutoCount(state: HerdState, sessionId: string, by: number, item?: AutoContinue): HerdState {
  const session = findSession(state, sessionId);
  if (session === undefined) return state;
  const count = Math.max(0, (session.autoSincePrompt ?? 0) + by);
  const shown = item === undefined ? session : withAutoContinue(session, item);
  return replaceSession(state, count === 0 ? withoutAutoCount(shown) : { ...shown, autoSincePrompt: count });
}

/**
 * Sets the wait of a session, running or in history: a chat question opens after its turn ended, and
 * `applyTurnQuestion` brings the session back with its wait. Any other id gives the same state.
 */
export function applyAutoWait(state: HerdState, sessionId: string, wait: AutoWait): HerdState {
  const running = state.agents[sessionId];
  if (running !== undefined) return running.kind === 'session' ? put(state, { ...running, autoWait: wait }) : state;
  const entry = state.history.find((h) => h.id === sessionId);
  if (entry?.kind !== 'session') return state;
  return { ...state, history: state.history.map((h) => (h === entry ? { ...h, autoWait: wait } : h)) };
}

/** Removes the wait `waitId` of a session, running or in history. An old id gives the same state. */
export function applyAutoWaitEnd(state: HerdState, sessionId: string, waitId: string): HerdState {
  const running = state.agents[sessionId];
  if (running !== undefined) return running.autoWait?.id === waitId ? put(state, withoutAutoWait(running)) : state;
  const entry = state.history.find((h) => h.id === sessionId);
  if (entry?.autoWait?.id !== waitId) return state;
  return { ...state, history: state.history.map((h) => (h === entry ? withoutAutoWait(h) : h)) };
}

function withoutAutoWait(agent: Agent): Agent {
  const { autoWait: _wait, ...rest } = agent;
  return rest;
}

/** What the owner did with an automatic answer. `kept`: an undo that did not reach Claude. */
export type AnswerMark = 'closed' | 'undoing' | 'undone' | 'kept';

function marked(item: AutoContinue, mark: AnswerMark): AutoContinue {
  if (mark === 'closed') return { ...item, closed: true };
  const { undoing: _undoing, ...rest } = item;
  return mark === 'kept' ? rest : { ...rest, [mark]: true };
}

/** Marks an automatic answer of a session, running or in history. An unknown one gives the same state. */
export function applyAnswerMark(state: HerdState, sessionId: string, answerId: string, mark: AnswerMark): HerdState {
  const session = findSession(state, sessionId);
  if (session?.autoContinues?.some(({ id }) => id === answerId) !== true) return state;
  return replaceSession(state, { ...session, autoContinues: session.autoContinues.map((item) => (item.id === answerId ? marked(item, mark) : item)) });
}

/** An automatic answer that can still be undone or closed: none in a session that is closed. */
export function findAnswer(state: HerdState, sessionId: string, answerId: string): AutoContinue | undefined {
  const session = findSession(state, sessionId);
  return session?.closedAt === undefined ? session?.autoContinues?.filter((item) => item.id !== undefined).find(({ id }) => id === answerId) : undefined;
}

/** Keeps a question that stayed with the owner, in a session that runs or is in history. It counts as nothing else. */
export function applyAutoStop(state: HerdState, sessionId: string, stop: AutoStop): HerdState {
  const session = findSession(state, sessionId);
  if (session === undefined) return state;
  const shown: AutoStop = { ...stop, question: shownQuestion(stop.question) };
  return replaceSession(state, { ...session, autoStops: [...(session.autoStops ?? []), shown].slice(-AUTO_CONTINUES_MAX) });
}

/** Closes the card of a question that stayed with the owner. An unknown one gives the same state. */
export function applyStopClose(state: HerdState, sessionId: string, stopId: string): HerdState {
  const session = findSession(state, sessionId);
  if (session?.autoStops?.some(({ id }) => id === stopId) !== true) return state;
  return replaceSession(state, { ...session, autoStops: session.autoStops.map((stop) => (stop.id === stopId ? { ...stop, closed: true } : stop)) });
}

/** The new level of a rule, or why it was not written. */
export type LevelChange = { readonly sensitivity: AutoSensitivity } | { readonly refused: LevelRefusal };

type ShownLevel = { readonly sensitivity: AutoSensitivity } | { readonly levelRefused: LevelRefusal };

function withLevel<T extends { readonly levelRefused?: LevelRefusal }>(item: T, change: LevelChange): Omit<T, 'levelRefused'> & ShownLevel {
  const { levelRefused: _refused, ...rest } = item;
  const shown: ShownLevel = 'refused' in change ? { levelRefused: change.refused } : { sensitivity: change.sensitivity };
  return { ...rest, ...shown };
}

/** Shows a change of the level on one answer or stop. The same state for an unknown one, and for a stop that names no rule. */
export function applyAutoLevel(state: HerdState, sessionId: string, itemId: string, change: LevelChange): HerdState {
  const session = findSession(state, sessionId);
  if (session?.autoContinues?.some(({ id }) => id === itemId) === true) {
    return replaceSession(state, { ...session, autoContinues: session.autoContinues.map((item) => (item.id === itemId ? withLevel(item, change) : item)) });
  }
  if (session?.autoStops?.some(({ id, stop }) => id === itemId && stop.by === 'word') !== true) return state;
  return replaceSession(state, { ...session, autoStops: session.autoStops.map((item) => (item.id === itemId ? withLevel(item, change) : item)) });
}

/**
 * Says whether the mod of a session, running or in history, can send an undo, and also a reply of the owner. The same
 * state when nothing changed.
 */
export function applyUndoReady(state: HerdState, sessionId: string, ready: boolean, takesReplies = false): HerdState {
  const session = findSession(state, sessionId);
  if (session === undefined || ((session.undoReady === true) === ready && (session.replyReady === true) === (ready && takesReplies))) return state;
  const { undoReady: _ready, replyReady: _replies, ...rest } = session;
  return replaceSession(state, ready ? { ...rest, undoReady: true, ...(takesReplies ? { replyReady: true } : {}) } : rest);
}

function findSession(state: HerdState, sessionId: string): Agent | undefined {
  const found = state.agents[sessionId] ?? state.history.find((h) => h.id === sessionId);
  return found?.kind === 'session' ? found : undefined;
}

/** Puts a changed session back where it is: running, or in history. */
function replaceSession(state: HerdState, session: Agent): HerdState {
  if (state.agents[session.id] !== undefined) return put(state, session);
  return { ...state, history: state.history.map((h) => (h.id === session.id ? session : h)) };
}

/** Sets the commit count of a running session. Any other session leaves the state as it was. */
export function applyCommits(state: HerdState, sessionId: string, commits: number): HerdState {
  const agent = state.agents[sessionId];
  if (agent === undefined || agent.kind !== 'session') return state;
  return put(state, { ...agent, commits });
}

/**
 * Opens an ask card on a session. Null when the session is unknown. A session that only sits in
 * history comes back to running, as a reviver event would bring it.
 */
export function applyAskOpen(state: HerdState, sessionId: string, ask: Ask, now: number): HerdState | null {
  const running = state.agents[sessionId];
  const ended = running === undefined ? state.history.find((h) => h.id === sessionId) : undefined;
  // The ask wins over a chat question: a live session starts a new turn.
  const base = running === undefined ? (ended === undefined ? undefined : reopen(ended, now)) : newTurn(running, now);
  if (base === undefined || base.kind !== 'session') return null;
  const next: HerdState =
    ended === undefined
      ? state
      : { ...state, history: state.history.filter((h) => h.id !== sessionId), sources: { ...state.sources, [sessionId]: 'hook' } };
  return put(next, { ...withoutDialogMark(base), ask, question: ask.spec.question, waitingSince: now });
}

/**
 * Moves every blocked task back to running. An ask has no link to a task, so all blocked tasks of the session count as
 * blocked on it. A session with no blocked task comes back as it was: it gets no task list from this.
 */
function unblockTasks(agent: Agent, now: number): Agent {
  const items = (agent.taskList ?? []).filter((row) => row.state === 'blocked').map((row): TaskItem => ({ id: row.id, status: 'running' }));
  return items.length === 0 ? agent : withTaskChange(agent, { kind: 'items', items }, now);
}

/**
 * Closes an ask card. A stale id changes nothing. If the turn ended while it was open, the session ends now.
 * A closed ask no longer blocks: the session's blocked tasks go back to running, so no task waits with nothing open.
 * A service stop closes its asks unanswered through here too; that state dies with the process, so it needs no other rule.
 */
export function applyAskClose(state: HerdState, sessionId: string, askId: string, now: number): HerdState {
  const agent = state.agents[sessionId];
  if (agent?.ask?.id !== askId) return state;
  const { ask: _ask, ...withoutAsk } = agent;
  const rest = unblockTasks(clearQuestion(withoutAsk, now), now);
  const next = put(state, rest);
  return next.turnEnded[sessionId] && !hasRunningWork(next, sessionId) ? finishDeferred(next, rest, now) : next;
}

/** Merges one `claude agents` poll. Hook sessions keep their data; poll-only sessions follow the poll. */
export function applyAgentsPoll(input: HerdState, polled: readonly PolledAgent[], now: number, resolve: PlaceResolver): HerdState {
  let state = rollDay(input, now);
  const seen = new Set(polled.map((p) => p.sessionId));
  for (const [id, source] of Object.entries(state.sources)) {
    if (source === 'poll' && !seen.has(id)) {
      state = { ...state, agents: withoutKey(state.agents, id), sources: withoutKey(state.sources, id), pids: withoutKey(state.pids, id), kinds: withoutKey(state.kinds, id) };
    }
  }
  for (const p of polled) {
    state = { ...state, pids: { ...state.pids, [p.sessionId]: p.pid }, kinds: { ...state.kinds, [p.sessionId]: p.kind } };
    if (state.sources[p.sessionId] === 'hook') continue;
    // The hooks ended this turn; an idle poll row must not bring it back.
    if (state.agents[p.sessionId] === undefined && state.history.some((h) => h.id === p.sessionId)) continue;
    const known = state.agents[p.sessionId];
    const base = known ?? { ...newAgent(p.sessionId, 'session', p.sessionId, p.name, resolve(p.cwd), p.startedAt, p.cwd), startedAt: p.startedAt };
    const agent: Agent = { ...base, name: p.name, lastStepAt: p.status === 'busy' ? now : base.lastStepAt };
    state = { ...put(state, agent), sources: { ...state.sources, [p.sessionId]: 'poll' } };
  }
  return state;
}

/** Drops sessions that stopped without an event (spec 5.2: interrupts that send nothing). */
export function pruneStale(state: HerdState, now: number, alive: (pid: number) => boolean): HerdState {
  let next = state;
  for (const agent of Object.values(state.agents)) {
    if (agent.kind !== 'session') continue;
    const quiet = now - agent.lastStepAt;
    const pid = state.pids[agent.id];
    // With no process to check, an open ask is the sign of life: the service closes the ask when ask.mjs drops its connection.
    const stale = pid === undefined ? agent.ask === undefined && quiet >= QUIET_WITHOUT_PROCESS_MS : quiet >= QUIET_WITH_DEAD_PROCESS_MS && !alive(pid);
    if (!stale) continue;
    next = { ...retire(next, agent.id, now), pids: withoutKey(next.pids, agent.id) };
  }
  // Subagents whose session is gone can never get their stop event.
  const orphans = Object.values(next.agents).filter((a) => a.kind === 'subagent' && next.agents[a.sessionId] === undefined);
  for (const orphan of orphans) next = { ...next, agents: withoutKey(next.agents, orphan.id), sources: withoutKey(next.sources, orphan.id) };
  return next;
}

/**
 * An agent may omit `task` (a string when present), `monitorUrl` (a string when present; the host re-checks
 * the URL itself) and `ask` (an object with a string `id` when present).
 */
function hasValidOptionalFields(agent: unknown): boolean {
  if (!isRecord(agent)) return false;
  const ask = agent['ask'];
  return (
    (agent['task'] === undefined || typeof agent['task'] === 'string') &&
    (agent['monitorUrl'] === undefined || typeof agent['monitorUrl'] === 'string') &&
    (agent['taskGuide'] === undefined || agent['taskGuide'] === true) &&
    (ask === undefined || (isRecord(ask) && typeof ask['id'] === 'string'))
  );
}

/**
 * Top-level shape check of a herd state from another process. Its agents are trusted as `Agent`
 * values: the state comes from our own service (see the M1 ruling on shallow checks).
 */
export function isHerdState(value: unknown): value is HerdState {
  return (
    isRecord(value) &&
    isRecord(value['agents']) &&
    Object.values(value['agents']).every(hasValidOptionalFields) &&
    Array.isArray(value['history']) &&
    value['history'].every(hasValidOptionalFields) &&
    isRecord(value['today']) &&
    isRecord(value['sources']) &&
    isRecord(value['pids']) &&
    isRecord(value['turnEnded']) &&
    isRecord(value['kinds'])
  );
}
