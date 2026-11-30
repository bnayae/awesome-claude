import { bool, isRecord, num, str } from '@fleet/model';
import { parsePluginDetails, type PluginDetails } from './details.js';
import { claudeJson, claudeText, type Exec } from './run.js';

export interface InstalledPlugin {
  readonly id: string;
  readonly version: string;
  readonly scope: string;
  readonly enabled: boolean;
  readonly installedAt: string;
  readonly lastUpdated: string;
  readonly projectPath?: string;
  /** Names of the MCP servers the plugin declares (the keys of `mcpServers`). */
  readonly mcpServers: readonly string[];
}

export interface AvailablePlugin {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly marketplace: string;
  readonly installCount?: number;
}

export interface Marketplace {
  readonly name: string;
  readonly source: string;
}

export function parsePluginList(json: unknown): InstalledPlugin[] {
  if (!Array.isArray(json)) return [];
  const out: InstalledPlugin[] = [];
  for (const row of json) {
    if (!isRecord(row)) continue;
    const id = str(row, 'id');
    if (id === undefined) continue;
    const projectPath = str(row, 'projectPath');
    const servers = row['mcpServers'];
    out.push({
      id,
      version: str(row, 'version') ?? '',
      scope: str(row, 'scope') ?? '',
      enabled: bool(row, 'enabled') ?? false,
      installedAt: str(row, 'installedAt') ?? '',
      lastUpdated: str(row, 'lastUpdated') ?? '',
      ...(projectPath === undefined ? {} : { projectPath }),
      mcpServers: isRecord(servers) ? Object.keys(servers) : [],
    });
  }
  return out;
}

/** Reads the `available` rows of `claude plugin list --available --json`. */
export function parseAvailable(json: unknown): AvailablePlugin[] {
  if (!isRecord(json) || !Array.isArray(json['available'])) return [];
  const out: AvailablePlugin[] = [];
  for (const row of json['available']) {
    if (!isRecord(row)) continue;
    const id = str(row, 'pluginId');
    const name = str(row, 'name');
    if (id === undefined || name === undefined) continue;
    const installCount = num(row, 'installCount');
    out.push({
      id,
      name,
      description: str(row, 'description') ?? '',
      marketplace: str(row, 'marketplaceName') ?? '',
      ...(installCount === undefined ? {} : { installCount }),
    });
  }
  return out;
}

export function parseMarketplaceList(json: unknown): Marketplace[] {
  if (!Array.isArray(json)) return [];
  const out: Marketplace[] = [];
  for (const row of json) {
    if (!isRecord(row)) continue;
    const name = str(row, 'name');
    if (name !== undefined) out.push({ name, source: str(row, 'source') ?? '' });
  }
  return out;
}

export function listPlugins(exec: Exec, cwd?: string): Promise<InstalledPlugin[] | Error> {
  return claudeJson(exec, ['plugin', 'list', '--json'], parsePluginList, cwd === undefined ? undefined : { cwd });
}

export function listAvailable(exec: Exec): Promise<AvailablePlugin[] | Error> {
  return claudeJson(exec, ['plugin', 'list', '--available', '--json'], parseAvailable, { timeoutMs: 30_000 });
}

export async function pluginDetails(exec: Exec, id: string): Promise<PluginDetails | Error> {
  const text = await claudeText(exec, ['plugin', 'details', id]);
  if (text instanceof Error) return text;
  return parsePluginDetails(text) ?? new Error(`Unrecognized output from claude plugin details ${id}`);
}

export function listMarketplaces(exec: Exec): Promise<Marketplace[] | Error> {
  return claudeJson(exec, ['plugin', 'marketplace', 'list', '--json'], parseMarketplaceList);
}
