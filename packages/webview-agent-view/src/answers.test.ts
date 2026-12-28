// @vitest-environment happy-dom
import { ANSWER_WORDS, EMPTY_HERD, undoText, UNDO_TEXT_MAX, type Agent, type AutoContinue, type OldAutoContinue } from '@herd/model';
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
