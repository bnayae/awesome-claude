import { randomUUID } from 'node:crypto';
import { AUTO_WAIT_DEFAULT_S, ruleWaitSeconds, type AnswerDecision, type AutoKind, type AutoQuestion, type AutoStopReason, type AutoWait, type ScopedRule } from '@herd/model';
import { AUTO_DECIDE_TIMEOUT_MS, type DecideAuto } from './auto-decide.js';

/**
 * How a gate ends: a rule answers, or the question stays with the owner. `done`: the agent found no question in the chat.
 * `question`: what Claude asks, in the agent's words, once the agent has said it.
 * `stop`: why no rule answers. `rule`: the rule that a risky word stopped, only next to such a `stop`.
 */
export type GateEnd =
  | { readonly kind: 'answer'; readonly decision: AnswerDecision; readonly rule: ScopedRule }
  | { readonly kind: 'owner'; readonly done?: true; readonly question?: string; readonly stop?: AutoStopReason; readonly rule?: ScopedRule };

export interface GateInput {
  readonly sessionId: string;
  readonly kind: AutoKind;
  readonly question: AutoQuestion;
  readonly rules: readonly ScopedRule[];
  readonly openedAt: number;
  /** Aborted when nobody waits for the answer any more: ends this gate, and no newer one. */
  readonly gone?: AbortSignal;
  /** The question text, as soon as a rule fits and the window is still open. Never the rule or the answer. */
  readonly asked?: (question: string) => void;
  /** Completes the question for the agent, while the window already runs. An Error leaves it to the owner. Without it: `question` as it is. */
  readonly prepare?: (signal: AbortSignal) => Promise<AutoQuestion | Error>;
  /** Asked once when the window ends or before a `stop` is told, while the gate is still open. `signal`: the gate is over. False: the person has answered, and no event told it. */
  readonly stillOpen?: (signal: AbortSignal) => Promise<boolean>;
  /** Asked last, right before the answer or a `stop` by a word: false when the rule may not answer any more. */
  readonly applies?: (rule: ScopedRule) => boolean;
}

export interface Gates {
  /** Holds one question open until its window ends. A gate that is still open for the session ends first, as `owner`. Never rejects. */
  open(input: GateInput): Promise<GateEnd>;
  /** The kind of the question that waits in this session. */
  openKind(sessionId: string): AutoKind | undefined;
  /** "I'll answer". False when that wait is over. */
  hold(sessionId: string, waitId: string): boolean;
  /** The session went on: the owner answered, or Claude moved past the question. */
  ownerActed(sessionId: string): void;
  /** Leaves every open question to the owner: what the gates rely on has changed. */
  endAll(): void;
  /** Ends every gate. No gate opens after it. */
  stop(): void;
}

/** A `belowCap`, `paused`, `changed`, `asked`, `prepare`, `stillOpen` or `applies` that throws leaves the question to the owner. */
export interface GateDeps {
  /** Its answers must have passed `checkDecision`, as those of `claudeDecideAuto` have. The gate does not check them again. */
  readonly decide: DecideAuto;
  readonly now: () => number;
  /** Runs `run` once after `ms`. Gives a function that cancels it. */
  readonly schedule: (ms: number, run: () => void) => () => void;
  /** False when the session had all the automatic answers it may have since the owner's last prompt. */
  readonly belowCap: (sessionId: string) => boolean;
  readonly paused: (sessionId: string) => boolean;
  /** The wait to show, again when its end moves, and null once when it is over. It never tells the rule or the answer. */
  readonly changed: (sessionId: string, wait: AutoWait | null) => void;
}

interface OpenGate {
  readonly waitId: string;
  readonly kind: AutoKind;
  readonly end: (result: GateEnd) => void;
}

type OwnerEnd = Extract<GateEnd, { readonly kind: 'owner' }>;
type AnswerEnd = Extract<GateEnd, { readonly kind: 'answer' }>;

const OWNER: OwnerEnd = { kind: 'owner' };
/** A window timer that runs this much late means that the computer slept. */
const SLEPT_MS = 5_000;
/** How long a gate waits after a sleep: an act of the owner may still be on its way. */
const GRACE_MS = 3_000;

/** The time that all the rules share, else the default: which rule fits is not known yet. */
function firstWaitSeconds(rules: readonly ScopedRule[]): number {
  const [first, ...others] = new Set(rules.map(ruleWaitSeconds));
  return first === undefined || others.length > 0 ? AUTO_WAIT_DEFAULT_S : first;
}

export function createGates({ decide, now, schedule, belowCap, paused, changed }: GateDeps): Gates {
  const gates = new Map<string, OpenGate>();
  let stopped = false;

  /** The agent's decision. A throw becomes an Error: a gate that never ends would hold its hook. */
  const ask = async ({ question, rules, prepare }: GateInput, signal: AbortSignal): Promise<Awaited<ReturnType<DecideAuto>>> => {
    try {
      const whole = prepare === undefined ? question : await prepare(signal);
      if (whole instanceof Error || signal.aborted) return whole instanceof Error ? whole : new Error('the wait is over');
      return await decide(whole, rules, signal);
    } catch {
      return new Error('the auto agent failed');
    }
  };
  const mayAnswer = (sessionId: string, applies = (): boolean => true): boolean => {
    try {
      return belowCap(sessionId) && !paused(sessionId) && applies();
    } catch {
      return false;
    }
  };
  const endAsOwner = (sessionId: string): void => {
    gates.get(sessionId)?.end(OWNER);
  };
  const endAll = (): void => {
    for (const sessionId of [...gates.keys()]) endAsOwner(sessionId);
  };

  const run = (input: GateInput): Promise<GateEnd> =>
    new Promise((resolve) => {
      const { sessionId, kind, rules, openedAt, gone, asked } = input;
      const calledAt = now();
      const call = new AbortController();
      let wait: AutoWait = { id: randomUUID(), openedAt, endsAt: openedAt + firstWaitSeconds(rules) * 1000 };
      let ended = false;
      let shown = false;
      let cancelTimer = (): void => undefined;
      /** What an end as `owner` tells: more once the agent has decided. */
      let left: OwnerEnd = OWNER;

      const end = (result: GateEnd): void => {
        if (ended) return;
        ended = true;
        if (gates.get(sessionId) === gate) gates.delete(sessionId);
        cancelTimer();
        gone?.removeEventListener('abort', onGone);
        call.abort();
        resolve(result.kind === 'owner' ? left : result);
        if (!shown) return;
        try {
          changed(sessionId, null);
        } catch {
          // The gate is over: only the view missed it.
        }
      };
      const onGone = (): void => {
        end(OWNER);
      };
      /** Runs a callback. False when the gate is over after it: it threw, or it ended the gate. */
      const tell = (callback: () => void): boolean => {
        try {
          callback();
        } catch {
          end(OWNER);
        }
        return !ended;
      };
      const show = (next: AutoWait): boolean => {
        wait = next;
        shown = true;
        return tell(() => {
          changed(sessionId, next);
        });
      };
      const gate: OpenGate = { waitId: wait.id, kind, end };

      /** Tells `last` if the question is still open. A throw ends the gate, also one before there is a promise. */
      const lastLook = (last: (open: boolean) => void): void => {
        const { stillOpen } = input;
        if (stillOpen === undefined) last(true);
        else void (async () => stillOpen(call.signal))().then(last, onGone);
      };
      const answerNow = (answer: AnswerEnd): void => {
        const last = (open: boolean): void => {
          end(open && mayAnswer(sessionId, () => input.applies?.(answer.rule) ?? true) ? answer : OWNER);
        };
        lastLook(last);
      };
      /** Answers when the window is over. `budget`: how long its timers may still run, whatever the clock says. */
      const answerAtEnd = (answer: AnswerEnd, windowMs: number, budget = windowMs + GRACE_MS): void => {
        const ms = Math.min(wait.endsAt - now(), windowMs, budget);
        if (ms <= 0) {
          answerNow(answer);
          return;
        }
        const due = now() + ms;
        cancelTimer = schedule(ms, () => {
          if (ended) return;
          if (now() - due > SLEPT_MS) {
            cancelTimer = schedule(Math.min(GRACE_MS, budget - ms), () => {
              answerNow(answer);
            });
            return;
          }
          answerAtEnd(answer, windowMs, budget - ms);
        });
      };
      /** Ends as `owner` with the reason, unless the person has answered. A word is the reason only when the rule could answer without it. */
      const endWith = (stop: AutoStopReason): void => {
        const rule = stop.by === 'word' ? rules.find(({ id }) => id === stop.ruleId) : undefined;
        const last = (open: boolean): void => {
          if (ended) return;
          if (open && stop.by === 'agent') left = { ...left, stop };
          if (open && rule !== undefined && mayAnswer(sessionId, () => input.applies?.(rule) ?? true)) left = { ...left, stop, rule };
          end(OWNER);
        };
        lastLook(last);
      };
      const decided = (decision: Awaited<ReturnType<DecideAuto>>): void => {
        if (ended) return;
        cancelTimer();
        // After a sleep of the computer, a late decision can come before the timer that should have stopped it.
        const late = now() - calledAt > AUTO_DECIDE_TIMEOUT_MS;
        if (late || decision instanceof Error) {
          end(OWNER);
          return;
        }
        left = decision.kind === 'done' ? { kind: 'owner', done: true } : { kind: 'owner', question: decision.question };
        if (decision.kind === 'owner' && decision.stop !== undefined) {
          endWith(decision.stop);
          return;
        }
        const rule = decision.kind === 'answer' ? rules.find(({ id }) => id === decision.ruleId) : undefined;
        if (decision.kind !== 'answer' || rule === undefined) {
          end(OWNER);
          return;
        }
        const windowMs = ruleWaitSeconds(rule) * 1000;
        const endsAt = openedAt + windowMs;
        // A wait that is already over ends now: nothing to show.
        if (endsAt > now()) {
          if (endsAt !== wait.endsAt && !show({ ...wait, endsAt })) return;
          if (asked !== undefined && !tell(() => { asked(decision.question); })) return;
        }
        wait = { ...wait, endsAt };
        answerAtEnd({ kind: 'answer', decision, rule }, windowMs);
      };

      // The new gate takes the session before the old one ends: `changed` may open one more, which then ends this one.
      const before = gates.get(sessionId);
      gates.set(sessionId, gate);
      before?.end(OWNER);
      if (gates.get(sessionId) !== gate || !show(wait)) return;
      gone?.addEventListener('abort', onGone, { once: true });
      cancelTimer = schedule(AUTO_DECIDE_TIMEOUT_MS, () => {
        end(OWNER);
      });
      void ask(input, call.signal).then(decided);
    });

  return {
    open: (input) => {
      const { sessionId, rules, gone } = input;
      if (!stopped && gone?.aborted !== true && rules.length > 0 && mayAnswer(sessionId)) return run(input);
      endAsOwner(sessionId);
      return Promise.resolve(OWNER);
    },
    openKind: (sessionId) => gates.get(sessionId)?.kind,
    hold: (sessionId, waitId) => {
      if (gates.get(sessionId)?.waitId !== waitId) return false;
      endAsOwner(sessionId);
      return true;
    },
    ownerActed: endAsOwner,
    endAll,
    stop: () => {
      stopped = true;
      endAll();
    },
  };
}
