import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { CHROME_NOT_FOUND, chromeInfo, isMonitorUrl, type ChromeInfo, type ChromeProfile, type HerdState } from '@herd/model';
import { chromeOpenCommand, findChromeExe, localStatePath, readChromeProfiles } from './chrome-profiles.js';
import type { OpenChoice } from './protocol.js';
import { canSaveSettings, loadSettings, saveSettings } from './settings-store.js';

/** The machine the opener works on. Tests pass a fake one so they never read real profiles or start Chrome. */
export interface ChromeEnv {
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The OS user's home (where Chrome keeps its Local State), not the Herd home. */
  readonly userHome: string;
  readonly exists: (file: string) => boolean;
  /** Runs argv with no shell. Rejects when the command cannot start or fails. */
  readonly run: (argv: readonly string[]) => Promise<void>;
}

/** A command that ran and exited with a non-zero code or a signal. */
export class ExitError extends Error {
  constructor(file: string, readonly exit: string) {
    super(`${file} exited with ${exit}`);
    this.name = 'ExitError';
  }
}

/**
 * A failed run that means Chrome is not there: the program was not found (ENOENT, any platform), or macOS
 * `open -na "Google Chrome"` exited non-zero (it does when the app is missing). Clients then open the
 * link the normal way. Other failures keep their own message.
 */
export function meansChromeMissing(platform: NodeJS.Platform, error: unknown): boolean {
  if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return true;
  return platform === 'darwin' && error instanceof ExitError;
}

/** How long the opener may take before it counts as started. */
export const OPEN_LIMIT_MS = 5_000;

/**
 * Starts argv detached, with no shell. Resolves on exit 0, rejects on a start error or another exit.
 * A command still running after `limitMs` counts as started and is left running: when Chrome was not
 * open, the process is the browser itself, and killing it would close the window it just opened.
 */
export function runDetached(argv: readonly string[], limitMs: number): Promise<void> {
  const [file, ...args] = argv;
  if (file === undefined) return Promise.reject(new Error('no command'));
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(file, args, { detached: true, stdio: 'ignore', shell: false });
    const timer = setTimeout(() => {
      settle(undefined);
    }, limitMs);
    function settle(error: Error | undefined): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.unref();
      if (error === undefined) resolve();
      else reject(error);
    }
    child.once('error', (error) => {
      settle(error);
    });
    child.once('exit', (code, signal) => {
      settle(code === 0 ? undefined : new ExitError(file, signal ?? String(code)));
    });
  });
}

export function defaultChromeEnv(): ChromeEnv {
  return { platform: process.platform, env: process.env, userHome: homedir(), exists: existsSync, run: (argv) => runDetached(argv, OPEN_LIMIT_MS) };
}

export type OpenOutcome = { readonly ok: true } | { readonly ok: false; readonly message: string };

export interface ChromeOpener {
  /** Reads the profiles and the stored default now. */
  readonly info: () => ChromeInfo;
  /** Opens the session's stored claude.ai page. `changedDefault` is true when `remember` stored a new default. */
  readonly open: (state: HerdState, sessionId: string, choice: OpenChoice) => Promise<{ readonly outcome: OpenOutcome; readonly changedDefault: boolean }>;
  /** Stores a listed profile as the default, or clears it with `null`. False when nothing was stored. */
  readonly setDefault: (profile: string | null) => boolean;
}

type Pick = { readonly dir: string } | { readonly message: string };

function pickProfile(profiles: readonly ChromeProfile[], asked: string | undefined, stored: string | undefined): Pick {
  const listed = (dir: string | undefined): dir is string => dir !== undefined && profiles.some((p) => p.dir === dir);
  if (asked !== undefined) return listed(asked) ? { dir: asked } : { message: 'unknown Chrome profile' };
  if (listed(stored)) return { dir: stored };
  const only = profiles.length === 1 ? profiles[0] : undefined;
  if (only !== undefined) return { dir: only.dir };
  return profiles.length === 0 ? { message: 'no Chrome profiles found' } : { message: 'choose a profile' };
}

/** Profiles are read on each call, never at load: Chrome may add or remove one at any time. */
export function createChromeOpener(env: ChromeEnv, herdHome: string, log: (line: string) => void): ChromeOpener {
  const profiles = (): readonly ChromeProfile[] => readChromeProfiles(localStatePath(env.platform, env.env, env.userHome));
  const store = (profile: string | null): boolean => {
    if (!canSaveSettings(herdHome, log)) {
      log('settings.json is from a newer Herd or unreadable; the Chrome profile was not stored');
      return false;
    }
    try {
      saveSettings(herdHome, profile === null ? {} : { chromeProfile: profile });
      return true;
    } catch (error) {
      log(`could not write the settings file: ${String(error)}`);
      return false;
    }
  };
  return {
    info: () => chromeInfo(profiles(), loadSettings(herdHome, log).chromeProfile),
    open: async (state, sessionId, choice) => {
      const refuse = (message: string): { readonly outcome: OpenOutcome; readonly changedDefault: boolean } => ({ outcome: { ok: false, message }, changedDefault: false });
      // The URL is always the one the service stored and checks again here, never one from a client.
      const agent = state.agents[sessionId] ?? state.history.find((h) => h.id === sessionId);
      const url = agent?.kind === 'session' ? agent.monitorUrl : undefined;
      if (url === undefined || !isMonitorUrl(url)) return refuse('no claude.ai page for this session');
      const picked = pickProfile(profiles(), choice.profile, loadSettings(herdHome, log).chromeProfile);
      if ('message' in picked) return refuse(picked.message);
      const changedDefault = choice.remember === true && choice.profile !== undefined && store(picked.dir);
      const exe = env.platform === 'win32' ? findChromeExe(env.env, env.exists) : null;
      const command = chromeOpenCommand(env.platform, exe, picked.dir, url);
      if (command === null) return { outcome: { ok: false, message: CHROME_NOT_FOUND }, changedDefault };
      try {
        await env.run(command);
        return { outcome: { ok: true }, changedDefault };
      } catch (error) {
        const message = meansChromeMissing(env.platform, error) ? CHROME_NOT_FOUND : error instanceof Error ? error.message : String(error);
        return { outcome: { ok: false, message }, changedDefault };
      }
    },
    setDefault: (profile) => {
      if (profile !== null && !profiles().some((p) => p.dir === profile)) return false;
      return store(profile);
    },
  };
}
