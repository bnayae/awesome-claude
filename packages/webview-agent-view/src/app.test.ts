// @vitest-environment happy-dom
import { AGENT_STATE_GLYPH, AGENT_STATE_HINT, AGENT_STATE_LABEL, AUTO_WAIT_WORDS, DOCS_WORDS, EMPTY_HERD, formatClock, GLYPH, HERD_DOCS, type Agent, type ChromeInfo, type HerdState, type MinuteDetail, type SessionTask, type Timeline } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AgentView, motion } from './app.js';
import type { HostMessage, ViewMessage } from './messages.js';
import { OPEN_WAIT_MS } from './profile-picker.js';
import { STYLES } from './styles.js';

const NOW = 10_000_000;
function agent(id: string, over: Partial<Agent> = {}): Agent {
  return {
    id, kind: 'session', sessionId: id, name: `Session ${id}`, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
    startedAt: NOW - 60_000, lastStepAt: NOW - 1_000, toolCalls: 3, errors: 0, recentSteps: ['Read: a.ts', 'Edit: a.ts'], activity: [], currentStep: 'Edit: a.ts', ...over,
  };
}
function herd(agents: Agent[], extra: Partial<HerdState> = {}): HerdState {
  return { ...EMPTY_HERD, agents: Object.fromEntries(agents.map((a) => [a.id, a])), sources: Object.fromEntries(agents.map((a) => [a.id, 'hook' as const])), ...extra };
}
const stateMsg = (state: HerdState, over: Partial<Extract<HostMessage, { type: 'state' }>> = {}): HostMessage => ({ type: 'state', state, setup: null, connected: true, answerFromView: false, nowMs: NOW, setupHiddenAt: null, readyAcknowledged: false, setupCommands: [], legacyCommands: [], quietAfterMs: 25_000, badge: null, extras: { actions: {}, openers: {}, avatars: {}, stats: [] }, archived: {}, ...over });

let view: AgentView;
let sent: ViewMessage[];
let reduce = false;

beforeEach(() => {
  sent = [];
  reduce = false;
  motion.reduced = () => reduce;
  view = new AgentView();
  view.post = (m) => { sent.push(m); };
  document.body.append(view);
});
afterEach(() => {
  view.remove();
});

async function show(...messages: unknown[]): Promise<void> {
  for (const m of messages) view.receive(m);
  await view.updateComplete;
}
const q = (sel: string): Element | null => view.querySelector(sel);
const qa = (sel: string): Element[] => [...view.querySelectorAll(sel)];
function click(sel: string): void {
  const el = q(sel);
  if (!(el instanceof HTMLElement)) throw new Error(`no element ${sel}`);
  el.click();
}
const text = (sel: string): string => (q(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();

const baseUi = { grouping: 'flat', order: 'needs', filter: '', pinned: [], expanded: [], collapsedRepos: [] };
const waiting = agent('w', { question: 'Allow Bash: rm -rf dist?', waitingSince: NOW - 35_000 });

describe('the Docs link', () => {
  test('is in the header, also with no service, and names its section, not an address', async () => {
    for (const connected of [true, false]) {
      sent = [];
      await show(stateMsg(herd([agent('a')]), { connected }));
      const link = q('.vh > [data-act=docs]');
      expect([link?.textContent, link?.getAttribute('aria-label'), link?.getAttribute('title')]).toEqual([DOCS_WORDS.label, DOCS_WORDS.name, DOCS_WORDS.name]);
      expect(document.activeElement).toBe(document.body);
      expect(sent).toEqual([]);
      click('.vh > [data-act=docs]');
      expect(sent).toEqual([{ type: 'open-docs', section: 'agents' }]);
    }
    expect(HERD_DOCS.agents).toMatch(/\/extensions\/herd\/README\.md#agents$/);
  });
});

describe('needs-you strip', () => {
  test('shows the waiting agent and its question', async () => {
    await show(stateMsg(herd([waiting, agent('r')])));
    expect(text('.strip')).toContain('Session w');
    expect(text('.strip')).toContain('Allow Bash: rm -rf dist?');
  });

  test('each ribbon shows its state glyph from the tokens', async () => {
    await show(stateMsg(herd([waiting, agent('r')])));
    expect(text('.rib[data-id="w"] .ico .g')).toBe(AGENT_STATE_GLYPH['needs-you']);
    expect(text('.rib[data-id="r"] .ico .g')).toBe(AGENT_STATE_GLYPH.running);
  });

  test('no Allow/Deny while answering from the view is off', async () => {
    await show(stateMsg(herd([waiting])), { type: 'permission', requestId: 'p1', sessionId: 'w', question: 'Allow Bash: rm -rf dist?', detail: '{"command":"rm -rf dist"}' });
    expect(qa('.strip [data-act=allow]')).toHaveLength(0);
    expect(qa('.strip [data-act=open-chat]')).toHaveLength(1);
  });

  test('Allow/Deny with a permission and the setting on; full detail shown; gone after cancel', async () => {
    await show(stateMsg(herd([waiting]), { answerFromView: true }), { type: 'permission', requestId: 'p1', sessionId: 'w', question: 'q', detail: '{"command":"rm -rf dist"}' });
    expect(text('.strip .detail')).toContain('rm -rf dist');
    click('.strip [data-act=allow]');
    expect(sent).toContainEqual({ type: 'answer', requestId: 'p1', behavior: 'allow' });
    await show({ type: 'permission-cancel', requestId: 'p1' });
    expect(qa('.strip [data-act=allow]')).toHaveLength(0);
  });

  test('Monitor opens the session monitor in the external browser; Open chat stays', async () => {
    await show(stateMsg(herd([agent('a1', { sessionId: 's1', question: 'Which font?', waitingSince: NOW - 35_000 })])));
    expect(text('.strip [data-act=open-monitor]')).toBe('Monitor ↗');
    expect(q('.strip [data-act=open-monitor]')?.getAttribute('title')).toBe('Monitor in browser');
    click('.strip [data-act=open-monitor]');
    expect(sent.filter((m) => m.type === 'open-monitor')).toStrictEqual([{ type: 'open-monitor', agentId: 'a1' }]);
    expect(qa('.strip [data-act=open-chat]')).toHaveLength(1);
  });

  test('a waiting session row carries the hand on its state icon; a row that does not wait has none', async () => {
    await show(stateMsg(herd([waiting, agent('r')])));
    expect(text('.rib[data-id="w"] .ico .wm')).toBe(GLYPH.waitMark);
    expect(text('.rib[data-id="w"] .ico .g')).toBe(AGENT_STATE_GLYPH['needs-you']);
    // The tooltip is as before: it already says the session waits ('the state icon says the token label and its explanation').
    expect(q('.rib[data-id="w"] .ico')?.getAttribute('title')).toBe(`${AGENT_STATE_LABEL['needs-you']}: ${AGENT_STATE_HINT['needs-you']}`);
    expect(qa('.rib[data-id="r"] .ico .wm')).toHaveLength(0);
    expect(qa('.strip .ico .wm')).toHaveLength(1);
    expect(STYLES).toContain('.ico > .wm');
  });

  test('an ended session that still holds its question carries no hand', async () => {
    // Ending a session keeps `question` in memory (the model's `end`); the row then shows as idle, shipped or failed.
    await show(stateMsg(herd([], { history: [agent('e', { endedAt: NOW - 5_000, question: 'Allow?' })], pids: { e: 4242 } })));
    expect(qa('.rib[data-id="e"] .ico')).toHaveLength(1);
    expect(qa('.rib[data-id="e"] .ico .wm')).toHaveLength(0);
  });
});

describe('the countdown line in the strip', () => {
  const autoWait = { id: 'w1', openedAt: NOW, endsAt: NOW + 90_000 };
  const dialog = (over: Partial<Agent> = {}): Agent => agent('w', { question: 'Which color?', dialogQuestion: true, waitingSince: NOW, autoWait, ...over });
  const { autoWait: _wait, ...withoutWait } = dialog();
  const at = (nowMs: number, ...agents: Agent[]): HostMessage => stateMsg(herd(agents), { nowMs });
  const el = (sel: string): HTMLElement => {
    const found = q(sel);
    if (!(found instanceof HTMLElement)) throw new Error(`no element ${sel}`);
    return found;
  };
  const HOLD = '.strip [data-act=auto-hold]';
  const ringOf = (): { ms: number; at: number } => {
    const { style } = el('.strip .auto-spin');
    return { ms: parseFloat(style.getPropertyValue('--ring-ms')), at: parseFloat(style.getPropertyValue('--ring-at')) };
  };
  const left = (): number => 1 + ringOf().at / ringOf().ms;

  test('shows only while a rule may answer, under the question; the bob stands still meanwhile', async () => {
    await show(at(NOW, withoutWait));
    expect(q('.auto-wait')).toBeNull();
    await show(at(NOW, dialog()));
    expect(text('.strip .auto-text')).toBe(AUTO_WAIT_WORDS.line);
    expect(text(HOLD)).toBe(AUTO_WAIT_WORDS.hold);
    expect(el('.strip .ap').compareDocumentPosition(el('.strip .auto-wait')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q('.strip .sr.counting .st-needs-you')).not.toBeNull();
    expect(q('.rib.counting .st-needs-you')).not.toBeNull();
    expect(STYLES).toContain('.motion .counting .st-needs-you .g { animation:none; }');
  });

  test('the ring runs once by CSS from the clock of the message; the next seconds do not touch it', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    try {
      await show(at(NOW + 30_000, dialog()));
      expect(ringOf()).toEqual({ ms: 90_000, at: -30_000 });
      const was = el('.strip .auto-spin');
      vi.advanceTimersByTime(1_000);
      await show(at(NOW + 31_000, dialog({ toolCalls: 4 })));
      expect(el('.strip .auto-spin')).toBe(was);
      expect(ringOf()).toEqual({ ms: 90_000, at: -30_000 });
      // The clock jumped, as after a sleep.
      vi.advanceTimersByTime(1_000);
      await show(at(NOW + 60_000, dialog()));
      expect(ringOf()).toEqual({ ms: 90_000, at: -60_000 });
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([['shorter', 30_000], ['longer', 600_000]])('an end that moves to a %s time: the ring goes on from its place', async (_name, ms) => {
    await show(at(NOW + 9_000, dialog()), at(NOW + 9_000, dialog({ autoWait: { ...autoWait, endsAt: NOW + ms } })));
    expect(left()).toBeCloseTo(0.9);
    expect(ringOf().ms + ringOf().at).toBeCloseTo(ms - 9_000);
  });

  test('the seconds are only in the tooltip, and gone once the time is over', async () => {
    await show(at(NOW + 30_500, dialog()));
    expect(el('.strip .auto-say').title).toBe('60 s left');
    expect(text('.strip .auto-wait')).not.toMatch(/\d/);
    await show(at(NOW + 95_000, dialog()));
    expect(el('.strip .auto-say').hasAttribute('title')).toBe(false);
    expect(left()).toBeLessThanOrEqual(0);
  });

  test('a screen reader hears each wait once, in a region that was there before', async () => {
    await show(at(NOW, agent('r')));
    const said = el('[role=status].said');
    expect(said.textContent.trim()).toBe('');
    const added: string[] = [];
    const watch = new MutationObserver((records) => { for (const r of records) for (const n of r.addedNodes) if (n instanceof HTMLElement && n.textContent.trim() !== '') added.push(n.textContent); });
    watch.observe(said, { subtree: true, childList: true, characterData: true });
    const flush = async (...messages: unknown[]): Promise<void> => { for (const m of messages) await show(m); };
    await flush(at(NOW, dialog()), at(NOW + 1_000, dialog()), { ...at(NOW + 2_000, dialog()), connected: false }, at(NOW + 3_000, dialog()));
    await Promise.resolve();
    expect(el('[role=status].said')).toBe(said);
    expect(added).toEqual([AUTO_WAIT_WORDS.line]);
    // Another session asks too: only the new one is read.
    const other = agent('b', { question: 'Which font?', dialogQuestion: true, waitingSince: NOW, autoWait: { ...autoWait, id: 'w2' } });
    await flush(at(NOW + 4_000, dialog(), other));
    await Promise.resolve();
    expect(added).toEqual([AUTO_WAIT_WORDS.line, AUTO_WAIT_WORDS.line]);
    expect(said.getAttribute('aria-atomic')).toBe('false');
    // A wait that is over is not in the region.
    await flush(at(NOW + 5_000, withoutWait));
    expect(said.textContent.trim()).toBe('');
    watch.disconnect();
    expect(q('.strip [role=status]')).toBeNull();
    expect(q('.strip .auto-ring')?.getAttribute('aria-hidden')).toBe('true');
  });

  test('a wait that was over before the service went is not announced', async () => {
    const said = (): string => el('[role=status].said').textContent.trim();
    await show(at(NOW, dialog()));
    expect(said()).toBe(AUTO_WAIT_WORDS.line);
    await show(at(NOW + 1_000, withoutWait));
    expect(said()).toBe('');
    await show({ ...at(NOW + 2_000, withoutWait), connected: false });
    expect(said()).toBe('');
    await show({ ...at(NOW + 3_000, withoutWait), connected: false });
    expect(said()).toBe('');
  });

  test('when the wait ends the line fades and keeps its height until the question changes', async () => {
    await show(at(NOW + 1_000, dialog()));
    expect(q('.strip .auto-wait.gone')).toBeNull();
    await show(at(NOW + 2_000, withoutWait));
    expect(q('.strip .auto-wait.gone')).not.toBeNull();
    expect(q('.counting')).toBeNull();
    expect(STYLES).toMatch(/\.auto-wait \{ height:24px;/);
    expect(STYLES).toMatch(/\.auto-wait\.gone \{ opacity:0; visibility:hidden;/);
    await show(at(NOW + 3_000, { ...withoutWait, question: 'Which size?' }));
    expect(q('.auto-wait')).toBeNull();
  });

  test('without the service nothing will answer: the line goes, and is back with the connection', async () => {
    await show(at(NOW, dialog()));
    await show({ ...at(NOW + 1_000, dialog()), connected: false });
    expect(q('.strip .auto-wait.gone')).not.toBeNull();
    await show(at(NOW + 2_000, dialog()));
    expect(q('.strip .auto-wait.gone')).toBeNull();
    expect(q('.strip .auto-wait')).not.toBeNull();
  });

  test('back after a lost connection, a ring whose end had moved goes on from its place', async () => {
    const long = dialog({ autoWait: { ...autoWait, endsAt: NOW + 600_000 } });
    await show(at(NOW + 45_000, dialog()));
    await show(at(NOW + 45_000, long));
    const was = ringOf();
    await show({ ...at(NOW + 45_000, long), connected: false });
    await show(at(NOW + 45_000, long));
    expect(ringOf()).toEqual(was);
    expect(left()).toBeCloseTo(0.5);
  });

  test("I'll answer sends the hold once; the button works again when nothing came of it", async () => {
    await show(at(NOW, dialog()));
    click(HOLD);
    click(HOLD);
    await view.updateComplete;
    const holds = (): ViewMessage[] => sent.filter((m) => m.type === 'auto-hold');
    expect(holds()).toEqual([{ type: 'auto-hold', sessionId: 'w', waitId: 'w1' }]);
    expect(el(HOLD).getAttribute('aria-disabled')).toBe('true');
    await show(at(NOW + 6_000, dialog()));
    expect(el(HOLD).hasAttribute('aria-disabled')).toBe(false);
    click(HOLD);
    expect(holds()).toHaveLength(2);
  });

  test('a real button with a focus ring; the keyboard focus moves to the question when it goes', async () => {
    await show(at(NOW, dialog()));
    const button = el(HOLD);
    expect(button).toBeInstanceOf(HTMLButtonElement);
    expect(STYLES).toContain('.auto-hold:focus-visible');
    button.focus();
    await show(at(NOW + 1_000, dialog()));
    expect(document.activeElement).toBe(button);
    await show(at(NOW + 2_000, withoutWait));
    expect(document.activeElement).toBe(el('.strip .ap'));
  });

  test('the focus stays with its session when the rows change places', async () => {
    const other = agent('b', { question: 'Which font?', dialogQuestion: true, waitingSince: NOW - 5_000, autoWait: { ...autoWait, id: 'w2' } });
    await show(at(NOW, dialog()));
    el(HOLD).focus();
    await show(at(NOW + 1_000, dialog(), other));
    expect(qa(HOLD)).toHaveLength(2);
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement)) throw new Error('no focus');
    focused.click();
    expect(sent).toContainEqual({ type: 'auto-hold', sessionId: 'w', waitId: 'w1' });
  });

  test('reduced motion: four still steps and no fade', () => {
    expect(STYLES).toContain('@media (prefers-reduced-motion: reduce) { .auto-ring .arc { animation-timing-function:steps(4, end); } .auto-wait, .auto-wait.gone { transition:none; } }');
  });
});

describe('ribbons', () => {
  test('click expands a session to chips for what was reported: no tool calls, no steps', async () => {
    await show(stateMsg(herd([agent('a', { tasks: { done: 1, total: 4 }, errors: 2 })])));
    click('.rib[data-id="a"] .l1');
    await view.updateComplete;
    expect(qa('.rib[data-id="a"] .det .ch').map((c) => c.getAttribute('title'))).toEqual(['Branch main', 'Tasks: 1 of 4 done', 'Errors']);
    expect(text('.rib[data-id="a"]')).not.toContain('⚙');
    expect(qa('.rib[data-id="a"] .det .tl')).toHaveLength(0);
    expect(sent.at(-1)).toMatchObject({ type: 'ui', ui: { expanded: ['a'] } });
  });

  test('no Sessions/Agents segment is rendered, and the s key does nothing', async () => {
    await show(stateMsg(herd([agent('s')])));
    expect(qa('.vh .seg button').map((b) => b.textContent)).toEqual(['By repo', 'Flat']);
    const before = sent.length;
    const e = new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true });
    view.dispatchEvent(e);
    await view.updateComplete;
    expect(e.defaultPrevented).toBe(false);
    expect(sent).toHaveLength(before);
  });

  test('nothing reported, nothing drawn: no zero chips, no empty sparkline, no labels', async () => {
    await show(stateMsg(herd([agent('a', { toolCalls: 0, recentSteps: [], place: { kind: 'branch', name: '', path: '/r' } })])), { type: 'ui', ui: { ...baseUi, grouping: 'repo', expanded: ['a'] } });
    expect(qa('.rib[data-id="a"] .det .ch')).toHaveLength(0);
    expect(qa('.rib[data-id="a"] .det .spark')).toHaveLength(0);
    expect(qa('.rib[data-id="a"] .det .tl')).toHaveLength(0);
    // Without a claude.ai page, nothing follows the note.
    expect(text('.rib[data-id="a"] .det')).toBe('Nothing reported yet.');
  });

  test('Stop is in the Open ▾ menu where the host actions offer it (background sessions)', async () => {
    const extras = { actions: { bg: [{ id: 'herd.stop', label: 'Stop', danger: true }], in: [] }, openers: {}, avatars: {}, stats: [] };
    await show(stateMsg(herd([agent('bg'), agent('in')], { kinds: { bg: 'background', in: 'interactive' } }), { extras }));
    click('.rib[data-id="bg"] [data-act=menu]');
    await view.updateComplete;
    expect(qa('.rib[data-id="bg"] .menu [data-action="herd.stop"]')).toHaveLength(1);
    click('.rib[data-id="in"] [data-act=menu]');
    await view.updateComplete;
    expect(qa('.rib[data-id="in"] .menu [data-action="herd.stop"]')).toHaveLength(0);
  });

  test('60 agents with long names render one line each', async () => {
    const many = Array.from({ length: 60 }, (_, i) => agent(`a${String(i)}`, { name: 'n'.repeat(200) }));
    await show(stateMsg(herd(many)));
    expect(qa('.rib')).toHaveLength(60);
    expect(qa('.rib .l2')).toHaveLength(0);
    expect(STYLES).toMatch(/\.name\s*\{[^}]*text-overflow:\s*ellipsis/);
  });
});

describe('header', () => {
  test('order button cycles and posts ui', async () => {
    await show(stateMsg(herd([agent('a')])));
    expect(text('[data-act=order]')).toContain('Needs you first');
    click('[data-act=order]');
    await view.updateComplete;
    expect(text('[data-act=order]')).toContain('Near done first');
    expect(sent.at(-1)).toMatchObject({ type: 'ui', ui: { order: 'near' } });
  });

  test('filter hides other ribbons', async () => {
    await show(stateMsg(herd([agent('a', { name: 'Fix login' }), agent('b', { name: 'Docs' })])));
    view.setFilter('login');
    await view.updateComplete;
    expect(qa('.rib').map((r) => r.getAttribute('data-id'))).toEqual(['a']);
  });
});

describe('footer', () => {
  test('failed part hidden at 0, shown above 0', async () => {
    await show(stateMsg(herd([agent('a')], { today: { day: 'd', shipped: 2, failed: 0, agentMs: 0 } })));
    expect(qa('.badge .bf')).toHaveLength(0);
    await show(stateMsg(herd([agent('a')], { today: { day: 'd', shipped: 2, failed: 1, agentMs: 0 } })));
    expect(qa('.badge .bf')).toHaveLength(1);
  });

  test('history lists ended agents newest first', async () => {
    const history = [agent('new', { endedAt: NOW - 100_000 }), agent('old', { endedAt: NOW - 200_000, failReason: 'tsc' })];
    await show(stateMsg(herd([], { history })));
    click('[data-act=history]');
    await view.updateComplete;
    expect(qa('.histp .dr').map((r) => r.getAttribute('data-id'))).toEqual(['new', 'old']);
    expect(text('.histp')).toContain('tsc');
  });
});

describe('robustness', () => {
  test('a malformed message keeps the last state', async () => {
    await show(stateMsg(herd([agent('a')])), { type: 'state', state: { agents: 'nope' } }, 42, null);
    expect(qa('.rib')).toHaveLength(1);
  });

  test('not connected shows the calm line and keeps the last list', async () => {
    await show(stateMsg(herd([agent('a')])), stateMsg(herd([agent('a')]), { connected: false }));
    expect(text('.offline')).toContain('Herd service not connected');
    expect(qa('.rib')).toHaveLength(1);
  });

  test('reduce motion turns the motion class off', async () => {
    view.remove();
    reduce = true;
    view = new AgentView();
    document.body.append(view);
    await show(stateMsg(herd([agent('a'), waiting])));
    expect(qa('.motion')).toHaveLength(0);
  });

  test('motion class is on by default', async () => {
    await show(stateMsg(herd([agent('a')])));
    expect(qa('.motion')).toHaveLength(1);
  });
});

describe('review fixes', () => {
  const permission = { type: 'permission', requestId: 'p1', sessionId: 'w', question: 'q', detail: '{"command":"rm -rf dist"}' };
  function key(target: EventTarget, k: string, mods: Partial<KeyboardEventInit> = {}): KeyboardEvent {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods });
    target.dispatchEvent(e);
    return e;
  }

  test('typing in the filter never answers a prompt', async () => {
    await show(stateMsg(herd([waiting]), { answerFromView: true }), permission, { type: 'focus-agent', id: 'w' });
    const input = q('.vf input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no filter input');
    key(input, 'a');
    expect(sent.some((m) => m.type === 'answer')).toBe(false);
  });

  test('keys with Cmd or Ctrl are not view keys', async () => {
    await show(stateMsg(herd([waiting]), { answerFromView: true }), permission, { type: 'focus-agent', id: 'w' });
    key(view, 'a', { metaKey: true });
    key(view, 'a', { ctrlKey: true });
    expect(sent.some((m) => m.type === 'answer')).toBe(false);
  });

  test('Enter on a button is left to the button', async () => {
    await show(stateMsg(herd([waiting])));
    const button = q('.strip [data-act=open-chat]');
    if (!(button instanceof HTMLElement)) throw new Error('no button');
    expect(key(button, 'Enter').defaultPrevented).toBe(false);
  });

  test('inline styles are set through CSSOM, never as a style attribute', async () => {
    // happy-dom implements style.setProperty with setAttribute('style'); browsers do not, and CSP
    // allows CSSOM. So only attribute writes from outside setProperty count.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- restored below; called with .call(this)
    const original = Element.prototype.setAttribute;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- restored below; called with .call(this)
    const originalSet = CSSStyleDeclaration.prototype.setProperty;
    let inCssom = false;
    const styleAttrs: string[] = [];
    Element.prototype.setAttribute = function (name: string, value: string) {
      if (name === 'style' && !inCssom) styleAttrs.push(value);
      original.call(this, name, value);
    };
    CSSStyleDeclaration.prototype.setProperty = function (property: string, value: string | null, priority?: string) {
      inCssom = true;
      try {
        originalSet.call(this, property, value, priority);
      } finally {
        inCssom = false;
      }
    };
    try {
      const start = Math.floor((NOW - 60_000) / 60_000);
      const c = agent('c', { taskList: [{ id: '1', state: 'done', since: NOW, doneAt: NOW, reviewRounds: 0 }, { id: '2', state: 'running', since: NOW, reviewRounds: 0 }], timeline: { working: [[start, start]], waiting: [], detail: [{ minute: start, kinds: { editing: 1 }, agents: 0 }] } });
      await show(stateMsg(herd([agent('a', { tasks: { done: 1, total: 4 } }), c], { today: { day: 'd', shipped: 12, failed: 0, agentMs: 0 } })), { type: 'ui', ui: { grouping: 'repo', order: 'needs', filter: '', pinned: [], expanded: ['a', 'c'], collapsedRepos: [] } });
    } finally {
      Element.prototype.setAttribute = original;
      CSSStyleDeclaration.prototype.setProperty = originalSet;
    }
    expect(styleAttrs).toEqual([]);
    const mono = q('.mono');
    expect(mono instanceof HTMLElement ? mono.style.background : '').not.toBe('');
    const bar = q('.pb i');
    expect(bar instanceof HTMLElement ? bar.style.width : '').toBe('25%');
    const segment = q('.rib[data-id="c"] .sbar > i');
    expect(segment instanceof HTMLElement ? segment.style.width : '').toBe('50%');
    const activity = q('.rib[data-id="c"] .achart.full .bars > .bs > i.b:not(.idle)');
    expect(activity instanceof HTMLElement ? activity.style.height : '').toBe('100%');
  });

  test('a permission is dropped when its session no longer waits', async () => {
    await show(stateMsg(herd([waiting]), { answerFromView: true }), permission);
    await show(stateMsg(herd([agent('w')]), { answerFromView: true }), stateMsg(herd([waiting]), { answerFromView: true }));
    expect(qa('.strip [data-act=allow]')).toHaveLength(0);
  });

  test('a newer permission for the same session wins', async () => {
    await show(stateMsg(herd([waiting]), { answerFromView: true }), permission, { ...permission, requestId: 'p2', detail: '{"command":"second"}' });
    expect(text('.strip .detail')).toContain('second');
    click('.strip [data-act=allow]');
    expect(sent).toContainEqual({ type: 'answer', requestId: 'p2', behavior: 'allow' });
  });

  test('Allow and Deny show only in the strip, next to the full request', async () => {
    await show(stateMsg(herd([waiting]), { answerFromView: true }), permission, { type: 'ui', ui: { grouping: 'flat', order: 'needs', filter: '', pinned: [], expanded: ['w'], collapsedRepos: [] } });
    expect(qa('.rib [data-act=allow]')).toHaveLength(0);
    expect(qa('.strip [data-act=allow]')).toHaveLength(1);
  });

  test('the quiet limit from the host is used', async () => {
    await show(stateMsg(herd([agent('a', { lastStepAt: NOW - 30_000 })]), { quietAfterMs: 60_000 }));
    expect(qa('.rib.s-quiet')).toHaveLength(0);
    expect(qa('.rib.s-running')).toHaveLength(1);
  });
describe('Open ▾ menu', () => {
  const extras = (id: string) => ({ actions: { [id]: [{ id: 'herd.pin', label: 'Pin', danger: false }, { id: 'herd.openChat', label: 'Open chat', danger: false }] }, openers: { [id]: [{ id: 'herd.terminal', label: 'terminal' }] }, avatars: {}, stats: [] });
  test('lists the monitor in browser, in the integrated browser, then chat and the other openers; a press posts and closes the menu', async () => {
    await show(stateMsg(herd([agent('m', { monitorUrl: 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17' })]), { extras: extras('m') }));
    click('.rib[data-id="m"] [data-act=menu]');
    await view.updateComplete;
    expect(qa('.menu .mi').map((b) => b.textContent.trim())).toEqual(['Monitor in browser', 'Monitor in integrated browser', 'Open chat', 'Open in terminal']);
    click('.menu [data-mi=monitor]');
    await view.updateComplete;
    expect(sent.at(-1)).toEqual({ type: 'open-monitor', agentId: 'm' });
    expect(q('.menu')).toBeNull();
    click('.rib[data-id="m"] [data-act=menu]');
    await view.updateComplete;
    click('.menu [data-mi=monitor-integrated]');
    await view.updateComplete;
    expect(sent.at(-1)).toEqual({ type: 'open-monitor', agentId: 'm', where: 'integrated' });
    expect(q('.menu')).toBeNull();
    click('.rib[data-id="m"] [data-act=menu]');
    await view.updateComplete;
    click('.menu [data-mi="opener:herd.terminal"]');
    expect(sent.at(-1)).toEqual({ type: 'open-with', agentId: 'm', openerId: 'herd.terminal' });
  });
  test('Monitor is enabled for a session with no monitor link', async () => {
    await show(stateMsg(herd([agent('m')]), { extras: extras('m') }));
    click('.rib[data-id="m"] [data-act=menu]');
    await view.updateComplete;
    const mon = q('.menu [data-mi=monitor]');
    expect(mon instanceof HTMLButtonElement && mon.disabled).toBe(false);
    expect(mon?.getAttribute('title')).toBe('Monitor in browser');
  });
  test('Monitor stays enabled while the service is not connected: the host starts it', async () => {
    await show(stateMsg(herd([agent('m')]), { extras: extras('m'), connected: false }));
    click('.rib[data-id="m"] [data-act=menu]');
    await view.updateComplete;
    const mon = q('.menu [data-mi=monitor]');
    expect(mon instanceof HTMLButtonElement && mon.disabled).toBe(false);
    click('.menu [data-mi=monitor]');
    expect(sent.at(-1)).toEqual({ type: 'open-monitor', agentId: 'm' });
  });
  test('a row button does not expand the ribbon', async () => {
    await show(stateMsg(herd([agent('m')]), { extras: extras('m') }));
    click('.rib[data-id="m"] [data-act=pin]');
    await view.updateComplete;
    expect(sent.at(-1)).toMatchObject({ type: 'ui', ui: { pinned: ['m'], expanded: [] } });
  });
  test('the state redraw keeps the menu open; Escape closes it', async () => {
    await show(stateMsg(herd([agent('m')]), { extras: extras('m') }));
    click('.rib[data-id="m"] [data-act=menu]');
    await show(stateMsg(herd([agent('m')]), { extras: extras('m'), nowMs: NOW + 1_000 }));
    expect(q('.menu')).not.toBeNull();
    view.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await view.updateComplete;
    expect(q('.menu')).toBeNull();
  });
});

describe('archive', () => {
  test('Archive posts, shows the toast, and Undo restores', async () => {
    await show(stateMsg(herd([agent('s')])));
    click('.rib[data-id="s"] [data-act=archive]');
    await view.updateComplete;
    expect(sent.at(-1)).toEqual({ type: 'archive', sessionId: 's' });
    expect(text('.toast')).toContain('“Session s” archived');
    click('.toast [data-act=undo]');
    await view.updateComplete;
    expect(sent.at(-1)).toEqual({ type: 'restore', sessionId: 's' });
    expect(q('.toast')).toBeNull();
  });
  test('the archive icon is never a ✓, and says what it does on hover', async () => {
    await show(stateMsg(herd([agent('s')])));
    const b = q('.rib[data-id="s"] [data-act=archive]');
    expect(b?.textContent.trim()).toBe('');
    expect(b?.getAttribute('title')).toBe('Archive · keeps it under Archived');
  });
  test('archived sessions leave the list for a collapsed Archived (n) group with Restore', async () => {
    const archived = { s: { at: NOW - 3_600_000, activityAt: NOW - 1_000 } };
    await show(stateMsg(herd([agent('s'), agent('t')]), { archived }));
    expect(qa('.vl > .rib, .vl .rib:not(.cl)').map((r) => r.getAttribute('data-id'))).toEqual(['t']);
    expect(text('.arch-h .rn')).toBe('Archived');
    expect(text('.arch-h')).toMatch(/^▸\s*Archived\s*1$/);
    click('.arch-h');
    await view.updateComplete;
    expect(text('.rib.cl[data-id="s"] .inl')).toBe('archived 1h 00m ago');
    click('.rib.cl[data-id="s"] [data-act=restore]');
    expect(sent.at(-1)).toEqual({ type: 'restore', sessionId: 's' });
  });
});

describe('filter row', () => {
  test('the window hides old agents, says how many, and show all brings them back', async () => {
    await show(stateMsg(herd([agent('new'), agent('old', { lastStepAt: NOW - 2 * 3_600_000 })])), { type: 'ui', ui: { ...baseUi, activeWithin: '1h' } });
    expect(qa('.rib').map((r) => r.getAttribute('data-id'))).toEqual(['new']);
    expect(text('.hidn')).toBe('1 older agent hidden · show all');
    click('[data-act=show-all]');
    await view.updateComplete;
    expect(sent.at(-1)).toMatchObject({ type: 'ui', ui: { activeWithin: 'all' } });
  });
  test('the window defaults to 24h, also for a stored UI from before it existed', async () => {
    await show(stateMsg(herd([agent('a')])), { type: 'ui', ui: baseUi });
    const sel = q('[data-act=window]');
    expect(sel instanceof HTMLSelectElement && sel.value).toBe('24h');
  });
  test('keys typed in the window list are not view keys', async () => {
    await show(stateMsg(herd([waiting]), { answerFromView: true }), { type: 'permission', requestId: 'p1', sessionId: 'w', question: 'q', detail: '' }, { type: 'focus-agent', id: 'w' });
    q('[data-act=window]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(sent.some((m) => m.type === 'answer')).toBe(false);
  });
  test('quiet time fades in steps with age', async () => {
    await show(stateMsg(herd([agent('a', { lastStepAt: NOW - 30_000 }), agent('b', { lastStepAt: NOW - 5 * 3_600_000 })]), { quietAfterMs: 25_000 }), { type: 'ui', ui: { ...baseUi, activeWithin: 'all' } });
    expect(q('.rib[data-id="a"] .inl')?.className).not.toMatch(/age-[123]/);
    expect(q('.rib[data-id="b"] .inl')?.className).toMatch(/age-3/);
    // The quiet age (seconds resolution) is gone from the head line; the step stays.
    expect(text('.rib[data-id="b"] .inl')).toBe('Edit: a.ts');
  });
});

describe('hover descriptions', () => {
  test('every icon in a row says what it is', async () => {
    await show(stateMsg(herd([agent('a')])));
    for (const sel of ['.ico', '.mono, .av', '[data-act=menu]', '[data-act=pin]', '[data-act=archive]']) {
      expect(q(`.rib[data-id="a"] ${sel}`)?.getAttribute('title') ?? '', sel).not.toBe('');
    }
  });

  test('the state icon says the token label and its explanation', async () => {
    await show(stateMsg(herd([agent('a'), agent('w', { question: 'Allow?' })])));
    expect(q('.rib[data-id="a"] .ico')?.getAttribute('title')).toBe(AGENT_STATE_LABEL.running);
    expect(q('.rib[data-id="w"] .ico')?.getAttribute('title')).toBe(`${AGENT_STATE_LABEL['needs-you']}: ${AGENT_STATE_HINT['needs-you']}`);
  });
});

describe('expanded card charts', () => {
  test('a session card has one activity chart: no sparkline and no done chip next to the state bar', async () => {
    const start = Math.floor((NOW - 60_000) / 60_000);
    const c = agent('c', { activity: [0, 2, 1], taskList: [{ id: '1', state: 'done', since: NOW, doneAt: NOW, reviewRounds: 0 }, { id: '2', state: 'running', since: NOW, reviewRounds: 0 }], tasks: { done: 1, total: 2 }, timeline: { working: [[start, start]], waiting: [], detail: [{ minute: start, kinds: { editing: 1 }, agents: 0 }] } });
    await show(stateMsg(herd([c])), { type: 'ui', ui: { grouping: 'repo', order: 'needs', filter: '', pinned: [], expanded: ['c'], collapsedRepos: [] } });
    expect(qa('.rib[data-id="c"] .achart.full')).toHaveLength(1);
    expect(qa('.rib[data-id="c"] .spark')).toHaveLength(0);
    expect(qa('.rib[data-id="c"] .pb')).toHaveLength(0);
    expect(qa('.rib[data-id="c"] .sbar')).toHaveLength(1);
  });

  test('a chat session sparkline (no card body) follows the chart tokens: worked bars by level, idle seconds as the idle tick', async () => {
    await show(stateMsg(herd([agent('s', { activity: [0, 4, 2] })])), { type: 'ui', ui: { grouping: 'repo', order: 'needs', filter: '', pinned: [], expanded: ['s'], collapsedRepos: [] } });
    const bars = qa('.spark i');
    expect(bars.map((b) => b.className)).toEqual(['idle', '', '']);
    expect(bars.map((b) => (b instanceof HTMLElement ? b.style.height : ''))).toEqual(['', '100%', '50%']);
    expect(STYLES).toMatch(/\.spark \{[^}]*gap:var\(--gap\)/);
    expect(STYLES).toMatch(/\.spark i \{[^}]*width:var\(--bar\)[^}]*min-height:var\(--bar-min\)[^}]*background:var\(--run\)/);
    expect(STYLES).toMatch(/\.spark i\.idle \{[^}]*height:var\(--bar-idle\)[^}]*background:var\(--idle\)/);
  });
});

});

describe('session card', () => {
  const T = 100 * 3_600_000;
  const MIN = 60_000;
  const minute = (ms: number): number => Math.floor(ms / MIN);
  const row = (id: string, state: SessionTask['state'], over: Partial<SessionTask> = {}): SessionTask => ({ id, subject: `Task ${id}`, state, since: T - 9 * MIN, reviewRounds: 0, ...over });
  const tasks: SessionTask[] = [
    ...['1', '2', '3', '4', '5'].map((id) => row(id, 'done', { doneAt: T - 26 * MIN })),
    row('6', 'review', { reviewRounds: 1 }),
    row('7', 'running'),
    row('8', 'blocked', { blockedReason: 'lint gate red' }),
    row('9', 'pending'),
    row('10', 'pending'),
  ];
  const start = T - 203 * MIN;
  /** A session with no task list and no activity. */
  const bare = (over: Partial<Agent> = {}): Agent => agent('c', { startedAt: start, lastStepAt: T - 1_000, ...over });
  /** One detail entry per minute from `first` to `last` (epoch minutes), each with `n` tool calls. */
  const calls = (first: number, last: number, n = 1): MinuteDetail[] => Array.from({ length: last - first + 1 }, (_, i) => ({ minute: first + i, kinds: { editing: n }, agents: 0 }));
  const worked = (first: number, last: number): Timeline => ({ working: [[first, last]], waiting: [], detail: calls(first, last) });
  const card = (over: Partial<Agent> = {}): Agent => bare({ taskList: tasks, timeline: worked(minute(start), minute(start) + 100), ...over });
  /** The shared clock text: `HH:MM`, with the date when not on the day of `nowMs`. */
  const clock = (ms: number, nowMs = T): string => formatClock(ms, nowMs);
  const at = (state: HerdState, over: Partial<Extract<HostMessage, { type: 'state' }>> = {}): HostMessage => stateMsg(state, { nowMs: T, ...over });
  const expand = (...ids: string[]) => ({ type: 'ui', ui: { ...baseUi, expanded: ids } });

  test('collapsed: sub line with % done, then the state bar and done/total; the chart is on the head line', async () => {
    await show(at(herd([card()])));
    expect(text('.rib[data-id="c"] .sub')).toBe('api · main · 50% done');
    const bar = q('.rib[data-id="c"] .ol .sbar');
    expect(bar?.getAttribute('role')).toBe('img');
    expect(bar?.getAttribute('aria-label')).toBe('5 done, 1 in review, 1 running, 1 blocked, 2 pending, of 10 tasks');
    expect(qa('.rib[data-id="c"] .sbar > i').length).toBeLessThanOrEqual(7);
    expect(text('.rib[data-id="c"] .ol .dt')).toBe('5/10');
    expect(q('.rib[data-id="c"] .ol .achart')).toBeNull();
    expect(qa('.rib[data-id="c"] .achart')).toHaveLength(1);
    expect(qa('.rib[data-id="c"] .l1 .achart.mini .bars > .bs')).toHaveLength(24);
    expect(q('.rib[data-id="c"] .kpis')).toBeNull();
  });

  test('a session with an open question puts the hand on its blocked tasks only; once answered the hand goes', async () => {
    const tasks = [row('1', 'blocked'), row('2', 'pending'), row('3', 'running'), row('4', 'review'), row('5', 'fixing')];
    await show(at(herd([card({ taskList: tasks, question: 'Which font?' })])), expand('c'));
    expect(qa('.rib[data-id="c"] .trow .wm').map((w) => w.closest('.trow')?.getAttribute('data-task'))).toEqual(['1']);
    await show(at(herd([card({ taskList: tasks })])));
    expect(qa('.rib[data-id="c"] .trow .wm')).toHaveLength(0);
  });

  test('a task added mid-session (tasks.mjs) grows the count and adds its row with its state icon', async () => {
    const first = [row('1', 'running')];
    await show(at(herd([card({ taskList: first })])), expand('c'));
    expect(text('.rib[data-id="c"] .ol .dt')).toBe('0/1');
    expect(qa('.rib[data-id="c"] .trow')).toHaveLength(1);
    await show(at(herd([card({ taskList: [...first, row('2', 'pending')] })])));
    expect(text('.rib[data-id="c"] .ol .dt')).toBe('0/2');
    expect(qa('.rib[data-id="c"] .trow').map((r) => r.getAttribute('data-task'))).toEqual(['1', '2']);
    expect(q('.rib[data-id="c"] .trow[data-task="2"] .ic')?.classList.contains('s-pending')).toBe(true);
  });

  test('no task list: the card stays one line, with the mini chart on the head line', async () => {
    await show(at(herd([bare({ timeline: worked(minute(start), minute(start) + 100) })])));
    expect(q('.rib[data-id="c"] .sub')).toBeNull();
    expect(q('.rib[data-id="c"] .ol')).toBeNull();
    expect(q('.rib[data-id="c"] .sbar')).toBeNull();
    const chart = q('.rib[data-id="c"] .l1 .achart.mini');
    expect(chart?.getAttribute('role')).toBe('img');
    expect(chart?.nextElementSibling?.classList.contains('el')).toBe(true);
    expect(qa('.rib[data-id="c"] .l1 .achart.mini .bars > .bs')).toHaveLength(24);
  });

  test('a session stored without per-minute detail has no chart', async () => {
    await show(at(herd([bare({ timeline: { working: [[minute(start), minute(start) + 100]], waiting: [] } })])));
    expect(q('.rib[data-id="c"] .achart')).toBeNull();
  });

  test('no task list and no activity: drawn as before, one line, no chart', async () => {
    await show(at(herd([bare()])));
    expect(q('.rib[data-id="c"] .sub')).toBeNull();
    expect(q('.rib[data-id="c"] .ol')).toBeNull();
    expect(q('.rib[data-id="c"] .achart')).toBeNull();
    expect([...(q('.rib[data-id="c"]')?.children ?? [])].map((c) => c.className)).toEqual(['l1']);
  });

  test('expanded: full chart, KPI grid and task list; no tool calls, no steps', async () => {
    await show(at(herd([card()])), expand('c'));
    expect(qa('.rib[data-id="c"] .achart.full .times span').map((e) => e.textContent)).toEqual([clock(start), '1 bar = 5 min', 'now']);
    expect(qa('.rib[data-id="c"] .kpis .k').map((k) => k.textContent)).toEqual(['Waited on you', 'Tokens · cost', 'Commits', 'Last done']);
    expect(qa('.rib[data-id="c"] .kpis .v').map((v) => v.textContent)).toEqual(['0m', '—', '—', '26m ago']);
    expect(text('.rib[data-id="c"]')).not.toContain('⚙');
    expect(q('.rib[data-id="c"] .tl')).toBeNull();
    expect(qa('.rib[data-id="c"] .trow').map((r) => r.getAttribute('data-task'))).toEqual(['6', '7', '8', '9', '10']);
    expect(text('.rib[data-id="c"] .trow[data-task="6"] .tt')).toBe('in review · 9m');
    expect(text('.rib[data-id="c"] .fold')).toBe('✓ 5 done tasks');
  });

  test('a task row opens its drill-down; Enter on the row does not fold the card', async () => {
    await show(at(herd([card()])), expand('c'));
    click('.rib[data-id="c"] .trow[data-task="8"]');
    await view.updateComplete;
    expect(text('.rib[data-id="c"] .drill')).toContain('Blocked: lint gate red');
    expect(text('.rib[data-id="c"] .drill')).toContain('Commits: —');
    const before = sent.length;
    const taskRow = q('.rib[data-id="c"] .trow[data-task="8"]');
    taskRow?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await view.updateComplete;
    expect(q('.rib[data-id="c"] .drill')).toBeNull();
    expect(sent.length).toBe(before);
    expect(q('.rib[data-id="c"] .kpis')).not.toBeNull();
  });

  test('bars advance with time: same state, 10 minutes later, 10 more idle bars', async () => {
    const short = card({ startedAt: T - 10 * MIN, timeline: worked(minute(T - 10 * MIN), minute(T)) });
    await show(at(herd([short])), expand('c'));
    const before = qa('.rib[data-id="c"] .achart.full .bars > .bs > i.b').length;
    await show(at(herd([short]), { nowMs: T + 10 * MIN }));
    const bars = qa('.rib[data-id="c"] .achart.full .bars > .bs > i.b');
    expect(bars.length).toBe(before + 10);
    expect(bars.slice(-10).every((b) => b.className === 'b idle')).toBe(true);
  });

  test('the needs-you pill shows while there is a question or an ask; the head keeps what it does now', async () => {
    await show(at(herd([card({ question: 'Allow Bash?', waitingSince: T - MIN })])));
    expect(text('.rib[data-id="c"] .l1 .pill')).toBe('needs you');
    await show(at(herd([card({ ask: { id: 'k', spec: { kind: 'text', question: 'Which name?' }, openedAt: T - MIN } })])));
    expect(text('.rib[data-id="c"] .l1 .pill')).toBe('needs you');
    await show(at(herd([card()])));
    expect(q('.rib[data-id="c"] .pill')).toBeNull();
    expect(text('.rib[data-id="c"] .l1 .inl')).toBe('Edit: a.ts');
  });

  test('the expanded chart covers a 14-hour session in 56 bars of 15 minutes; heights follow the tool calls', async () => {
    const first = minute(T) - 839;
    const detail = [{ minute: first + 30, kinds: { editing: 6 }, agents: 0 }, { minute: first + 60, kinds: { editing: 1 }, agents: 0 }];
    await show(at(herd([bare({ startedAt: first * MIN, timeline: { working: [[first + 30, first + 60]], waiting: [], detail } })])), expand('c'));
    const bars = qa('.rib[data-id="c"] .achart.full .bars > .bs > i.b').filter((b): b is HTMLElement => b instanceof HTMLElement);
    expect(bars).toHaveLength(56);
    expect(bars[2]?.style.height).toBe('100%');
    expect(bars[4]?.style.height).toBe('17%');
    expect(qa('.rib[data-id="c"] .achart.full .times span').map((e) => e.textContent)).toEqual([clock(first * MIN), '1 bar = 15 min', 'now']);
  });

  test('a 3-minute session draws 3 bars; an ended one shows its end time', async () => {
    const first = minute(T) - 2;
    await show(at(herd([bare({ startedAt: first * MIN, timeline: worked(first, first + 2) })])), expand('c'));
    expect(qa('.rib[data-id="c"] .achart.full .bars > .bs')).toHaveLength(3);
    await show(at(herd([bare({ startedAt: first * MIN, endedAt: (first + 1) * MIN, timeline: worked(first, first + 1) })]), { nowMs: T + 60 * MIN }), expand('c'));
    expect(qa('.rib[data-id="c"] .achart.full .times span').map((e) => e.textContent)).toEqual([clock(first * MIN, T + 60 * MIN), '1 bar = 1 min', clock((first + 1) * MIN, T + 60 * MIN)]);
  });

  test('closed card: every session row shows the head-line chart where the quiet age was; the elapsed time is its only duration', async () => {
    const quiet = { lastStepAt: T - 2 * 3_600_000 - 45 * MIN - 39_000 };
    const noTasks = agent('n', { startedAt: start, timeline: worked(minute(start), minute(start) + 100), ...quiet });
    await show(at(herd([card(quiet), noTasks])));
    for (const id of ['c', 'n']) {
      const chart = q(`.rib[data-id="${id}"] .l1 .achart.mini`);
      expect(chart, id).not.toBeNull();
      expect(chart?.previousElementSibling?.classList.contains('inl'), id).toBe(true);
      expect(chart?.nextElementSibling?.classList.contains('el'), id).toBe(true);
      expect(text(`.rib[data-id="${id}"] .l1 .inl`)).toBe('Edit: a.ts');
      const head = q(`.rib[data-id="${id}"] .l1`)?.cloneNode(true);
      if (!(head instanceof HTMLElement)) throw new Error('no head line');
      for (const x of head.querySelectorAll('.el, .racts')) x.remove();
      expect(head.textContent).not.toMatch(/\d+s\b/);
      expect(qa(`.rib[data-id="${id}"] .l1 .el`)).toHaveLength(1);
      // The elapsed time is whole minutes too (owner, 2026-12-16).
      expect(text(`.rib[data-id="${id}"] .l1 .el`), id).toMatch(/^(<1m|\d+m|\d+h \d\dm)$/);
    }
  });

  test('the amber mark and the subagent dots stay on the head-line and the expanded chart', async () => {
    const first = minute(start);
    const timeline = { working: [[first, first + 100]] as const, waiting: [[minute(T) - 1, minute(T) - 1]] as const, detail: [...calls(first, first + 100), { minute: minute(T) - 3, kinds: { editing: 1 }, agents: 2 }] };
    await show(at(herd([card({ timeline })])));
    expect(q('.rib[data-id="c"] .l1 .achart.mini .ws')).not.toBeNull();
    expect(qa('.rib[data-id="c"] .l1 .achart.mini .ad')).toHaveLength(2);
    await show(expand('c'));
    expect(q('.rib[data-id="c"] .achart.full .ws')).not.toBeNull();
    expect(qa('.rib[data-id="c"] .achart.full .ad')).toHaveLength(2);
  });

  test('task rows draw the task chart from its tool calls; the start and end are in the time tooltip, not drawn', async () => {
    const first = minute(T) - 20;
    const t = row('7', 'running', { startedAt: first * MIN });
    const ended = row('6', 'review', { startedAt: first * MIN, endedAt: (first + 10) * MIN });
    await show(at(herd([card({ taskList: [t, ended], timeline: worked(first, first + 20) })])), expand('c'));
    expect(qa('.rib[data-id="c"] .trow[data-task="7"] .achart.task .bars > .bs')).toHaveLength(21);
    expect(q('.rib[data-id="c"] .trow .times')).toBeNull();
    expect(q('.rib[data-id="c"] .trow[data-task="7"] .tt')?.getAttribute('title')).toBe(`${clock(first * MIN)} – now · 20m`);
    expect(qa('.rib[data-id="c"] .trow[data-task="6"] .achart.task .bars > .bs')).toHaveLength(11);
    expect(q('.rib[data-id="c"] .trow[data-task="6"] .tt')?.getAttribute('title')).toBe(`${clock(first * MIN)} – ${clock((first + 10) * MIN)} · 10m`);
  });

  test('an open task reads now while its session is idle, and stops at the session end once the process is gone', async () => {
    const first = minute(T) - 20;
    const t = row('7', 'running', { startedAt: first * MIN });
    // The turn ended 2 s ago: an idle card stays; a shipped one still lingers, so both draw their task rows.
    const endedAt = T - 2_000;
    const c = card({ taskList: [t], timeline: worked(first, first + 20), endedAt });
    // The span in the time tooltip: `start – end · duration`; only the end matters here.
    const times = (): string[] => (q('.rib[data-id="c"] .trow[data-task="7"] .tt')?.getAttribute('title') ?? '').split(' · ')[0]?.split(' – ') ?? [];
    await show(at(herd([], { history: [c], pids: { c: 4242 } })), expand('c'));
    expect(times()).toEqual([clock(first * MIN), 'now']);
    await show(at(herd([], { history: [c] })), expand('c'));
    expect(times()).toEqual([clock(first * MIN), clock(endedAt)]);
  });

  test('the summary line sits right after the head line, above every chart and bar, closed and expanded', async () => {
    const c = card({ task: 'Fix the login bug' });
    for (const ui of [expand(), expand('c')]) {
      await show(at(herd([c])), ui);
      const summaryLine = q('.rib[data-id="c"] .task');
      expect(q('.rib[data-id="c"] .l1')?.nextElementSibling).toBe(summaryLine);
      const below = qa('.rib[data-id="c"] .achart, .rib[data-id="c"] .sbar').filter((x) => x.closest('.l1') === null);
      expect(below.length).toBeGreaterThan(0);
      for (const x of below) expect((summaryLine?.compareDocumentPosition(x) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  test('head-line ages are whole minutes: a 65 s wait reads 1m, a 35 s old archive reads <1m; no head line shows seconds', async () => {
    const waiting = card({ question: 'Allow Bash?', waitingSince: T - 65_000 });
    const archived = { a: { at: T - 35_000, activityAt: T - 60_000 } };
    await show(at(herd([waiting, agent('a', { startedAt: start, lastStepAt: T - 60_000 })]), { archived }), { type: 'ui', ui: { ...baseUi, activeWithin: 'all' } });
    expect(text('.rib[data-id="c"] .l1 .inl')).toBe('Waiting 1m · Allow Bash?');
    click('.arch-h');
    await view.updateComplete;
    expect(text('.rib.cl[data-id="a"] .inl')).toBe('archived <1m ago');
    for (const head of qa('.rib .l1')) {
      const copy = head.cloneNode(true);
      if (!(copy instanceof HTMLElement)) throw new Error('no head line');
      // `.el` is the elapsed time (spec 7b's one duration); `.racts` holds buttons.
      for (const x of copy.querySelectorAll('.el, .racts')) x.remove();
      expect(copy.textContent).not.toMatch(/\d+s\b/);
    }
  });

  test('the card lists the running subagents of the session under no task, and not those of another session', async () => {
    const sub = agent('c/x', { kind: 'subagent', sessionId: 'c', startedAt: T - MIN, lastStepAt: T - 1_000 });
    const other = agent('d/x', { kind: 'subagent', sessionId: 'd', startedAt: T - MIN, lastStepAt: T - 1_000 });
    await show(at(herd([card(), sub, other])), { type: 'ui', ui: { ...baseUi, expanded: ['c'] } });
    expect(qa('.rib[data-id="c"] .kpis .k').map((k) => k.textContent)).not.toContain('Subagents');
    expect(text('.rib[data-id="c"] .notask')).toBe('1 working with no task');
  });
});

describe('summary line', () => {
  test('the .task style is scoped: a task chart (class "achart task") is not styled by it', () => {
    const rules = [...STYLES.matchAll(/(^|\n)([^{}\n]*\.task\b[^{}\n]*)\{/g)].map((m) => (m[2] ?? '').trim());
    expect(rules).toContain('.rib > .task');
    for (const selector of rules) expect(selector).toMatch(/^\.rib > \.task$|\.achart\.task|\.trow|\.hcard/);
  });

  const T = 100 * 3_600_000;
  const TEXT = 'Fix the login bug\nand add a test';
  const withTask = (over: Partial<Agent> = {}): Agent => agent('c', { startedAt: T - 60_000, lastStepAt: T - 1_000, task: TEXT, ...over });
  const noTask: Agent = agent('c', { startedAt: T - 60_000, lastStepAt: T - 1_000 });
  const at = (a: Agent[]): HostMessage => stateMsg(herd(a), { nowMs: T });
  const done: SessionTask = { id: '1', subject: 'One', state: 'done', since: T - 9_000, reviewRounds: 0, doneAt: T - 5_000 };

  test('shows under the head line with the full text as title, card closed', async () => {
    await show(at([withTask()]));
    const el = q('.rib[data-id="c"] .task');
    expect(el?.textContent).toBe(TEXT);
    expect(el?.getAttribute('title')).toBe(TEXT);
    expect(q('.rib[data-id="c"] .l1')?.nextElementSibling).toBe(el);
    expect(q('.rib[data-id="c"] .det')).toBeNull();
  });

  test.each([
    ['tasks', { taskList: [done] }],
    ['subagents', {}],
    ['neither', {}],
  ])('shows for a session with %s', async (name, over) => {
    const sub = agent('c/x', { kind: 'subagent', sessionId: 'c', startedAt: T - 60_000, lastStepAt: T - 1_000 });
    await show(at(name === 'subagents' ? [withTask(over), sub] : [withTask(over)]));
    expect(text('.rib[data-id="c"] .task')).toBe('Fix the login bug and add a test');
  });

  test('is text, never HTML', async () => {
    await show(at([withTask({ task: '<img src=x onerror=alert(1)>' })]));
    expect(q('.rib[data-id="c"] .task img')).toBeNull();
    expect(q('.rib[data-id="c"] .task')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  test('a session without a task has none, and a subagent row never has one', async () => {
    const sub = agent('c/x', { kind: 'subagent', sessionId: 'c', startedAt: T - 60_000, lastStepAt: T - 1_000, task: 'sub work' });
    await show(at([noTask, sub]));
    expect(q('.rib[data-id="c"] .task')).toBeNull();
    expect(q('.rib[data-id="c/x"] .task')).toBeNull();
  });
});

describe('claude.ai page row', () => {
  const URL_OK = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17';
  const expanded = (a: Agent, over: Partial<Extract<HostMessage, { type: 'state' }>> = {}): Promise<void> =>
    show(stateMsg(herd([a]), over), { type: 'ui', ui: { ...baseUi, expanded: [a.id] } });

  test('without a page: no page row, also for an ended or closed session', async () => {
    await expanded(agent('s'));
    expect(q('.rib[data-id="s"] .pgrow')).toBeNull();
    await expanded(agent('s', { endedAt: NOW - 5, closedAt: NOW - 1 }));
    expect(q('.rib[data-id="s"] .pgrow')).toBeNull();
  });

  test('with a page: the link', async () => {
    await expanded(agent('s', { monitorUrl: URL_OK }));
    const link = q('.rib[data-id="s"] .pgrow a');
    expect(link?.textContent.trim()).toBe('Task page on claude.ai ↗');
    expect(link?.getAttribute('href')).toBe(URL_OK);
  });

  test('a monitorUrl that is not a claude.ai page is not linked', async () => {
    await expanded(agent('s', { monitorUrl: 'javascript:alert(1)' }));
    expect(q('.rib[data-id="s"] .pgrow a')).toBeNull();
  });

  test('a subagent has no page row', async () => {
    const sub = agent('s/x', { kind: 'subagent', sessionId: 's' });
    await show(stateMsg(herd([agent('s'), sub])), { type: 'ui', ui: { ...baseUi, expanded: ['s/x'] } });
    expect(q('.rib[data-id="s/x"] .pgrow')).toBeNull();
  });
});

describe('Chrome profile picker', () => {
  const URL_OK = 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17';
  const WORK = { dir: 'Default', name: 'Work', email: 'a@example.com' };
  const PERSONAL = { dir: 'Profile 1', name: 'Personal', email: 'b@example.com' };
  const withChrome = (chrome: ChromeInfo | undefined, over: Partial<Extract<HostMessage, { type: 'state' }>> = {}): Promise<void> =>
    show(stateMsg(herd([agent('s', { monitorUrl: URL_OK })]), { ...over, ...(chrome === undefined ? {} : { chrome }) }), { type: 'ui', ui: { ...baseUi, expanded: ['s'] } });
  const radio = (dir: string): HTMLInputElement => {
    const found = qa('.rib[data-id="s"] .ppick input[type=radio]').find((r) => r instanceof HTMLInputElement && r.value === dir);
    if (!(found instanceof HTMLInputElement)) throw new Error(`no radio ${dir}`);
    return found;
  };
  const choose = (dir: string): void => {
    const r = radio(dir);
    r.checked = true;
    r.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const remember = (): HTMLInputElement => {
    const box = q('.rib[data-id="s"] .ppick input[type=checkbox]');
    if (!(box instanceof HTMLInputElement)) throw new Error('no checkbox');
    return box;
  };
  const opens = (): ViewMessage[] => sent.filter((m) => m.type === 'open-page');

  test('two profiles and no default: click shows picker', async () => {
    await withChrome({ profiles: [WORK, PERSONAL] });
    expect(text('.rib[data-id="s"] .pgrow')).toBe('Task page on claude.ai ↗');
    expect(q('.rib[data-id="s"] .ppedit')).toBeNull();
    click('.rib[data-id="s"] [data-act=open-page]');
    await view.updateComplete;
    expect(opens()).toEqual([]);
    const picker = text('.rib[data-id="s"] .ppick');
    expect(picker).toContain('Open in which Chrome profile?');
    expect(picker).toContain('Work · a@example.com');
    expect(picker).toContain('Personal · b@example.com');
    expect(picker).toContain('Remember my choice');
    expect(picker).not.toContain('Clear default');
    expect(remember().checked).toBe(true);
    choose('Profile 1');
    await view.updateComplete;
    click('.rib[data-id="s"] [data-act=pp-open]');
    await view.updateComplete;
    expect(sent.at(-1)).toEqual({ type: 'open-page', agentId: 's', profile: 'Profile 1', remember: true });
    expect(q('.rib[data-id="s"] .ppick')).toBeNull();
  });

  test('Open waits for a choice', async () => {
    await withChrome({ profiles: [WORK, PERSONAL] });
    click('.rib[data-id="s"] [data-act=open-page]');
    await view.updateComplete;
    const open = q('.rib[data-id="s"] [data-act=pp-open]');
    expect(open instanceof HTMLButtonElement && open.disabled).toBe(true);
  });

  test('default set: click sends open-page with no picker', async () => {
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
    expect(text('.rib[data-id="s"] .pgrow')).toBe('Task page on claude.ai ↗ ✎ Work');
    click('.rib[data-id="s"] [data-act=open-page]');
    await view.updateComplete;
    expect(sent.at(-1)).toEqual({ type: 'open-page', agentId: 's' });
    expect(q('.rib[data-id="s"] .ppick')).toBeNull();
  });

  test('remember unchecked sends remember false', async () => {
    await withChrome({ profiles: [WORK, PERSONAL] });
    click('.rib[data-id="s"] [data-act=open-page]');
    await view.updateComplete;
    const box = remember();
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    // The once-a-second redraw must not reset the choice.
    await withChrome({ profiles: [WORK, PERSONAL] });
    expect(remember().checked).toBe(false);
    choose('Default');
    await view.updateComplete;
    click('.rib[data-id="s"] [data-act=pp-open]');
    expect(sent.at(-1)).toEqual({ type: 'open-page', agentId: 's', profile: 'Default', remember: false });
  });

  test('✎ shows picker with default selected and Clear default', async () => {
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Profile 1' });
    click('.rib[data-id="s"] .ppedit');
    await view.updateComplete;
    expect(opens()).toEqual([]);
    expect(radio('Profile 1').checked).toBe(true);
    expect(radio('Default').checked).toBe(false);
    expect(text('.rib[data-id="s"] .ppick')).toContain('Clear default');
    choose('Default');
    await view.updateComplete;
    click('.rib[data-id="s"] [data-act=pp-open]');
    expect(sent.at(-1)).toEqual({ type: 'open-page', agentId: 's', profile: 'Default', remember: true });
  });

  test('Clear default sends set-chrome-profile null', async () => {
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
    click('.rib[data-id="s"] .ppedit');
    await view.updateComplete;
    click('.rib[data-id="s"] [data-act=pp-clear]');
    await view.updateComplete;
    expect(sent.at(-1)).toEqual({ type: 'set-chrome-profile', profile: null });
    expect(q('.rib[data-id="s"] .ppick')).toBeNull();
  });

  test('Enter on a profile opens; Escape closes', async () => {
    await withChrome({ profiles: [WORK, PERSONAL] });
    click('.rib[data-id="s"] [data-act=open-page]');
    await view.updateComplete;
    choose('Default');
    await view.updateComplete;
    radio('Default').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(sent.at(-1)).toEqual({ type: 'open-page', agentId: 's', profile: 'Default', remember: true });
    await view.updateComplete;
    click('.rib[data-id="s"] [data-act=open-page]');
    await view.updateComplete;
    radio('Default').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await view.updateComplete;
    expect(q('.rib[data-id="s"] .ppick')).toBeNull();
  });

  test('a second click while the first open waits sends nothing; after the wait it sends again', async () => {
    vi.useFakeTimers();
    try {
      await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
      click('.rib[data-id="s"] [data-act=open-page]');
      click('.rib[data-id="s"] [data-act=open-page]');
      await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
      click('.rib[data-id="s"] [data-act=open-page]');
      expect(opens()).toHaveLength(1);
      vi.advanceTimersByTime(OPEN_WAIT_MS);
      click('.rib[data-id="s"] [data-act=open-page]');
      expect(opens()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('one profile: plain link', async () => {
    await withChrome({ profiles: [WORK], defaultProfile: 'Default' });
    expect(q('.rib[data-id="s"] .pgrow a')?.getAttribute('href')).toBe(URL_OK);
    expect(q('.rib[data-id="s"] [data-act=open-page]')).toBeNull();
    expect(q('.rib[data-id="s"] .ppedit')).toBeNull();
  });

  test('no chrome from an older service, or not connected: plain link', async () => {
    await withChrome(undefined);
    expect(q('.rib[data-id="s"] .pgrow a')?.getAttribute('href')).toBe(URL_OK);
    await withChrome({ profiles: [WORK, PERSONAL] }, { connected: false });
    expect(q('.rib[data-id="s"] .pgrow a')?.getAttribute('href')).toBe(URL_OK);
    expect(q('.rib[data-id="s"] [data-act=open-page]')).toBeNull();
  });
});
