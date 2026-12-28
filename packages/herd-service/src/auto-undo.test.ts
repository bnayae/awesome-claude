import type { AnswerMark, AutoContinue } from '@herd/model';
import { beforeEach, describe, expect, test } from 'vitest';
import { createUndos, type ChatAnswer, type Undos } from './auto-undo.js';

const S = 1_000;
let nowMs: number;
let timers: { at: number; run: () => void }[];
let items: Record<string, AutoContinue>;
let marks: [string, AnswerMark][];
let present: boolean[];
let logged: string[];
let undos: Undos;

const item = (id: string): AutoContinue => ({ id, at: 0, kind: 'dialog', ruleId: 'r', scope: 'local', question: 'Which storage?', answer: 'One JSON file', why: '' });

beforeEach(() => {
  nowMs = 1_000_000;
  timers = [];
  items = { a1: item('a1'), a2: item('a2') };
  marks = [];
  present = [];
  logged = [];
  undos = createUndos({
    now: () => nowMs,
    schedule: (ms, run) => {
      const timer = { at: nowMs + ms, run };
      timers.push(timer);
      return () => { timers = timers.filter((t) => t !== timer); };
    },
    find: (sessionId, answerId) => (sessionId === 's1' ? items[answerId] : undefined),
    mark: (_sessionId, answerId, mark) => {
      marks.push([answerId, mark]);
      const { undoing: _undoing, ...rest } = items[answerId] ?? item(answerId);
      items[answerId] = mark === 'kept' ? rest : { ...rest, [mark]: true };
    },
    present: (_sessionId, on) => { if (present.at(-1) !== on) present.push(on); },
    record: (_sessionId, { id }) => { logged.push(id); },
  });
});

function advance(ms: number): void {
  const end = nowMs + ms;
  for (;;) {
    const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
    if (next === undefined) break;
    timers = timers.filter((t) => t !== next);
    nowMs = next.at;
    next.run();
  }
  nowMs = end;
}

const TEXT = 'Stop. Ask me again.';
const chat = (over: Partial<ChatAnswer> = {}): ChatAnswer & { readonly got: string[] } => {
  const got: string[] = [];
  return { answerId: 'c1', text: 'Answered by a rule.', mayGo: () => true, arrived: () => { got.push('arrived'); }, got, ...over };
};

describe('an undo', () => {
  test('waits for the mod, goes out once, and arrives as a prompt', () => {
    expect(undos.take('s1')).toBeNull();
    expect(undos.request('s1', 'a1', TEXT)).toBe('waiting');
    expect(undos.paused('s1')).toBe(true);
    expect(marks).toEqual([['a1', 'undoing']]);
    expect(undos.take('s2')).toBeNull();
    expect(undos.take('s1')).toEqual({ kind: 'undo', answerId: 'a1', text: TEXT });
    expect(undos.take('s1')).toBeNull();
    expect(undos.arrived('s2', TEXT)).toBe(false);
    expect(undos.arrived('s1', `${TEXT} `)).toBe(true);
    expect(logged).toEqual(['a1']);
    // The same words again are typed by a person.
    expect(undos.arrived('s1', TEXT)).toBe(false);
    undos.workDone('s1');
    expect(items['a1']).toMatchObject({ undone: true });
    undos.workDone('s1');
    expect(marks).toEqual([['a1', 'undoing'], ['a1', 'undoing'], ['a1', 'undone']]);
  });

  test('an answer that is not known, or of another session', () => {
    undos.take('s1');
    expect(undos.request('s1', 'zz', TEXT)).toBe('unknown');
    expect(undos.request('s2', 'a1', TEXT)).toBe('unknown');
    expect(undos.paused('s1')).toBe(false);
    expect(undos.take('s1')).toBeNull();
  });

  test('sent twice: only the first counts, also after it is done', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    expect(undos.request('s1', 'a1', 'Other words.')).toBe('already');
    expect(undos.take('s1')?.text).toBe(TEXT);
    expect(undos.take('s1')).toBeNull();
    undos.arrived('s1', TEXT);
    undos.workDone('s1');
    expect(undos.request('s1', 'a1', TEXT)).toBe('already');
  });

  test('two undos go out one after the other', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.request('s1', 'a2', 'Second.');
    expect(undos.take('s1')?.answerId).toBe('a1');
    expect(undos.take('s1')).toBeNull();
    undos.arrived('s1', TEXT);
    expect(undos.take('s1')?.answerId).toBe('a2');
  });

  test('a submit that failed is tried once more; then the undo button is back and the pause stays', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.take('s1');
    undos.failed('s1', 'other');
    expect(undos.take('s1')).toBeNull();
    undos.failed('s1', 'a1');
    expect(undos.take('s1')?.answerId).toBe('a1');
    undos.failed('s1', 'a1');
    expect(undos.take('s1')).toBeNull();
    expect(items['a1']).toEqual(item('a1'));
    expect(undos.paused('s1')).toBe(true);
    expect(undos.request('s1', 'a1', TEXT)).toBe('waiting');
  });

  test('a prompt that never arrives gives the button back after a minute, and is still known when it comes late', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.take('s1');
    for (let i = 0; i < 60; i += 1) {
      expect(items['a1']).toMatchObject({ undoing: true });
      advance(S);
      undos.take('s1');
    }
    expect(items['a1']).toEqual(item('a1'));
    expect(undos.arrived('s1', TEXT)).toBe(true);
    expect(items['a1']).toMatchObject({ undoing: true });
  });

  test('the session ends: nothing waits any more', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.ended('s1');
    expect(items['a1']).toEqual(item('a1'));
    expect(undos.modPresent('s1')).toBe(false);
    expect(undos.paused('s1')).toBe(false);
    expect(undos.take('s1')).toBeNull();
    expect(undos.arrived('s1', TEXT)).toBe(false);
  });
});

describe('the pause', () => {
  test('ends when the owner answers a question, not before the undo is with Claude', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.ownerAnswered('s1');
    expect(undos.paused('s1')).toBe(true);
    undos.take('s1');
    undos.ownerAnswered('s1');
    expect(undos.paused('s1')).toBe(true);
    undos.arrived('s1', TEXT);
    expect(undos.paused('s1')).toBe(true);
    undos.ownerAnswered('s1');
    expect(undos.paused('s1')).toBe(false);
  });
});

describe('without the mod', () => {
  test('a copied message pauses only when it arrives', () => {
    expect(undos.request('s1', 'a1', TEXT)).toBe('waiting');
    expect(undos.paused('s1')).toBe(false);
    expect(marks).toEqual([]);
    // Pressed again with other words: the last copy counts.
    expect(undos.request('s1', 'a1', 'Other words.')).toBe('waiting');
    // A mod that comes later must not send what the owner pastes.
    expect(undos.take('s1')).toBeNull();
    expect(undos.arrived('s1', TEXT)).toBe(false);
    expect(undos.arrived('s1', 'Other words.')).toBe(true);
    expect(undos.paused('s1')).toBe(true);
    expect(items['a1']).toMatchObject({ undoing: true });
  });
});

describe('the mod', () => {
  test('is there for 10 s after it asked', () => {
    expect(undos.modPresent('s1')).toBe(false);
    undos.take('s1');
    advance(6 * S);
    undos.take('s1');
    advance(9 * S);
    expect(undos.modPresent('s1')).toBe(true);
    advance(S);
    expect(undos.modPresent('s1')).toBe(false);
    expect(present).toEqual([true, false]);
    expect(undos.modPresent('s2')).toBe(false);
  });

  test('goes away: an undo that waits gives its button back, a chat answer goes to nobody', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    advance(10 * S);
    expect(items['a1']).toEqual(item('a1'));
    expect(undos.take('s1')).toBeNull();
    undos.sendAnswer('s1', chat());
    advance(10 * S);
    expect(undos.take('s1')).toBeNull();
  });

  test('goes away after the undo arrived: it stays undoing until Claude is done', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.take('s1');
    undos.arrived('s1', TEXT);
    advance(10 * S);
    expect(items['a1']).toMatchObject({ undoing: true });
  });
});

describe('a chat answer', () => {
  test('goes out once and is told when it arrives', () => {
    const answer = chat();
    undos.take('s1');
    undos.sendAnswer('s1', answer);
    expect(undos.take('s1')).toEqual({ kind: 'answer', answerId: 'c1', text: answer.text });
    expect(undos.take('s1')).toBeNull();
    expect(answer.got).toEqual([]);
    expect(undos.arrived('s1', answer.text)).toBe(true);
    expect(answer.got).toEqual(['arrived']);
    expect(undos.arrived('s1', answer.text)).toBe(false);
    expect(undos.paused('s1')).toBe(false);
  });

  test.each([['says no', () => false], ['throws', () => { throw new Error('x'); }]])('the check right before it goes out %s: it never goes', (_name, mayGo: () => boolean) => {
    undos.take('s1');
    undos.sendAnswer('s1', chat({ mayGo }));
    expect(undos.take('s1')).toBeNull();
    expect(undos.arrived('s1', chat().text)).toBe(false);
  });

  test('a submit that failed is checked again and tried once more, then dropped', () => {
    let may = 0;
    undos.take('s1');
    undos.sendAnswer('s1', chat({ mayGo: () => { may += 1; return true; } }));
    undos.take('s1');
    undos.failed('s1', 'c1');
    expect(undos.take('s1')?.kind).toBe('answer');
    expect(may).toBe(2);
    undos.failed('s1', 'c1');
    expect(undos.take('s1')).toBeNull();
    expect(marks).toEqual([]);
  });

  test('an undo drops the chat answer that waits', () => {
    undos.take('s1');
    undos.sendAnswer('s1', chat());
    undos.request('s1', 'a1', TEXT);
    expect(undos.take('s1')?.kind).toBe('undo');
    undos.arrived('s1', TEXT);
    expect(undos.take('s1')).toBeNull();
  });
});

test('after stop no timer is left', () => {
  undos.take('s1');
  undos.stop();
  expect(timers).toEqual([]);
});
