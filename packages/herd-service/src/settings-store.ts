import { str, type JsonRecord } from '@herd/model';
import { loadVersioned, saveVersioned, type VersionedFile } from './versioned-file.js';

/** Raised with a new entry in MIGRATIONS whenever the file shape changes. */
export const SETTINGS_VERSION = 1;
const MIGRATIONS: readonly ((data: JsonRecord) => JsonRecord)[] = [(data) => data];

const SPEC: VersionedFile = { name: 'settings.json', version: SETTINGS_VERSION, migrations: MIGRATIONS };

export interface Settings {
  /** A Chrome profile directory, e.g. `Profile 1`. */
  readonly chromeProfile?: string;
}

/** Known fields only; a missing, bad or newer file gives `{}`. */
export function loadSettings(home: string, log: (line: string) => void): Settings {
  const { data } = loadVersioned(home, SPEC, log);
  const chromeProfile = data === null ? undefined : str(data, 'chromeProfile');
  return chromeProfile === undefined ? {} : { chromeProfile };
}

/** False when the file is from a newer Herd or cannot be read: such a file is never overwritten. */
export function canSaveSettings(home: string, log: (line: string) => void): boolean {
  return loadVersioned(home, SPEC, log).writable;
}

export function saveSettings(home: string, settings: Settings): void {
  saveVersioned(home, SPEC, settings.chromeProfile === undefined ? {} : { chromeProfile: settings.chromeProfile });
}
