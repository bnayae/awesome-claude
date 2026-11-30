/**
 * The Fleet extension's public API (spec 8). Get it from the extension's exports:
 *
 *   const api = vscode.extensions.getExtension<FleetApi>('fleet-placeholder.claude-fleet')?.exports;
 *
 * Check `api.version` first. A breaking change raises it and gets a CHANGELOG entry.
 * Every `register` returns a Disposable: push it to your extension's subscriptions.
 */
import type { Agent, BadgeStats } from '@fleet/model';

export type { Agent, AgentState, BadgeStats } from '@fleet/model';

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
