// @vitest-environment happy-dom
import { ANSWER_WORDS, AUTO_SENSITIVITIES, EMPTY_HERD, SENSITIVITY_WORDS, undoText, UNDO_TEXT_MAX, type Agent, type AutoContinue, type AutoStop, type OldAutoContinue } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AgentView } from './app.js';
import type { UiState, ViewMessage } from './messages.js';
import { STYLES } from './styles.js';

const NOW = 10_000_000;
const given = (id: string, over: Partial<AutoContinue> = {}): AutoContinue => ({ at: NOW, ruleId: 'take-recommended', scope: 'local', question: `Question ${id}?`, id, kind: 'dialog', answer: `Answer ${id}`, why: 'It is recommended.', ...over });
const session = (id: string, autoContinues: readonly (AutoContinue | OldAutoContinue)[], over: Partial<Agent> = {}): Agent => ({
  id, kind: 'session', sessionId: id, name: `Session ${id}`, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
  startedAt: NOW - 60_000, lastStepAt: NOW - 1_000, toolCalls: 3, errors: 0, recentSteps: [], activity: [], autoContinues, autoSincePrompt: autoContinues.length, undoReady: true, ...over,
});
const noMod = (id: string, autoContinues: readonly AutoContinue[]): Agent => {
  const { undoReady: _ready, ...rest } = session(id, autoContinues);
  return rest;
};

let view: AgentView;
let sent: ViewMessage[];
let ui: UiState;
beforeEach(() => {
  sent = [];
  ui = { grouping: 'flat', order: 'needs', filter: '', pinned: [], expanded: [], collapsedRepos: [], activeWithin: 'all', archivedOpen: false };
  view = new AgentView();
  view.post = (m) => { sent.push(m); };
  document.body.append(view);
});
afterEach(() => { view.remove(); });

async function show(agents: readonly Agent[], over: { readonly nowMs?: number; readonly connected?: boolean } = {}): Promise<void> {
  view.receive({ type: 'ui', ui });
  view.receive({ type: 'state', state: { ...EMPTY_HERD, agents: Object.fromEntries(agents.map((a) => [a.id, a])) }, setup: null, connected: true, answerFromView: false, nowMs: NOW, ...over });
  await view.updateComplete;
}
const all = (sel: string): HTMLElement[] => [...view.querySelectorAll<HTMLElement>(sel)];
const one = (sel: string): HTMLElement => {
  const [first, ...more] = all(sel);
  if (first === undefined || more.length > 0) throw new Error(`${String(all(sel).length)} of ${sel}`);
  return first;
};
const said = (e: Element): string => e.textContent.replace(/\s+/g, ' ').trim();
const buttons = (box: Element): string[] => [...box.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? said(b));
async function press(box: Element, name: string): Promise<void> {
  const found = [...box.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? said(b)) === name);
  if (found === undefined) throw new Error(`no ${name}`);
  found.focus();
  found.click();
  await view.updateComplete;
}
const textOf = (box: Element): HTMLTextAreaElement => {
  const found = box.querySelector('textarea');
  if (found === null) throw new Error('no text box');
  return found;
};
async function type(box: Element, value: string): Promise<void> {
  textOf(box).value = value;
  textOf(box).dispatchEvent(new Event('input', { bubbles: true }));
  await view.updateComplete;
}
const CARD = '.answers > .answer';

describe('the answered cards of the sidebar', () => {
  test('a card names the session, the question, the answer, why, and what Claude does', async () => {
    await show([session('s', [given('a')])]);
    for (const text of [ANSWER_WORDS.title, 'Session s', 'Question a?', 'Answer a', 'It is recommended. Your rule: take-recommended.', 'Claude goes on with it']) expect(said(one(CARD))).toContain(text);
    expect(buttons(one(CARD))).toEqual([ANSWER_WORDS.close, ANSWER_WORDS.undo]);
    expect(one(`${CARD} [data-act=auto-close]`).title).toBe(ANSWER_WORDS.closeHint);
  });

  test('gray and still, directly below the open question', async () => {
    await show([session('s', [given('a')], { question: 'Which size?', dialogQuestion: true, waitingSince: NOW })]);
    expect(one('.strip').nextElementSibling).toBe(one('.answers'));
    expect(STYLES).toMatch(/\.answer \{ border:1px solid var\(--line\);/);
    expect(one('.answers').querySelector('.st-needs-you')).toBeNull();
  });

  test('at most 3 over all sessions, newest first; the others are in the list of their session', async () => {
    ui = { ...ui, expanded: ['s'] };
    await show([session('s', [given('a', { at: 1 }), given('c', { at: 3 }), given('e', { at: 5 })]), session('t', [given('d', { at: 4 })])]);
    expect(all(`${CARD} .answer-q`).map(said)).toEqual(['Question e?', 'Question d?', 'Question c?']);
    const list = one('.rib[data-id="s"] .recent');
    expect(said(list)).toContain(ANSWER_WORDS.recent);
    expect(said(list)).toContain('Question a? → Answer a');
    expect(buttons(list)).toEqual([ANSWER_WORDS.undo]);
    expect(all('.rib[data-id="t"] .recent')).toEqual([]);
  });

  test('no answers: nothing', async () => {
    ui = { ...ui, expanded: ['s'] };
    await show([session('s', [])]);
    expect(all('.answers, .recent')).toEqual([]);
  });

  test('✕ closes the card in every view; the item stays in the list with its Undo', async () => {
    ui = { ...ui, expanded: ['s'] };
    await show([session('s', [given('a')])]);
    await press(one(CARD), ANSWER_WORDS.close);
    expect(sent).toContainEqual({ type: 'auto-close', sessionId: 's', answerId: 'a' });
    await show([session('s', [given('a', { closed: true })])]);
    expect(all(CARD)).toEqual([]);
    expect(buttons(one('.recent'))).toEqual([ANSWER_WORDS.undo]);
    expect(document.activeElement).toBe(one('.recent button'));
  });

  test('Undo opens the message; it is sent once, as changed', async () => {
    await show([session('s', [given('a')])]);
    await press(one(CARD), ANSWER_WORDS.undo);
    const box = textOf(one(CARD));
    expect(document.activeElement).toBe(box);
    expect([box.value, box.maxLength]).toEqual([undoText('Question a?', 'Answer a'), UNDO_TEXT_MAX]);
    expect(said(one(`label[for="${box.id}"]`))).toBe(ANSWER_WORDS.label);
    expect(buttons(one(CARD))).toEqual([ANSWER_WORDS.close, ANSWER_WORDS.send, ANSWER_WORDS.keep]);
    await type(one(CARD), 'Stop. Use SQLite.');
    await press(one(CARD), ANSWER_WORDS.send);
    await press(one(CARD), ANSWER_WORDS.send);
    const undos = (): ViewMessage[] => sent.filter((m) => m.type === 'auto-undo');
    expect(undos()).toEqual([{ type: 'auto-undo', sessionId: 's', answerId: 'a', text: 'Stop. Use SQLite.' }]);
    await show([session('s', [given('a')])], { nowMs: NOW + 6_000 });
    await press(one(CARD), ANSWER_WORDS.send);
    expect(undos()).toHaveLength(2);
  });

  test('the redraw of every second keeps the open box, its text and the focus', async () => {
    await show([session('s', [given('a')])]);
    await press(one(CARD), ANSWER_WORDS.undo);
    const box = textOf(one(CARD));
    await type(one(CARD), 'My words');
    await show([session('s', [given('a'), given('b')], { toolCalls: 9 })], { nowMs: NOW + 1_000 });
    expect(all(`${CARD} textarea`)).toEqual([box]);
    expect(box.value).toBe('My words');
    expect(document.activeElement).toBe(box);
  });

  test('what is typed in the box is never a key of the view', async () => {
    await show([session('s', [given('a')])]);
    await press(one(CARD), ANSWER_WORDS.undo);
    sent.length = 0;
    for (const key of ['o', 'g', 'p', 'a', '/', 'Enter']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      textOf(one(CARD)).dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(sent).toEqual([]);
  });

  test('Keep the answer and Escape close the box, keep the text, and send nothing', async () => {
    await show([session('s', [given('a')])]);
    await press(one(CARD), ANSWER_WORDS.undo);
    await type(one(CARD), 'My words');
    await press(one(CARD), ANSWER_WORDS.keep);
    expect(document.activeElement).toBe(one(`${CARD} [data-act=undo-open]`));
    await press(one(CARD), ANSWER_WORDS.undo);
    expect(textOf(one(CARD)).value).toBe('My words');
    textOf(one(CARD)).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await view.updateComplete;
    expect(buttons(one(CARD))).toEqual([ANSWER_WORDS.close, ANSWER_WORDS.undo]);
    expect(sent.filter((m) => m.type !== 'ui')).toEqual([]);
  });

  test.each([[' ', false], ['/clear', true]])('the text %j cannot be sent', async (value, hint) => {
    await show([session('s', [given('a')])]);
    await press(one(CARD), ANSWER_WORDS.undo);
    await type(one(CARD), value);
    await press(one(CARD), ANSWER_WORDS.send);
    expect(sent.filter((m) => m.type === 'auto-undo')).toEqual([]);
    expect(said(one(CARD)).includes(ANSWER_WORDS.noCommand)).toBe(hint);
  });

  test('Undoing has no buttons and keeps the focus; then the item says Undone', async () => {
    ui = { ...ui, expanded: ['s'] };
    await show([session('s', [given('a')])]);
    await press(one(CARD), ANSWER_WORDS.undo);
    await press(one(CARD), ANSWER_WORDS.send);
    await show([session('s', [given('a', { undoing: true })])]);
    expect(said(one(`${CARD} .answer-title`))).toBe(ANSWER_WORDS.undoing);
    expect(said(one(CARD))).toContain('Claude is undoing the work that used "Answer a"');
    expect(buttons(one(CARD))).toEqual([]);
    expect(one(CARD).contains(document.activeElement)).toBe(true);
    await show([session('s', [given('a', { undone: true })])]);
    expect(all(CARD)).toEqual([]);
    expect(said(one('.recent'))).toContain(ANSWER_WORDS.undone);
    expect(buttons(one('.recent'))).toEqual([]);
  });

  test('with no mod the message is copied, and the service is told which text to expect', async () => {
    await show([noMod('s', [given('a')])]);
    await press(one(CARD), ANSWER_WORDS.undo);
    expect(said(one(`${CARD} label`))).toBe(ANSWER_WORDS.copyLabel);
    await press(one(CARD), ANSWER_WORDS.copy);
    const text = undoText('Question a?', 'Answer a');
    expect(sent.filter((m) => m.type !== 'ui')).toEqual([{ type: 'copy', text }, { type: 'auto-undo', sessionId: 's', answerId: 'a', text }]);
    expect(said(one(CARD))).toContain(ANSWER_WORDS.copied);
  });

  test("the question's words name no file and hide nothing, in the box and in the copy", async () => {
    await show([noMod('s', [given('a', { question: 'Use @src/x.ts or "y"?\u001b[31m' })])]);
    await press(one(CARD), ANSWER_WORDS.undo);
    const text = textOf(one(CARD)).value;
    expect(text).toContain('"Use @ src/x.ts or \'y\'?\uFFFD[31m"');
    await press(one(CARD), ANSWER_WORDS.copy);
    expect(sent.filter((m) => m.type === 'copy')).toEqual([{ type: 'copy', text }]);
  });

  test('without the service nothing can be sent or closed', async () => {
    await show([session('s', [given('a')])]);
    await press(one(CARD), ANSWER_WORDS.undo);
    await show([session('s', [given('a')])], { connected: false });
    await press(one(CARD), ANSWER_WORDS.send);
    await press(one(CARD), ANSWER_WORDS.close);
    expect(sent.filter((m) => m.type !== 'ui')).toEqual([]);
  });

  test('a new answer and an undo are read out once; those of the start are not', async () => {
    const news = (): string => said(one('.answer-news'));
    await show([session('s', [given('a')])]);
    expect(one('.answer-news').getAttribute('role')).toBe('status');
    expect(news()).toBe('');
    await show([session('s', [given('a'), given('b')])]);
    expect(news()).toBe('Answered for you: Question b? Answer b');
    await show([session('s', [given('a', { undoing: true }), given('b')])]);
    expect(news()).toBe('Claude is undoing the work that used "Answer a"');
  });
});

describe('the decision behind an answer or a stop', () => {
  const WHY = 'It is recommended. Your rule: take-recommended.';
  const STOPPED = 'Stopped by the word "overwrite".';
  const levelled = (id: string, over: Partial<AutoContinue> = {}): AutoContinue => given(id, { sensitivity: 'strict', ...over });
  const stop = (id: string, over: Partial<AutoStop> = {}): AutoStop => ({ id, at: NOW, kind: 'dialog', question: `Question ${id}?`, stop: { by: 'word', word: 'overwrite', ruleId: 'next-stage' }, scope: 'user', sensitivity: 'strict', ...over });
  const byAgent = (id: string): AutoStop => ({ id, at: NOW, kind: 'chat', question: `Question ${id}?`, stop: { by: 'agent', why: 'It <b>deletes</b> a table.' } });
  const reason = (box: Element): HTMLButtonElement => {
    const found = box.querySelector('button[data-act=why]');
    if (!(found instanceof HTMLButtonElement)) throw new Error('the reason is no button');
    return found;
  };
  const picker = (): HTMLSelectElement => {
    const found = one('select[data-act=level]');
    if (!(found instanceof HTMLSelectElement)) throw new Error('no picker');
    return found;
  };
  const levels = (): ViewMessage[] => sent.filter((m) => m.type === 'auto-sensitivity');
  const open = async (box: Element): Promise<void> => {
    reason(box).focus();
    reason(box).click();
    await view.updateComplete;
  };
  const pick = async (level: string): Promise<void> => {
    picker().focus();
    picker().value = level;
    picker().dispatchEvent(new Event('change', { bubbles: true }));
    await view.updateComplete;
  };
  const escape = async (from: Element): Promise<void> => {
    from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await view.updateComplete;
  };

  test('the reason is a button that opens the rule, the level and a native list', async () => {
    await show([session('s', [levelled('a', { sensitivity: 'balanced' })])]);
    expect(said(reason(one(CARD)))).toContain(WHY);
    expect(reason(one(CARD)).getAttribute('aria-expanded')).toBe('false');
    expect(all('select[data-act=level]')).toEqual([]);
    await open(one(CARD));
    expect(reason(one(CARD)).getAttribute('aria-expanded')).toBe('true');
    expect(said(one(`${CARD} .decision`))).toContain('Your rule: take-recommended');
    expect(picker().value).toBe('balanced');
    expect([...picker().options].map((o) => [o.value, said(o)])).toEqual(AUTO_SENSITIVITIES.map((level) => [level, SENSITIVITY_WORDS[level].name]));
    expect(said(picker().labels[0] ?? picker())).toContain('Sensitivity');
    await open(one(CARD));
    expect(all('.decision')).toEqual([]);
  });

  test('a pick sends the item and the level; every pick goes out', async () => {
    await show([session('s', [levelled('a')])]);
    await open(one(CARD));
    await pick('balanced');
    await pick('relaxed');
    expect(levels()).toEqual([{ type: 'auto-sensitivity', sessionId: 's', itemId: 'a', sensitivity: 'balanced' }, { type: 'auto-sensitivity', sessionId: 's', itemId: 'a', sensitivity: 'relaxed' }]);
  });

  test('the pick stays while the service works, also through a redraw; then the list shows what the file has', async () => {
    await show([session('s', [levelled('a')])]);
    await open(one(CARD));
    await pick('relaxed');
    await show([session('s', [levelled('a')])], { nowMs: NOW + 1_000 });
    expect(picker().value).toBe('relaxed');
    expect(document.activeElement).toBe(picker());
    await show([session('s', [levelled('a', { sensitivity: 'relaxed' })])], { nowMs: NOW + 2_000 });
    expect(picker().value).toBe('relaxed');
    await show([session('s', [levelled('a', { sensitivity: 'balanced' })])], { nowMs: NOW + 3_000 });
    expect(picker().value).toBe('balanced');
  });

  test('the picker says what its level gives up, also right after a pick', async () => {
    const described = (): string[] => (picker().getAttribute('aria-describedby') ?? '').split(' ').map((id) => said(one(`[id="${id}"]`)));
    await show([session('s', [levelled('a', { scope: 'project' })])]);
    await open(one(CARD));
    for (const level of AUTO_SENSITIVITIES) {
      await pick(level);
      expect(described()).toEqual([SENSITIVITY_WORDS[level].hint, ANSWER_WORDS.shared]);
    }
    await show([session('s', [levelled('a')])], { nowMs: NOW + 7_000 });
    expect(described()).toEqual([SENSITIVITY_WORDS.strict.hint]);
  });

  test('a refused pick says why and goes back; the same refusal again goes back too', async () => {
    const refused = levelled('a', { levelRefused: 'gone' });
    const note = 'The level did not change: the rule is gone or was changed.';
    await show([session('s', [levelled('a')])]);
    await open(one(CARD));
    const say = one(`${CARD} .level-note`);
    expect([say.getAttribute('role'), said(say)]).toEqual(['status', '']);
    await pick('relaxed');
    await show([session('s', [refused])], { nowMs: NOW + 1_000 });
    expect([picker().value, said(say)]).toEqual(['strict', note]);
    await pick('relaxed');
    expect([picker().value, said(say)]).toEqual(['relaxed', '']);
    await show([session('s', [refused])], { nowMs: NOW + 7_000 });
    expect([picker().value, said(say)]).toEqual(['strict', note]);
    await open(one(CARD));
    expect(said(one(CARD))).toContain(note);
  });

  test('a rule that is not in use says so, and the list goes back', async () => {
    await show([session('s', [levelled('a')])]);
    await open(one(CARD));
    await pick('relaxed');
    await show([session('s', [levelled('a', { levelRefused: 'inactive' })])], { nowMs: NOW + 1_000 });
    expect([picker().value, said(one(`${CARD} .level-note`))]).toEqual(['strict', 'The level did not change: this rule is off, or another rule with its id is in use.']);
  });

  test('a level of a later service shows as Strict, and the sidebar still draws', async () => {
    await show([session('s', [Object.assign(levelled('a'), { sensitivity: 'loose' })])]);
    await open(one(CARD));
    expect(picker().value).toBe('strict');
    expect(said(one(`${CARD} .decision`))).toContain(SENSITIVITY_WORDS.strict.hint);
  });

  test('Escape closes the decision, gives the focus back to the reason, and is no key of the view', async () => {
    ui = { ...ui, filter: 'Session' };
    await show([session('s', [levelled('a')])]);
    for (const from of [picker, () => reason(one(CARD))]) {
      await open(one(CARD));
      picker().focus();
      sent.length = 0;
      await escape(from());
      expect(all('.decision')).toEqual([]);
      expect(document.activeElement).toBe(reason(one(CARD)));
      expect(sent).toEqual([]);
    }
  });

  test('only a project rule says that its file is shared', async () => {
    await show([session('s', [levelled('a', { scope: 'project' })])]);
    await open(one(CARD));
    expect(said(one(`${CARD} .decision`))).toContain('This file is shared through git.');
    await show([session('s', [levelled('a', { scope: 'local' })])]);
    expect(said(one(`${CARD} .decision`))).not.toContain('git');
  });

  test('without the service no level is sent, and the list goes back', async () => {
    await show([session('s', [levelled('a')])]);
    await open(one(CARD));
    await show([session('s', [levelled('a')])], { connected: false });
    await pick('relaxed');
    expect(levels()).toEqual([]);
    expect(picker().value).toBe('strict');
  });

  test.each([
    ['a new level', { sensitivity: 'relaxed' }, ''],
    ['a refusal', { levelRefused: 'gone' }, 'The level did not change: the rule is gone or was changed.'],
  ] as const)('a pick without the service says so; %s takes the place of that note', async (_name, change, after) => {
    const note = (): string => said(one(`${CARD} .level-note`));
    await show([session('s', [levelled('a')])], { connected: false });
    await open(one(CARD));
    await pick('relaxed');
    expect(note()).toBe('Could not change the level (herd-offline).');
    await show([session('s', [levelled('a')])]);
    expect(note()).toBe('Could not change the level (herd-offline).');
    await show([session('s', [levelled('a', change)])]);
    expect(note()).toBe(after);
    await show([session('s', [levelled('a')])]);
    expect(note()).toBe('');
  });

  test('a pick that cannot be sent also ends the one before it, which was sent', async () => {
    await show([session('s', [levelled('a')])]);
    await open(one(CARD));
    await pick('relaxed');
    await show([session('s', [levelled('a')])], { connected: false, nowMs: NOW + 1_000 });
    await pick('balanced');
    expect([picker().value, said(one(`${CARD} .level-note`))]).toEqual(['strict', 'Could not change the level (herd-offline).']);
  });

  test('a new pick clears the note that nothing was sent', async () => {
    await show([session('s', [levelled('a')])], { connected: false });
    await open(one(CARD));
    await pick('relaxed');
    await show([session('s', [levelled('a')])]);
    await pick('balanced');
    expect(said(one(`${CARD} .level-note`))).toBe('');
    await show([session('s', [levelled('a')])], { nowMs: NOW + 7_000 });
    expect(said(one(`${CARD} .level-note`))).toBe('');
  });

  test('a screen reader knows the places of the notes before a note comes', async () => {
    const style = document.createElement('style');
    style.textContent = STYLES;
    document.head.append(style);
    try {
      await show([session('s', [levelled('a')])]);
      await press(one(CARD), ANSWER_WORDS.undo);
      const places = all(`${CARD} [role=status]`);
      // Only `display` takes a place out of the page. An empty one is out of the flow, so it leaves no gap.
      expect(places.map((e) => [said(e), getComputedStyle(e).display, getComputedStyle(e).position])).toEqual([['', 'block', 'absolute'], ['', 'block', 'absolute']]);
    } finally {
      style.remove();
    }
  });

  test('a stopped card: Left for you, the question, the word, the rule and its level, the list and a close button', async () => {
    await show([session('s', [], { autoStops: [stop('x')] })]);
    const card = one(CARD);
    expect(said(one(`${CARD} .answer-title`))).toBe('Left for you');
    expect(card.getAttribute('aria-label')).toBe('Left for you: Question x?');
    for (const text of ['Session s', 'Question x?', STOPPED, 'Your rule: next-stage · Sensitivity: Strict']) expect(said(card)).toContain(text);
    expect(said(card)).not.toContain(ANSWER_WORDS.title);
    expect(all(`${CARD} .answer-a`)).toEqual([]);
    expect(all(`${CARD} [data-act=undo-open]`)).toEqual([]);
    expect(one(`${CARD} [data-act=auto-close]`).title).toBe('Close');
    await open(card);
    await pick('balanced');
    expect(levels()).toEqual([{ type: 'auto-sensitivity', sessionId: 's', itemId: 'x', sensitivity: 'balanced' }]);
    await press(card, ANSWER_WORDS.close);
    expect(sent).toContainEqual({ type: 'auto-close', sessionId: 's', answerId: 'x' });
  });

  test('a closed stop is in the list with its reason, and keeps the focus', async () => {
    ui = { ...ui, expanded: ['s'] };
    await show([session('s', [], { autoStops: [stop('x')] })]);
    await press(one(CARD), ANSWER_WORDS.close);
    await show([session('s', [], { autoStops: [stop('x', { closed: true })] })]);
    expect(all(CARD)).toEqual([]);
    expect(said(one('.recent .answer-q'))).toBe('Left for you: Question x?');
    expect(document.activeElement).toBe(reason(one('.recent')));
  });

  test('an open decision goes with its item to the list, with the focus', async () => {
    ui = { ...ui, expanded: ['s'] };
    await show([session('s', [levelled('a')])]);
    await open(one(CARD));
    picker().focus();
    await show([session('s', [levelled('a', { closed: true })])]);
    expect(document.activeElement).toBe(one('.recent select[data-act=level]'));
  });

  test('a stop by the agent is only in the list, with its reason as text and the fixed sentence', async () => {
    ui = { ...ui, expanded: ['s'] };
    await show([session('s', [], { autoStops: [byAgent('g')] })]);
    expect(all(CARD)).toEqual([]);
    const row = one('.recent-i');
    expect(row.getAttribute('aria-label')).toBe('Left for you: Question g?');
    for (const text of ['Left for you: Question g?', 'It <b>deletes</b> a table.', 'Sensitivity does not change this.']) expect(said(row)).toContain(text);
    expect(row.querySelector('b')).toBeNull();
    expect(buttons(row)).toEqual([]);
  });

  test('an answer with no level is drawn as before: its reason is text', async () => {
    ui = { ...ui, expanded: ['s'] };
    await show([session('s', [given('a'), { at: 1, ruleId: 'old', scope: 'user', question: 'Old?' }])]);
    expect(said(one(`${CARD} .answer-why`))).toBe(WHY);
    expect(all('[data-act=why], .level-note, .decision')).toEqual([]);
    expect(said(one('.recent-i'))).toBe('Old?');
  });

  test('a new stop is read out once with its reason; those of the start are not', async () => {
    const news = (): string => said(one('.answer-news'));
    await show([session('s', [], { autoStops: [stop('x')] })]);
    expect(news()).toBe('');
    await show([session('s', [], { autoStops: [stop('x'), stop('y')] })]);
    expect(news()).toBe(`Left for you: Question y? ${STOPPED}`);
    await show([session('s', [], { autoStops: [stop('x'), stop('y'), byAgent('g')] })]);
    expect(news()).toBe('Left for you: Question g? It <b>deletes</b> a table.');
  });
});
