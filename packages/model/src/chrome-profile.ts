import { isRecord, str } from './guards.js';

/** A Chrome profile the user can open a task page in. `dir` is Chrome's profile directory name. */
export interface ChromeProfile {
  readonly dir: string;
  readonly name: string;
  readonly email?: string;
}

/** The Chrome profiles the service found, and the stored default when it is one of them. */
export interface ChromeInfo {
  readonly profiles: readonly ChromeProfile[];
  readonly defaultProfile?: string;
}

/** The open-page refusal when Chrome cannot be found. Clients then open the link the normal way. */
export const CHROME_NOT_FOUND = 'Chrome not found';

/** The service's answer to an "open the claude.ai page" message. */
export interface OpenPageResult {
  readonly type: 'open-page-result';
  readonly sessionId: string;
  readonly ok: boolean;
  /** Why it failed, for example `choose a profile`. */
  readonly message?: string;
}

function parseChromeProfile(value: unknown): ChromeProfile | null {
  if (!isRecord(value)) return null;
  const dir = str(value, 'dir');
  const name = str(value, 'name');
  const email = value['email'];
  if (dir === undefined || name === undefined || (email !== undefined && typeof email !== 'string')) return null;
  return email === undefined ? { dir, name } : { dir, name, email };
}

/** Builds the payload; a default that is not in `profiles` is left out. */
export function chromeInfo(profiles: readonly ChromeProfile[], defaultProfile: string | undefined): ChromeInfo {
  return defaultProfile !== undefined && profiles.some((p) => p.dir === defaultProfile) ? { profiles, defaultProfile } : { profiles };
}

/** Undefined for a missing or bad value, so a message from an older or broken service just has no `chrome`. */
export function parseChromeInfo(value: unknown): ChromeInfo | undefined {
  if (!isRecord(value)) return undefined;
  const raw = value['profiles'];
  if (!Array.isArray(raw)) return undefined;
  const profiles: ChromeProfile[] = [];
  for (const item of raw) {
    const profile = parseChromeProfile(item);
    if (profile === null) return undefined;
    profiles.push(profile);
  }
  return chromeInfo(profiles, str(value, 'defaultProfile'));
}

export function parseOpenPageResult(json: unknown): OpenPageResult | null {
  if (!isRecord(json) || json['type'] !== 'open-page-result') return null;
  const sessionId = str(json, 'sessionId');
  const ok = json['ok'];
  const message = str(json, 'message');
  if (sessionId === undefined || typeof ok !== 'boolean') return null;
  return message === undefined ? { type: 'open-page-result', sessionId, ok } : { type: 'open-page-result', sessionId, ok, message };
}
