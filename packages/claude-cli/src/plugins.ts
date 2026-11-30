import { bool, isRecord, str } from '@fleet/model';
import { claudeJson, type Exec } from './run.js';

export interface InstalledPlugin {
  readonly id: string;
  readonly version: string;
  readonly scope: string;
  readonly enabled: boolean;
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
    out.push({ id, version: str(row, 'version') ?? '', scope: str(row, 'scope') ?? '', enabled: bool(row, 'enabled') ?? false });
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

export function listPlugins(exec: Exec): Promise<InstalledPlugin[] | Error> {
  return claudeJson(exec, ['plugin', 'list', '--json'], parsePluginList);
}

export function listMarketplaces(exec: Exec): Promise<Marketplace[] | Error> {
  return claudeJson(exec, ['plugin', 'marketplace', 'list', '--json'], parseMarketplaceList);
}
