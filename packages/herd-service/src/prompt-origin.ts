import { PROMPT_MAX } from '@herd/model';
import type { GateDeps } from './auto-gate.js';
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
  /** Call it once for each prompt. With the mod there, false for one that it did not tell of; without it, `ifUnknown` (true). */
  isOwner(sessionId: string, prompt: string, ifUnknown?: boolean): boolean;
  ended(sessionId: string): void;
  stop(): void;
}

/** The mod asks at least every 30 s, also after an error. */
const GONE_MS = 60_000;
/** The hook runs under 0.1 s after the mod told. Another plugin may hold the prompt back. */
const TYPED_MS = 30_000;
const TYPED_MAX = 10;
/** A session that was killed sends no end. One that runs is heard again soon. */
export const SESSIONS_MAX = 1_000;

interface Typed {
  readonly text: string;
  readonly cancel: () => void;
}
interface Session {
  readonly heardAt: number;
  readonly typed: readonly Typed[];
}

/** As the hook reports it. */
const reported = (text: string): string => wellFormed(text.slice(0, PROMPT_MAX)).trim();

export function createPromptOrigins(now: () => number, schedule: GateDeps['schedule']): PromptOrigins {
  /** The one that was heard last comes last. */
  const sessions = new Map<string, Session>();
  const end = (sessionId: string): void => {
    for (const { cancel } of sessions.get(sessionId)?.typed ?? []) cancel();
    sessions.delete(sessionId);
  };
  const hear = (sessionId: string, typed: Session['typed']): void => {
    sessions.delete(sessionId);
    sessions.set(sessionId, { heardAt: now(), typed });
    for (const oldest of [...sessions.keys()].slice(0, -SESSIONS_MAX)) end(oldest);
  };
  const typedIn = (sessionId: string): Session['typed'] => sessions.get(sessionId)?.typed ?? [];
  /** Forgets the text, also when nothing else ever comes from the session. */
  const forget = (sessionId: string, one: Typed): void => {
    one.cancel();
    const session = sessions.get(sessionId);
    if (session !== undefined) sessions.set(sessionId, { ...session, typed: session.typed.filter((other) => other !== one) });
  };
  return {
    heard: (sessionId) => { hear(sessionId, typedIn(sessionId)); },
    typed: (sessionId, text) => {
      const one: Typed = { text: reported(text), cancel: schedule(TYPED_MS, () => { forget(sessionId, one); }) };
      hear(sessionId, [...typedIn(sessionId), one]);
      for (const old of typedIn(sessionId).slice(0, -TYPED_MAX)) forget(sessionId, old);
    },
    isOwner: (sessionId, prompt, ifUnknown = true) => {
      const session = sessions.get(sessionId);
      if (session === undefined) return ifUnknown;
      const found = session.typed.find(({ text }) => text === reported(prompt));
      if (found !== undefined) {
        forget(sessionId, found);
        return true;
      }
      if (now() - session.heardAt <= GONE_MS) return false;
      end(sessionId);
      return ifUnknown;
    },
    ended: end,
    stop: () => { for (const sessionId of [...sessions.keys()]) end(sessionId); },
  };
}
