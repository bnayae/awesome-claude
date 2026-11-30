// @vitest-environment happy-dom
import { EMPTY_FLEET, type Agent, type FleetState } from '@fleet/model';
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
function fleet(agents: Agent[], extra: Partial<FleetState> = {}): FleetState {
  return { ...EMPTY_FLEET, agents: Object.fromEntries(agents.map((a) => [a.id, a])), sources: Object.fromEntries(agents.map((a) => [a.id, 'hook' as const])), ...extra };
}
const stateMsg = (state: FleetState, over: Partial<Extract<HostMessage, { type: 'state' }>> = {}): HostMessage => ({ type: 'state', state, setup: null, connected: true, answerFromView: false, nowMs: NOW, setupHiddenAt: null, readyAcknowledged: false, setupCommands: [], ...over });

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

const waiting = agent('w', { question: 'Allow Bash: rm -rf dist?', waitingSince: NOW - 35_000 });

describe('needs-you strip', () => {
  test('shows the waiting agent and its question', async () => {
    await show(stateMsg(fleet([waiting, agent('r')])));
    expect(text('.strip')).toContain('Session w');
    expect(text('.strip')).toContain('Allow Bash: rm -rf dist?');
  });

  test('no Allow/Deny while answering from the view is off', async () => {
    await show(stateMsg(fleet([waiting])), { type: 'permission', requestId: 'p1', sessionId: 'w', question: 'Allow Bash: rm -rf dist?', detail: '{"command":"rm -rf dist"}' });
    expect(qa('.strip [data-act=allow]')).toHaveLength(0);
    expect(qa('.strip [data-act=open-chat]')).toHaveLength(1);
  });

  test('Allow/Deny with a permission and the setting on; full detail shown; gone after cancel', async () => {
    await show(stateMsg(fleet([waiting]), { answerFromView: true }), { type: 'permission', requestId: 'p1', sessionId: 'w', question: 'q', detail: '{"command":"rm -rf dist"}' });
    expect(text('.strip .detail')).toContain('rm -rf dist');
    click('.strip [data-act=allow]');
    expect(sent).toContainEqual({ type: 'answer', requestId: 'p1', behavior: 'allow' });
    await show({ type: 'permission-cancel', requestId: 'p1' });
    expect(qa('.strip [data-act=allow]')).toHaveLength(0);
  });
});

describe('ribbons', () => {
  test('click expands with labelled fields in the fixed order', async () => {
    await show(stateMsg(fleet([agent('a', { tasks: { done: 1, total: 4 } })])));
    click('.rib[data-id="a"] .l1');
    await view.updateComplete;
    expect(qa('.rib[data-id="a"] .det .row > b').map((b) => b.textContent)).toEqual(['Where', 'Progress', 'Health', 'Activity', 'Steps', 'Actions']);
    expect(sent.at(-1)).toMatchObject({ type: 'ui', ui: { expanded: ['a'] } });
  });

  test('Stop only for a background session', async () => {
    await show(stateMsg(fleet([agent('bg'), agent('in')], { kinds: { bg: 'background', in: 'interactive' } }), {}), { type: 'ui', ui: { mode: 'sessions', grouping: 'flat', order: 'needs', filter: '', pinned: [], expanded: ['bg', 'in'], collapsedRepos: [] } });
    expect(qa('.rib[data-id="bg"] [data-act=stop]')).toHaveLength(1);
    expect(qa('.rib[data-id="in"] [data-act=stop]')).toHaveLength(0);
  });

  test('60 agents with long names render one line each', async () => {
    const many = Array.from({ length: 60 }, (_, i) => agent(`a${String(i)}`, { name: 'n'.repeat(200) }));
    await show(stateMsg(fleet(many)));
    expect(qa('.rib')).toHaveLength(60);
    expect(qa('.rib .l2')).toHaveLength(0);
    expect(STYLES).toMatch(/\.name\s*\{[^}]*text-overflow:\s*ellipsis/);
  });
});

describe('header', () => {
  test('order button cycles and posts ui', async () => {
    await show(stateMsg(fleet([agent('a')])));
    expect(text('[data-act=order]')).toContain('Needs you first');
    click('[data-act=order]');
    await view.updateComplete;
    expect(text('[data-act=order]')).toContain('Near done first');
    expect(sent.at(-1)).toMatchObject({ type: 'ui', ui: { order: 'near' } });
  });

  test('filter hides other ribbons', async () => {
    await show(stateMsg(fleet([agent('a', { name: 'Fix login' }), agent('b', { name: 'Docs' })])));
    view.setFilter('login');
    await view.updateComplete;
    expect(qa('.rib').map((r) => r.getAttribute('data-id'))).toEqual(['a']);
  });
});

describe('footer', () => {
  test('failed part hidden at 0, shown above 0', async () => {
    await show(stateMsg(fleet([agent('a')], { today: { day: 'd', shipped: 2, failed: 0 } })));
    expect(qa('.badge .bf')).toHaveLength(0);
    await show(stateMsg(fleet([agent('a')], { today: { day: 'd', shipped: 2, failed: 1 } })));
    expect(qa('.badge .bf')).toHaveLength(1);
  });

  test('history lists ended agents newest first', async () => {
    const history = [agent('new', { endedAt: NOW - 100_000 }), agent('old', { endedAt: NOW - 200_000, failReason: 'tsc' })];
    await show(stateMsg(fleet([], { history })));
    click('[data-act=history]');
    await view.updateComplete;
    expect(qa('.histp .dr').map((r) => r.getAttribute('data-id'))).toEqual(['new', 'old']);
    expect(text('.histp')).toContain('tsc');
  });
});

describe('robustness', () => {
  test('a malformed message keeps the last state', async () => {
    await show(stateMsg(fleet([agent('a')])), { type: 'state', state: { agents: 'nope' } }, 42, null);
    expect(qa('.rib')).toHaveLength(1);
  });

  test('not connected shows the calm line and keeps the last list', async () => {
    await show(stateMsg(fleet([agent('a')])), stateMsg(fleet([agent('a')]), { connected: false }));
    expect(text('.offline')).toContain('Fleet service not connected');
    expect(qa('.rib')).toHaveLength(1);
  });

  test('reduce motion turns the motion class off', async () => {
    view.remove();
    reduce = true;
    view = new AgentView();
    document.body.append(view);
    await show(stateMsg(fleet([agent('a'), waiting])));
    expect(qa('.motion')).toHaveLength(0);
  });

  test('motion class is on by default', async () => {
    await show(stateMsg(fleet([agent('a')])));
    expect(qa('.motion')).toHaveLength(1);
  });
});
