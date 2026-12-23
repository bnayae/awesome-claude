import { isRecord, str } from '@herd/model';
import type { Marketplace } from './plugins.js';

/** The web pages of one marketplace: its repository page and the page of each plugin, by plugin name. */
export interface MarketplaceWeb {
  readonly page?: string;
  readonly plugins: ReadonlyMap<string, string>;
}

/** The URL when it is a valid `https:` URL with no user name or password, else undefined. Never throws. */
export function httpsUrl(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  try {
    const url = new URL(text);
    if (url.username !== '' || url.password !== '') return undefined;
    return url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** The repository page: origin and path, with no ending slash and no `.git`. `https:` only. */
export function repoPage(url: string | undefined): string | undefined {
  const href = httpsUrl(url);
  if (href === undefined) return undefined;
  const { origin, pathname } = new URL(href);
  return origin + pathname.replace(/\/+$/, '').replace(/\.git$/, '');
}

/** A folder of a GitHub repository. Another host, or a path that is empty or climbs up, gives the repository page. */
export function folderPage(repoUrl: string | undefined, path?: string, ref?: string): string | undefined {
  const repo = repoPage(repoUrl);
  if (repo === undefined || new URL(repo).host !== 'github.com') return repo;
  const parts = (path ?? '').split('/').filter((part) => part !== '' && part !== '.');
  if (parts.length === 0 || parts.includes('..')) return repo;
  const refPath = (ref ?? 'HEAD').split('/').map(encodeURIComponent).join('/');
  return `${repo}/tree/${refPath}/${parts.map(encodeURIComponent).join('/')}`;
}

/** The page of an object `source`. A string source is a path inside the marketplace, so it gives undefined here. */
export function sourcePage(source: unknown): string | undefined {
  if (!isRecord(source)) return undefined;
  const url = str(source, 'url');
  const repo = str(source, 'repo');
  if (url !== undefined) return folderPage(url, str(source, 'path'), str(source, 'ref'));
  if (source['source'] === 'github' && repo !== undefined) return folderPage(`https://github.com/${repo}`, str(source, 'path'), str(source, 'ref'));
  return undefined;
}

/** The pages of a marketplace's plugins, read from its `marketplace.json`. Pass undefined when the file is not available. */
export function marketplaceWeb(marketplace: Marketplace, json: unknown): MarketplaceWeb {
  const page = marketplace.repo === undefined ? repoPage(marketplace.url) : repoPage(`https://github.com/${marketplace.repo}`);
  const plugins = new Map<string, string>();
  const entries = isRecord(json) ? json['plugins'] : undefined;
  if (isRecord(json) && Array.isArray(entries)) {
    const metadata = json['metadata'];
    const root = isRecord(metadata) ? str(metadata, 'pluginRoot') : undefined;
    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      const name = str(entry, 'name');
      if (name === undefined) continue;
      const source = entry['source'];
      const relative = typeof source === 'string' ? folderPage(page, root === undefined ? source : `${root}/${source}`) : undefined;
      const found = httpsUrl(str(entry, 'homepage')) ?? sourcePage(source) ?? relative;
      if (found !== undefined) plugins.set(name, found);
    }
  }
  return { ...(page === undefined ? {} : { page }), plugins };
}

/** The page named in a `plugin.json`: its homepage, else its repository. */
export function manifestPage(json: unknown): string | undefined {
  if (!isRecord(json)) return undefined;
  return httpsUrl(str(json, 'homepage')) ?? repoPage(str(json, 'repository'));
}
