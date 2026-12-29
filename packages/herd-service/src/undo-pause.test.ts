import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createUndoPauses, loadUndoPauses, PAUSES_MAX, saveUndoPause, type UndoPauses } from './undo-pause.js';

let saved: string[];
let pauses: UndoPauses;
const create = (from: readonly string[] = []): UndoPauses => createUndoPauses(from, (id, isOn) => { saved.push(`${id} ${isOn ? 'on' : 'off'}`); });
beforeEach(() => {
  saved = [];
  pauses = create();
});
const isOn = (): boolean => pauses.isOn('s1');

const DIALOG = { kind: 'dialog', id: 'toolu_1' } as const;
const PLAN = { kind: 'plan', id: 'toolu_1' } as const;
const PAGE = { kind: 'page', id: 'ask_1' } as const;
const CHAT = { kind: 'chat', id: '1000' } as const;

/** The owner pressed Undo, and Claude has the message. */
function undone(): void {
  pauses.start('s1', 'a1');
  pauses.arrived('s1', 'a1');
}

test('no undo, no pause', () => {
  pauses.opened('s1', DIALOG);
  pauses.prompt('s1', true);
  expect(isOn()).toBe(false);
  expect(saved).toEqual([]);
});

test('an undo pauses its own session, from the press on', () => {
  pauses.start('s1', 'a1');
  expect([isOn(), pauses.isOn('s2')]).toEqual([true, false]);
  pauses.arrived('s1', 'a1');
  expect(isOn()).toBe(true);
});

test('a copied message pauses when it arrives', () => {
  pauses.arrived('s1', 'a1');
  expect(isOn()).toBe(true);
});

describe('what does not end it', () => {
  beforeEach(undone);

  test('a prompt while no question is open', () => {
    pauses.prompt('s1', true);
    expect(isOn()).toBe(true);
  });

  test.each([DIALOG, PLAN, PAGE, CHAT])('an answer to a question that opened before the undo: $kind', (question) => {
    pauses = create();
    pauses.opened('s1', question);
    pauses.start('s1', 'a1');
    pauses.answered('s1', question.id);
    pauses.arrived('s1', 'a1');
    pauses.answered('s1', question.id);
    pauses.asks('s1', question.id);
    pauses.prompt('s1', true);
    expect(isOn()).toBe(true);
  });

  test.each([DIALOG, PLAN, PAGE, CHAT])('a question that opened while the undo was on its way: $kind', (question) => {
    pauses = create();
    pauses.start('s1', 'a1');
    pauses.opened('s1', question);
    pauses.arrived('s1', 'a1');
    pauses.answered('s1', question.id);
    pauses.prompt('s1', true);
    expect(isOn()).toBe(true);
  });

  test('an answer to a question that nobody knows, as a dialog that a rule answered', () => {
    pauses.opened('s1', DIALOG);
    pauses.answered('s1', 'toolu_0');
    expect(isOn()).toBe(true);
  });

  test.each([DIALOG, CHAT])('a prompt that is not the owner\'s, and the owner\'s next one: $kind', (question) => {
    pauses.opened('s1', question);
    pauses.asks('s1', question.id);
    pauses.prompt('s1', false);
    expect(isOn()).toBe(true);
    pauses.prompt('s1', true);
    expect(isOn()).toBe(true);
  });

  test('a prompt after Claude went on from the question', () => {
    pauses.opened('s1', DIALOG);
    pauses.movedOn('s1');
    pauses.prompt('s1', true);
    expect(isOn()).toBe(true);
  });

  test('a prompt after a turn that asked nothing, or that nobody checked', () => {
    pauses.opened('s1', CHAT);
    pauses.prompt('s1', true);
    expect(isOn()).toBe(true);
  });

  test('a prompt while a question waits on the page: it may be about something else', () => {
    pauses.opened('s1', PAGE);
    pauses.prompt('s1', true);
    expect(isOn()).toBe(true);
  });

  test('a prompt while a plan is open: only its result says that it was approved', () => {
    pauses.opened('s1', PLAN);
    pauses.prompt('s1', true);
    expect(isOn()).toBe(true);
  });

  test('the end of the session, and a prompt after the resume', () => {
    pauses.opened('s1', DIALOG);
    pauses.ended('s1');
    pauses.prompt('s1', true);
    expect(isOn()).toBe(true);
  });

  test('an undo that never reached Claude', () => {
    pauses = create();
    pauses.start('s1', 'a1');
    pauses.dropped('s1', 'a1');
    pauses.prompt('s1', true);
    expect(isOn()).toBe(true);
  });

  test('the owner types while Claude undoes; then the question comes again', () => {
    pauses.prompt('s1', true);
    pauses.opened('s1', DIALOG);
    expect(isOn()).toBe(true);
    pauses.answered('s1', DIALOG.id);
    expect(isOn()).toBe(false);
  });
});

describe('what ends it: the answer to a question that opened after the undo', () => {
  beforeEach(undone);

  test.each([DIALOG, PLAN, PAGE])('$kind', (question) => {
    pauses.opened('s1', question);
    expect(isOn()).toBe(true);
    pauses.answered('s1', question.id);
    expect(isOn()).toBe(false);
  });

  test('a chat question that the owner answers with a prompt', () => {
    pauses.opened('s1', CHAT);
    pauses.asks('s1', CHAT.id);
    expect(isOn()).toBe(true);
    pauses.prompt('s1', true);
    expect(isOn()).toBe(false);
  });

  test('a chat question that is found only after the owner\'s prompt', () => {
    pauses.opened('s1', CHAT);
    pauses.prompt('s1', true);
    pauses.movedOn('s1');
    pauses.asks('s1', CHAT.id);
    expect(isOn()).toBe(false);
  });

  test('a prompt in place of the answer of a dialog that the owner closed', () => {
    pauses.opened('s1', DIALOG);
    pauses.prompt('s1', true);
    expect(isOn()).toBe(false);
  });

  test('a plan whose result comes after Claude went on', () => {
    pauses.opened('s1', PLAN);
    pauses.movedOn('s1');
    pauses.answered('s1', PLAN.id);
    expect(isOn()).toBe(false);
  });

  test('a page question that is answered after the turn ended', () => {
    pauses.opened('s1', PAGE);
    pauses.opened('s1', CHAT);
    pauses.answered('s1', PAGE.id);
    expect(isOn()).toBe(false);
  });

  test('a question after an undo that never reached Claude', () => {
    pauses.start('s1', 'a2');
    pauses.dropped('s1', 'a2');
    pauses.opened('s1', DIALOG);
    pauses.answered('s1', DIALOG.id);
    expect(isOn()).toBe(false);
  });
});

describe('a prompt that turns out to be the owner\'s', () => {
  beforeEach(() => {
    undone();
    pauses.opened('s1', CHAT);
  });

  test('was the reply to the open question', () => {
    pauses.asks('s1', CHAT.id);
    pauses.prompt('s1', false);
    pauses.wasOwner('s1');
    expect(isOn()).toBe(false);
  });
  test('was the reply to what is a question only later', () => {
    pauses.prompt('s1', false);
    pauses.wasOwner('s1');
    expect(isOn()).toBe(true);
    pauses.asks('s1', CHAT.id);
    expect(isOn()).toBe(false);
  });
  test.each<[string, () => void]>([
    ['Claude asked again since', () => { pauses.prompt('s1', false); pauses.opened('s1', { ...CHAT, id: 'later' }); pauses.asks('s1', 'later'); }],
    ['another prompt came first', () => { pauses.prompt('s1', false); pauses.prompt('s1', false); }],
    ['Claude went on before it', () => { pauses.movedOn('s1'); pauses.prompt('s1', false); }],
    ['a new undo came since', () => { pauses.prompt('s1', false); pauses.start('s1', 'a2'); }],
  ])('does not end the pause when %s', (_name, first) => {
    pauses.asks('s1', CHAT.id);
    first();
    pauses.wasOwner('s1');
    expect(isOn()).toBe(true);
  });
});

test('with two undos on their way the question must open after the last', () => {
  pauses.start('s1', 'a1');
  pauses.start('s1', 'a2');
  pauses.arrived('s1', 'a1');
  pauses.opened('s1', DIALOG);
  pauses.arrived('s1', 'a2');
  pauses.answered('s1', DIALOG.id);
  expect(isOn()).toBe(true);
});

test('it is saved when it starts, when Claude has the undo, and when it ends', () => {
  undone();
  pauses.opened('s1', DIALOG);
  pauses.answered('s1', DIALOG.id);
  expect(saved).toEqual(['s1 on', 's1 on', 's1 off']);
});

test('a pause of an earlier service run holds until a question is answered', () => {
  pauses = create(['s1']);
  pauses.prompt('s1', true);
  expect(isOn()).toBe(true);
  pauses.opened('s1', DIALOG);
  pauses.answered('s1', DIALOG.id);
  expect(isOn()).toBe(false);
  expect(saved).toEqual(['s1 off']);
});

test('the oldest pause goes when there are too many; a new undo makes one the newest', () => {
  pauses = create(Array.from({ length: PAUSES_MAX }, (_, i) => `p${String(i)}`));
  pauses.arrived('p0', 'a1');
  pauses.arrived('s1', 'a1');
  expect([pauses.isOn('p0'), pauses.isOn('p1'), isOn()]).toEqual([true, false, true]);
});

describe('the file', () => {
  let home: string;
  let logs: string[];
  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), 'herd-pause-'));
    logs = [];
  });
  afterEach(() => { rmSync(home, { recursive: true, force: true }); });
  const file = (): string => path.join(home, 'undo-pauses.json');
  const log = (line: string): void => { logs.push(line); };
  const load = (): ReturnType<typeof loadUndoPauses> => loadUndoPauses(home, log);
  const save = (id: string, isOn = true): void => { saveUndoPause(home, id, isOn, log); };

  test('holds only the ids, for the owner alone', () => {
    save('s1');
    save('s2');
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ version: 1, sessions: ['s1', 's2'] });
    expect(statSync(file()).mode & 0o777).toBe(0o600);
    expect(load()).toEqual(['s1', 's2']);
  });
  test('two services write it: neither loses the pause of the other, and one that ended stays away', () => {
    save('s1');
    // The other service, which has not read s1.
    save('s2');
    expect(load()).toEqual(['s1', 's2']);
    save('s1', false);
    save('s3');
    expect(load()).toEqual(['s2', 's3']);
    save('s2');
    expect(load()).toEqual(['s3', 's2']);
  });
  test('holds the newest thousand', () => {
    writeFileSync(file(), JSON.stringify({ version: 1, sessions: Array.from({ length: PAUSES_MAX }, (_, i) => `p${String(i)}`) }));
    save('s1');
    expect(load()).toHaveLength(PAUSES_MAX);
    expect([load()[0], load().at(-1)]).toEqual(['p1', 's1']);
  });
  test('missing: no pause', () => {
    expect(load()).toEqual([]);
    expect(logs).toEqual([]);
  });
  test('what is no id is dropped', () => {
    writeFileSync(file(), JSON.stringify({ version: 1, sessions: ['s1', '', 7, null, 's1', 's2'] }));
    expect(load()).toEqual(['s1', 's2']);
    writeFileSync(file(), JSON.stringify({ version: 1, sessions: { a: 1 } }));
    expect(load()).toEqual([]);
  });
  test('from a newer Herd: not overwritten', () => {
    writeFileSync(file(), JSON.stringify({ version: 2, sessions: ['s1'] }));
    expect(load()).toEqual([]);
    save('s2');
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ version: 2, sessions: ['s1'] });
  });
});
