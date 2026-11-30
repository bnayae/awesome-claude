import type { Disposable, FleetApi } from '@fleet/api';
import { badgeStats, type Agent, type BadgeStats, type FleetState, type StreakMode } from '@fleet/model';
import * as vscode from 'vscode';
import { composeView, ExtrasCache, publicRegistries, Registries, SafeCaller, watchSources, type Extras } from './registry.js';
import type { FleetConnection } from './service.js';

function streakMode(): StreakMode {
  return vscode.workspace.getConfiguration('fleet').get<string>('streak', 'calendar') === 'workdays' ? 'workdays' : 'calendar';
}

/**
 * The extension's state for views and add-ons: the service state plus agent sources, the
 * registries, and the badge numbers. One per window.
 */
export class FleetCore implements vscode.Disposable {
  readonly registries = new Registries();
  readonly safe: SafeCaller;
  private readonly changed = new vscode.EventEmitter<void>();
  /** Fires when the service state or a registry changes. */
  readonly onDidChange = this.changed.event;
  private readonly subs: Disposable[];
  private readonly extrasCache = new ExtrasCache();
  private viewCache: { readonly base: FleetState | undefined; readonly version: number; readonly sourceTick: number; readonly state: FleetState } | undefined;
  private sourceTick = 0;

  constructor(
    readonly connection: FleetConnection,
    log: (line: string) => void,
  ) {
    this.safe = new SafeCaller(log);
    this.subs = [
      connection.onDidChange(() => {
        this.changed.fire();
      }),
      this.registries.onDidChange(() => {
        this.changed.fire();
      }),
      // Add-on sources only: the service source is followed through the connection above.
      watchSources(this.registries, () => {
        this.sourceTick += 1;
        this.changed.fire();
      }),
    ];
  }

  /** The state views draw: the service's, plus agents from registered sources. */
  viewState(): FleetState | undefined {
    const base = this.connection.state;
    // Same object while nothing changed, so the extras cache can hold (sources are asked once per change).
    const c = this.viewCache;
    if (c !== undefined && c.base === base && c.version === this.registries.version && c.sourceTick === this.sourceTick) return c.state;
    const state = composeView(base, this.registries, this.safe);
    if (state === undefined) return undefined;
    this.viewCache = { base, version: this.registries.version, sourceTick: this.sourceTick, state };
    return state;
  }

  badge(nowMs = Date.now()): BadgeStats | undefined {
    const state = this.connection.state;
    return state === undefined ? undefined : badgeStats(state, this.connection.days, nowMs, streakMode());
  }

  extras(state: FleetState, badge: BadgeStats): Extras {
    return this.extrasCache.get(state, this.registries, badge, this.safe);
  }

  findAgent(id: string): Agent | undefined {
    const state = this.viewState();
    return state?.agents[id] ?? state?.history.find((a) => a.id === id);
  }

  /** "Open chat": the default opener for the session (spec 6.7, spec 8). */
  async openChat(sessionId: string): Promise<boolean> {
    const agent = this.findAgent(sessionId);
    const opener = agent === undefined ? undefined : this.registries.defaultOpener(agent, this.safe);
    if (agent === undefined || opener === undefined) return false;
    await this.safe.run(opener.id, () => opener.open(agent));
    return true;
  }

  async openWith(agentId: string, openerId: string): Promise<void> {
    const agent = this.findAgent(agentId);
    const opener = this.registries.sessionOpeners.list().find((o) => o.id === openerId);
    if (agent !== undefined && opener !== undefined) await this.safe.run(opener.id, () => opener.open(agent));
  }

  async runAction(agentId: string, actionId: string): Promise<void> {
    const agent = this.findAgent(agentId);
    const action = this.registries.agentActions.list().find((a) => a.id === actionId);
    // `when` is checked again: the view may show an action from a moment ago.
    if (agent !== undefined && action !== undefined && this.safe.call(action.id, () => action.when(agent), false)) {
      await this.safe.run(action.id, () => action.run(agent));
    }
  }

  /** The public API object (spec 8). */
  api(log: (line: string) => void): FleetApi {
    const pub = publicRegistries(this.registries, log);
    return {
      version: 1,
      ...pub,
      agents: () => {
        const state = this.viewState();
        return state === undefined ? [] : Object.values(state.agents);
      },
      onDidChangeAgents: (listener) => this.onDidChange(listener),
    };
  }

  dispose(): void {
    for (const s of this.subs) s.dispose();
    this.changed.dispose();
  }
}
