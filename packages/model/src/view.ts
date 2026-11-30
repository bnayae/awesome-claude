import type { Agent } from './agent.js';
import type { FleetState } from './fleet.js';
import { DEFAULT_STATE_SETTINGS, deriveState, type AgentState, type StateSettings } from './state.js';

export type ViewMode = 'sessions' | 'agents';
export type Grouping = 'repo' | 'flat';
export type Order = 'needs' | 'near' | 'started' | 'active';

export const ORDERS: readonly { readonly id: Order; readonly label: string }[] = [
  { id: 'needs', label: 'Needs you first' },
  { id: 'near', label: 'Near done first' },
  { id: 'started', label: 'Started first' },
  { id: 'active', label: 'Latest activity' },
];

export interface ViewOptions {
  readonly mode: ViewMode;
  readonly grouping: Grouping;
  readonly order: Order;
  readonly filter: string;
  readonly pinned: ReadonlySet<string>;
  readonly settings?: StateSettings;
}

export type Avatar = { readonly kind: 'emoji'; readonly emoji: string } | { readonly kind: 'letter'; readonly letter: string; readonly colour: string };

export interface RibbonModel {
  readonly agent: Agent;
  readonly state: AgentState;
  readonly avatar: Avatar;
  /** `↳ <session>` text for subagents in Agents mode. */
  readonly session?: string;
  /** "What it does now" (spec 6.4). */
  readonly now: string;
  /** Time since the agent started; the only number on the line. */
  readonly elapsed: string;
  readonly pinned: boolean;
  /** Sessions mode only. */
  readonly subagents: readonly RibbonModel[];
}

export interface GroupModel {
  /** Empty in Flat mode. */
  readonly repo: string;
  readonly root: string;
  readonly ribbons: readonly RibbonModel[];
  readonly running: number;
  readonly needsYou: number;
}

export interface Counts {
  readonly running: number;
  readonly needsYou: number;
  readonly shipped: number;
  readonly failed: number;
  /** shipped / (shipped + failed), rounded; null before anything ended today. */
  readonly successPercent: number | null;
}

export interface ViewModel {
  readonly groups: readonly GroupModel[];
  readonly needsYou: readonly RibbonModel[];
  readonly counts: Counts;
}

/** A shipped agent shows `✓ shipped` this long, then leaves the list (spec 6.6). */
const SHIPPED_LINGER_MS = 4_000;
/** A failed agent stays a little longer so the user sees what broke. */
const FAILED_LINGER_MS = 60_000;

const AVATARS: Readonly<Record<string, string>> = {
  explore: '🔭',
  'test-writer': '🧪',
  'security-review': '🛡️',
  'code-reviewer': '👓',
  plan: '🗺️',
  'docs-writer': '📝',
};
const REPO_COLOURS = ['#c4a7ff', '#7ee0c8', '#f4d35e', '#8ab4f8', '#f28b82', '#a8dab5', '#fdcfe8', '#fbbc04'] as const;

function hash(text: string): number {
  let h = 0;
  for (const ch of text) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return h;
}

export function avatarFor(agent: Pick<Agent, 'kind' | 'repo' | 'agentType' | 'name'>): Avatar {
  if (agent.kind === 'session') {
    const letter = (agent.repo.name.at(0) ?? '?').toUpperCase();
    return { kind: 'letter', letter, colour: REPO_COLOURS[hash(agent.repo.name) % REPO_COLOURS.length] ?? REPO_COLOURS[0] };
  }
  return { kind: 'emoji', emoji: AVATARS[(agent.agentType ?? agent.name).toLowerCase()] ?? '🤖' };
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  if (h > 0) return `${String(h)}h ${pad(m)}m`;
  if (m > 0) return `${String(m)}m ${pad(s)}s`;
  return `${String(s)}s`;
}

function seconds(ms: number): string {
  return `${String(Math.max(0, Math.floor(ms / 1000)))}s`;
}

export function nowText(agent: Agent, state: AgentState, nowMs: number): string {
  switch (state) {
    case 'needs-you':
      return `Waiting ${seconds(nowMs - (agent.waitingSince ?? agent.lastStepAt))} · ${agent.question ?? 'Claude is waiting for you'}`;
    case 'quiet': {
      const quiet = `no step for ${seconds(nowMs - agent.lastStepAt)}`;
      return agent.currentStep === undefined ? quiet : `${agent.currentStep} · ${quiet}`;
    }
    case 'shipped':
      return '✓ shipped';
    case 'failed':
      return `✕ ${agent.failReason ?? 'failed'}`;
    case 'near':
    case 'running':
      return agent.currentStep ?? 'busy';
  }
}

/** "Needs you first" rank (spec 6.3). */
const RANK: Readonly<Record<AgentState, number>> = { 'needs-you': 0, failed: 1, quiet: 2, near: 3, running: 4, shipped: 5 };

function ratio(agent: Agent): number {
  const t = agent.tasks;
  return t === undefined || t.total === 0 ? -1 : t.done / t.total;
}

function compare(order: Order): (a: RibbonModel, b: RibbonModel) => number {
  const tie = (a: RibbonModel, b: RibbonModel): number => a.agent.startedAt - b.agent.startedAt || (a.agent.id < b.agent.id ? -1 : a.agent.id > b.agent.id ? 1 : 0);
  const byOrder = (a: RibbonModel, b: RibbonModel): number => {
    switch (order) {
      case 'needs':
        return RANK[a.state] - RANK[b.state];
      case 'near':
        return Number(b.state === 'near') - Number(a.state === 'near') || ratio(b.agent) - ratio(a.agent);
      case 'started':
        return 0;
      case 'active':
        return b.agent.lastStepAt - a.agent.lastStepAt;
    }
  };
  return (a, b) => Number(b.pinned) - Number(a.pinned) || byOrder(a, b) || tie(a, b);
}

function lingering(state: FleetState, nowMs: number): Agent[] {
  return state.history.filter((a) => {
    if (a.endedAt === undefined) return false;
    const age = nowMs - a.endedAt;
    return age >= 0 && age < (a.failReason === undefined ? SHIPPED_LINGER_MS : FAILED_LINGER_MS);
  });
}

/** Everything the agent view draws, from the fleet state and the header choices (spec 6.3, 6.4). */
export function buildView(state: FleetState, options: ViewOptions, nowMs: number): ViewModel {
  const settings = options.settings ?? DEFAULT_STATE_SETTINGS;
  const running = Object.values(state.agents);
  const all = [...running, ...lingering(state, nowMs)];
  const sessionName = (id: string): string | undefined => all.find((a) => a.id === id && a.kind === 'session')?.name;
  const sort = compare(options.order);

  const ribbon = (agent: Agent, subagents: readonly RibbonModel[] = []): RibbonModel => {
    const s = deriveState(agent, nowMs, settings);
    const session = options.mode === 'agents' && agent.kind === 'subagent' ? sessionName(agent.sessionId) : undefined;
    return {
      agent,
      state: s,
      avatar: avatarFor(agent),
      ...(session === undefined ? {} : { session }),
      now: nowText(agent, s, nowMs),
      elapsed: formatElapsed((agent.endedAt ?? nowMs) - agent.startedAt),
      pinned: options.pinned.has(agent.id),
      subagents,
    };
  };

  const query = options.filter.trim().toLowerCase();
  const matches = (agent: Agent): boolean => {
    if (query === '') return true;
    const fields = [agent.name, agent.repo.name, agent.currentStep ?? '', sessionName(agent.sessionId) ?? ''];
    return fields.some((f) => f.toLowerCase().includes(query));
  };

  let ribbons: RibbonModel[];
  if (options.mode === 'sessions') {
    ribbons = all
      .filter((a) => a.kind === 'session')
      .map((s) => ribbon(s, all.filter((a) => a.kind === 'subagent' && a.sessionId === s.id).map((a) => ribbon(a)).sort(sort)));
  } else {
    ribbons = all.map((a) => ribbon(a));
  }
  ribbons = ribbons.filter((r) => matches(r.agent) || r.subagents.some((sub) => matches(sub.agent))).sort(sort);

  const live = running.map((a) => deriveState(a, nowMs, settings));
  const runningCount = (states: readonly AgentState[]): number => states.filter((s) => s !== 'shipped' && s !== 'failed').length;
  const needsCount = (states: readonly AgentState[]): number => states.filter((s) => s === 'needs-you').length;

  let groups: GroupModel[];
  if (options.grouping === 'flat') {
    groups = [{ repo: '', root: '', ribbons, running: runningCount(live), needsYou: needsCount(live) }];
  } else {
    const byRepo = new Map<string, RibbonModel[]>();
    for (const r of ribbons) byRepo.set(r.agent.repo.name, [...(byRepo.get(r.agent.repo.name) ?? []), r]);
    groups = [...byRepo.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([repo, list]) => {
        const states = running.filter((a) => a.repo.name === repo).map((a) => deriveState(a, nowMs, settings));
        return { repo, root: list[0]?.agent.repo.root ?? '', ribbons: list, running: runningCount(states), needsYou: needsCount(states) };
      });
  }

  const ended = state.today.shipped + state.today.failed;
  return {
    groups,
    needsYou: running.filter((a) => deriveState(a, nowMs, settings) === 'needs-you').map((a) => ribbon(a)).sort(compare('started')),
    counts: {
      running: runningCount(live),
      needsYou: needsCount(live),
      shipped: state.today.shipped,
      failed: state.today.failed,
      successPercent: ended === 0 ? null : Math.round((state.today.shipped / ended) * 100),
    },
  };
}
