// @vitest-environment happy-dom
import { EMPTY_HERD, type Agent, type HerdState } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AgentView, motion } from './app.js';
import type { HostMessage, ViewMessage } from './messages.js';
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

const baseUi = { mode: 'sessions', grouping: 'flat', order: 'needs', filter: '', pinned: [], expanded: [], collapsedRepos: [] };
const waiting = agent('w', { question: 'Allow Bash: rm -rf dist?', waitingSince: NOW - 35_000 });

describe('needs-you strip', () => {
  test('shows the waiting agent and its question', async () => {
    await show(stateMsg(herd([waiting, agent('r')])));
    expect(text('.strip')).toContain('Session w');
    expect(text('.strip')).toContain('Allow Bash: rm -rf dist?');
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
});

describe('ribbons', () => {
  test('click expands to chips for what was reported, then the steps', async () => {
    await show(stateMsg(herd([agent('a', { tasks: { done: 1, total: 4 }, errors: 2 })])));
    click('.rib[data-id="a"] .l1');
    await view.updateComplete;
    expect(qa('.rib[data-id="a"] .det .ch').map((c) => c.getAttribute('title'))).toEqual(['Branch main', 'Tasks: 1 of 4 done', 'Tool calls', 'Errors']);
    expect(qa('.rib[data-id="a"] .det .tl div').map((d) => d.textContent)).toEqual(['Read: a.ts', 'Edit: a.ts']);
    expect(sent.at(-1)).toMatchObject({ type: 'ui', ui: { expanded: ['a'] } });
  });

  test('nothing reported, nothing drawn: no zero chips, no empty sparkline, no labels', async () => {
    await show(stateMsg(herd([agent('a', { toolCalls: 0, recentSteps: [], place: { kind: 'branch', name: '', path: '/r' } })])), { type: 'ui', ui: { ...baseUi, grouping: 'repo', expanded: ['a'] } });
    expect(qa('.rib[data-id="a"] .det .ch')).toHaveLength(0);
    expect(qa('.rib[data-id="a"] .det .spark')).toHaveLength(0);
    expect(qa('.rib[data-id="a"] .det .tl')).toHaveLength(0);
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
      await show(stateMsg(herd([agent('a', { tasks: { done: 1, total: 4 } })], { today: { day: 'd', shipped: 12, failed: 0, agentMs: 0 } })), { type: 'ui', ui: { mode: 'sessions', grouping: 'repo', order: 'needs', filter: '', pinned: [], expanded: ['a'], collapsedRepos: [] } });
    } finally {
      Element.prototype.setAttribute = original;
      CSSStyleDeclaration.prototype.setProperty = originalSet;
    }
    expect(styleAttrs).toEqual([]);
    const mono = q('.mono');
    expect(mono instanceof HTMLElement ? mono.style.background : '').not.toBe('');
    const bar = q('.pb i');
    expect(bar instanceof HTMLElement ? bar.style.width : '').toBe('25%');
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
    await show(stateMsg(herd([waiting]), { answerFromView: true }), permission, { type: 'ui', ui: { mode: 'sessions', grouping: 'flat', order: 'needs', filter: '', pinned: [], expanded: ['w'], collapsedRepos: [] } });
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
  test('lists chat, the other openers and the monitor; a press posts and closes the menu', async () => {
    await show(stateMsg(herd([agent('m', { monitorUrl: 'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17' })]), { extras: extras('m') }));
    click('.rib[data-id="m"] [data-act=menu]');
    await view.updateComplete;
    expect(qa('.menu .mi').map((b) => b.textContent.trim())).toEqual(['Open chat', 'Open in terminal', 'Monitor in browser']);
    click('.menu [data-mi=monitor]');
    await view.updateComplete;
    expect(sent.at(-1)).toEqual({ type: 'open-monitor', agentId: 'm' });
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
  test('Monitor is enabled for a subagent row', async () => {
    await show(stateMsg(herd([agent('m'), agent('m:sub', { kind: 'subagent', sessionId: 'm' })]), { extras: extras('m:sub') }), { type: 'ui', ui: { ...baseUi, mode: 'agents' } });
    click('.rib[data-id="m:sub"] [data-act=menu]');
    await view.updateComplete;
    const mon = q('.menu [data-mi=monitor]');
    expect(mon instanceof HTMLButtonElement && mon.disabled).toBe(false);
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
  test('subagent rows offer no Archive (it archives a session)', async () => {
    await show(stateMsg(herd([agent('s'), agent('s/a', { kind: 'subagent', sessionId: 's' })])), { type: 'ui', ui: { ...baseUi, mode: 'agents' } });
    expect(qa('.rib[data-id="s/a"] [data-act=archive]')).toHaveLength(0);
  });
  test('archived sessions leave the list for a collapsed Archived (n) group with Restore', async () => {
    const archived = { s: { at: NOW - 3_600_000, activityAt: NOW - 1_000 } };
    await show(stateMsg(herd([agent('s'), agent('t')]), { archived }));
    expect(qa('.vl > .rib, .vl .rib:not(.cl)').map((r) => r.getAttribute('data-id'))).toEqual(['t']);
    expect(text('.arch-h .rn')).toBe('Archived');
    expect(text('.arch-h')).toMatch(/^▸\s*Archived\s*1$/);
    click('.arch-h');
    await view.updateComplete;
    expect(text('.rib.cl[data-id="s"] .inl')).toBe('archived 1h ago');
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
    expect(text('.rib[data-id="b"] .inl')).toBe('Edit: a.ts · 5h');
  });
});

describe('hover descriptions', () => {
  test('every icon in a row says what it is', async () => {
    await show(stateMsg(herd([agent('a')])));
    for (const sel of ['.ico', '.mono, .av', '[data-act=menu]', '[data-act=pin]', '[data-act=archive]']) {
      expect(q(`.rib[data-id="a"] ${sel}`)?.getAttribute('title') ?? '', sel).not.toBe('');
    }
  });
});

});
