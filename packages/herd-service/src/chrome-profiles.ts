import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord, str, type ChromeProfile } from '@herd/model';

type Env = Readonly<Record<string, string | undefined>>;

/** Where Chrome keeps its profile list; null when the platform is unsupported or Windows has no LOCALAPPDATA. */
export function localStatePath(platform: NodeJS.Platform, env: Env, home: string): string | null {
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'Local State');
  if (platform === 'linux') return path.join(home, '.config', 'google-chrome', 'Local State');
  if (platform === 'win32') {
    const local = env['LOCALAPPDATA'];
    return local === undefined || local === '' ? null : path.join(local, 'Google', 'Chrome', 'User Data', 'Local State');
  }
  return null;
}

/** Profiles from Chrome's Local State (`profile.info_cache`), sorted by name. Bad entries are dropped. */
export function parseLocalState(json: unknown): readonly ChromeProfile[] {
  if (!isRecord(json)) return [];
  const profile = json['profile'];
  if (!isRecord(profile)) return [];
  const cache = profile['info_cache'];
  if (!isRecord(cache)) return [];
  const profiles: ChromeProfile[] = [];
  for (const [dir, entry] of Object.entries(cache)) {
    if (!isRecord(entry)) continue;
    const name = str(entry, 'name');
    if (name === undefined) continue;
    const email = str(entry, 'user_name');
    profiles.push(email === undefined || email === '' ? { dir, name } : { dir, name, email });
  }
  return profiles.sort((a, b) => a.name.localeCompare(b.name));
}

/** `[]` when the path is null or the file cannot be read or parsed. */
export function readChromeProfiles(file: string | null): readonly ChromeProfile[] {
  if (file === null) return [];
  try {
    const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return parseLocalState(json);
  } catch {
    return [];
  }
}

/** The first chrome.exe that exists under ProgramFiles, ProgramFiles(x86) or LOCALAPPDATA. */
export function findChromeExe(env: Env, exists: (file: string) => boolean): string | null {
  for (const key of ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']) {
    const root = env[key];
    if (root === undefined || root === '') continue;
    const exe = path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe');
    if (exists(exe)) return exe;
  }
  return null;
}

/** The opener as argv (no shell); null when Chrome cannot be started on this platform. */
export function chromeOpenCommand(platform: NodeJS.Platform, chromeExe: string | null, dir: string, url: string): readonly string[] | null {
  const flag = `--profile-directory=${dir}`;
  if (platform === 'darwin') return ['open', '-na', 'Google Chrome', '--args', flag, url];
  if (platform === 'win32') return chromeExe === null ? null : [chromeExe, flag, url];
  if (platform === 'linux') return ['google-chrome', flag, url];
  return null;
}
