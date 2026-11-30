/**
 * The Fleet extension's public API (spec 8). Get it from the extension's exports:
 *
 *   const api = vscode.extensions.getExtension<FleetApi>('fleet-placeholder.claude-fleet')?.exports;
 *
 * Check `api.version` first. A breaking change raises it and gets a CHANGELOG entry.
 * Every `register` returns a Disposable: push it to your extension's subscriptions.
 */
// Self-contained: this file is the whole contract, so it can be copied or published alone.
// Fleet's internal model must keep fitting these types (checked by a type test).

export type AgentState = 'running' | 'near' | 'needs-you' | 'quiet' | 'shipped' | 'failed';

/** One Claude Code agent: a session or a subagent inside it (design section 7). */
export interface Agent {
  readonly id: string;
  readonly kind: 'session' | 'subagent';
  /** Equals `id` for a session. Agents from an agent source have `<sourceId>:` in front of both. */
  readonly sessionId: string;
  readonly name: string;
  readonly agentType?: string;
  readonly repo: { readonly name: string; readonly root: string };
  readonly place: { readonly kind: 'worktree' | 'branch'; readonly name: string; readonly path: string };
  /** The folder the session started in. */
  readonly cwd?: string;
  /** Epoch milliseconds. */
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly lastStepAt: number;
  readonly currentStep?: string;
  /** Set while Claude waits for the user. */
  readonly question?: string;
  readonly waitingSince?: number;
  readonly tasks?: { readonly done: number; readonly total: number };
  readonly toolCalls: number;
  readonly errors: number;
  readonly tokens?: number;
  readonly model?: string;
  /** Newest last. */
  readonly recentSteps: readonly string[];
  readonly failReason?: string;
}

/** Today's numbers, as the badge card shows them. */
export interface BadgeStats {
  readonly shipped: number;
  readonly successPercent: number | null;
  readonly streak: number;
  readonly fastestMs?: number;
  readonly agentMs: number;
  readonly tokens?: number;
}

export const API_VERSION = 1;

export interface Disposable {
  dispose(): void;
}

export interface Registry<T> {
  /** Adds an item. An item with the same `id` replaces the earlier one. */
  register(item: T): Disposable;
  list(): readonly T[];
}

/** Supplies agents Fleet cannot see on its own. Ids are shown with the source id in front. */
export interface AgentSource {
  readonly id: string;
  agents(): readonly Agent[];
  onDidChange(listener: () => void): Disposable;
}

/**
 * Opens a session somewhere. The highest `priority` that `canOpen` the agent is the default
 * "Open chat"; the others show as "Open in <label>" in the expanded ribbon.
 */
export interface SessionOpener {
  readonly id: string;
  readonly label: string;
  readonly priority?: number;
  canOpen(agent: Agent): boolean;
  open(agent: Agent): void | Promise<void>;
}

/** A button in the expanded ribbon's Actions row, for agents where `when` is true. */
export interface AgentAction {
  readonly id: string;
  readonly label: string;
  /** Shown in red, for actions that stop or delete something. */
  readonly danger?: boolean;
  when(agent: Agent): boolean;
  run(agent: Agent): void | Promise<void>;
}

/** An emoji for an agent, or undefined to leave it to others. Add-ons are asked before the built-in set. */
export interface AvatarProvider {
  readonly id: string;
  avatar(agent: Agent): string | undefined;
}

/** An extra row in the badge card. Return undefined to hide the row. */
export interface BadgeStatProvider {
  readonly id: string;
  readonly label: string;
  value(stats: BadgeStats): string | undefined;
}

export interface FleetApi {
  readonly version: 1;
  readonly agentSources: Registry<AgentSource>;
  readonly sessionOpeners: Registry<SessionOpener>;
  readonly agentActions: Registry<AgentAction>;
  readonly avatars: Registry<AvatarProvider>;
  readonly badgeStats: Registry<BadgeStatProvider>;
  /** Every agent Fleet shows now, from the service and from agent sources. */
  agents(): readonly Agent[];
  onDidChangeAgents(listener: () => void): Disposable;
}
