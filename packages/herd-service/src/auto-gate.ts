import { randomUUID } from 'node:crypto';
import { AUTO_WAIT_DEFAULT_S, AUTO_WAIT_MAX_S, ruleWaitSeconds, type AnswerDecision, type AutoKind, type AutoQuestion, type AutoWait, type ScopedRule } from '@herd/model';
import { AUTO_DECIDE_TIMEOUT_MS, type DecideAuto } from './auto-decide.js';

/** How a gate ends: a rule answers, or the question stays with the owner. */
export type GateEnd = { readonly kind: 'answer'; readonly decision: AnswerDecision; readonly rule: ScopedRule } | { readonly kind: 'owner' };

export interface Gates {
  /** Holds one question open until its window ends. A gate that is still open for the session ends first, as `owner`. Never rejects. */
  open(input: { readonly sessionId: string; readonly kind: AutoKind; readonly question: AutoQuestion; readonly rules: readonly ScopedRule[]; readonly openedAt: number }): Promise<GateEnd>;
  /** "I'll answer". False when that wait is over. */
  hold(sessionId: string, waitId: string): boolean;
  /** The session went on: the owner answered, or Claude moved past the question. */
  ownerActed(sessionId: string): void;
  /** Ends every gate. No gate opens after it. */
  stop(): void;
}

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
  readonly end: (result: GateEnd) => void;
}

const OWNER: GateEnd = { kind: 'owner' };

/** The time that all the rules share, else the default: which rule fits is not known yet. */
function firstWaitSeconds(rules: readonly ScopedRule[]): number {
  const [first, ...others] = new Set(rules.map(ruleWaitSeconds));
  return first === undefined || others.length > 0 ? AUTO_WAIT_DEFAULT_S : first;
}

export function createGates({ decide, now, schedule, belowCap, paused, changed }: GateDeps): Gates {
  const gates = new Map<string, OpenGate>();
  let stopped = false;

  /** The agent's decision. A throw becomes an Error: a gate that never ends would hold its hook. */
  const ask: DecideAuto = async (question, rules, signal) => {
    try {
      return await decide(question, rules, signal);
    } catch {
      return new Error('the auto agent failed');
    }
  };
  const mayAnswer = (sessionId: string): boolean => belowCap(sessionId) && !paused(sessionId);
  const endAsOwner = (sessionId: string): void => {
    gates.get(sessionId)?.end(OWNER);
  };

  const run = (sessionId: string, question: AutoQuestion, rules: readonly ScopedRule[], openedAt: number): Promise<GateEnd> =>
    new Promise((resolve) => {
      const calledAt = now();
      const call = new AbortController();
      let wait: AutoWait = { id: randomUUID(), openedAt, endsAt: openedAt + firstWaitSeconds(rules) * 1000 };

      const isOpen = (): boolean => gates.get(sessionId) === gate;
      const end = (result: GateEnd): void => {
        if (!isOpen()) return;
        gates.delete(sessionId);
        cancelTimer();
        call.abort();
        resolve(result);
        changed(sessionId, null);
      };
      const gate: OpenGate = { waitId: wait.id, end };

      const answerAtEnd = (answer: GateEnd): void => {
        if (!isOpen()) return;
        const left = wait.endsAt - now();
        if (left <= 0) {
          end(mayAnswer(sessionId) ? answer : OWNER);
          return;
        }
        // A clock that steps back makes `left` long, and a real timer with a very long time fires at once.
        cancelTimer = schedule(Math.min(left, AUTO_WAIT_MAX_S * 1000), () => {
          answerAtEnd(answer);
        });
      };
      const decided = (decision: Awaited<ReturnType<DecideAuto>>): void => {
        if (!isOpen()) return;
        cancelTimer();
        // After a sleep of the computer, a late decision can come before the timer that should have stopped it.
        const late = now() - calledAt > AUTO_DECIDE_TIMEOUT_MS;
        if (late || decision instanceof Error || decision.kind !== 'answer') {
          end(OWNER);
          return;
        }
        const rule = rules.find(({ id }) => id === decision.ruleId);
        if (rule === undefined) {
          end(OWNER);
          return;
        }
        const endsAt = openedAt + ruleWaitSeconds(rule) * 1000;
        const moved = endsAt !== wait.endsAt;
        wait = { ...wait, endsAt };
        // A wait that is already over ends now: nothing to show.
        if (moved && endsAt > now()) changed(sessionId, wait);
        answerAtEnd({ kind: 'answer', decision, rule });
      };

      gates.set(sessionId, gate);
      let cancelTimer = schedule(AUTO_DECIDE_TIMEOUT_MS, () => {
        end(OWNER);
      });
      changed(sessionId, wait);
      void ask(question, rules, call.signal).then(decided);
    });

  return {
    open: ({ sessionId, question, rules, openedAt }) => {
      endAsOwner(sessionId);
      if (stopped || rules.length === 0 || !mayAnswer(sessionId)) return Promise.resolve(OWNER);
      return run(sessionId, question, rules, openedAt);
    },
    hold: (sessionId, waitId) => {
      if (gates.get(sessionId)?.waitId !== waitId) return false;
      endAsOwner(sessionId);
      return true;
    },
    ownerActed: endAsOwner,
    stop: () => {
      stopped = true;
      for (const sessionId of [...gates.keys()]) endAsOwner(sessionId);
    },
  };
}
