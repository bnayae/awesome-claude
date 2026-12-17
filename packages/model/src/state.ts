import type { Agent } from './agent.js';

export type AgentState = 'running' | 'near' | 'needs-you' | 'quiet' | 'idle' | 'shipped' | 'failed';

export interface StateSettings {
  readonly quietAfterMs: number;
  readonly nearDoneRatio: number;
}

export const DEFAULT_STATE_SETTINGS: StateSettings = { quietAfterMs: 25_000, nearDoneRatio: 0.75 };

/**
 * State is derived, never stored, so each rule lives here once (spec 6.2, 7).
 * Precedence: ended (idle while its process lives, unless failed) > needs-you > quiet > near > running.
 */
export function deriveState(agent: Agent, now: number, settings: StateSettings = DEFAULT_STATE_SETTINGS, processAlive = false): AgentState {
  if (agent.endedAt !== undefined) return agent.failReason !== undefined ? 'failed' : processAlive && agent.closedAt === undefined ? 'idle' : 'shipped';
  if (agent.question !== undefined) return 'needs-you';
  // A future lastStepAt (clock skew) gives a negative gap, so it is never quiet.
  if (now - agent.lastStepAt >= settings.quietAfterMs) return 'quiet';
  const tasks = agent.tasks;
  if (tasks !== undefined && tasks.total > 0 && tasks.done / tasks.total >= settings.nearDoneRatio) return 'near';
  return 'running';
}

/** The session has an open question or a Herd ask: it waits for the user. A history entry has neither (`forDisk` drops them). */
export function sessionWaits(agent: Pick<Agent, 'question' | 'ask'>): boolean {
  return agent.question !== undefined || agent.ask !== undefined;
}

/**
 * When the session really ended: its `endedAt` once it failed, was closed (SessionEnd) or its process is gone.
 * Undefined while it runs, and while it is idle (turn ended, process alive): `endedAt` is set at every turn end
 * and cleared on the next prompt, so an idle session's open work still runs to now.
 */
export function sessionEnd(agent: Agent, processAlive: boolean): number | undefined {
  return agent.endedAt !== undefined && deriveState(agent, agent.endedAt, DEFAULT_STATE_SETTINGS, processAlive) !== 'idle' ? agent.endedAt : undefined;
}
