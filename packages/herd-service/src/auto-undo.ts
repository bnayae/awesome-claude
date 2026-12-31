import type { AnswerMark, AutoContinue } from '@herd/model';
import type { GateDeps } from './auto-gate.js';
import type { UndoPauses } from './undo-pause.js';
import { wellFormed } from './well-formed.js';

/**
 * A prompt for Herd's mod to submit. An undo stops the running turn first. An answer of a rule and a reply of the owner
 * (`owner`) never do.
 */
export interface Outgoing {
  readonly kind: 'undo' | 'answer' | 'owner';
  readonly answerId: string;
  readonly text: string;
}

/** An answer to a chat question, of a rule or of the owner, which goes to Claude as a prompt. */
export interface ChatAnswer {
  readonly answerId: string;
  readonly text: string;
  /** Asked each time right before it goes out. False, or a throw: the question stays with the owner. */
  readonly mayGo: () => boolean;
  /** Claude got it at this time. Only now is the question answered. It may come after `lost`. `isSeen`: the hook reported the prompt. */
  readonly arrived: (at: number, isSeen: boolean) => void;
  /** It went out, and nothing says that Claude got it. */
  readonly lost: () => void;
  /** It surely did not reach Claude, and will not go out again. Not told for the answer of a rule when an undo or a reply took its place, or the session ended. */
  readonly dropped: () => void;
}

/**
 * What a prompt of the session is. `no`: not one of Herd. `now`: Herd's, and Claude has it. `held`: Herd's, but a hook of
 * another plugin may still refuse it. `owner`: as `now`, for a reply of the owner, so it is a prompt of the owner.
 */
export type Arrival = 'no' | 'now' | 'held' | 'owner';

/**
 * The prompts that wait for the mod of each session. Claude Code reports a prompt of the mod as it does one of the owner,
 * so the service knows its own ones by their exact text, once each. Another plugin may change that text, so the mod
 * also reports by id how its submit ended.
 */
export interface Undos {
  /** The text must have passed `isUndoText`. With no mod the owner copies it: then it counts only once it arrives. */
  request(sessionId: string, answerId: string, text: string): 'waiting' | 'unknown' | 'already';
  /** The answer of a rule. */
  sendAnswer(sessionId: string, answer: ChatAnswer): void;
  /** The owner's own reply. Only a message of the session page may lead to it. The text must have passed `isUndoText`. No answer of a rule goes out any more. */
  sendOwner(sessionId: string, letter: ChatAnswer): void;
  /**
   * The next prompt to submit, each once and one at a time. Also marks the mod as present. `pending`: the answer whose
   * submit still runs in the mod. An older mod never names one. `takesReplies`: the mod knows the kind `owner`. Without
   * it no such prompt goes out.
   */
  take(sessionId: string, pending?: string, takesReplies?: boolean): Outgoing | null;
  /** The mod could not submit the prompt that it took. It goes out once more. Call it before `take`. */
  failed(sessionId: string, answerId: string): void;
  /** Claude has the prompt that the mod took, whatever text the hook reports. Call it before `take`. */
  done(sessionId: string, answerId: string): void;
  /**
   * Call it once for each prompt of the main session. A `held` one gets its `apply` once Claude has it or a turn runs, and
   * never when it was refused before that. `isTyped`: the owner sent these words in the chat, so they are no reply from
   * the page.
   */
  arrived(sessionId: string, prompt: string, apply: (at: number, kind: Outgoing['kind']) => void, isTyped?: boolean): Arrival;
  /** The owner sent these words in the chat. When they were held as a reply from the page, they are applied now: gives true. */
  wasTyped(sessionId: string, text: string): boolean;
  /**
   * The main session did something that only a running turn does, so the held prompt is applied first. It may be a late event
   * of the turn that the undo stopped: only the mod says that Claude has the prompt.
   */
  turnRuns(sessionId: string, at: number): void;
  /** Took within the last 10 s. */
  modPresent(sessionId: string): boolean;
  /** The sessions whose mod is there. */
  presentSessions(): readonly string[];
  /** Claude ended its turn or asks again, so the work of the undos that arrived is done. */
  workDone(sessionId: string): void;
  /** The turn failed. The owner can ask for these undos again. */
  workFailed(sessionId: string): void;
  /** A prompt waits for the mod, or is with it. */
  busy(sessionId: string): boolean;
  /** The chat answers that the mod has and that are not counted yet. */
  answersOut(sessionId: string): number;
  /** One of them was not seen by the hook yet: the next prompt may be that answer with other words. */
  answerDue(sessionId: string): boolean;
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
  readonly present: (sessionId: string, on: boolean, takesReplies: boolean) => void;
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
  readonly arrived: ChatAnswer['arrived'];
  readonly lost: () => void;
  readonly dropped: () => void;
}

/** A letter that the mod has, until it is known how that ended. */
interface Sent {
  readonly letter: Letter;
  readonly at: number;
  /** An undo took its place: it does not hold the queue up, and does not go out again. */
  readonly isReplaced?: true;
  /** The hook reported it. */
  readonly hasLanded?: true;
  /** A chat answer: a prompt came that holds its text and more. Another plugin may have added the rest. */
  readonly isInPrompt?: true;
  /** The held prompt, until it is applied. */
  readonly apply?: (at: number) => void;
  /** How the turn of an undo ended before the mod reported. */
  readonly over?: 'undone' | 'kept';
}

interface Expected extends Letter {
  readonly since: number;
}

interface Box {
  queue: readonly Letter[];
  sent: readonly Sent[];
  /** Prompts that the mod does not have and that may still arrive: copied ones, and those whose hook is late. */
  expected: readonly Expected[];
  /** The undos that Claude works on. */
  undoing: readonly string[];
  seenAt: number | undefined;
  cancelWatch: () => void;
}

const nothing = (): void => undefined;
const idOf = ({ letter }: Sent): string => letter.answerId;

export function createUndos(deps: UndoDeps): Undos {
  const { now, find, mark } = deps;
  const boxes = new Map<string, Box>();
  const boxOf = (sessionId: string): Box => {
    const box = boxes.get(sessionId) ?? { queue: [], sent: [], expected: [], undoing: [], seenAt: undefined, cancelWatch: nothing };
    boxes.set(sessionId, box);
    return box;
  };

  /** A reply can be one short word. Later the same word may come from a schedule or a channel, and must not count as the owner's. */
  const isStale = ({ kind, since }: Expected): boolean => kind === 'owner' && now() - since >= LOST_MS;
  /** The text of an old reply does not stay in memory, and takes no place from a copied undo. */
  const forgetStale = (box: Box): void => {
    box.expected = box.expected.filter((letter) => !isStale(letter));
  };
  const expect = (box: Box, letter: Letter): void => {
    forgetStale(box);
    box.expected = [...box.expected, { ...letter, since: now() }].slice(-EXPECTED_MAX);
  };
  const drop = (box: Box, sent: Sent): void => {
    box.sent = box.sent.filter((other) => other !== sent);
  };
  /** Its hook may still come. It must be known then, and not count again. */
  const known = (letter: Letter): Letter => ({ ...letter, reported: nothing, arrived: nothing });
  /** Claude has it. */
  const settle = (sessionId: string, box: Box, sent: Sent, at: number): void => {
    const { letter, hasLanded, apply, over } = sent;
    drop(box, sent);
    if (hasLanded !== true) {
      letter.reported();
      expect(box, known(letter));
    }
    letter.arrived(at, hasLanded === true);
    apply?.(at);
    if (over !== undefined) workEnds(sessionId, [letter.answerId], over);
  };
  /** Nobody told how it ended. A chat answer counts, or the limit of answers would not hold. Its hook or its report may still come. */
  const lose = (sessionId: string, box: Box, sent: Sent): void => {
    const { letter } = sent;
    drop(box, sent);
    expect(box, letter);
    letter.lost();
  };
  /** The mod went away, or says nothing about these any more. */
  const settleOrLose = (sessionId: string, box: Box, sent: readonly Sent[]): void => {
    for (const one of sent) {
      if (one.hasLanded === true || one.isInPrompt === true) settle(sessionId, box, one, now());
      else lose(sessionId, box, one);
    }
  };
  /** The turn that worked on the undos is over. One that the mod did not report yet keeps that for later. */
  const workEnds = (sessionId: string, answerIds: readonly string[], as: 'undone' | 'kept'): void => {
    const box = boxOf(sessionId);
    box.undoing = box.undoing.filter((id) => !answerIds.includes(id));
    for (const answerId of answerIds) mark(sessionId, answerId, as);
  };
  const allWorkEnds = (sessionId: string, as: 'undone' | 'kept'): void => {
    const box = boxes.get(sessionId);
    if (box === undefined) return;
    box.sent = box.sent.map((one) => (one.hasLanded === true && one.apply === undefined && one.letter.kind === 'undo' ? { ...one, over: as } : one));
    workEnds(sessionId, box.undoing, as);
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
      forgetStale(box);
      const left = (box.seenAt ?? 0) + PRESENT_MS - now();
      if (left > 0) {
        watch(sessionId, box, left);
        return;
      }
      settleOrLose(sessionId, box, box.sent);
      const waiting = box.queue;
      box.seenAt = undefined;
      box.queue = [];
      for (const letter of waiting) letter.dropped();
      const forgetEmpty = (): void => {
        if (box.expected.length === 0 && box.undoing.length === 0 && box.queue.length === 0) boxes.delete(sessionId);
      };
      forgetEmpty();
      // No look of the mod comes any more that would forget them.
      if (box.expected.some(({ kind }) => kind === 'owner')) {
        box.cancelWatch = deps.schedule(LOST_MS, () => {
          forgetStale(box);
          forgetEmpty();
        });
      }
      deps.present(sessionId, false, false);
    });
  };

  const present = (sessionId: string): boolean => {
    const seenAt = boxes.get(sessionId)?.seenAt;
    return seenAt !== undefined && now() - seenAt < PRESENT_MS;
  };

  const undoLetter = (sessionId: string, answerId: string, text: string): Letter => {
    /** It did not reach Claude: it can be asked for again. */
    const kept = (): void => {
      mark(sessionId, answerId, 'kept');
      deps.pauses.dropped(sessionId, answerId);
    };
    return {
      kind: 'undo',
      answerId,
      text: wellFormed(text),
      tries: 1,
      mayGo: () => find(sessionId, answerId) !== undefined,
      reported: () => { deps.pauses.arrived(sessionId, answerId); },
      lost: kept,
      dropped: kept,
      arrived: () => {
        const box = boxOf(sessionId);
        const item = find(sessionId, answerId);
        box.undoing = [...box.undoing.filter((id) => id !== answerId), answerId];
        mark(sessionId, answerId, 'undoing');
        if (item !== undefined) deps.record(sessionId, item);
      },
    };
  };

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
      const replies = box.queue.filter(({ kind }) => kind === 'owner');
      box.queue = [...box.queue.filter(({ kind }) => kind === 'undo'), letter];
      // An answer or a reply that the mod still has must not keep the undo waiting. It may arrive all the same.
      box.sent = box.sent.map((one) => (one.letter.kind !== 'undo' && one.hasLanded !== true ? { ...one, isReplaced: true } : one));
      deps.pauses.start(sessionId, answerId);
      mark(sessionId, answerId, 'undoing');
      for (const reply of replies) reply.dropped();
      return 'waiting';
    },
    sendAnswer: (sessionId, answer) => {
      const box = boxOf(sessionId);
      box.queue = [...box.queue, { ...answer, text: wellFormed(answer.text), kind: 'answer', tries: 1, reported: nothing }];
    },
    sendOwner: (sessionId, letter) => {
      const box = boxOf(sessionId);
      box.queue = [...box.queue.filter(({ kind }) => kind !== 'answer'), { ...letter, text: wellFormed(letter.text), kind: 'owner', tries: 1, reported: nothing }];
    },
    take: (sessionId, pending, takesReplies = false) => {
      const box = boxOf(sessionId);
      if (box.seenAt === undefined) watch(sessionId, box, PRESENT_MS);
      box.seenAt = now();
      deps.present(sessionId, true, takesReplies);
      box.sent = box.sent.map((one) => (idOf(one) === pending ? { ...one, at: now() } : one));
      settleOrLose(sessionId, box, box.sent.filter((one) => idOf(one) !== pending && (one.hasLanded === true || now() - one.at >= LOST_MS)));
      if (box.sent.some(({ isReplaced }) => isReplaced !== true)) return null;
      for (;;) {
        const [letter, ...queue] = box.queue;
        if (letter === undefined) return null;
        box.queue = queue;
        if ((letter.kind === 'owner' && !takesReplies) || !mayGo(letter)) {
          // The automatic answer of an undo is gone, so there is nothing to give back.
          if (letter.kind !== 'undo') letter.dropped();
          continue;
        }
        box.sent = [...box.sent, { letter, at: now() }];
        return { kind: letter.kind, answerId: letter.answerId, text: letter.text };
      }
    },
    failed: (sessionId, answerId) => {
      const box = boxes.get(sessionId);
      const sent = box?.sent.find((one) => idOf(one) === answerId);
      if (box === undefined || sent === undefined) return;
      const { letter } = sent;
      drop(box, sent);
      // The owner has undone something or replied, so the answer of the rule does not go out again.
      if (letter.kind === 'answer' && (sent.isReplaced === true || box.queue.some(({ kind }) => kind === 'owner'))) return;
      if (sent.isReplaced === true || letter.tries >= TRIES) {
        letter.dropped();
        return;
      }
      box.queue = [{ ...letter, tries: letter.tries + 1 }, ...box.queue];
      if (letter.kind === 'undo') deps.pauses.start(sessionId, answerId);
    },
    done: (sessionId, answerId) => {
      const box = boxes.get(sessionId);
      const sent = box?.sent.find((one) => idOf(one) === answerId);
      if (box === undefined) return;
      if (sent !== undefined) {
        settle(sessionId, box, sent, now());
        return;
      }
      // It was taken for lost.
      const letter = box.expected.find((one) => one.answerId === answerId);
      if (letter === undefined) return;
      box.expected = box.expected.map((one) => (one === letter ? { ...known(letter), since: letter.since } : one));
      box.queue = box.queue.filter((one) => one.answerId !== answerId);
      letter.reported();
      letter.arrived(now(), false);
    },
    arrived: (sessionId, prompt, apply, isTyped = false) => {
      const box = boxes.get(sessionId);
      const reported = wellFormed(prompt).trim();
      const isIt = ({ kind, text }: Letter): boolean => text.trim() === reported && !(isTyped && kind === 'owner');
      const sent = box?.sent.find((one) => one.hasLanded !== true && isIt(one.letter));
      const letter = sent?.letter ?? box?.expected.find((one) => isIt(one) && !isStale(one));
      if (box === undefined) return 'no';
      if (letter === undefined) {
        // Only for a text of a rule: a reply can be one short word, which is in many prompts.
        const holds = ({ letter: { kind, text } }: Sent): boolean => kind === 'answer' && reported.includes(text.trim());
        box.sent = box.sent.map((one) => (holds(one) ? { ...one, isInPrompt: true } : one));
        return 'no';
      }
      // The same undo may also be copied, or wait for the mod.
      const isOther = ({ answerId }: Letter): boolean => answerId !== letter.answerId;
      box.expected = box.expected.filter(isOther);
      box.queue = box.queue.filter(isOther);
      letter.reported();
      if (sent !== undefined && sent.isReplaced !== true) {
        box.sent = box.sent.map((one) => (one === sent ? { ...one, hasLanded: true, apply: (at) => { apply(at, letter.kind); } } : one));
        return 'held';
      }
      box.sent = box.sent.filter((one) => isOther(one.letter));
      letter.arrived(now(), true);
      return letter.kind === 'owner' ? 'owner' : 'now';
    },
    wasTyped: (sessionId, text) => {
      const box = boxes.get(sessionId);
      const typed = wellFormed(text).trim();
      const held = box?.sent.find(({ letter, apply }) => letter.kind === 'owner' && apply !== undefined && letter.text.trim() === typed);
      if (box === undefined || held === undefined) return false;
      // The reply itself is still with the mod.
      box.sent = box.sent.map((one) => (one === held ? { letter: held.letter, at: held.at } : one));
      held.apply?.(now());
      return true;
    },
    turnRuns: (sessionId, at) => {
      const box = boxes.get(sessionId);
      if (box === undefined) return;
      const held = box.sent;
      box.sent = held.map(({ apply: _apply, ...one }) => one);
      for (const { apply } of held) apply?.(at);
    },
    modPresent: present,
    presentSessions: () => [...boxes.keys()].filter(present),
    workDone: (sessionId) => {
      allWorkEnds(sessionId, 'undone');
    },
    workFailed: (sessionId) => {
      allWorkEnds(sessionId, 'kept');
    },
    busy: (sessionId) => {
      const box = boxes.get(sessionId);
      return box !== undefined && (box.sent.length > 0 || box.queue.length > 0);
    },
    answersOut: (sessionId) => boxes.get(sessionId)?.sent.filter(({ letter }) => letter.kind === 'answer').length ?? 0,
    answerDue: (sessionId) => boxes.get(sessionId)?.sent.some(({ letter, hasLanded }) => letter.kind === 'answer' && hasLanded !== true) === true,
    ended: (sessionId) => {
      const box = boxes.get(sessionId);
      if (box === undefined) return;
      box.cancelWatch();
      settleOrLose(sessionId, box, box.sent);
      for (const letter of box.queue) if (letter.kind !== 'answer') letter.dropped();
      workEnds(sessionId, box.undoing, 'kept');
      boxes.delete(sessionId);
      deps.present(sessionId, false, false);
    },
    stop: () => {
      for (const box of boxes.values()) box.cancelWatch();
      boxes.clear();
    },
  };
}
