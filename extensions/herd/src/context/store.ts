import { httpsUrl, type AvailablePlugin, type PluginDetails, type PluginPartCost } from '@herd/claude-cli';
import { isRecord, num, str } from '@herd/model';
import { DEFAULT_UI, parseFromWebview, type CatalogUi } from '@herd/webview-context';
import type { AvailableCache, DetailsCache } from './loader.js';

/** The part of `vscode.Memento` the store uses, so tests need no VS Code. */
export interface Memento {
  get(key: string): unknown;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** Rows carry `web`. An older record is read again, so the links show at once. */
const AVAILABLE_VERSION = 2;

const K = {
  favorites: 'context.favorites',
  ui: 'context.ui',
  repos: 'context.repos',
  available: 'context.available',
  details: 'context.details.',
  usageImport: 'context.usageImport',
} as const;

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function parseAvailableItem(value: unknown): AvailablePlugin | undefined {
  if (!isRecord(value)) return undefined;
  const id = str(value, 'id');
  const name = str(value, 'name');
  const description = str(value, 'description');
  const marketplace = str(value, 'marketplace');
  if (id === undefined || name === undefined || description === undefined || marketplace === undefined) return undefined;
  const installCount = num(value, 'installCount');
  const web = httpsUrl(str(value, 'web'));
  return { id, name, description, marketplace, ...(installCount === undefined ? {} : { installCount }), ...(web === undefined ? {} : { web }) };
}

function parsePart(value: unknown): PluginPartCost | undefined {
  if (!isRecord(value)) return undefined;
  const alwaysOn = num(value, 'alwaysOn');
  const onInvoke = num(value, 'onInvoke');
  return alwaysOn === undefined || onInvoke === undefined ? undefined : { alwaysOn, onInvoke };
}

function parseDetails(value: unknown): PluginDetails | undefined {
  if (!isRecord(value)) return undefined;
  const name = str(value, 'name');
  const version = str(value, 'version');
  const description = str(value, 'description');
  const rawParts = value['parts'];
  if (name === undefined || version === undefined || description === undefined || !isRecord(rawParts)) return undefined;
  const parts: Record<string, PluginPartCost> = {};
  for (const [key, raw] of Object.entries(rawParts)) {
    const part = parsePart(raw);
    if (part === undefined) return undefined;
    parts[key] = part;
  }
  const alwaysOn = num(value, 'alwaysOn');
  return {
    name,
    version,
    description,
    skills: strings(value['skills']),
    agents: strings(value['agents']),
    hooks: strings(value['hooks']),
    mcpServers: strings(value['mcpServers']),
    parts,
    ...(alwaysOn === undefined ? {} : { alwaysOn }),
  };
}

export interface UsageImport {
  readonly counts: Record<string, number>;
  readonly importedAt: number;
}

/** What the catalog remembers on this machine, all in `globalState`. Anything unreadable counts as missing. */
export class CatalogStore {
  constructor(private readonly memento: Memento) {}

  favorites(): string[] {
    return strings(this.memento.get(K.favorites));
  }

  /** Adds the unit id, or removes it when present. Returns the new list. */
  toggleFavorite(unitId: string): string[] {
    const current = this.favorites();
    const next = current.includes(unitId) ? current.filter((f) => f !== unitId) : [...current, unitId];
    void this.memento.update(K.favorites, next);
    return next;
  }

  /**
   * Moves an old part favorite (`skill:plugin/part`) to the new id form (`skill:plugin@marketplace/part`).
   * It moves only when exactly one unit matches. Returns the stored list.
   */
  migrateFavorites(unitIds: readonly string[]): string[] {
    const known = new Set(unitIds);
    const current = this.favorites();
    const next = current.map((id) => {
      if (known.has(id)) return id;
      const old = /^(skill|agent|mcp):([^@/]+)\/(.+)$/.exec(id);
      if (old === null) return id;
      const [, kind, plugin, part] = old;
      if (kind === undefined || plugin === undefined || part === undefined) return id;
      const prefix = `${kind}:${plugin}@`;
      const candidates = unitIds.filter((u) => {
        if (!u.startsWith(prefix)) return false;
        const rest = u.slice(prefix.length);
        const slash = rest.indexOf('/');
        return slash > 0 && rest.slice(slash + 1) === part;
      });
      const [only] = candidates;
      return candidates.length === 1 && only !== undefined ? only : id;
    });
    if (next.some((id, i) => id !== current[i])) void this.memento.update(K.favorites, next);
    return next;
  }

  ui(): CatalogUi {
    const parsed = parseFromWebview({ type: 'ui', ui: this.memento.get(K.ui) });
    return parsed?.type === 'ui' ? parsed.ui : DEFAULT_UI;
  }

  setUi(ui: CatalogUi): void {
    void this.memento.update(K.ui, ui);
  }

  /** Repositories added by hand. */
  repos(): string[] {
    return strings(this.memento.get(K.repos));
  }

  addRepo(repo: string): string[] {
    const current = this.repos();
    if (current.includes(repo)) return current;
    const next = [...current, repo];
    void this.memento.update(K.repos, next);
    return next;
  }

  /** The one-time import of past session files, when one was done. */
  usageImport(): UsageImport | undefined {
    const raw = this.memento.get(K.usageImport);
    const importedAt = isRecord(raw) ? num(raw, 'importedAt') : undefined;
    const counts = isRecord(raw) ? raw['counts'] : undefined;
    if (importedAt === undefined || !isRecord(counts)) return undefined;
    const out: Record<string, number> = {};
    for (const [key, n] of Object.entries(counts)) if (typeof n === 'number') out[key] = n;
    return { counts: out, importedAt };
  }

  setUsageImport(value: UsageImport): void {
    void this.memento.update(K.usageImport, value);
  }

  /** Plugin details by `id@version`. */
  detailsCache(): DetailsCache {
    return {
      get: (key) => parseDetails(this.memento.get(K.details + key)),
      set: (key, value) => {
        void this.memento.update(K.details + key, value);
      },
    };
  }

  /** The available-plugin list and when it was read. */
  availableCache(): AvailableCache {
    return {
      get: () => {
        const raw = this.memento.get(K.available);
        if (!isRecord(raw) || raw['v'] !== AVAILABLE_VERSION) return undefined;
        const at = num(raw, 'at');
        const list = Array.isArray(raw['list']) ? raw['list'].map(parseAvailableItem) : undefined;
        if (at === undefined || list === undefined || list.some((l) => l === undefined)) return undefined;
        return { at, list: list.filter((l): l is AvailablePlugin => l !== undefined) };
      },
      set: (at, list) => {
        void this.memento.update(K.available, { v: AVAILABLE_VERSION, at, list });
      },
    };
  }
}
