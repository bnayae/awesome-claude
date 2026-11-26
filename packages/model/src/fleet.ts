import type { Agent } from './agent.js';
import { summarizeTool, type HookEvent } from './hook-event.js';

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

export interface FleetState {
  /** Agents that still run, keyed by id. Subagent ids are `<sessionId>/<agentId>`. */
  readonly agents: Readonly<Record<string, Agent>>;
  /** Ended agents, newest first, at most 50. */
  readonly history: readonly Agent[];
  /** Counts since local midnight. `day` is the local date the counts belong to. */
  readonly today: { readonly day: string; readonly shipped: number; readonly failed: number };
  /** Which source created each running session. Hook data wins over poll data. */
  readonly sources: Readonly<Record<string, 'hook' | 'poll'>>;
  /** Process ids from the poll, by session id. */
  readonly pids: Readonly<Record<string, number>>;
}

export const EMPTY_FLEET: FleetState = { agents: {}, history: [], today: { day: '', shipped: 0, failed: 0 }, sources: {}, pids: {} };

const HISTORY_LIMIT = 50;
const RECENT_STEPS = 6;
const QUIET_WITH_DEAD_PROCESS_MS = 10 * 60_000;
const QUIET_WITHOUT_PROCESS_MS = 60 * 60_000;
const QUESTION_TYPES: ReadonlySet<string> = new Set(['permission_prompt', 'elicitation_dialog', 'agent_needs_input']);

function localDay(now: number): string {
  const d = new Date(now);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1)}-${String(d.getDate())}`;
}

function baseName(p: string): string {
  return p.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? p;
}

function newAgent(id: string, kind: Agent['kind'], sessionId: string, name: string, place: Place, now: number): Agent {
  return { id, kind, sessionId, name, repo: place.repo, place: place.place, startedAt: now, lastStepAt: now, toolCalls: 0, errors: 0, recentSteps: [], activity: [] };
}

function withoutKey<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

function rollDay(state: FleetState, now: number): FleetState {
  const day = localDay(now);
  return state.today.day === day ? state : { ...state, today: { day, shipped: 0, failed: 0 } };
}

function put(state: FleetState, agent: Agent): FleetState {
  return { ...state, agents: { ...state.agents, [agent.id]: agent } };
}

/** The running session for an event, created when unknown, or revived from history. */
function session(state: FleetState, event: HookEvent, now: number, resolve: PlaceResolver): { state: FleetState; agent: Agent } {
  const running = state.agents[event.sessionId];
  if (running !== undefined) return { state, agent: running };
  const ended = state.history.find((h) => h.id === event.sessionId);
  const title = 'sessionTitle' in event ? event.sessionTitle : undefined;
  const agent: Agent =
    ended !== undefined
      ? reopen(ended, now)
      : newAgent(event.sessionId, 'session', event.sessionId, title ?? baseName(event.cwd), resolve(event.cwd), now);
  const next: FleetState = {
    ...state,
    history: state.history.filter((h) => h.id !== event.sessionId),
    sources: { ...state.sources, [event.sessionId]: 'hook' },
  };
  return { state: put(next, agent), agent };
}

function reopen(ended: Agent, now: number): Agent {
  const { endedAt: _ended, failReason: _reason, question: _question, waitingSince: _since, ...rest } = ended;
  return { ...rest, lastStepAt: now };
}

function end(state: FleetState, agent: Agent, now: number, failReason?: string): FleetState {
  const done: Agent = failReason === undefined ? { ...agent, endedAt: now } : { ...agent, endedAt: now, failReason };
  return {
    ...state,
    agents: withoutKey(state.agents, agent.id),
    sources: withoutKey(state.sources, agent.id),
    history: [done, ...state.history.filter((h) => h.id !== agent.id)].slice(0, HISTORY_LIMIT),
    today:
      failReason === undefined
        ? { ...state.today, shipped: state.today.shipped + 1 }
        : { ...state.today, failed: state.today.failed + 1 },
  };
}

function clearQuestion(agent: Agent): Agent {
  const { question: _question, waitingSince: _since, ...rest } = agent;
  return rest;
}

function subagentId(sessionId: string, agentId: string): string {
  return `${sessionId}/${agentId}`;
}

function hasRunningSubagent(state: FleetState, sessionId: string): boolean {
  return Object.values(state.agents).some((a) => a.kind === 'subagent' && a.sessionId === sessionId);
}

function step(agent: Agent, summary: string, now: number): Agent {
  return {
    ...clearQuestion(agent),
    currentStep: summary,
    lastStepAt: now,
    toolCalls: agent.toolCalls + 1,
    recentSteps: [...agent.recentSteps, summary].slice(-RECENT_STEPS),
  };
}

/** Applies one hook event (spec 5.2 table). Unknown sessions are created from the event. */
export function applyHookEvent(input: FleetState, event: HookEvent, now: number, resolve: PlaceResolver): FleetState {
  const rolled = rollDay(input, now);
  if (event.event === 'SessionEnd') {
    const gone = Object.values(rolled.agents).filter((a) => a.sessionId === event.sessionId).map((a) => a.id);
    let agents = { ...rolled.agents };
    let sources = { ...rolled.sources };
    for (const id of gone) {
      agents = withoutKey(agents, id);
      sources = withoutKey(sources, id);
    }
    return { ...rolled, agents, sources, pids: withoutKey(rolled.pids, event.sessionId) };
  }
  const { state, agent } = session(rolled, event, now, resolve);
  switch (event.event) {
    case 'SessionStart':
    case 'UserPromptSubmit':
      return put(state, { ...agent, lastStepAt: now, ...(event.sessionTitle === undefined ? {} : { name: event.sessionTitle }) });
    case 'PreToolUse': {
      const summary = summarizeTool(event.toolName, event.toolInput);
      if (event.agentId === undefined) return put(state, step(agent, summary, now));
      const id = subagentId(event.sessionId, event.agentId);
      const sub = state.agents[id] ?? newAgent(id, 'subagent', event.sessionId, event.agentType ?? 'agent', agent, now);
      const withSub = put(state, { ...step(sub, summary, now), ...(event.agentType === undefined ? {} : { agentType: event.agentType }) });
      return put(withSub, { ...agent, lastStepAt: now });
    }
    case 'PostToolUseFailure':
      return put(state, { ...agent, errors: agent.errors + 1 });
    case 'PermissionRequest':
      return put(state, { ...agent, question: `Allow ${summarizeTool(event.toolName, event.toolInput)}?`, waitingSince: now });
    case 'Notification':
      if (event.notificationType === undefined || !QUESTION_TYPES.has(event.notificationType)) return state;
      return put(state, { ...agent, question: event.message ?? 'Claude is waiting for you', waitingSince: agent.waitingSince ?? now });
    case 'PermissionDenied':
      return put(state, clearQuestion(agent));
    case 'SubagentStart': {
      if (event.agentId === undefined) return state;
      const id = subagentId(event.sessionId, event.agentId);
      const sub = newAgent(id, 'subagent', event.sessionId, event.agentType ?? 'agent', agent, now);
      return put(state, event.agentType === undefined ? sub : { ...sub, agentType: event.agentType });
    }
    case 'SubagentStop': {
      if (event.agentId === undefined) return state;
      const sub = state.agents[subagentId(event.sessionId, event.agentId)];
      return sub === undefined ? state : end(state, sub, now);
    }
    case 'TaskCreated': {
      const tasks = agent.tasks ?? { done: 0, total: 0 };
      return put(state, { ...agent, tasks: { ...tasks, total: tasks.total + 1 } });
    }
    case 'TaskCompleted': {
      const tasks = agent.tasks ?? { done: 0, total: 0 };
      return put(state, { ...agent, tasks: { done: tasks.done + 1, total: Math.max(tasks.total, tasks.done + 1) } });
    }
    case 'Stop':
      return hasRunningSubagent(state, event.sessionId) ? state : end(state, agent, now);
    case 'StopFailure':
      return end(state, agent, now, event.error ?? 'failed');
  }
}

/** Merges one `claude agents` poll. Hook sessions keep their data; poll-only sessions follow the poll. */
export function applyAgentsPoll(input: FleetState, polled: readonly PolledAgent[], now: number, resolve: PlaceResolver): FleetState {
  let state = rollDay(input, now);
  const seen = new Set(polled.map((p) => p.sessionId));
  for (const [id, source] of Object.entries(state.sources)) {
    if (source === 'poll' && !seen.has(id)) {
      state = { ...state, agents: withoutKey(state.agents, id), sources: withoutKey(state.sources, id), pids: withoutKey(state.pids, id) };
    }
  }
  for (const p of polled) {
    state = { ...state, pids: { ...state.pids, [p.sessionId]: p.pid } };
    if (state.sources[p.sessionId] === 'hook') continue;
    // The hooks ended this turn; an idle poll row must not bring it back.
    if (state.agents[p.sessionId] === undefined && state.history.some((h) => h.id === p.sessionId)) continue;
    const known = state.agents[p.sessionId];
    const base = known ?? { ...newAgent(p.sessionId, 'session', p.sessionId, p.name, resolve(p.cwd), p.startedAt), startedAt: p.startedAt };
    const agent: Agent = { ...base, name: p.name, lastStepAt: p.status === 'busy' ? now : base.lastStepAt };
    state = { ...put(state, agent), sources: { ...state.sources, [p.sessionId]: 'poll' } };
  }
  return state;
}

/** Drops sessions that stopped without an event (spec 5.2: interrupts that send nothing). */
export function pruneStale(state: FleetState, now: number, alive: (pid: number) => boolean): FleetState {
  let next = state;
  for (const agent of Object.values(state.agents)) {
    if (agent.kind !== 'session') continue;
    const quiet = now - agent.lastStepAt;
    const pid = state.pids[agent.id];
    const stale = pid === undefined ? quiet >= QUIET_WITHOUT_PROCESS_MS : quiet >= QUIET_WITH_DEAD_PROCESS_MS && !alive(pid);
    if (!stale) continue;
    for (const a of Object.values(next.agents)) {
      if (a.sessionId === agent.id) {
        next = { ...next, agents: withoutKey(next.agents, a.id), sources: withoutKey(next.sources, a.id) };
      }
    }
    next = { ...next, pids: withoutKey(next.pids, agent.id) };
  }
  return next;
}
