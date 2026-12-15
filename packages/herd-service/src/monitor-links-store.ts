import { isMonitorUrl, isRecord, num, str, type JsonRecord } from '@herd/model';
import { loadVersioned, saveVersioned, type VersionedFile } from './versioned-file.js';

/** Raised with a new entry in MIGRATIONS whenever the file shape changes. */
export const MONITOR_LINKS_VERSION = 1;
const MIGRATIONS: readonly ((data: JsonRecord) => JsonRecord)[] = [(data) => data];

const SPEC: VersionedFile = { name: 'monitor-links.json', version: MONITOR_LINKS_VERSION, migrations: MIGRATIONS };

/** A stored link is dropped after this long. */
export const MONITOR_LINK_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface StoredLink {
  readonly url: string;
  /** Epoch ms when the link was last set. */
  readonly savedAt: number;
}

export type MonitorLinks = Readonly<Record<string, StoredLink>>;

/** Keeps the entries that are a valid monitor URL and not older than the limit. */
export function freshLinks(links: MonitorLinks, now: number): MonitorLinks {
  return Object.fromEntries(
    Object.entries(links).filter(([, link]) => isMonitorUrl(link.url) && now - link.savedAt <= MONITOR_LINK_MAX_AGE_MS),
  );
}

/** The file is untrusted: bad entries, bad URLs and old entries are dropped. A missing, bad or newer file gives `{}`. */
export function loadMonitorLinks(home: string, now: number, log: (line: string) => void): { links: MonitorLinks; writable: boolean } {
  const { data, writable } = loadVersioned(home, SPEC, log);
  const raw = data === null ? undefined : data['links'];
  const parsed: Record<string, StoredLink> = {};
  if (isRecord(raw)) {
    for (const [sessionId, entry] of Object.entries(raw)) {
      if (!isRecord(entry)) continue;
      const url = str(entry, 'url');
      const savedAt = num(entry, 'savedAt');
      if (url !== undefined && savedAt !== undefined) parsed[sessionId] = { url, savedAt };
    }
  }
  return { links: freshLinks(parsed, now), writable };
}

export function saveMonitorLinks(home: string, links: MonitorLinks): void {
  saveVersioned(home, SPEC, { links });
}
