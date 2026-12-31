import { loadVersioned, saveVersioned, type VersionedFile } from './versioned-file.js';

/** A question of Claude. `id`: the tool call of a dialog or a plan, the ask of a page, the time of the `Stop` of a chat message. */
export interface PauseQuestion {
  readonly kind: 'dialog' | 'plan' | 'page' | 'chat';
  readonly id: string;
}

/**
 * From an undo on, no rule answers in its session until the owner has answered one question that opened after Claude got the
 * undo. All that is not clearly such an answer leaves the pause on.
 */
export interface UndoPauses {
  isOn(sessionId: string): boolean;
  /** The owner pressed Undo, and the message is on its way. */
  start(sessionId: string, answerId: string): void;
  /** Claude has the message. A copied one was not on its way before. */
  arrived(sessionId: string, answerId: string): void;
  /** The message did not reach Claude. The pause stays. */
  dropped(sessionId: string, answerId: string): void;
  /** A chat message counts as a question only after `asks`. */
  opened(sessionId: string, question: PauseQuestion): void;
  /** The chat message of this id asks the owner something. */
  asks(sessionId: string, id: string): void;
  /** The owner answered this question, or approved this plan. */
  answered(sessionId: string, id: string): void;
  /** Any prompt of the main session that Herd did not send. */
  prompt(sessionId: string, isOwner: boolean): void;
  /** The last prompt was the owner's: `prompt` was told otherwise. */
  wasOwner(sessionId: string): void;
  /** Claude works again, or the owner dismissed the question, so a prompt from now on does not answer the last question. */
  movedOn(sessionId: string): void;
  ended(sessionId: string): void;
}

/** The pause outlives the session and the service, so something must limit it. */
export const PAUSES_MAX = 1_000;

/** The last question of a turn. A question on the page stays open beside it. */
interface TurnQuestion extends PauseQuestion {
  /** The next prompt is the reply to it. */
  readonly isOpen: boolean;
  readonly asks: boolean;
  /** The owner sent a prompt before it was known to be a question. */
  readonly hasReply: boolean;
  /** The last prompt was the reply, if it was the owner's. */
  readonly mayHaveReply?: boolean;
}

interface Pause {
  /** The undos on their way. Until they are with Claude, a question is one from before. */
  readonly onWay: readonly string[];
  readonly turn?: TurnQuestion;
  readonly page?: string;
}

const NEW: Pause = { onWay: [] };

/** `from`: the sessions that were paused before, oldest first. */
export function createUndoPauses(from: readonly string[], save: (sessionId: string, isOn: boolean) => void): UndoPauses {
  const pauses = new Map<string, Pause>(from.map((sessionId) => [sessionId, NEW]));

  /** A new undo makes every question before it an old one. */
  const restart = (sessionId: string, onWay: readonly string[]): void => {
    pauses.delete(sessionId);
    pauses.set(sessionId, { onWay });
    for (const oldest of [...pauses.keys()].slice(0, -PAUSES_MAX)) pauses.delete(oldest);
    save(sessionId, true);
  };
  const end = (sessionId: string): void => {
    pauses.delete(sessionId);
    save(sessionId, false);
  };
  const others = (sessionId: string, answerId: string): readonly string[] => pauses.get(sessionId)?.onWay.filter((id) => id !== answerId) ?? [];
  const setTurn = (sessionId: string, pause: Pause, change: Partial<TurnQuestion>): void => {
    if (pause.turn !== undefined) pauses.set(sessionId, { ...pause, turn: { ...pause.turn, ...change } });
  };

  return {
    isOn: (sessionId) => pauses.has(sessionId),
    start: (sessionId, answerId) => { restart(sessionId, [...others(sessionId, answerId), answerId]); },
    arrived: (sessionId, answerId) => { restart(sessionId, others(sessionId, answerId)); },
    dropped: (sessionId, answerId) => {
      const pause = pauses.get(sessionId);
      if (pause !== undefined) pauses.set(sessionId, { ...pause, onWay: others(sessionId, answerId) });
    },
    opened: (sessionId, { kind, id }) => {
      const pause = pauses.get(sessionId);
      if (pause === undefined || pause.onWay.length > 0) return;
      pauses.set(sessionId, kind === 'page' ? { ...pause, page: id } : { ...pause, turn: { kind, id, isOpen: true, asks: kind !== 'chat', hasReply: false } });
    },
    asks: (sessionId, id) => {
      const pause = pauses.get(sessionId);
      if (pause?.turn?.id !== id) return;
      if (pause.turn.hasReply) end(sessionId);
      else setTurn(sessionId, pause, { asks: true });
    },
    answered: (sessionId, id) => {
      const pause = pauses.get(sessionId);
      if (pause?.page === id || (pause?.turn?.id === id && pause.turn.kind !== 'chat')) end(sessionId);
    },
    prompt: (sessionId, isOwner) => {
      const pause = pauses.get(sessionId);
      if (pause?.turn === undefined) return;
      const { kind, isOpen, asks, hasReply } = pause.turn;
      // A prompt after a plan may be the reason for a no.
      const mayBeReply = isOpen && kind !== 'plan';
      if (isOwner && mayBeReply && asks) end(sessionId);
      else setTurn(sessionId, pause, { isOpen: false, hasReply: hasReply || (isOwner && mayBeReply), mayHaveReply: mayBeReply });
    },
    wasOwner: (sessionId) => {
      const pause = pauses.get(sessionId);
      if (pause?.turn?.mayHaveReply !== true) return;
      if (pause.turn.asks) end(sessionId);
      else setTurn(sessionId, pause, { hasReply: true });
    },
    movedOn: (sessionId) => {
      const pause = pauses.get(sessionId);
      if (pause !== undefined) setTurn(sessionId, pause, { isOpen: false });
    },
    ended: (sessionId) => {
      const pause = pauses.get(sessionId);
      if (pause !== undefined) pauses.set(sessionId, NEW);
    },
  };
}

/** Raised with a new entry in `migrations` whenever the file shape changes. */
const SPEC: VersionedFile = { name: 'undo-pauses.json', version: 1, migrations: [(data) => data] };

type Log = (line: string) => void;

function read(home: string, log: Log): { readonly sessions: readonly string[]; readonly writable: boolean } {
  const { data, writable } = loadVersioned(home, SPEC, log);
  const raw: readonly unknown[] = Array.isArray(data?.['sessions']) ? data['sessions'] : [];
  const ids = raw.filter((id): id is string => typeof id === 'string' && id !== '');
  return { sessions: [...new Set(ids)].slice(-PAUSES_MAX), writable };
}

/** The file is untrusted. A missing, bad or newer one gives no pause. */
export function loadUndoPauses(home: string, log: Log): readonly string[] {
  return read(home, log).sessions;
}

/** Changes only this session in the file as it is now: another service may have changed it too. */
export function saveUndoPause(home: string, sessionId: string, isOn: boolean, log: Log): void {
  const { sessions, writable } = read(home, log);
  if (!writable || (isOn ? sessions.at(-1) === sessionId : !sessions.includes(sessionId))) return;
  const others = sessions.filter((id) => id !== sessionId);
  saveVersioned(home, SPEC, { sessions: isOn ? [...others, sessionId].slice(-PAUSES_MAX) : others });
}
