import type { AnswerMark, AutoContinue } from '@herd/model';
import { beforeEach, describe, expect, test } from 'vitest';
import { createUndos, type ChatAnswer, type Undos } from './auto-undo.js';

const S = 1_000;
let nowMs: number;
let timers: { at: number; run: () => void }[];
let items: Record<string, AutoContinue>;
let marks: [string, AnswerMark][];
let present: boolean[];
/** Whether the mod takes replies of the owner, as told last. */
let takesReplies: boolean;
let logged: string[];
let undos: Undos;
/** What the pause was told. */
let pause: string[];
/** The prompts that were applied to the session, by the time given for them. */
let applied: number[];
let kinds: string[];

const item = (id: string): AutoContinue => ({ id, at: 0, kind: 'dialog', ruleId: 'r', scope: 'local', question: 'Which storage?', answer: 'One JSON file', why: '' });

beforeEach(() => {
  nowMs = 1_000_000;
  timers = [];
  items = { a1: item('a1'), a2: item('a2') };
  marks = [];
  present = [];
  takesReplies = false;
  logged = [];
  pause = [];
  applied = [];
  kinds = [];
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
    present: (_sessionId, on, replies) => {
      if (present.at(-1) !== on) present.push(on);
      takesReplies = replies;
    },
    record: (_sessionId, { id }) => { logged.push(id); },
    pauses: {
      start: (_sessionId, id) => { pause.push(`start ${id}`); },
      arrived: (_sessionId, id) => { pause.push(`arrived ${id}`); },
      dropped: (_sessionId, id) => { pause.push(`dropped ${id}`); },
    },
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
/** The hook reports a prompt of the session. */
const lands = (text: string, sessionId = 's1'): string => undos.arrived(sessionId, text, (at, kind) => { applied.push(at); kinds.push(kind); });
/** The prompt of the mod went in, and the mod asks again: its submit went well. */
const goesIn = (text: string): void => {
  expect(lands(text)).toBe('held');
  undos.take('s1');
};
const chat = (over: Partial<ChatAnswer> = {}): ChatAnswer & { readonly got: string[] } => {
  const got: string[] = [];
  return { answerId: 'c1', text: 'Answered by a rule.', mayGo: () => true, arrived: () => { got.push('arrived'); }, lost: () => { got.push('lost'); }, dropped: () => { got.push('dropped'); }, got, ...over };
};

describe('an undo', () => {
  test('waits for the mod, goes out once, and arrives as a prompt', () => {
    expect(undos.take('s1')).toBeNull();
    expect(undos.request('s1', 'a1', TEXT)).toBe('waiting');
    expect(pause).toEqual(['start a1']);
    expect(marks).toEqual([['a1', 'undoing']]);
    expect(undos.take('s2')).toBeNull();
    expect(undos.take('s1')).toEqual({ kind: 'undo', answerId: 'a1', text: TEXT });
    expect(undos.take('s1')).toBeNull();
    expect(lands(TEXT, 's2')).toBe('no');
    expect(lands(`${TEXT} `)).toBe('held');
    expect(pause).toEqual(['start a1', 'arrived a1']);
    undos.take('s1');
    expect(logged).toEqual(['a1']);
    // The same words again are typed by a person.
    expect(lands(TEXT)).toBe('no');
    undos.workDone('s1');
    expect(items['a1']).toMatchObject({ undone: true });
    undos.workDone('s1');
    expect(marks).toEqual([['a1', 'undoing'], ['a1', 'undoing'], ['a1', 'undone']]);
  });

  test('an answer that is not known, or of another session', () => {
    undos.take('s1');
    expect(undos.request('s1', 'zz', TEXT)).toBe('unknown');
    expect(undos.request('s2', 'a1', TEXT)).toBe('unknown');
    expect(pause).toEqual([]);
    expect(undos.take('s1')).toBeNull();
  });

  test('sent twice: only the first counts, also after it is done', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    expect(undos.request('s1', 'a1', 'Other words.')).toBe('already');
    expect(undos.take('s1')?.text).toBe(TEXT);
    expect(undos.take('s1')).toBeNull();
    goesIn(TEXT);
    undos.workDone('s1');
    expect(undos.request('s1', 'a1', TEXT)).toBe('already');
  });

  test('two undos go out one after the other', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.request('s1', 'a2', 'Second.');
    expect(undos.take('s1')?.answerId).toBe('a1');
    expect(undos.take('s1')).toBeNull();
    lands(TEXT);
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
    expect(pause).toEqual(['start a1', 'start a1', 'dropped a1']);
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
    expect(lands(TEXT)).toBe('now');
    expect(items['a1']).toMatchObject({ undoing: true });
  });

  test('the session ends: nothing waits any more', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.ended('s1');
    expect(items['a1']).toEqual(item('a1'));
    expect(undos.modPresent('s1')).toBe(false);
    expect(undos.take('s1')).toBeNull();
    expect(lands(TEXT)).toBe('no');
  });
});

describe('a prompt that was reported but may not have gone in', () => {
  // Another plugin's hook can refuse a prompt after Herd's hook reported it.
  beforeEach(() => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.take('s1');
    advance(S);
    expect(lands(TEXT)).toBe('held');
    marks = [];
  });

  test('is not applied, and not logged, until the mod asks again', () => {
    expect([applied, logged]).toEqual([[], []]);
    undos.workDone('s1');
    expect(marks).toEqual([]);
    advance(S);
    undos.take('s1');
    expect([applied, logged]).toEqual([[nowMs], ['a1']]);
    undos.workDone('s1');
    expect(items['a1']).toMatchObject({ undone: true });
  });

  test('is still open while the mod says that its submit runs', () => {
    undos.take('s1', 'a1');
    expect(applied).toEqual([]);
    undos.take('s1');
    expect(applied).toHaveLength(1);
  });

  test('was refused: it goes out once more, then the undo button is back', () => {
    undos.failed('s1', 'a1');
    expect(undos.take('s1')?.answerId).toBe('a1');
    expect(lands(TEXT)).toBe('held');
    undos.failed('s1', 'a1');
    expect(undos.take('s1')).toBeNull();
    expect(items['a1']).toEqual(item('a1'));
    expect([applied, logged]).toEqual([[], []]);
    expect(pause).toEqual(['start a1', 'arrived a1', 'start a1', 'arrived a1', 'dropped a1']);
  });

  test('is applied when a turn does something, but counts only when the mod reports it', () => {
    undos.turnRuns('s1', 77);
    undos.turnRuns('s1', 78);
    expect([applied, logged]).toEqual([[77], []]);
    undos.done('s1', 'a1');
    expect([applied, logged]).toEqual([[77], ['a1']]);
  });

  test('a late event of the stopped turn does not confirm one that is refused afterwards', () => {
    undos.turnRuns('s1', 77);
    undos.failed('s1', 'a1');
    expect(undos.take('s1')?.answerId).toBe('a1');
    undos.failed('s1', 'a1');
    undos.workDone('s1');
    expect(items['a1']).toEqual(item('a1'));
    expect(logged).toEqual([]);
  });

  test.each([
    ['done', () => { undos.workDone('s1'); }, { ...item('a1'), undone: true }],
    ['failed', () => { undos.workFailed('s1'); }, item('a1')],
  ])('its work is %s before the mod reports it', (_name, over, expected) => {
    undos.turnRuns('s1', 77);
    over();
    undos.done('s1', 'a1');
    expect(items['a1']).toEqual(expected);
    expect(logged).toEqual(['a1']);
  });

  test('counts as gone in when the mod goes away', () => {
    advance(10 * S);
    expect(applied).toHaveLength(1);
    expect(items['a1']).toMatchObject({ undoing: true });
  });
});

describe('the mod reports by id that a prompt went in', () => {
  const answer = (): ReturnType<typeof chat> => {
    const given = chat();
    undos.take('s1');
    undos.sendAnswer('s1', given);
    undos.take('s1');
    return given;
  };

  test('a chat answer that another plugin rewrote counts, once', () => {
    const given = answer();
    expect(lands('Answered by a rule. Be brief.')).toBe('no');
    undos.done('s1', 'c1');
    undos.done('s1', 'c1');
    expect(given.got).toEqual(['arrived']);
  });

  test('a rewritten undo is with Claude: it is logged, and the pause waits for a new question', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.take('s1');
    lands('Stop. Be brief.');
    undos.done('s1', 'a1');
    expect(logged).toEqual(['a1']);
    expect(pause).toEqual(['start a1', 'arrived a1']);
    undos.workDone('s1');
    expect(items['a1']).toMatchObject({ undone: true });
  });

  test('before the hook: the hook still knows the prompt, and it counts once', () => {
    const given = answer();
    undos.done('s1', 'c1');
    expect(lands(given.text)).toBe('now');
    expect(given.got).toEqual(['arrived']);
  });

  test('after an undo replaced the answer', () => {
    const given = answer();
    undos.request('s1', 'a1', TEXT);
    undos.take('s1');
    undos.done('s1', 'c1');
    expect(given.got).toEqual(['arrived']);
    undos.done('s1', 'a1');
    expect(logged).toEqual(['a1']);
  });

  test('a text that an earlier answer had too belongs to the answer that is with the mod', () => {
    answer();
    undos.done('s1', 'c1');
    const second = chat({ answerId: 'c2' });
    undos.sendAnswer('s1', second);
    undos.take('s1');
    expect(lands(second.text)).toBe('held');
  });
});

describe('a chat answer whose end is not known counts all the same, once', () => {
  let given: ReturnType<typeof chat>;
  beforeEach(() => {
    given = chat();
    undos.take('s1');
    undos.sendAnswer('s1', given);
    undos.take('s1');
  });

  test('after a minute, also when its prompt comes later', () => {
    for (let i = 0; i < 60; i += 1) {
      expect(given.got).toEqual([]);
      advance(S);
      undos.take('s1');
    }
    expect(given.got).toEqual(['lost']);
    lands(given.text);
    undos.done('s1', 'c1');
    // Claude has it after all. That is told once.
    expect(given.got).toEqual(['lost', 'arrived']);
  });

  test('the mod reports it after it was taken for lost', () => {
    advance(10 * S);
    undos.done('s1', 'c1');
    lands(given.text);
    expect(given.got).toEqual(['lost', 'arrived']);
  });

  test('a prompt that holds its text came, but no report: Claude has it', () => {
    lands(`${given.text} Be brief.`);
    advance(10 * S);
    expect(given.got).toEqual(['arrived']);
  });

  test('when an undo replaced it', () => {
    undos.request('s1', 'a1', TEXT);
    undos.take('s1');
    undos.done('s1', 'a1');
    for (let i = 0; i < 60; i += 1) {
      advance(S);
      undos.take('s1');
    }
    expect(given.got).toEqual(['lost']);
  });

  test('when the mod goes away', () => {
    advance(10 * S);
    expect(given.got).toEqual(['lost']);
  });

  test('when the session ends', () => {
    undos.ended('s1');
    expect(given.got).toEqual(['lost']);
  });

  test('not when it was refused', () => {
    undos.failed('s1', 'c1');
    undos.take('s1');
    undos.failed('s1', 'c1');
    advance(10 * S);
    expect(given.got).toEqual(['dropped']);
  });
});

// Half a character does not come through the hook as it was sent, so an exact match would fail.
describe('a text with half a character', () => {
  const HALF = 'Stop. \uD83D';
  const WHOLE = 'Stop. \uFFFD';
  test.each([HALF, WHOLE])('an undo goes out whole and is known by what the hook reports: %j', (reported) => {
    undos.take('s1');
    undos.request('s1', 'a1', HALF);
    expect(undos.take('s1')?.text).toBe(WHOLE);
    expect(lands(reported)).toBe('held');
  });
  test('a copied undo too', () => {
    undos.request('s1', 'a1', HALF);
    expect(lands(WHOLE)).toBe('now');
  });
  test('a chat answer too', () => {
    undos.take('s1');
    undos.sendAnswer('s1', chat({ text: HALF }));
    expect(undos.take('s1')?.text).toBe(WHOLE);
    expect(lands(HALF)).toBe('held');
  });
});

describe('the work of an undo', () => {
  test('that failed gives the undo button back', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.take('s1');
    goesIn(TEXT);
    undos.workFailed('s1');
    expect(items['a1']).toEqual(item('a1'));
    undos.workDone('s1');
    expect(items['a1']).toEqual(item('a1'));
    expect(undos.request('s1', 'a1', TEXT)).toBe('waiting');
  });
});

describe('no undo goes in twice', () => {
  test('a submit that still waits after a minute is not lost', () => {
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.take('s1');
    for (let i = 0; i < 90; i += 1) {
      advance(S);
      expect(undos.take('s1', 'a1')).toBeNull();
    }
    expect(items['a1']).toMatchObject({ undoing: true });
    expect(undos.request('s1', 'a1', TEXT)).toBe('already');
  });

  test('a copied message and one through the mod: the first that arrives drops the other', () => {
    undos.request('s1', 'a1', 'Copied.');
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    expect(lands('Copied.')).toBe('now');
    expect(undos.take('s1')).toBeNull();
    expect(lands(TEXT)).toBe('no');
  });

  test('the same when the mod has it already', () => {
    undos.request('s1', 'a1', 'Copied.');
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    undos.take('s1');
    goesIn(TEXT);
    expect(lands('Copied.')).toBe('no');
    expect(logged).toEqual(['a1']);
  });
});

describe('without the mod', () => {
  test('a copied message pauses only when it arrives', () => {
    expect(undos.request('s1', 'a1', TEXT)).toBe('waiting');
    expect(pause).toEqual([]);
    expect(marks).toEqual([]);
    // Pressed again with other words: the last copy counts.
    expect(undos.request('s1', 'a1', 'Other words.')).toBe('waiting');
    // A mod that comes later must not send what the owner pastes.
    expect(undos.take('s1')).toBeNull();
    expect(lands(TEXT)).toBe('no');
    expect(lands('Other words.')).toBe('now');
    expect(pause).toEqual(['arrived a1']);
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
    goesIn(TEXT);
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
    expect(lands(answer.text)).toBe('held');
    expect(answer.got).toEqual([]);
    undos.take('s1');
    expect(answer.got).toEqual(['arrived']);
    expect(lands(answer.text)).toBe('no');
    expect(pause).toEqual([]);
  });

  test.each([['says no', () => false], ['throws', () => { throw new Error('x'); }]])('the check right before it goes out %s: it never goes', (_name, mayGo: () => boolean) => {
    undos.take('s1');
    undos.sendAnswer('s1', chat({ mayGo }));
    expect(undos.take('s1')).toBeNull();
    expect(lands(chat().text)).toBe('no');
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
    lands(TEXT);
    expect(undos.take('s1')).toBeNull();
  });

  test('an undo replaces the chat answer that the mod has; one that arrives late still counts', () => {
    const answer = chat();
    undos.take('s1');
    undos.sendAnswer('s1', answer);
    undos.take('s1');
    undos.request('s1', 'a1', TEXT);
    expect(undos.take('s1', 'c1')?.kind).toBe('undo');
    expect(lands(answer.text)).toBe('now');
    expect(answer.got).toEqual(['arrived']);
  });

  test('one that was reported and then refused never counts', () => {
    const answer = chat();
    undos.take('s1');
    undos.sendAnswer('s1', answer);
    undos.take('s1');
    lands(answer.text);
    undos.failed('s1', 'c1');
    undos.take('s1');
    lands(answer.text);
    undos.failed('s1', 'c1');
    expect(undos.take('s1')).toBeNull();
    expect([answer.got, applied]).toEqual([['dropped'], []]);
  });
});

describe('a rule answer that surely did not go out says so once', () => {
  test('the check before it goes out says no', () => {
    const answer = chat({ mayGo: () => false });
    undos.take('s1');
    undos.sendAnswer('s1', answer);
    undos.take('s1');
    undos.take('s1');
    expect(answer.got).toEqual(['dropped']);
  });

  test('the submit failed twice', () => {
    const answer = chat();
    undos.take('s1');
    undos.sendAnswer('s1', answer);
    undos.take('s1');
    undos.failed('s1', 'c1');
    expect(answer.got).toEqual([]);
    undos.take('s1');
    undos.failed('s1', 'c1');
    expect(answer.got).toEqual(['dropped']);
  });

  test('not for one that is lost: Claude may have it', () => {
    const answer = chat();
    undos.take('s1');
    undos.sendAnswer('s1', answer);
    undos.take('s1');
    advance(10 * S);
    expect(answer.got).toEqual(['lost']);
  });
});

test.each(['waits', 'is with the mod'])('an undo takes the place of a rule answer that %s, or the session ends: the question is not left to the owner', (where) => {
  for (const end of [(): void => { undos.request('s1', 'a1', TEXT); undos.failed('s1', 'c1'); }, (): void => { undos.ended('s1'); }]) {
    const answer = chat();
    undos.take('s1');
    undos.sendAnswer('s1', answer);
    if (where !== 'waits') undos.take('s1');
    end();
    expect(answer.got).not.toContain('dropped');
  }
});

describe('a reply of the owner', () => {
  const YES = 'Yes';
  const reply = (over: Partial<ChatAnswer> = {}): ReturnType<typeof chat> => chat({ answerId: 'o1', text: YES, ...over });
  const take = (pending?: string): unknown => undos.take('s1', pending, true);
  /** The mod has it. */
  const out = (over: Partial<ChatAnswer> = {}): ReturnType<typeof chat> => {
    const letter = reply(over);
    take();
    undos.sendOwner('s1', letter);
    expect(take()).toEqual({ kind: 'owner', answerId: 'o1', text: YES });
    return letter;
  };

  test('goes out once, and its prompt is told to be of the owner', () => {
    const letter = out();
    expect(takesReplies).toBe(true);
    expect(take('o1')).toBeNull();
    expect(lands(YES)).toBe('held');
    expect([letter.got, applied]).toEqual([[], []]);
    take();
    expect([letter.got, applied, kinds]).toEqual([['arrived'], [nowMs], ['owner']]);
    expect(lands(YES)).toBe('no');
    expect([marks, pause, logged]).toEqual([[], [], []]);
  });

  test('the report of the mod is first: the hook is still known, once', () => {
    const letter = out();
    undos.done('s1', 'o1');
    expect(letter.got).toEqual(['arrived']);
    expect(lands(YES)).toBe('owner');
    expect(lands(YES)).toBe('no');
    expect(letter.got).toEqual(['arrived']);
  });

  test('its hook never comes: a minute later the same words of somebody else are not the reply', () => {
    out();
    undos.done('s1', 'o1');
    advance(59 * S);
    expect(lands(YES)).toBe('owner');
    out();
    undos.done('s1', 'o1');
    advance(60 * S);
    expect(lands(YES)).toBe('no');
  });

  test('old replies take no place from an undo that the owner copied', () => {
    undos.request('s1', 'a1', TEXT);
    for (let i = 0; i < 10; i += 1) {
      out();
      undos.done('s1', 'o1');
      advance(60 * S);
    }
    expect(lands(TEXT)).toBe('now');
  });

  test.each([['stays', true], ['went away', false]])('one that was lost is forgotten a minute later, when the mod %s', (_name, stays) => {
    const letter = out();
    for (let i = 0; i < 12 && letter.got.length === 0; i += 1) {
      advance(5 * S);
      if (stays) take();
    }
    expect(letter.got).toEqual(['lost']);
    for (let i = 0; i < 15; i += 1) {
      advance(5 * S);
      if (stays) take();
    }
    // A late report finds it only while it is kept.
    undos.done('s1', 'o1');
    expect(letter.got).toEqual(['lost']);
  });

  test('one whose hook never came, and the mod goes away: an answer of a rule that waits since is kept', () => {
    out();
    undos.done('s1', 'o1');
    advance(10 * S);
    expect(present.at(-1)).toBe(false);
    undos.sendAnswer('s1', chat());
    advance(60 * S);
    expect(take()).toMatchObject({ kind: 'answer', answerId: 'c1' });
  });

  test('says if the hook was seen before', () => {
    const seen: boolean[] = [];
    const arrived = (_at: number, isSeen: boolean): void => { seen.push(isSeen); };
    out({ arrived });
    undos.done('s1', 'o1');
    lands(YES);
    out({ arrived });
    lands(YES);
    undos.done('s1', 'o1');
    expect(seen).toEqual([false, true]);
  });

  test('a mod that does not know the kind never gets it, also when it knew it before', () => {
    const letter = reply();
    take();
    undos.sendOwner('s1', letter);
    expect(undos.take('s1')).toBeNull();
    expect(takesReplies).toBe(false);
    expect(letter.got).toEqual(['dropped']);
    expect(take()).toBeNull();
  });

  test('is no automatic answer', () => {
    out();
    expect(undos.busy('s1')).toBe(true);
    expect([undos.answersOut('s1'), undos.answerDue('s1')]).toEqual([0, false]);
  });

  test('two failed submits: it is dropped, once', () => {
    const letter = out();
    undos.failed('s1', 'o1');
    expect(letter.got).toEqual([]);
    expect(take()).toMatchObject({ kind: 'owner' });
    lands(YES);
    undos.failed('s1', 'o1');
    expect(take()).toBeNull();
    expect([letter.got, applied]).toEqual([['dropped'], []]);
  });

  test('the mod goes away: one that waits is dropped, one that it has is lost', () => {
    const waiting = reply();
    take();
    undos.sendOwner('s1', waiting);
    advance(10 * S);
    expect(waiting.got).toEqual(['dropped']);
    const sent = out();
    advance(10 * S);
    expect(sent.got).toEqual(['lost']);
    expect(takesReplies).toBe(false);
  });

  test('an undo takes its place, whether it waits or is with the mod', () => {
    const waiting = reply();
    take();
    undos.sendOwner('s1', waiting);
    undos.request('s1', 'a1', TEXT);
    expect(waiting.got).toEqual(['dropped']);
    expect(take()).toMatchObject({ kind: 'undo' });
    goesIn(TEXT);
    const sent = out();
    undos.request('s1', 'a2', 'Second.');
    expect(take('o1')).toMatchObject({ kind: 'undo', answerId: 'a2' });
    undos.failed('s1', 'o1');
    expect(sent.got).toEqual(['dropped']);
  });

  test('takes the place of the answer of a rule that waits, and that one is not tried again', () => {
    const waiting = chat();
    take();
    undos.sendAnswer('s1', waiting);
    undos.sendOwner('s1', reply());
    expect(take()).toMatchObject({ kind: 'owner' });
    lands(YES);
    take();
    const sent = chat();
    undos.sendAnswer('s1', sent);
    expect(take()).toMatchObject({ kind: 'answer' });
    undos.sendOwner('s1', reply());
    // Claude may have it, so the reply waits for the word of the mod.
    expect(take('c1')).toBeNull();
    undos.failed('s1', 'c1');
    expect(take()).toMatchObject({ kind: 'owner' });
    expect([waiting.got, sent.got]).toEqual([[], []]);
  });

  test('another prompt that only holds its words is not taken for it', () => {
    const letter = out();
    expect(lands('Yesterday it worked.')).toBe('no');
    advance(5 * S);
    take('o1');
    expect(letter.got).toEqual([]);
  });

  test('the owner typed the same words in the chat: that prompt is not the reply', () => {
    const letter = out();
    expect(undos.arrived('s1', YES, (at) => { applied.push(at); }, true)).toBe('no');
    undos.failed('s1', 'o1');
    expect([letter.got, applied]).toEqual([[], []]);
  });

  test('the same, and the mod tells of it only after the hook: the prompt that was held is applied at once', () => {
    out();
    expect(undos.wasTyped('s1', YES)).toBe(false);
    lands(YES);
    expect(undos.wasTyped('s1', 'No')).toBe(false);
    expect(undos.wasTyped('s1', YES)).toBe(true);
    expect(applied).toEqual([nowMs]);
    undos.failed('s1', 'o1');
    expect(applied).toHaveLength(1);
  });
});

test('after stop no timer is left', () => {
  undos.take('s1');
  undos.stop();
  expect(timers).toEqual([]);
});
