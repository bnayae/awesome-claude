import { PROMPT_MAX } from '@herd/model';
import { wellFormed } from './well-formed.js';

/**
 * Tells the owner's prompts from those of a schedule, a channel or another plugin. The hook of a prompt does not say who
 * sent it. Herd's mod knows, and tells the service of each prompt of the owner before the hook runs.
 */
export interface PromptOrigins {
  /** The mod of the session runs, and is one that tells. */
  heard(sessionId: string): void;
  /** The owner sent this text. */
  typed(sessionId: string, text: string): void;
  /** Call it once for each prompt. With the mod there, false for one that it did not tell of; without it, always true. */
  isOwner(sessionId: string, prompt: string): boolean;
  ended(sessionId: string): void;
}

/** The mod asks at least every 30 s, also after an error. */
const GONE_MS = 60_000;
/** The hook runs under 0.1 s after the mod told. Another plugin may hold the prompt back. */
const TYPED_MS = 30_000;
const TYPED_MAX = 10;

interface Session {
  readonly heardAt: number;
  readonly typed: readonly { readonly text: string; readonly at: number }[];
}

/** As the hook reports it. */
const reported = (text: string): string => wellFormed(text.slice(0, PROMPT_MAX)).trim();

export function createPromptOrigins(now: () => number): PromptOrigins {
  const sessions = new Map<string, Session>();
  const typedIn = (sessionId: string): Session['typed'] => sessions.get(sessionId)?.typed.filter(({ at }) => now() - at <= TYPED_MS) ?? [];
  return {
    heard: (sessionId) => {
      sessions.set(sessionId, { heardAt: now(), typed: typedIn(sessionId) });
    },
    typed: (sessionId, text) => {
      sessions.set(sessionId, { heardAt: now(), typed: [...typedIn(sessionId), { text: reported(text), at: now() }].slice(-TYPED_MAX) });
    },
    isOwner: (sessionId, prompt) => {
      const session = sessions.get(sessionId);
      if (session === undefined) return true;
      const typed = typedIn(sessionId);
      const found = typed.find(({ text }) => text === reported(prompt));
      if (found === undefined && now() - session.heardAt > GONE_MS) {
        sessions.delete(sessionId);
        return true;
      }
      sessions.set(sessionId, { ...session, typed: typed.filter((one) => one !== found) });
      return found !== undefined;
    },
    ended: (sessionId) => { sessions.delete(sessionId); },
  };
}
