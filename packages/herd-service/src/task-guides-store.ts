import { isRecord, type JsonRecord } from '@herd/model';
import { loadVersioned, saveVersioned, type VersionedFile } from './versioned-file.js';

/** Raised with a new entry in MIGRATIONS whenever the file shape changes. */
export const TASK_GUIDES_VERSION = 1;
const MIGRATIONS: readonly ((data: JsonRecord) => JsonRecord)[] = [(data) => data];

const SPEC: VersionedFile = { name: 'task-guides.json', version: TASK_GUIDES_VERSION, migrations: MIGRATIONS };

/** A stored guide is dropped after this long, like a stored page link. */
export const TASK_GUIDE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Session id to the epoch ms Herd learned the session is guided (`Agent.taskGuide`). */
export type TaskGuides = Readonly<Record<string, number>>;

/** Keeps the entries not older than the limit. */
export function freshGuides(guides: TaskGuides, now: number): TaskGuides {
  return Object.fromEntries(Object.entries(guides).filter(([, savedAt]) => now - savedAt <= TASK_GUIDE_MAX_AGE_MS));
}

/** The file is untrusted: bad and old entries are dropped. A missing, bad or newer file gives `{}`. */
export function loadTaskGuides(home: string, now: number, log: (line: string) => void): { guides: TaskGuides; writable: boolean } {
  const { data, writable } = loadVersioned(home, SPEC, log);
  const raw = data === null ? undefined : data['guides'];
  const parsed: Record<string, number> = {};
  if (isRecord(raw)) {
    for (const [sessionId, savedAt] of Object.entries(raw)) {
      if (typeof savedAt === 'number' && Number.isFinite(savedAt)) parsed[sessionId] = savedAt;
    }
  }
  return { guides: freshGuides(parsed, now), writable };
}

export function saveTaskGuides(home: string, guides: TaskGuides): void {
  saveVersioned(home, SPEC, { guides });
}
