// @vitest-environment happy-dom
import type { Agent, PageClientMessage, PageServerMessage } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { SessionPage } from './page.js';

const NOW = 10_000_000;
function agent(id: string, over: Partial<Agent> = {}): Agent {
  return {
    id, kind: 'session', sessionId: id, name: `Session ${id}`, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
    startedAt: NOW - 60_000, lastStepAt: NOW - 1_000, toolCalls: 3, errors: 0, recentSteps: ['Read: a.ts', 'Edit: b.ts'], activity: [], currentStep: 'Edit: b.ts', ...over,
  };
}
function page(over: Partial<PageServerMessage> = {}): PageServerMessage {
  return { type: 'page', session: agent('s1'), subagents: [], ask: null, nowMs: NOW, ...over };
}

let el: SessionPage;
let sent: PageClientMessage[];

async function show(msg: PageServerMessage): Promise<void> {
  el.receive(msg);
  await el.updateComplete;
}
function root(): ShadowRoot {
  if (el.shadowRoot === null) throw new Error('no shadow root');
  return el.shadowRoot;
}
function button(label: string): HTMLButtonElement {
  const found = [...root().querySelectorAll('button')].find((b) => b.textContent.trim() === label);
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
}
function field(selector: string): HTMLInputElement | HTMLTextAreaElement {
  const found = root().querySelector(selector);
  if (!(found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement)) throw new Error(`no field ${selector}`);
  return found;
}
const text = (): string => root().textContent;

beforeEach(() => {
  sent = [];
  el = new SessionPage();
  el.post = (m) => { sent.push(m); };
  document.body.append(el);
});
afterEach(() => { el.remove(); });

describe('session', () => {
  test('shows name, repo, state, steps and tasks', async () => {
    await show(page({ session: agent('s1', { name: 'Fix login', tasks: { done: 2, total: 5 } }) }));
    const t = text();
    expect(t).toContain('Fix login');
    expect(t).toContain('api');
    expect(t).toContain('Running');
    expect(t).toContain('Edit: b.ts');
    expect(t).toContain('Read: a.ts');
    expect(t).toContain('2/5');
  });

  test('shows subagent rows with their steps', async () => {
    await show(page({ subagents: [agent('a1', { kind: 'subagent', name: 'Explore', agentType: 'Explore', currentStep: 'Grep: foo' })] }));
    expect(text()).toContain('Explore');
    expect(text()).toContain('Grep: foo');
  });

  test('links the claude.ai task page safely', async () => {
    await show(page({ session: agent('s1', { monitorUrl: 'https://claude.ai/task/1' }) }));
    const link = root().querySelector('a');
    expect(link?.textContent.trim()).toBe('Task page on claude.ai ↗');
    expect(link?.getAttribute('href')).toBe('https://claude.ai/task/1');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  test('no link without monitorUrl', async () => {
    await show(page());
    expect(root().querySelector('a')).toBeNull();
  });

  test('untracked session', async () => {
    await show(page({ session: null }));
    expect(text()).toContain('This session is no longer tracked.');
  });

  test('lost connection', async () => {
    await show(page());
    el.connection = 'lost';
    await el.updateComplete;
    expect(text()).toContain('Herd restarted. Open the monitor again from Herd.');
  });

  test('retrying connection', async () => {
    await show(page());
    el.connection = 'retrying';
    await el.updateComplete;
    expect(text()).toContain('Reconnecting');
  });

  test('message text is never HTML', async () => {
    await show(page({ session: agent('s1', { question: '<img src=x onerror=alert(1)>', name: '<b>x</b>' }) }));
    expect(root().querySelector('img')).toBeNull();
    expect(root().querySelector('b')).toBeNull();
    expect(text()).toContain('<img src=x onerror=alert(1)>');
  });

  test('ignores a bad message', async () => {
    await show(page());
    el.receive({ nonsense: true });
    await el.updateComplete;
    expect(text()).toContain('Session s1');
  });

  test('uses no inline style attributes or style elements', async () => {
    await show(page({ subagents: [agent('a1', { kind: 'subagent', name: 'Explore' })], session: agent('s1', { tasks: { done: 1, total: 2 } }) }));
    expect(root().querySelector('[style]')).toBeNull();
    expect(root().querySelector('style')).toBeNull();
  });
});

describe('ask', () => {
  test('choice sends the picked option', async () => {
    await show(page({ ask: { id: 'k1', openedAt: NOW, spec: { kind: 'choice', question: 'Keep it?', options: ['Keep it', 'Drop it'] } } }));
    expect(text()).toContain('Keep it?');
    button('Drop it').click();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k1', answer: { kind: 'choice', choice: 'Drop it' } }]);
  });

  test('approval approve', async () => {
    await show(page({ ask: { id: 'k2', openedAt: NOW, spec: { kind: 'approval', question: 'Ship?' } } }));
    button('Approve').click();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k2', answer: { kind: 'approval', decision: 'approve' } }]);
  });

  test('approval reject asks for a reason, empty allowed', async () => {
    await show(page({ ask: { id: 'k2', openedAt: NOW, spec: { kind: 'approval', question: 'Ship?' } } }));
    button('Reject').click();
    await el.updateComplete;
    const box = field('textarea');
    box.value = 'Too risky';
    box.dispatchEvent(new Event('input'));
    button('Send').click();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k2', answer: { kind: 'approval', decision: 'reject', reason: 'Too risky' } }]);
  });

  test('approval reject with empty reason', async () => {
    await show(page({ ask: { id: 'k2', openedAt: NOW, spec: { kind: 'approval', question: 'Ship?' } } }));
    button('Reject').click();
    await el.updateComplete;
    button('Send').click();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k2', answer: { kind: 'approval', decision: 'reject', reason: '' } }]);
  });

  test('approval link: https is a link, other schemes are plain text', async () => {
    const spec = (link: string) => page({ session: agent('s1'), ask: { id: 'k3', openedAt: NOW, spec: { kind: 'approval', question: 'Ship?', link } } });
    await show(spec('https://example.com/pr/1'));
    const a = [...root().querySelectorAll('a')].find((x) => x.getAttribute('href') === 'https://example.com/pr/1');
    expect(a?.getAttribute('rel')).toBe('noopener noreferrer');
    await show(spec('javascript:alert(1)'));
    expect(root().querySelector('a')).toBeNull();
    expect(text()).toContain('javascript:alert(1)');
  });

  test('text send is disabled while empty', async () => {
    await show(page({ ask: { id: 'k4', openedAt: NOW, spec: { kind: 'text', question: 'Name?' } } }));
    expect(button('Send').disabled).toBe(true);
    const box = field('textarea');
    box.value = 'Ada';
    box.dispatchEvent(new Event('input'));
    await el.updateComplete;
    expect(button('Send').disabled).toBe(false);
    button('Send').click();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k4', answer: { kind: 'text', text: 'Ada' } }]);
  });

  test('a new ask resets the typed text', async () => {
    await show(page({ ask: { id: 'k4', openedAt: NOW, spec: { kind: 'text', question: 'Name?' } } }));
    const box = field('textarea');
    box.value = 'Ada';
    box.dispatchEvent(new Event('input'));
    await show(page({ ask: { id: 'k5', openedAt: NOW, spec: { kind: 'text', question: 'Age?' } } }));
    expect(field('textarea').value).toBe('');
  });
});

describe('answers while the socket is down', () => {
  test('every button that sends is disabled until the connection is live', async () => {
    el.connection = 'retrying';
    await show(page({
      ask: { id: 'k1', openedAt: NOW, spec: { kind: 'choice', question: 'Keep it?', options: ['Keep it', 'Drop it'] } },
    }));
    for (const label of ['Keep it', 'Drop it']) expect(button(label).disabled).toBe(true);
    el.connection = 'live';
    await el.updateComplete;
    for (const label of ['Keep it', 'Drop it']) expect(button(label).disabled).toBe(false);
  });

  test('approve and send are disabled while lost; reject still opens the reason', async () => {
    el.connection = 'lost';
    await show(page({ ask: { id: 'k2', openedAt: NOW, spec: { kind: 'approval', question: 'Ship?' } } }));
    expect(button('Approve').disabled).toBe(true);
    button('Reject').click();
    await el.updateComplete;
    expect(button('Send').disabled).toBe(true);
    await show(page({ ask: { id: 'k4', openedAt: NOW, spec: { kind: 'text', question: 'Name?' } } }));
    const box = field('textarea');
    box.value = 'Ada';
    box.dispatchEvent(new Event('input'));
    await el.updateComplete;
    expect(button('Send').disabled).toBe(true);
    expect(sent).toEqual([]);
  });

  test('answer boxes stop at 4000 characters', async () => {
    await show(page({ ask: { id: 'k4', openedAt: NOW, spec: { kind: 'text', question: 'Name?' } } }));
    expect(field('textarea').getAttribute('maxlength')).toBe('4000');
    await show(page({ ask: { id: 'k2', openedAt: NOW, spec: { kind: 'approval', question: 'Ship?' } } }));
    button('Reject').click();
    await el.updateComplete;
    expect(field('textarea').getAttribute('maxlength')).toBe('4000');
  });
});

describe('tool permissions', () => {
  test('show read-only: the question and a hint, no Allow or Deny', async () => {
    await show(page({ session: agent('s1', { question: 'Allow Bash: rm?', waitingSince: NOW }) }));
    expect(text()).toContain('Allow Bash: rm?');
    expect(text()).toContain('Answer it in the terminal or VS Code.');
    expect(root().querySelectorAll('button')).toHaveLength(0);
  });

  test('the hint is hidden while an ask is open, and the ask card still shows its question', async () => {
    await show(page({
      session: agent('s1', { question: 'Keep it?', waitingSince: NOW }),
      ask: { id: 'k1', openedAt: NOW, spec: { kind: 'choice', question: 'Keep it?', options: ['Keep it', 'Drop it'] } },
    }));
    expect(text()).not.toContain('Answer it in the terminal or VS Code.');
    expect(text()).toContain('Keep it?');
    expect(button('Keep it')).toBeDefined();
  });
});
