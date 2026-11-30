import type { AgentAction, AgentSource, AvatarProvider, BadgeStatProvider, Disposable, Registry as ApiRegistry, SessionOpener } from '@fleet/api';
import type { Agent, BadgeStats, FleetState } from '@fleet/model';

/** A list of add-on items keyed by `id`. No `vscode` import, so it is unit-tested with vitest. */
export class Registry<T extends { readonly id: string }> implements ApiRegistry<T> {
  private readonly items = new Map<string, T>();
  private readonly listeners = new Set<() => void>();

  register(item: T): Disposable {
    this.items.set(item.id, item);
    this.fire();
    return {
      dispose: () => {
        // Only remove what this handle added: a later registration with the same id stays.
        if (this.items.get(item.id) === item) {
          this.items.delete(item.id);
          this.fire();
        }
      },
    };
  }

  list(): readonly T[] {
    return [...this.items.values()];
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  private fire(): void {
    for (const l of this.listeners) l();
  }
}

/**
 * Calls add-on code so that one broken add-on cannot break the view (Review Focus 3): a throw gives
 * the fallback, a promise that does not settle in time is given up, and each problem is logged once.
 */
export class SafeCaller {
  private readonly reported = new Set<string>();

  constructor(
    private readonly log: (line: string) => void,
    private readonly limitMs = 10_000,
  ) {}

  call<R>(owner: string, fn: () => R, fallback: R): R {
    try {
      return fn();
    } catch (error) {
      this.report(owner, error);
      return fallback;
    }
  }

  async run(owner: string, fn: () => void | Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => {
        resolve('timeout');
      }, this.limitMs);
    });
    try {
      const outcome = await Promise.race([Promise.resolve().then(fn).then(() => 'done' as const), limit]);
      if (outcome === 'timeout') this.report(owner, new Error(`no answer after ${String(this.limitMs)} ms`));
    } catch (error) {
      this.report(owner, error);
    } finally {
      clearTimeout(timer);
    }
  }

  private report(owner: string, error: unknown): void {
    if (this.reported.has(owner)) return;
    this.reported.add(owner);
    this.log(`Fleet add-on "${owner}" failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The five registries of spec 8. */
export class Registries {
  readonly agentSources = new Registry<AgentSource>();
  readonly sessionOpeners = new Registry<SessionOpener>();
  readonly agentActions = new Registry<AgentAction>();
  readonly avatars = new Registry<AvatarProvider>();
  readonly badgeStats = new Registry<BadgeStatProvider>();

  /** The opener behind "Open chat": the highest priority that can open the agent. */
  defaultOpener(agent: Agent, safe: SafeCaller): SessionOpener | undefined {
    return this.openersFor(agent, safe)[0];
  }

  openersFor(agent: Agent, safe: SafeCaller): SessionOpener[] {
    return this.sessionOpeners
      .list()
      .filter((o) => safe.call(o.id, () => o.canOpen(agent), false))
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  onDidChange(listener: () => void): Disposable {
    const subs = [this.agentSources, this.sessionOpeners, this.agentActions, this.avatars, this.badgeStats].map((r) => r.onDidChange(listener));
    return { dispose: () => { for (const s of subs) s.dispose(); } };
  }
}

/** Built-in items have ids starting with `fleet.`; add-ons are asked first for avatars. */
function builtinLast<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => Number(a.id.startsWith('fleet.')) - Number(b.id.startsWith('fleet.')));
}

export interface Extras {
  readonly actions: Readonly<Record<string, readonly { readonly id: string; readonly label: string; readonly danger: boolean }[]>>;
  /** Openers other than the default, shown as "Open in <label>". */
  readonly openers: Readonly<Record<string, readonly { readonly id: string; readonly label: string }[]>>;
  readonly avatars: Readonly<Record<string, string>>;
  readonly stats: readonly { readonly label: string; readonly value: string }[];
}

/** What the view needs from the registries for the agents it shows. */
export function computeExtras(state: FleetState, registries: Registries, badge: BadgeStats, safe: SafeCaller): Extras {
  const actions: Record<string, { id: string; label: string; danger: boolean }[]> = {};
  const openers: Record<string, { id: string; label: string }[]> = {};
  const avatars: Record<string, string> = {};
  const avatarProviders = builtinLast(registries.avatars.list());
  for (const agent of [...Object.values(state.agents), ...state.history]) {
    actions[agent.id] = registries.agentActions
      .list()
      .filter((a) => safe.call(a.id, () => a.when(agent), false))
      .map((a) => ({ id: a.id, label: a.label, danger: a.danger === true }));
    openers[agent.id] = registries.openersFor(agent, safe).slice(1).map((o) => ({ id: o.id, label: o.label }));
    for (const p of avatarProviders) {
      const emoji = safe.call(p.id, () => p.avatar(agent), undefined);
      if (emoji !== undefined) {
        avatars[agent.id] = emoji;
        break;
      }
    }
  }
  const stats = registries.badgeStats
    .list()
    .map((p) => ({ label: p.label, value: safe.call(p.id, () => p.value(badge), undefined) }))
    .filter((s): s is { label: string; value: string } => s.value !== undefined);
  return { actions, openers, avatars, stats };
}

/** The service state plus agents from registered sources, with ids prefixed by the source id. */
export function withSources(state: FleetState, registries: Registries, safe: SafeCaller): FleetState {
  const extra: Record<string, Agent> = {};
  for (const source of registries.agentSources.list()) {
    for (const agent of safe.call(source.id, () => source.agents(), [])) {
      const id = `${source.id}:${agent.id}`;
      extra[id] = { ...agent, id, sessionId: `${source.id}:${agent.sessionId}` };
    }
  }
  return Object.keys(extra).length === 0 ? state : { ...state, agents: { ...state.agents, ...extra } };
}
