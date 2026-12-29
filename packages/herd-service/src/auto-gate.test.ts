import type { AutoDecision, AutoQuestion, AutoWait, ScopedRule } from '@herd/model';
import { beforeEach, describe, expect, test } from 'vitest';
import { AUTO_DECIDE_TIMEOUT_MS } from './auto-decide.js';
import { createGates, type GateEnd, type Gates } from './auto-gate.js';

const T0 = 1_000_000;
const S = 1000;

const rule = (id: string, waitSeconds?: number): ScopedRule => ({ id, when: 'Claude asks to go on', action: 'approve', enabled: true, scope: 'project', ...(waitSeconds === undefined ? {} : { waitSeconds }) });
const PLAIN = rule('plain');
const FAST = rule('fast', 5);
const HALF = rule('half', 30);
const SLOW = rule('slow', 600);

const QUESTION: AutoQuestion = { kind: 'chat', lastMessage: 'Shall I go on?' };
type Answer = Extract<AutoDecision, { kind: 'answer' }>;
const answer = (ruleId: string): Answer => ({ kind: 'answer', ruleId, answers: [], why: 'It fits.', question: 'Go on?' });
const OWNER: GateEnd = { kind: 'owner' };

interface Timer {
  readonly at: number;
  readonly run: () => void;
}
interface Call {
  readonly rules: readonly ScopedRule[];
  readonly signal: AbortSignal | undefined;
  readonly settle: (decision: AutoDecision | Error) => void;
  readonly fail: (error: Error) => void;
}

let now: number;
let timers: Set<Timer>;
let calls: Call[];
let changes: [string, AutoWait | null][];
let below: boolean;
let paused: boolean;
let breaks: boolean;
/** Runs inside each `changed` call, after it is noted. */
let onChanged: (sessionId: string, wait: AutoWait | null) => void;
let questions: string[];
let gates: Gates;

/** Lets every settled promise reach its `then`. */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Moves the clock to `T0 + ms` and runs each timer at its own time. */
async function at(ms: number): Promise<void> {
  const target = T0 + ms;
  for (;;) {
    const due = [...timers].filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0];
    if (due === undefined) break;
    timers.delete(due);
    now = Math.max(now, due.at);
    due.run();
    await flush();
  }
  now = target;
}

/** Opens a gate and notes when and how it settles. */
function open(rules: readonly ScopedRule[], sessionId = 's1', openedAt = now): { readonly ends: { readonly at: number; readonly end: GateEnd }[] } {
  const ends: { at: number; end: GateEnd }[] = [];
  void gates.open({ sessionId, kind: 'chat', question: QUESTION, rules, openedAt, asked: (question) => questions.push(question) }).then((end) => ends.push({ at: now - T0, end }));
  return { ends };
}

async function decide(index: number, decision: AutoDecision | Error): Promise<void> {
  const call = calls[index];
  if (call === undefined) throw new Error('no agent call');
  call.settle(decision);
  await flush();
}

/** The ends of the waits shown so far, in seconds from T0. Null: the wait ended. */
const shown = (): (number | null)[] => changes.map(([, wait]) => (wait === null ? null : (wait.endsAt - T0) / S));

function waitId(): string {
  const wait = changes.at(-1)?.[1];
  if (wait === undefined || wait === null) throw new Error('no wait is shown');
  return wait.id;
}

beforeEach(() => {
  now = T0;
  timers = new Set();
  calls = [];
  changes = [];
  below = true;
  paused = false;
  breaks = false;
  onChanged = () => undefined;
  questions = [];
  gates = createGates({
    decide: (_question, rules, signal) => {
      if (breaks) throw new Error('broken');
      return new Promise((resolve, reject) => {
        calls.push({ rules, signal, settle: resolve, fail: reject });
      });
    },
    now: () => now,
    schedule: (ms, run) => {
      const timer: Timer = { at: now + ms, run };
      timers.add(timer);
      return () => timers.delete(timer);
    },
    belowCap: () => below,
    paused: () => paused,
    changed: (sessionId, wait) => {
      changes.push([sessionId, wait]);
      onChanged(sessionId, wait);
    },
  });
});

describe('the window', () => {
  test('a rule with no time answers at 90 s, not before, and the wait does not move', async () => {
    const gate = open([PLAIN]);
    await at(3 * S);
    await decide(0, answer('plain'));
    await at(90 * S - 1);
    expect(gate.ends).toEqual([]);
    expect(shown()).toEqual([90]);
    await at(90 * S);
    expect(gate.ends).toEqual([{ at: 90 * S, end: { kind: 'answer', decision: answer('plain'), rule: PLAIN } }]);
    expect(shown()).toEqual([90, null]);
  });

  test('the wait moves once to the time of the rule that fits, with the same id', async () => {
    const gate = open([PLAIN, HALF]);
    await at(3 * S);
    await decide(0, answer('half'));
    expect(shown()).toEqual([90, 30]);
    expect(changes[1]?.[1]?.id).toBe(changes[0]?.[1]?.id);
    await at(30 * S - 1);
    expect(gate.ends).toEqual([]);
    await at(30 * S);
    expect(gate.ends).toEqual([{ at: 30 * S, end: { kind: 'answer', decision: answer('half'), rule: HALF } }]);
    expect(shown()).toEqual([90, 30, null]);
  });

  test('the wait also moves to a later end', async () => {
    const gate = open([PLAIN, SLOW]);
    await decide(0, answer('slow'));
    await at(600 * S - 1);
    expect(gate.ends).toEqual([]);
    await at(600 * S);
    expect(gate.ends).toHaveLength(1);
    expect(shown()).toEqual([90, 600, null]);
  });

  test('rules that share a time show it from the start', async () => {
    const gate = open([HALF, rule('other', 30)]);
    expect(shown()).toEqual([30]);
    await decide(0, answer('other'));
    await at(30 * S);
    expect(gate.ends).toHaveLength(1);
    expect(shown()).toEqual([30, null]);
  });

  test.each([
    ['its own 5 s', [FAST], 'fast', 8, [5, null]],
    ['its own 30 s', [HALF], 'half', 45, [30, null]],
    ['30 s, while 90 s was shown', [PLAIN, HALF], 'half', 45, [90, null]],
  ] as const)('a decision after %s answers at once', async (_name, rules, ruleId, decidedAt, waits) => {
    const gate = open(rules);
    await at(decidedAt * S - 1);
    expect(gate.ends).toEqual([]);
    now = T0 + decidedAt * S;
    await decide(0, answer(ruleId));
    expect(gate.ends).toMatchObject([{ at: decidedAt * S, end: { kind: 'answer' } }]);
    expect(shown()).toEqual(waits);
  });

  test('the window counts from when the question opened, not from the call', async () => {
    const gate = open([PLAIN], 's1', T0 - 20 * S);
    await decide(0, answer('plain'));
    await at(70 * S);
    expect(gate.ends).toMatchObject([{ at: 70 * S, end: { kind: 'answer' } }]);
  });

  test('the shown wait holds an id and two times, and nothing of the rule or the answer', async () => {
    open([PLAIN, HALF]);
    await decide(0, answer('half'));
    for (const [, wait] of changes) {
      expect(Object.keys(wait ?? {}).sort()).toEqual(['endsAt', 'id', 'openedAt']);
      expect(wait?.id).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  test('a timer that fires early, or a clock that steps back, waits for the rest', async () => {
    const gate = open([HALF]);
    await decide(0, answer('half'));
    const early = [...timers][0];
    if (early === undefined) throw new Error('no timer');
    timers.clear();
    now = T0 + 29 * S;
    early.run();
    await flush();
    expect(gate.ends).toEqual([]);
    await at(30 * S);
    expect(gate.ends).toMatchObject([{ at: 30 * S, end: { kind: 'answer' } }]);
  });

  /** Runs the one timer after its own time, while the clock stands `clock(ms)` further. Gives how long the timer ran. */
  async function runTimer(clock: (ms: number) => number): Promise<number> {
    const [timer] = timers;
    if (timer === undefined) throw new Error('no timer');
    const ms = timer.at - now;
    timers.delete(timer);
    now += clock(ms);
    timer.run();
    await flush();
    return ms;
  }

  test.each([
    ['once, by weeks, before the decision', -40 * 24 * 3600 * S, (ms: number) => ms],
    ['by a minute in each timer', 0, () => -60 * S],
  ])('a clock that steps back %s: the timers run at most the window and 3 s in all', async (_name, step, clock) => {
    const gate = open([HALF]);
    now += step;
    await decide(0, answer('half'));
    let ran = 0;
    for (let i = 0; i < 20 && timers.size > 0; i += 1) ran += await runTimer(clock);
    expect(ran).toBe(33 * S);
    expect(gate.ends).toMatchObject([{ end: { kind: 'answer' } }]);
  });

  test('a timer that runs up to 5 s late answers at once', async () => {
    const gate = open([HALF]);
    await decide(0, answer('half'));
    await runTimer((ms) => ms + 5 * S);
    expect(gate.ends).toMatchObject([{ at: 35 * S, end: { kind: 'answer' } }]);
  });

  test('a timer that runs more than 5 s late (the computer slept) waits 3 s more, once', async () => {
    const gate = open([HALF]);
    await decide(0, answer('half'));
    await runTimer((ms) => ms + 3600 * S);
    expect(gate.ends).toEqual([]);
    expect(await runTimer((ms) => ms + 3600 * S)).toBe(3 * S);
    expect(gate.ends).toMatchObject([{ end: { kind: 'answer' } }]);
    expect(timers.size).toBe(0);
  });

  test('an act of the owner in the 3 s after a sleep wins', async () => {
    const gate = open([HALF]);
    await decide(0, answer('half'));
    await runTimer((ms) => ms + 3600 * S);
    gates.ownerActed('s1');
    await flush();
    expect(gate.ends).toMatchObject([{ end: { kind: 'owner' } }]);
    expect(timers.size).toBe(0);
  });

  test('the question text of a chat is known when a rule fits, before the window ends, and nothing else is', async () => {
    open([PLAIN]);
    expect(questions).toEqual([]);
    await decide(0, answer('plain'));
    expect(questions).toEqual(['Go on?']);
  });
});

describe('the question stays with the owner', () => {
  test.each<[string, AutoDecision | Error, GateEnd]>([
    ['owner', { kind: 'owner', question: 'Go on?' }, { kind: 'owner', question: 'Go on?' }],
    ['done', { kind: 'done' }, { kind: 'owner', done: true }],
    ['an Error', new Error('no decision'), OWNER],
    ['a rule that is not in scope', answer('gone'), { kind: 'owner', question: 'Go on?' }],
  ])('the agent gives %s: at once', async (_name, decision, end) => {
    const gate = open([PLAIN]);
    await at(3 * S);
    await decide(0, decision);
    expect(gate.ends).toEqual([{ at: 3 * S, end }]);
    expect(questions).toEqual([]);
    expect(shown()).toEqual([90, null]);
    expect(timers.size).toBe(0);
  });

  test('the agent call throws', async () => {
    const gate = open([PLAIN]);
    calls[0]?.fail(new Error('broken'));
    await flush();
    expect(gate.ends).toEqual([{ at: 0, end: OWNER }]);
    expect(shown()).toEqual([90, null]);
  });

  test('the agent call throws before it gives a promise', async () => {
    breaks = true;
    const gate = open([PLAIN]);
    await flush();
    expect(gate.ends).toEqual([{ at: 0, end: OWNER }]);
    expect(shown()).toEqual([90, null]);
    expect(timers.size).toBe(0);
  });

  test('no decision in 60 s: the call is aborted, and a late decision changes nothing', async () => {
    const gate = open([PLAIN]);
    await at(AUTO_DECIDE_TIMEOUT_MS - 1);
    expect(gate.ends).toEqual([]);
    await at(AUTO_DECIDE_TIMEOUT_MS);
    expect(gate.ends).toEqual([{ at: 60 * S, end: OWNER }]);
    expect(calls[0]?.signal?.aborted).toBe(true);
    await decide(0, answer('plain'));
    await at(700 * S);
    expect(gate.ends).toHaveLength(1);
    expect(shown()).toEqual([90, null]);
  });

  test('a decision that comes after a sleep of the computer is too late, also before the timer runs', async () => {
    const gate = open([PLAIN]);
    now = T0 + 3600 * S;
    await decide(0, answer('plain'));
    expect(gate.ends).toMatchObject([{ end: { kind: 'owner' } }]);
  });

  test('no rules, too many answers, or a pause: at once, with no agent call and no wait', async () => {
    const none = open([]);
    below = false;
    const cap = open([PLAIN]);
    below = true;
    paused = true;
    const pause = open([PLAIN]);
    await flush();
    for (const gate of [none, cap, pause]) expect(gate.ends).toEqual([{ at: 0, end: OWNER }]);
    expect(calls).toEqual([]);
    expect(changes).toEqual([]);
    expect(timers.size).toBe(0);
  });

  test.each([
    ['the count is full', () => { below = false; }],
    ['automation is paused', () => { paused = true; }],
  ])('%s when the window ends', async (_name, change) => {
    const timed = open([HALF], 's1');
    const late = open([FAST], 's2');
    await decide(0, answer('half'));
    await at(8 * S);
    change();
    await decide(1, answer('fast'));
    await at(30 * S);
    expect(late.ends).toEqual([{ at: 8 * S, end: { kind: 'owner', question: 'Go on?' } }]);
    expect(timed.ends).toEqual([{ at: 30 * S, end: { kind: 'owner', question: 'Go on?' } }]);
    expect(changes.filter(([, wait]) => wait === null)).toEqual([['s2', null], ['s1', null]]);
  });
});

describe('why the question stays with the owner', () => {
  const word = { by: 'word', word: 'delete', ruleId: 'half' } as const;
  const stopped = { kind: 'owner', question: 'Go on?', stop: word } as const;
  const input = { sessionId: 's1', kind: 'chat', question: QUESTION, rules: [PLAIN, HALF], openedAt: T0 } as const;

  test('a risky word comes with the rule that it stopped, at once', async () => {
    const gate = open([PLAIN, HALF]);
    await decide(0, stopped);
    expect(gate.ends).toEqual([{ at: 0, end: { ...stopped, rule: HALF } }]);
    expect(questions).toEqual([]);
  });

  test('the reason of the agent comes without a rule', async () => {
    const stop = { by: 'agent', why: 'It sends a mail.' } as const;
    const gate = open([PLAIN, HALF]);
    await decide(0, { ...stopped, stop });
    expect(gate.ends).toEqual([{ at: 0, end: { kind: 'owner', question: 'Go on?', stop } }]);
  });

  test.each<[string, () => void, readonly ScopedRule[], () => boolean]>([
    ['the rule is not in scope', () => undefined, [PLAIN], () => true],
    ['the rule does not apply any more', () => undefined, [HALF], () => false],
    ['`applies` throws', () => undefined, [HALF], () => { throw new Error('broken'); }],
    ['the session is paused', () => { paused = true; }, [HALF], () => true],
    ['the session had all its answers', () => { below = false; }, [HALF], () => true],
  ])('no reason when no level could help: %s', async (_name, change, rules, applies) => {
    const end = gates.open({ ...input, rules, applies });
    change();
    await decide(0, stopped);
    expect(await end).toEqual({ kind: 'owner', question: 'Go on?' });
  });

  describe('`stillOpen`, asked before a reason is told', () => {
    let settle: (open: boolean) => void;
    let fail: (error: Error) => void;
    const agent = { ...stopped, stop: { by: 'agent', why: 'It sends a mail.' } } as const;
    async function look(decision: AutoDecision): Promise<{ readonly end: Promise<GateEnd> }> {
      let asked = 0;
      const end = gates.open({ ...input, stillOpen: () => new Promise((resolve, reject) => { asked += 1; settle = resolve; fail = reject; }) });
      await decide(0, decision);
      expect(asked).toBe(1);
      return { end };
    }

    test('true: the reason is told', async () => {
      const first = await look(stopped);
      settle(true);
      expect(await first.end).toEqual({ ...stopped, rule: HALF });
    });

    test.each([['a word', stopped], ['the agent', agent]])('by %s: false, an error or an act of the owner tells no reason', async (_name, decision) => {
      for (const act of [() => { settle(false); }, () => { fail(new Error('broken')); }, () => { gates.ownerActed('s1'); settle(true); }]) {
        calls = [];
        const { end } = await look(decision);
        act();
        expect(await end).toEqual({ kind: 'owner', question: 'Go on?' });
      }
    });

    test.each([['a word', stopped], ['the agent', agent]])('by %s: a throw at once tells no reason, and the gate ends', async (_name, decision) => {
      const end = gates.open({ ...input, stillOpen: () => { throw new Error('broken'); } });
      await decide(0, decision);
      expect(await end).toEqual({ kind: 'owner', question: 'Go on?' });
      expect(gates.openKind('s1')).toBeUndefined();
    });

    test('a pause while it runs tells no word', async () => {
      const { end } = await look(stopped);
      paused = true;
      settle(true);
      expect(await end).toEqual({ kind: 'owner', question: 'Go on?' });
    });

    test('it is not asked when there is no reason to tell', async () => {
      const end = gates.open({ ...input, stillOpen: () => Promise.reject(new Error('asked')) });
      await decide(0, { kind: 'owner', question: 'Go on?' });
      expect(await end).toEqual({ kind: 'owner', question: 'Go on?' });
    });
  });

  test('no reason when the owner was first, or after a timeout', async () => {
    const first = open([HALF]);
    gates.ownerActed('s1');
    await decide(0, stopped);
    expect(first.ends).toEqual([{ at: 0, end: OWNER }]);
    const second = open([HALF]);
    await at(AUTO_DECIDE_TIMEOUT_MS);
    await decide(1, stopped);
    expect(second.ends).toMatchObject([{ end: OWNER }]);
    expect(second.ends[0]?.end).toEqual(OWNER);
  });
});

describe('the owner steps in', () => {
  test('hold at 5 s aborts the agent call', async () => {
    const gate = open([PLAIN]);
    await at(5 * S);
    expect(calls[0]?.signal?.aborted).toBe(false);
    expect(gates.hold('s1', waitId())).toBe(true);
    await flush();
    expect(gate.ends).toEqual([{ at: 5 * S, end: OWNER }]);
    expect(calls[0]?.signal?.aborted).toBe(true);
    await decide(0, answer('plain'));
    await at(100 * S);
    expect(gate.ends).toHaveLength(1);
    expect(shown()).toEqual([90, null]);
  });

  test('hold at 89 s, after the decision', async () => {
    const gate = open([PLAIN]);
    await decide(0, answer('plain'));
    await at(89 * S);
    expect(gates.hold('s1', waitId())).toBe(true);
    await flush();
    await at(100 * S);
    expect(gate.ends).toEqual([{ at: 89 * S, end: { kind: 'owner', question: 'Go on?' } }]);
    expect(shown()).toEqual([90, null]);
  });

  test('hold with an old id, for another session, or twice is false and changes nothing', async () => {
    open([PLAIN]);
    const old = waitId();
    const gate = open([PLAIN]);
    const id = waitId();
    expect(gates.hold('s1', old)).toBe(false);
    expect(gates.hold('s2', id)).toBe(false);
    await flush();
    expect(gate.ends).toEqual([]);
    expect(gates.hold('s1', id)).toBe(true);
    expect(gates.hold('s1', id)).toBe(false);
    expect(shown()).toEqual([90, null, 90, null]);
  });

  test('an act of the owner at 10 s ends the gate of that session only', async () => {
    const gate = open([PLAIN]);
    const other = open([PLAIN], 's2');
    await at(10 * S);
    gates.ownerActed('s1');
    gates.ownerActed('s1');
    gates.ownerActed('s9');
    await flush();
    expect(gate.ends).toEqual([{ at: 10 * S, end: OWNER }]);
    expect(other.ends).toEqual([]);
    expect(calls.map((call) => call.signal?.aborted)).toEqual([true, false]);
    expect(changes.slice(2)).toEqual([['s1', null]]);
  });

  test.each([
    ['ownerActed', () => { gates.ownerActed('s1'); }],
    ['hold', () => { gates.hold('s1', waitId()); }],
  ])('%s after a sleep past the end wins over the late timer', async (_name, act) => {
    const gate = open([PLAIN]);
    await decide(0, answer('plain'));
    const late = [...timers];
    now = T0 + 3600 * S;
    act();
    for (const timer of late) timer.run();
    await flush();
    expect(gate.ends).toMatchObject([{ end: { kind: 'owner' } }]);
    expect(shown()).toEqual([90, null]);
  });

  test('an act after the answer changes nothing', async () => {
    const gate = open([HALF]);
    const id = waitId();
    await decide(0, answer('half'));
    await at(30 * S);
    gates.ownerActed('s1');
    expect(gates.hold('s1', id)).toBe(false);
    await flush();
    expect(gate.ends).toMatchObject([{ end: { kind: 'answer' } }]);
    expect(shown()).toEqual([30, null]);
  });
});

describe('a second question', () => {
  test('ends the first, whose late decision changes nothing', async () => {
    const first = open([PLAIN, HALF]);
    await at(2 * S);
    const second = open([PLAIN]);
    await flush();
    expect(first.ends).toEqual([{ at: 2 * S, end: OWNER }]);
    expect(calls.map((call) => call.signal?.aborted)).toEqual([true, false]);
    expect(shown()).toEqual([90, null, 92]);
    await decide(0, answer('half'));
    expect(shown()).toEqual([90, null, 92]);
    await decide(1, answer('plain'));
    await at(92 * S);
    expect(first.ends).toHaveLength(1);
    expect(second.ends).toMatchObject([{ at: 92 * S, end: { kind: 'answer', rule: PLAIN } }]);
    expect(shown()).toEqual([90, null, 92, null]);
  });

  test('ends the first also when no rule covers the second', async () => {
    const first = open([PLAIN]);
    const second = open([]);
    await flush();
    expect(first.ends).toEqual([{ at: 0, end: OWNER }]);
    expect(second.ends).toEqual([{ at: 0, end: OWNER }]);
    expect(shown()).toEqual([90, null]);
    expect(timers.size).toBe(0);
  });
});

test('stop ends every gate, and none opens after it', async () => {
  const undecided = open([PLAIN], 's1');
  const decided = open([PLAIN], 's2');
  await decide(1, answer('plain'));
  gates.stop();
  gates.stop();
  const later = open([PLAIN], 's3');
  await flush();
  for (const gate of [undecided, later]) expect(gate.ends).toEqual([{ at: 0, end: OWNER }]);
  expect(decided.ends).toEqual([{ at: 0, end: { kind: 'owner', question: 'Go on?' } }]);
  expect(changes.slice(2)).toEqual([['s1', null], ['s2', null]]);
  expect(calls).toHaveLength(2);
  expect(calls[0]?.signal?.aborted).toBe(true);
  expect(timers.size).toBe(0);
});

describe('a callback that misbehaves', () => {
  const boom = (): never => { throw new Error('broken'); };
  /** A gate on its own callbacks, with its clock and timers. */
  function broken(over: Partial<Parameters<typeof createGates>[0]>): Gates {
    return createGates({
      decide: () => Promise.resolve(answer('half')),
      now: () => now,
      schedule: (ms, run) => {
        const timer: Timer = { at: now + ms, run };
        timers.add(timer);
        return () => timers.delete(timer);
      },
      belowCap: () => true,
      paused: () => false,
      changed: () => undefined,
      ...over,
    });
  }
  const input = { sessionId: 's1', kind: 'chat', question: QUESTION, rules: [HALF], openedAt: T0 } as const;

  test.each([
    ['belowCap', { belowCap: boom }],
    ['paused', { paused: boom }],
    ['changed', { changed: boom }],
  ])('%s throws from the start: the owner answers', async (_name, over) => {
    gates = broken(over);
    const end = gates.open(input);
    await flush();
    expect(await end).toEqual(OWNER);
    expect(timers.size).toBe(0);
    expect(gates.openKind('s1')).toBeUndefined();
  });

  test.each<[string, (fail: () => boolean) => Partial<Parameters<typeof createGates>[0]>]>([
    ['belowCap', (fail) => ({ belowCap: () => (fail() ? boom() : true) })],
    ['paused', (fail) => ({ paused: () => (fail() ? boom() : false) })],
  ])('%s throws when the window ends: the owner answers', async (_name, over) => {
    let fails = false;
    gates = broken(over(() => fails));
    const end = gates.open(input);
    await flush();
    fails = true;
    await at(30 * S);
    expect(await end).toMatchObject({ kind: 'owner' });
    expect(gates.openKind('s1')).toBeUndefined();
  });

  test('changed throws when the wait moves, and asked throws: the owner answers', async () => {
    let calls = 0;
    gates = broken({ changed: () => { calls += 1; if (calls === 2) boom(); } });
    const moved = gates.open({ ...input, rules: [PLAIN, HALF] });
    await flush();
    expect(await moved).toMatchObject({ kind: 'owner' });
    gates = broken({});
    const asked = gates.open({ ...input, asked: boom });
    await flush();
    expect(await asked).toMatchObject({ kind: 'owner' });
    expect(timers.size).toBe(0);
  });

  test('changed throws when the wait is over: the end stands', async () => {
    gates = broken({ changed: (_sessionId, wait) => { if (wait === null) boom(); } });
    const end = gates.open(input);
    await flush();
    await at(30 * S);
    expect(await end).toMatchObject({ kind: 'answer' });
    expect(gates.openKind('s1')).toBeUndefined();
  });

  test.each([
    ['when the wait shows', false],
    ['when the wait of the gate before is over', true],
  ])('a second open from inside changed, %s: every gate settles and every call is aborted', async (_name, onEnd) => {
    const inner: { readonly ends: unknown[] }[] = [];
    const first = open([PLAIN]);
    let once = false;
    onChanged = (_sessionId, wait) => {
      if (once || (wait === null) !== onEnd) return;
      once = true;
      inner.push(open([HALF]));
    };
    const second = open([PLAIN]);
    await flush();
    expect(inner).toHaveLength(1);
    expect(first.ends).toHaveLength(1);
    expect(second.ends).toHaveLength(1);
    // The one that opened last holds the session, and its wait is the one that shows.
    expect(inner[0]?.ends).toEqual([]);
    expect(changes.at(-1)?.[1]?.endsAt).toBe(T0 + 30 * S);
    expect(timers.size).toBe(1);
    expect(calls.filter((call) => call.signal?.aborted === false)).toHaveLength(1);
    gates.stop();
    await flush();
    expect(inner[0]?.ends).toHaveLength(1);
    expect(calls.every((call) => call.signal?.aborted === true)).toBe(true);
    expect(timers.size).toBe(0);
  });
});

describe('the hook that waits goes away', () => {
  const openFor = (gone: AbortSignal): GateEnd[] => {
    const ends: GateEnd[] = [];
    void gates.open({ sessionId: 's1', kind: 'dialog', question: QUESTION, rules: [HALF], openedAt: now, gone }).then((end) => ends.push(end));
    return ends;
  };

  test('its gate ends as owner and the agent call is aborted', async () => {
    const hook = new AbortController();
    const ends = openFor(hook.signal);
    await at(10 * S);
    hook.abort();
    await flush();
    expect(ends).toEqual([OWNER]);
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(timers.size).toBe(0);
  });

  test('a hook that went away before the gate opens gets no agent call', async () => {
    const ends = openFor(AbortSignal.abort());
    await flush();
    expect(ends).toEqual([OWNER]);
    expect(calls).toEqual([]);
    expect(changes).toEqual([]);
  });

  test('a hook of an older question does not end the gate of a newer one', async () => {
    const old = new AbortController();
    openFor(old.signal);
    const newer = open([PLAIN]);
    old.abort();
    await flush();
    expect(newer.ends).toEqual([]);
    expect(gates.openKind('s1')).toBe('chat');
  });
});

test('openKind tells what kind of question is open', async () => {
  expect(gates.openKind('s1')).toBeUndefined();
  open([PLAIN]);
  expect(gates.openKind('s1')).toBe('chat');
  gates.ownerActed('s1');
  await flush();
  expect(gates.openKind('s1')).toBeUndefined();
});

describe('the checks around the agent and the answer', () => {
  const input = { sessionId: 's1', kind: 'dialog', question: QUESTION, rules: [HALF], openedAt: T0 } as const;

  test('`prepare` gives the question to the agent; an Error leaves it to the owner with no agent call', async () => {
    let signal: AbortSignal | undefined;
    const prepared = gates.open({ ...input, prepare: (given) => { signal = given; return Promise.resolve(new Error('not clear')); } });
    expect(await prepared).toEqual(OWNER);
    expect(calls).toEqual([]);
    expect(signal?.aborted).toBe(true);
    expect(await gates.open({ ...input, prepare: () => Promise.reject(new Error('broken')) })).toEqual(OWNER);
    expect(calls).toEqual([]);
    void gates.open({ ...input, prepare: () => Promise.resolve(QUESTION) });
    await flush();
    expect(calls).toHaveLength(1);
  });

  test('a gate that ended while `prepare` ran calls no agent', async () => {
    let done: (question: AutoQuestion) => void = () => undefined;
    const end = gates.open({ ...input, prepare: () => new Promise((resolve) => { done = resolve; }) });
    gates.ownerActed('s1');
    done(QUESTION);
    expect(await end).toEqual(OWNER);
    await flush();
    expect(calls).toEqual([]);
  });

  test.each<[string, () => boolean]>([
    ['is false', () => false],
    ['throws', () => { throw new Error('broken'); }],
  ])('`applies` %s when the window ends: the owner answers', async (_name, applies) => {
    const asked: number[] = [];
    const end = gates.open({ ...input, applies: (rule) => { asked.push(now - T0); expect(rule).toBe(HALF); return applies(); } });
    await decide(0, answer('half'));
    await at(30 * S);
    expect(await end).toEqual({ kind: 'owner', question: 'Go on?' });
    expect(asked).toEqual([30 * S]);
  });

  test('`endAll` leaves every open question to the owner, and new gates still open', async () => {
    const [first, second] = [open([HALF]), open([HALF], 's2')];
    gates.endAll();
    await flush();
    expect([first.ends, second.ends]).toEqual([[{ at: 0, end: OWNER }], [{ at: 0, end: OWNER }]]);
    const next = open([HALF]);
    await decide(2, answer('half'));
    await at(30 * S);
    expect(next.ends).toMatchObject([{ end: { kind: 'answer' } }]);
  });

  describe('`stillOpen`, asked when the window ends', () => {
    let settle: (open: boolean) => void;
    let fail: (error: Error) => void;
    let asked: number;
    /** Opens a gate and runs it to the end of its window, where the last look still runs. */
    async function toTheEnd(applies = (): boolean => true): Promise<{ readonly end: Promise<GateEnd> }> {
      asked = 0;
      const end = gates.open({ ...input, applies, stillOpen: () => new Promise((resolve, reject) => { asked += 1; settle = resolve; fail = reject; }) });
      await decide(0, answer('half'));
      await at(30 * S - 1);
      expect(asked).toBe(0);
      await at(30 * S);
      expect(asked).toBe(1);
      return { end };
    }
    const LEFT: GateEnd = { kind: 'owner', question: 'Go on?' };

    test('true: the rule answers', async () => {
      const { end } = await toTheEnd();
      settle(true);
      expect(await end).toMatchObject({ kind: 'answer' });
    });

    test.each<[string, () => void]>([
      ['false', () => { settle(false); }],
      ['an error', () => { fail(new Error('broken')); }],
      ['the owner acts while it runs', () => { gates.ownerActed('s1'); settle(true); }],
      ['the service stops while it runs', () => { gates.stop(); settle(true); }],
      ['the limit is reached while it runs', () => { below = false; settle(true); }],
      ['automation is paused while it runs', () => { paused = true; settle(true); }],
    ])('%s: the owner answers', async (_name, act) => {
      const { end } = await toTheEnd();
      act();
      expect(await end).toEqual(LEFT);
    });

    test('it throws at once: the owner answers, and the gate ends', async () => {
      const end = gates.open({ ...input, stillOpen: () => { throw new Error('broken'); } });
      await decide(0, answer('half'));
      await at(30 * S);
      expect(await end).toEqual(LEFT);
      expect(gates.openKind('s1')).toBeUndefined();
    });

    test('the rule stops to apply while it runs: the owner answers', async () => {
      let applies = true;
      const { end } = await toTheEnd(() => applies);
      applies = false;
      settle(true);
      expect(await end).toEqual(LEFT);
    });
  });
});
