import type { AgentAction, AgentSource, AvatarProvider, BadgeStatProvider, Disposable, Registry as ApiRegistry, SessionOpener } from '@fleet/api';
import { isRecord, num, str, type Agent, type BadgeStats, type FleetState } from '@fleet/model';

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

  /** Logs a problem with an add-on's output once per owner. */
  warn(owner: string, message: string): void {
    this.report(owner, new Error(message));
  }

  private report(owner: string, error: unknown): void {
    if (this.reported.has(owner)) return;
    this.reported.add(owner);
    this.log(`Fleet add-on "${owner}" failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The five registries of spec 8. */
export class Registries {
  private changes = 0;
  /** Goes up on every registration change; caches compare it. */
  get version(): number {
    return this.changes;
  }

  constructor() {
    this.onDidChange(() => {
      this.changes += 1;
    });
  }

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

  /** True for agents from an add-on source (their ids carry the source id). Built-in sources do not count. */
  isSourceAgent(id: string): boolean {
    return this.agentSources.list().some((s) => !s.id.startsWith('fleet.') && id.startsWith(`${s.id}:`));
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

/** Turns an agent from an add-on into a model agent, or null when it lacks a required field. */
function toModelAgent(value: unknown): Agent | null {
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

/**
 * The agents of every registered source on top of `meta` (history, today, kinds come from the service).
 * Built-in sources (`fleet.` ids, such as `fleet.service`) keep their agent ids; add-on sources get
 * `<sourceId>:` in front, so ids never clash.
 */
export function withSources(meta: FleetState, registries: Registries, safe: SafeCaller): FleetState {
  const extra: Record<string, Agent> = {};
  for (const source of registries.agentSources.list()) {
    const list: unknown = safe.call(source.id, () => source.agents(), []);
    if (!Array.isArray(list)) {
      safe.warn(source.id, 'agents() did not return an array');
      continue;
    }
    for (const raw of list) {
      const agent = toModelAgent(raw);
      if (agent === null) {
        safe.warn(source.id, 'an agent was missing a required field and was skipped');
        continue;
      }
      if (source.id.startsWith('fleet.')) {
        extra[agent.id] = agent;
      } else {
        const id = `${source.id}:${agent.id}`;
        extra[id] = { ...agent, id, sessionId: `${source.id}:${agent.sessionId}` };
      }
    }
  }
  return { ...meta, agents: extra };
}

/** Calls `onChange` when any registered source says its agents changed (spec 8 AgentSource.onDidChange). */
export function watchSources(registries: Registries, onChange: () => void): Disposable {
  const subs = new Map<AgentSource, Disposable>();
  const sync = (): void => {
    const current = new Set(registries.agentSources.list());
    for (const [source, sub] of subs) {
      if (!current.has(source)) {
        sub.dispose();
        subs.delete(source);
      }
    }
    for (const source of current) {
      if (!subs.has(source)) subs.set(source, source.onDidChange(onChange));
    }
  };
  sync();
  const watch = registries.agentSources.onDidChange(sync);
  return {
    dispose: () => {
      watch.dispose();
      for (const sub of subs.values()) sub.dispose();
      subs.clear();
    },
  };
}

/** The registries as add-ons see them: ids starting with `fleet.` are Fleet's own and cannot be replaced. */
export interface PublicRegistries {
  readonly agentSources: ApiRegistry<AgentSource>;
  readonly sessionOpeners: ApiRegistry<SessionOpener>;
  readonly agentActions: ApiRegistry<AgentAction>;
  readonly avatars: ApiRegistry<AvatarProvider>;
  readonly badgeStats: ApiRegistry<BadgeStatProvider>;
}

export function publicRegistries(registries: Registries, log: (line: string) => void): PublicRegistries {
  const guard = <T extends { readonly id: string }>(registry: Registry<T>): ApiRegistry<T> => ({
    register: (item) => {
      if (item.id.startsWith('fleet.')) {
        log(`Fleet: an add-on tried to register "${item.id}"; ids starting with "fleet." are reserved. Ignored.`);
        return { dispose: () => undefined };
      }
      return registry.register(item);
    },
    list: () => registry.list(),
  });
  return {
    agentSources: guard(registries.agentSources),
    sessionOpeners: guard(registries.sessionOpeners),
    agentActions: guard(registries.agentActions),
    avatars: guard(registries.avatars),
    badgeStats: guard(registries.badgeStats),
  };
}

/**
 * Add-on callbacks run only when the state, a registry, or the badge changed, never on the clock
 * tick: synchronous add-on code cannot be timed out, so it must run as rarely as possible.
 */
export class ExtrasCache {
  private key: { state: FleetState; version: number; badge: string } | undefined;
  private value: Extras | undefined;

  get(state: FleetState, registries: Registries, badge: BadgeStats, safe: SafeCaller): Extras {
    const badgeKey = JSON.stringify(badge);
    const k = this.key;
    if (this.value !== undefined && k !== undefined && k.state === state && k.version === registries.version && k.badge === badgeKey) return this.value;
    this.key = { state, version: registries.version, badge: badgeKey };
    this.value = computeExtras(state, registries, badge, safe);
    return this.value;
  }
}
