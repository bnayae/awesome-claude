import type { Agent } from './agent.js';
import type { HerdState } from './herd.js';
import { DEFAULT_STATE_SETTINGS, deriveState, type AgentState, type StateSettings } from './state.js';

export type Grouping = 'repo' | 'flat';
export type Order = 'needs' | 'near' | 'started' | 'active';

export const ORDERS: readonly { readonly id: Order; readonly label: string }[] = [
  { id: 'needs', label: 'Needs you first' },
  { id: 'near', label: 'Near done first' },
  { id: 'started', label: 'Started first' },
  { id: 'active', label: 'Latest activity' },
];

export interface ViewOptions {
  readonly grouping: Grouping;
  readonly order: Order;
  readonly filter: string;
  readonly pinned: ReadonlySet<string>;
  readonly settings?: StateSettings;
  /** Hide agents with no step or question for longer than this; absent shows all. Agents that need you always show. */
  readonly activeWithinMs?: number;
  /** Sessions the user archived, by session id. A session with activity after `activityAt` is live again. */
  readonly archived?: Readonly<Record<string, ArchivedEntry>>;
}

/** A session the user took off the live list (remembered by the host across windows). */
export interface ArchivedEntry {
  /** When it was archived (ms). */
  readonly at: number;
  /** The session's latest activity when it was archived (`activityAt`). */
  readonly activityAt: number;
}

/** The "active within" choices, as the agent view offers them. */
export const WINDOWS: readonly { readonly id: string; readonly label: string; readonly ms: number | undefined }[] = [
  { id: '5m', label: '5m', ms: 5 * 60_000 },
  { id: '15m', label: '15m', ms: 15 * 60_000 },
  { id: '1h', label: '1h', ms: 3_600_000 },
  { id: '4h', label: '4h', ms: 4 * 3_600_000 },
  { id: '24h', label: '24h', ms: 24 * 3_600_000 },
  { id: '7d', label: '7d', ms: 7 * 24 * 3_600_000 },
  { id: 'all', label: 'Any time', ms: undefined },
];

/** The agent's latest sign of life: its last step, or the moment it started waiting for you. */
export function activityAt(agent: Agent): number {
  return agent.waitingSince === undefined ? agent.lastStepAt : Math.max(agent.lastStepAt, agent.waitingSince);
}

/** An age in its three largest units, zeros left out: `1d 3h 12m`, `3h 5s`, `31s`. */
export function formatAge(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const parts: readonly (readonly [number, string])[] = [
    [Math.floor(total / 86_400), 'd'],
    [Math.floor((total % 86_400) / 3600), 'h'],
    [Math.floor((total % 3600) / 60), 'm'],
    [total % 60, 's'],
  ];
  const first = parts.findIndex(([n]) => n > 0);
  if (first === -1) return '0s';
  return parts
    .slice(first, first + 3)
    .filter(([n]) => n > 0)
    .map(([n, u]) => `${String(n)}${u}`)
    .join(' ');
}

const TONE_FROM_MS = 60_000;
const TONE_TO_MS = 4 * 3_600_000;
/** How faded a quiet time is drawn, 0 (fresh) to 3 (grey): steps on a log scale from 1 minute to 4 hours. */
export function ageTone(ms: number): 0 | 1 | 2 | 3 {
  if (ms < TONE_FROM_MS) return 0;
  const t = Math.log(ms / TONE_FROM_MS) / Math.log(TONE_TO_MS / TONE_FROM_MS);
  return t >= 1 ? 3 : t < 0.5 ? 1 : 2;
}

export type Avatar = { readonly kind: 'emoji'; readonly emoji: string } | { readonly kind: 'letter'; readonly letter: string; readonly colour: string };

export interface RibbonModel {
  readonly agent: Agent;
  readonly state: AgentState;
  readonly avatar: Avatar;
  /** "What it does now" (spec 6.4). */
  readonly now: string;
  /** Time since the agent started; the only number on the line. */
  readonly elapsed: string;
  readonly pinned: boolean;
  /** A session's subagents; empty on a subagent. */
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
  /** Live ribbons the "active within" window hid (after the text filter). */
  readonly hidden: number;
  /** Archived sessions that match the text filter, most recently archived first. */
  readonly archived: readonly RibbonModel[];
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

export function nowText(agent: Agent, state: AgentState, nowMs: number): string {
  switch (state) {
    case 'needs-you':
      return `Waiting ${formatAge(nowMs - (agent.waitingSince ?? agent.lastStepAt))} · ${agent.question ?? 'Claude is waiting for you'}`;
    case 'quiet': {
      const quiet = formatAge(nowMs - agent.lastStepAt);
      return agent.currentStep === undefined ? quiet : `${agent.currentStep} · ${quiet}`;
    }
    case 'idle':
      return 'Idle · waiting for your prompt';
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
const RANK: Readonly<Record<AgentState, number>> = { 'needs-you': 0, failed: 1, quiet: 2, near: 3, running: 4, idle: 5, shipped: 6 };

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

/** A history entry that is its session's newest and whose process the poll still sees: it waits for the next prompt. */
function isIdle(state: HerdState, agent: Agent): boolean {
  const { endedAt } = agent;
  if (endedAt === undefined || agent.closedAt !== undefined || agent.failReason !== undefined || state.pids[agent.id] === undefined) return false;
  return !state.history.some((h) => h.id === agent.id && (h.endedAt ?? 0) > endedAt);
}

function lingering(state: HerdState, nowMs: number): Agent[] {
  return state.history.filter((a) => {
    if (a.endedAt === undefined) return false;
    if (isIdle(state, a)) return true;
    const age = nowMs - a.endedAt;
    return age >= 0 && age < (a.failReason === undefined ? SHIPPED_LINGER_MS : FAILED_LINGER_MS);
  });
}

/** Everything the agent view draws, from the herd state and the header choices (spec 6.3, 6.4). */
export function buildView(state: HerdState, options: ViewOptions, nowMs: number): ViewModel {
  const settings = options.settings ?? DEFAULT_STATE_SETTINGS;
  const running = Object.values(state.agents);
  const all = [...running, ...lingering(state, nowMs)];
  const sessionName = (id: string): string | undefined => all.find((a) => a.id === id && a.kind === 'session')?.name;
  const sort = compare(options.order);

  const ribbon = (agent: Agent, subagents: readonly RibbonModel[] = []): RibbonModel => {
    const s = deriveState(agent, nowMs, settings, state.pids[agent.id] !== undefined);
    return {
      agent,
      state: s,
      avatar: avatarFor(agent),
      now: nowText(agent, s, nowMs),
      elapsed: formatElapsed((agent.endedAt ?? nowMs) - agent.startedAt),
      pinned: options.pinned.has(agent.id),
      subagents,
    };
  };

  // Every word must match somewhere: name, repo, branch or worktree, step, question, or its session's name.
  const words = options.filter.trim().toLowerCase().split(/\s+/).filter((w) => w !== '');
  const matches = (agent: Agent): boolean => {
    if (words.length === 0) return true;
    const hay = [agent.name, agent.repo.name, agent.place.name, agent.currentStep ?? '', agent.question ?? '', sessionName(agent.sessionId) ?? ''].join('\n').toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const archivedEntries = options.archived ?? {};
  /** Archived, unless it showed activity after it was archived. */
  const isArchived = (agent: Agent): boolean => {
    const entry = archivedEntries[agent.sessionId];
    if (entry === undefined) return false;
    const latest = Math.max(...all.filter((a) => a.sessionId === agent.sessionId).map(activityAt));
    return latest <= entry.activityAt;
  };

  let ribbons: RibbonModel[] = all
    .filter((a) => a.kind === 'session')
    .map((s) => ribbon(s, all.filter((a) => a.kind === 'subagent' && a.sessionId === s.id).map((a) => ribbon(a)).sort(sort)));
  ribbons = ribbons.filter((r) => matches(r.agent) || r.subagents.some((sub) => matches(sub.agent))).sort(sort);
  const archived = ribbons.filter((r) => isArchived(r.agent)).sort((a, b) => (archivedEntries[b.agent.sessionId]?.at ?? 0) - (archivedEntries[a.agent.sessionId]?.at ?? 0));
  ribbons = ribbons.filter((r) => !isArchived(r.agent));
  const windowMs = options.activeWithinMs;
  const latestOf = (r: RibbonModel): number => Math.max(activityAt(r.agent), ...r.subagents.map((x) => activityAt(x.agent)));
  const inWindow = (r: RibbonModel): boolean => windowMs === undefined || r.state === 'needs-you' || r.state === 'idle' || r.subagents.some((x) => x.state === 'needs-you') || nowMs - latestOf(r) <= windowMs;
  const before = ribbons.length;
  ribbons = ribbons.filter(inWindow);
  const hidden = before - ribbons.length;

  // Archived sessions (and their subagents) count nowhere: not in the totals, the repo headings or the strip.
  const open = running.filter((a) => !isArchived(a));
  const live = open.map((a) => deriveState(a, nowMs, settings));
  const runningCount = (states: readonly AgentState[]): number => states.filter((s) => s !== 'shipped' && s !== 'failed' && s !== 'idle').length;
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
        const states = open.filter((a) => a.repo.name === repo).map((a) => deriveState(a, nowMs, settings));
        return { repo, root: list[0]?.agent.repo.root ?? '', ribbons: list, running: runningCount(states), needsYou: needsCount(states) };
      });
  }

  const ended = state.today.shipped + state.today.failed;
  return {
    groups,
    needsYou: open.filter((a) => deriveState(a, nowMs, settings) === 'needs-you').map((a) => ribbon(a)).sort(compare('started')),
    counts: {
      running: runningCount(live),
      needsYou: needsCount(live),
      shipped: state.today.shipped,
      failed: state.today.failed,
      successPercent: ended === 0 ? null : Math.round((state.today.shipped / ended) * 100),
    },
    hidden,
    archived,
  };
}
