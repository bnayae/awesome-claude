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
  /**
   * The owner sent this text. On a busy computer the hook can be first. When it was the last prompt that `isOwner` gave
   * false for, this gives what was known then, once.
   */
  typed(sessionId: string, text: string): Missed | undefined;
  /** The owner sent this text, and its hook did not come yet. */
  isTyped(sessionId: string, text: string): boolean;
  /**
   * Herd knows by other means that the last prompt, which holds this text and more, was the owner's. Gives what was known
   * then, once, when `isOwner` gave false for it.
   */
  holds(sessionId: string, text: string): Missed | undefined;
  /**
   * Call it once for each prompt. With the mod there, false for one that it did not tell of; without it, `ifUnknown` (true).
   * `count`: the automatic answers before this prompt.
   */
  isOwner(sessionId: string, prompt: string, ifUnknown?: boolean, count?: number): boolean;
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

export interface Missed {
  readonly count: number;
}

interface Typed {
  readonly text: string;
  readonly cancel: () => void;
}
interface Session {
  readonly heardAt: number;
  readonly typed: readonly Typed[];
}
interface MissedPrompt extends Missed, Typed {}

/** As the hook reports it. */
const reported = (text: string): string => wellFormed(text.slice(0, PROMPT_MAX)).trim();

export function createPromptOrigins(now: () => number, schedule: GateDeps['schedule']): PromptOrigins {
  /** The one that was heard last comes last. */
  const sessions = new Map<string, Session>();
  /** The last prompt of each session, while it does not count as the owner's. */
  const missed = new Map<string, MissedPrompt>();
  const forgetMissed = (sessionId: string): void => {
    missed.get(sessionId)?.cancel();
    missed.delete(sessionId);
  };
  const end = (sessionId: string): void => {
    for (const { cancel } of sessions.get(sessionId)?.typed ?? []) cancel();
    sessions.delete(sessionId);
    forgetMissed(sessionId);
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
  const isOwner = (sessionId: string, prompt: string, ifUnknown: boolean): boolean => {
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
  };

  return {
    heard: (sessionId) => { hear(sessionId, typedIn(sessionId)); },
    typed: (sessionId, text) => {
      const last = missed.get(sessionId);
      if (last?.text === reported(text)) {
        hear(sessionId, typedIn(sessionId));
        forgetMissed(sessionId);
        return { count: last.count };
      }
      const one: Typed = { text: reported(text), cancel: schedule(TYPED_MS, () => { forget(sessionId, one); }) };
      hear(sessionId, [...typedIn(sessionId), one]);
      for (const old of typedIn(sessionId).slice(0, -TYPED_MAX)) forget(sessionId, old);
    },
    isTyped: (sessionId, text) => typedIn(sessionId).some((one) => one.text === reported(text)),
    holds: (sessionId, text) => {
      const last = missed.get(sessionId);
      if (last?.text.includes(reported(text)) !== true) return undefined;
      forgetMissed(sessionId);
      return { count: last.count };
    },
    isOwner: (sessionId, prompt, ifUnknown = true, count = 0) => {
      forgetMissed(sessionId);
      if (isOwner(sessionId, prompt, ifUnknown)) return true;
      const cancel = schedule(TYPED_MS, () => { missed.delete(sessionId); });
      missed.set(sessionId, { text: reported(prompt), count, cancel });
      for (const oldest of [...missed.keys()].slice(0, -SESSIONS_MAX)) forgetMissed(oldest);
      return false;
    },
    ended: end,
    stop: () => {
      for (const sessionId of [...sessions.keys()]) end(sessionId);
      for (const sessionId of [...missed.keys()]) forgetMissed(sessionId);
    },
  };
}
