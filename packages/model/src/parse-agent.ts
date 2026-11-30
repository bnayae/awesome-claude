import type { Agent } from './agent.js';
import { isRecord, num, str } from './guards.js';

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

