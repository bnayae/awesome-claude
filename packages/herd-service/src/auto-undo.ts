import type { AnswerMark, AutoContinue } from '@herd/model';
import type { GateDeps } from './auto-gate.js';

/** A prompt for Herd's mod to submit. An undo stops the running turn first. An answer never does. */
export interface Outgoing {
  readonly kind: 'undo' | 'answer';
  readonly answerId: string;
  readonly text: string;
}

/** The answer of a rule to a chat question, which goes to Claude as a prompt. */
export interface ChatAnswer {
  readonly answerId: string;
  readonly text: string;
  /** Asked each time right before it goes out. False, or a throw: the question stays with the owner. */
  readonly mayGo: () => boolean;
  /** Claude got it. Only now is the question answered. */
  readonly arrived: () => void;
}

/**
 * The prompts that wait for the mod of each session. Claude Code reports a prompt of the mod as it does one of the owner,
 * so the service knows its own ones by their exact text, once each.
 */
export interface Undos {
  /** The text must have passed `isUndoText`. With no mod the owner copies it: then it counts only once it arrives. */
  request(sessionId: string, answerId: string, text: string): 'waiting' | 'unknown' | 'already';
  sendAnswer(sessionId: string, answer: ChatAnswer): void;
  /** The next prompt to submit, each once and one at a time. Also marks the mod as present. */
  take(sessionId: string): Outgoing | null;
  /** The mod could not submit the prompt that it took. It goes out once more. */
  failed(sessionId: string, answerId: string): void;
  /** True when Herd sent this prompt: call it once for each prompt of the main session. */
  arrived(sessionId: string, prompt: string): boolean;
  /** Took within the last 10 s. */
  modPresent(sessionId: string): boolean;
  /** From an undo until the owner answers a question. */
  paused(sessionId: string): boolean;
  /** Changes nothing while an undo is still on its way: the question that it brings back is the one that counts. */
  ownerAnswered(sessionId: string): void;
  /** Claude ended its turn or asks again, so the work of the undos that arrived is done. */
  workDone(sessionId: string): void;
  /** A prompt waits for the mod, or is with it. */
  busy(sessionId: string): boolean;
  ended(sessionId: string): void;
  stop(): void;
}

export interface UndoDeps {
  readonly now: () => number;
  readonly schedule: GateDeps['schedule'];
  /** An answer that Herd gave in this session, while the session is open. */
  readonly find: (sessionId: string, answerId: string) => AutoContinue | undefined;
  readonly mark: (sessionId: string, answerId: string, mark: AnswerMark) => void;
  /** Called at each `take`, and once when the mod is gone. */
  readonly present: (sessionId: string, on: boolean) => void;
  /** Writes the log line of an undo that Claude got. */
  readonly record: (sessionId: string, item: AutoContinue) => void;
}

const PRESENT_MS = 10_000;
/** A submitted prompt arrives in under a second, or when the running turn ends. */
const LOST_MS = 60_000;
const TRIES = 2;
/** Prompts of one session that may still arrive. */
const EXPECTED_MAX = 10;

interface Letter extends Outgoing {
  readonly tries: number;
  readonly mayGo: () => boolean;
  readonly arrived: () => void;
}

interface Box {
  queue: readonly Letter[];
  /** With the mod, and not with Claude yet. */
  sent: { readonly letter: Letter; readonly at: number } | undefined;
  /** All prompts that may still arrive, also those that are taken for lost. */
  expected: readonly Letter[];
  paused: boolean;
  /** The undos that Claude works on. */
  undoing: readonly string[];
  seenAt: number | undefined;
  cancelWatch: () => void;
}

const nothing = (): void => undefined;
const lettersOf = ({ sent, queue }: Box): readonly Letter[] => (sent === undefined ? queue : [sent.letter, ...queue]);

export function createUndos(deps: UndoDeps): Undos {
  const { now, find, mark } = deps;
  const boxes = new Map<string, Box>();
  const boxOf = (sessionId: string): Box => {
    const box = boxes.get(sessionId) ?? { queue: [], sent: undefined, expected: [], paused: false, undoing: [], seenAt: undefined, cancelWatch: nothing };
    boxes.set(sessionId, box);
    return box;
  };

  const expect = (box: Box, letter: Letter): void => {
    box.expected = [...box.expected, letter].slice(-EXPECTED_MAX);
  };
  /** It did not reach Claude. An undo can be asked for again; a chat question stays with the owner. */
  const giveUp = (sessionId: string, { kind, answerId }: Letter): void => {
    if (kind === 'undo') mark(sessionId, answerId, 'kept');
  };
  const mayGo = (letter: Letter): boolean => {
    try {
      return letter.mayGo();
    } catch {
      return false;
    }
  };

  /** Empties what waits for the mod once it stays away. */
  const watch = (sessionId: string, box: Box, ms: number): void => {
    box.cancelWatch();
    box.cancelWatch = deps.schedule(ms, () => {
      const left = (box.seenAt ?? 0) + PRESENT_MS - now();
      if (left > 0) {
        watch(sessionId, box, left);
        return;
      }
      const waiting = lettersOf(box);
      box.seenAt = undefined;
      box.sent = undefined;
      box.queue = [];
      for (const letter of waiting) giveUp(sessionId, letter);
      if (!box.paused && box.expected.length === 0 && box.undoing.length === 0) boxes.delete(sessionId);
      deps.present(sessionId, false);
    });
  };

  const present = (sessionId: string): boolean => {
    const seenAt = boxes.get(sessionId)?.seenAt;
    return seenAt !== undefined && now() - seenAt < PRESENT_MS;
  };

  const undoLetter = (sessionId: string, answerId: string, text: string): Letter => ({
    kind: 'undo',
    answerId,
    text,
    tries: 1,
    mayGo: () => find(sessionId, answerId) !== undefined,
    arrived: () => {
      const box = boxOf(sessionId);
      const item = find(sessionId, answerId);
      box.paused = true;
      box.undoing = [...box.undoing.filter((id) => id !== answerId), answerId];
      mark(sessionId, answerId, 'undoing');
      if (item !== undefined) deps.record(sessionId, item);
    },
  });

  return {
    request: (sessionId, answerId, text) => {
      const item = find(sessionId, answerId);
      if (item === undefined) return 'unknown';
      if (item.undoing === true || item.undone === true) return 'already';
      const box = boxOf(sessionId);
      const letter = undoLetter(sessionId, answerId, text);
      if (!present(sessionId)) {
        box.expected = box.expected.filter((other) => other.answerId !== answerId);
        expect(box, letter);
        return 'waiting';
      }
      box.queue = [...box.queue.filter(({ kind }) => kind === 'undo'), letter];
      box.paused = true;
      mark(sessionId, answerId, 'undoing');
      return 'waiting';
    },
    sendAnswer: (sessionId, answer) => {
      const box = boxOf(sessionId);
      box.queue = [...box.queue, { ...answer, kind: 'answer', tries: 1 }];
    },
    take: (sessionId) => {
      const box = boxOf(sessionId);
      if (box.seenAt === undefined) watch(sessionId, box, PRESENT_MS);
      box.seenAt = now();
      deps.present(sessionId, true);
      if (box.sent !== undefined) {
        if (now() - box.sent.at < LOST_MS) return null;
        const { letter } = box.sent;
        box.sent = undefined;
        giveUp(sessionId, letter);
      }
      for (;;) {
        const [letter, ...queue] = box.queue;
        if (letter === undefined) return null;
        box.queue = queue;
        if (!mayGo(letter)) continue;
        box.sent = { letter, at: now() };
        expect(box, letter);
        return { kind: letter.kind, answerId: letter.answerId, text: letter.text };
      }
    },
    failed: (sessionId, answerId) => {
      const box = boxes.get(sessionId);
      const letter = box?.sent?.letter;
      if (box === undefined || letter?.answerId !== answerId) return;
      box.sent = undefined;
      box.expected = box.expected.filter((other) => other !== letter);
      if (letter.tries < TRIES) box.queue = [{ ...letter, tries: letter.tries + 1 }, ...box.queue];
      else giveUp(sessionId, letter);
    },
    arrived: (sessionId, prompt) => {
      const box = boxes.get(sessionId);
      const letter = box?.expected.find(({ text }) => text.trim() === prompt.trim());
      if (box === undefined || letter === undefined) return false;
      box.expected = box.expected.filter((other) => other !== letter);
      if (box.sent?.letter === letter) box.sent = undefined;
      letter.arrived();
      return true;
    },
    modPresent: present,
    paused: (sessionId) => boxes.get(sessionId)?.paused === true,
    ownerAnswered: (sessionId) => {
      const box = boxes.get(sessionId);
      if (box === undefined || box.sent?.letter.kind === 'undo' || box.queue.some(({ kind }) => kind === 'undo')) return;
      box.paused = false;
    },
    workDone: (sessionId) => {
      const box = boxes.get(sessionId);
      if (box === undefined) return;
      const done = box.undoing;
      box.undoing = [];
      for (const answerId of done) mark(sessionId, answerId, 'undone');
    },
    busy: (sessionId) => {
      const box = boxes.get(sessionId);
      return box !== undefined && (box.sent !== undefined || box.queue.length > 0);
    },
    ended: (sessionId) => {
      const box = boxes.get(sessionId);
      if (box === undefined) return;
      box.cancelWatch();
      for (const letter of lettersOf(box)) giveUp(sessionId, letter);
      for (const answerId of box.undoing) mark(sessionId, answerId, 'kept');
      boxes.delete(sessionId);
      deps.present(sessionId, false);
    },
    stop: () => {
      for (const box of boxes.values()) box.cancelWatch();
      boxes.clear();
    },
  };
}
