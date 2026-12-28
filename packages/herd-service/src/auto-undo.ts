import type { AnswerMark, AutoContinue } from '@herd/model';
import type { GateDeps } from './auto-gate.js';
import type { UndoPauses } from './undo-pause.js';
import { wellFormed } from './well-formed.js';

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
  /** Claude got it at this time. Only now is the question answered. */
  readonly arrived: (at: number) => void;
}

/**
 * What a prompt of the session is. `no`: not one of Herd. `now`: Herd's, and Claude has it. `held`: Herd's, but a hook of
 * another plugin may still refuse it.
 */
export type Arrival = 'no' | 'now' | 'held';

/**
 * The prompts that wait for the mod of each session. Claude Code reports a prompt of the mod as it does one of the owner,
 * so the service knows its own ones by their exact text, once each.
 */
export interface Undos {
  /** The text must have passed `isUndoText`. With no mod the owner copies it: then it counts only once it arrives. */
  request(sessionId: string, answerId: string, text: string): 'waiting' | 'unknown' | 'already';
  sendAnswer(sessionId: string, answer: ChatAnswer): void;
  /**
   * The next prompt to submit, each once and one at a time. Also marks the mod as present. `pending`: the answer whose
   * submit still runs in the mod. An older mod never names one.
   */
  take(sessionId: string, pending?: string): Outgoing | null;
  /** The mod could not submit the prompt that it took. It goes out once more. Call it before `take`. */
  failed(sessionId: string, answerId: string): void;
  /**
   * Call it once for each prompt of the main session. A `held` one gets its `apply` once Claude surely has it, and never
   * when it was refused.
   */
  arrived(sessionId: string, prompt: string, apply: (at: number) => void): Arrival;
  /** The main session did something that only a running turn does, so Claude has the held prompt. */
  turnRuns(sessionId: string, at: number): void;
  /** Took within the last 10 s. */
  modPresent(sessionId: string): boolean;
  /** Claude ended its turn or asks again, so the work of the undos that arrived is done. */
  workDone(sessionId: string): void;
  /** The turn failed. The owner can ask for these undos again. */
  workFailed(sessionId: string): void;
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
  readonly pauses: Pick<UndoPauses, 'start' | 'arrived' | 'dropped'>;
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
  /** The hook reported it. */
  readonly reported: () => void;
  readonly arrived: (at: number) => void;
}

interface Box {
  queue: readonly Letter[];
  /** With the mod, and maybe not with Claude yet. `apply`: the held prompt. */
  sent: { readonly letter: Letter; readonly at: number; readonly apply?: (at: number) => void } | undefined;
  /** All prompts that may still arrive, also those that are taken for lost. */
  expected: readonly Letter[];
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
    const box = boxes.get(sessionId) ?? { queue: [], sent: undefined, expected: [], undoing: [], seenAt: undefined, cancelWatch: nothing };
    boxes.set(sessionId, box);
    return box;
  };

  const expect = (box: Box, letter: Letter): void => {
    box.expected = [...box.expected, letter].slice(-EXPECTED_MAX);
  };
  /** It did not reach Claude. An undo can be asked for again; a chat question stays with the owner. */
  const giveUp = (sessionId: string, { kind, answerId }: Letter): void => {
    if (kind !== 'undo') return;
    mark(sessionId, answerId, 'kept');
    deps.pauses.dropped(sessionId, answerId);
  };
  /** Claude has the held prompt. */
  const settle = (box: Box, at: number): void => {
    const { sent } = box;
    if (sent?.apply === undefined) return;
    box.sent = undefined;
    sent.letter.arrived(at);
    sent.apply(at);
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
      settle(box, now());
      const waiting = lettersOf(box);
      box.seenAt = undefined;
      box.sent = undefined;
      box.queue = [];
      for (const letter of waiting) giveUp(sessionId, letter);
      if (box.expected.length === 0 && box.undoing.length === 0) boxes.delete(sessionId);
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
    text: wellFormed(text),
    tries: 1,
    mayGo: () => find(sessionId, answerId) !== undefined,
    reported: () => { deps.pauses.arrived(sessionId, answerId); },
    arrived: () => {
      const box = boxOf(sessionId);
      const item = find(sessionId, answerId);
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
      // An answer that the mod still has must not keep the undo waiting. It may arrive all the same.
      if (box.sent?.letter.kind === 'answer' && box.sent.apply === undefined) box.sent = undefined;
      deps.pauses.start(sessionId, answerId);
      mark(sessionId, answerId, 'undoing');
      return 'waiting';
    },
    sendAnswer: (sessionId, answer) => {
      const box = boxOf(sessionId);
      box.queue = [...box.queue, { ...answer, text: wellFormed(answer.text), kind: 'answer', tries: 1, reported: nothing }];
    },
    take: (sessionId, pending) => {
      const box = boxOf(sessionId);
      if (box.seenAt === undefined) watch(sessionId, box, PRESENT_MS);
      box.seenAt = now();
      deps.present(sessionId, true);
      if (box.sent !== undefined && box.sent.letter.answerId === pending) {
        box.sent = { ...box.sent, at: now() };
        return null;
      }
      settle(box, now());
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
      if (letter.tries >= TRIES) {
        giveUp(sessionId, letter);
        return;
      }
      box.queue = [{ ...letter, tries: letter.tries + 1 }, ...box.queue];
      if (letter.kind === 'undo') deps.pauses.start(sessionId, answerId);
    },
    arrived: (sessionId, prompt, apply) => {
      const box = boxes.get(sessionId);
      const reported = wellFormed(prompt).trim();
      const isIt = ({ text }: Letter): boolean => text.trim() === reported;
      const letter = box?.expected.find(isIt);
      if (box === undefined || letter === undefined) return 'no';
      // The same undo may also be copied, or wait for the mod.
      const isOther = ({ answerId }: Letter): boolean => answerId !== letter.answerId;
      box.expected = box.expected.filter(isOther);
      box.queue = box.queue.filter(isOther);
      letter.reported();
      if (box.sent !== undefined && !isOther(box.sent.letter)) {
        if (isIt(box.sent.letter)) {
          box.sent = { ...box.sent, apply };
          return 'held';
        }
        box.sent = undefined;
      }
      letter.arrived(now());
      return 'now';
    },
    turnRuns: (sessionId, at) => {
      const box = boxes.get(sessionId);
      if (box !== undefined) settle(box, at);
    },
    modPresent: present,
    workDone: (sessionId) => {
      const box = boxes.get(sessionId);
      if (box === undefined) return;
      const done = box.undoing;
      box.undoing = [];
      for (const answerId of done) mark(sessionId, answerId, 'undone');
    },
    workFailed: (sessionId) => {
      const box = boxes.get(sessionId);
      if (box === undefined) return;
      const open = box.undoing;
      box.undoing = [];
      for (const answerId of open) mark(sessionId, answerId, 'kept');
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
