// @vitest-environment happy-dom
import type { Agent, ChromeInfo, PageClientMessage, PageServerMessage, SessionTask } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { OPEN_WAIT_MS } from '@herd/webview-agent-view/picker';
import { SessionPage } from './page.js';
import { PAGE_STYLES } from './styles.js';

const NOW = 10_000_000;
function agent(id: string, over: Partial<Agent> = {}): Agent {
  return {
    id, kind: 'session', sessionId: id, name: `Session ${id}`, repo: { name: 'api', root: '/r/api' }, place: { kind: 'branch', name: 'main', path: '/r/api' },
    startedAt: NOW - 60_000, lastStepAt: NOW - 1_000, toolCalls: 3, errors: 0, recentSteps: ['Read: a.ts', 'Edit: b.ts'], activity: [], currentStep: 'Edit: b.ts', ...over,
  };
}
function page(over: Partial<PageServerMessage> = {}): PageServerMessage {
  return { type: 'page', session: agent('s1'), subagents: [], ask: null, nowMs: NOW, live: true, ...over };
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
  localStorage.clear();
  sent = [];
  el = new SessionPage();
  el.post = (m) => { sent.push(m); };
  document.body.append(el);
});
afterEach(() => { el.remove(); });

describe('session', () => {
  test('shows name, repo, state and the current step; no tool calls, no steps list', async () => {
    await show(page({ session: agent('s1', { name: 'Fix login' }) }));
    const t = text();
    expect(t).toContain('Fix login');
    expect(t).toContain('api');
    expect(t).toContain('Running');
    expect(t).toContain('Edit: b.ts');
    expect(t).not.toContain('tool calls');
    expect(t).not.toContain('Read: a.ts');
    expect(root().querySelector('.steps')).toBeNull();
  });

  test('keeps errors in the meta line', async () => {
    await show(page({ session: agent('s1', { errors: 2 }) }));
    expect(root().querySelector('.meta')?.textContent).toContain('2 errors');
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

  test('without a page: a Create claude.ai page button that sends page-request', async () => {
    await show(page());
    button('Create claude.ai page').click();
    expect(sent).toEqual([{ type: 'page-request' }]);
  });

  test('the Create button is off while the connection is down', async () => {
    el.connection = 'retrying';
    await show(page());
    expect(button('Create claude.ai page').disabled).toBe(true);
  });

  test('requested: says it is made on the next turn, no button', async () => {
    await show(page({ session: agent('s1', { pageRequestedAt: NOW - 5 }) }));
    expect(text()).toContain('claude.ai page requested · made on the next turn');
    expect([...root().querySelectorAll('button')].some((b) => b.textContent.includes('Create claude.ai page'))).toBe(false);
  });

  test('a request older than two minutes offers Ask again, which sends page-request', async () => {
    await show(page({ session: agent('s1', { pageRequestedAt: NOW - 2 * 60_000 }) }));
    expect(text()).toContain('claude.ai page requested · made on the next turn');
    button('Ask again').click();
    expect(sent).toEqual([{ type: 'page-request' }]);
  });

  test('no Ask again for a fresh request; it comes once two minutes pass, with no new push', async () => {
    vi.useFakeTimers();
    try {
      await show(page({ session: agent('s1', { pageRequestedAt: NOW - 60_000 }) }));
      expect(text()).not.toContain('Ask again');
      vi.advanceTimersByTime(60_000);
      await el.updateComplete;
      expect(button('Ask again').disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test('an ended turn: Create only while its process lives; the state reads Idle', async () => {
    await show(page({ session: agent('s1', { endedAt: NOW - 5 }), live: true }));
    expect(text()).toContain('Idle · waiting for your prompt');
    expect(button('Create claude.ai page').disabled).toBe(false);
    await show(page({ session: agent('s1', { endedAt: NOW - 5 }), live: false }));
    expect(text()).toContain('Shipped');
    expect(text()).not.toContain('Create claude.ai page');
  });

  test('an ended session (closed or failed) offers no Create or Ask again button', async () => {
    await show(page({ session: agent('s1', { endedAt: NOW - 5, closedAt: NOW - 1 }) }));
    expect(text()).not.toContain('Create claude.ai page');
    await show(page({ session: agent('s1', { endedAt: NOW - 5, failReason: 'boom', pageRequestedAt: NOW - 5 * 60_000 }) }));
    expect(text()).toContain('claude.ai page requested');
    expect(text()).not.toContain('Ask again');
  });

  test('an idle session (turn ended, still open) keeps the Create button', async () => {
    await show(page({ session: agent('s1', { endedAt: NOW - 5 }) }));
    expect(button('Create claude.ai page').disabled).toBe(false);
  });

  test('with a page, the link wins over a request', async () => {
    await show(page({ session: agent('s1', { monitorUrl: 'https://claude.ai/task/1', pageRequestedAt: NOW - 5 }) }));
    expect(text()).toContain('Task page on claude.ai ↗');
    expect(text()).not.toContain('requested');
    expect(text()).not.toContain('Create claude.ai page');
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

  test('retrying before any session shows a banner', async () => {
    el.connection = 'retrying';
    await el.updateComplete;
    expect(text()).toContain('Reconnecting…');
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
    // The only button is the claude.ai page row's.
    expect([...root().querySelectorAll('button')].map((b) => b.textContent.trim())).toEqual(['Create claude.ai page']);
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

describe('session card', () => {
  const MIN = 60_000;
  const minute = (ms: number): number => Math.floor(ms / MIN);
  const row = (id: string, state: SessionTask['state'], over: Partial<SessionTask> = {}): SessionTask => ({ id, subject: `Task ${id}`, state, since: NOW - 9 * MIN, reviewRounds: 0, ...over });
  const tasks: SessionTask[] = [
    ...['1', '2', '3', '4', '5'].map((id) => row(id, 'done', { doneAt: NOW - 26 * MIN })),
    row('6', 'review', { reviewRounds: 1 }),
    row('7', 'running'),
    row('8', 'blocked', { blockedReason: 'lint gate red' }),
    row('9', 'pending'),
    row('10', 'pending'),
  ];
  const start = NOW - 203 * MIN;
  const card = (over: Partial<Agent> = {}): Agent =>
    agent('s1', { startedAt: start, taskList: tasks, timeline: { working: [[minute(start), minute(start) + 100]], waiting: [] }, ...over });
  const chartOnly = (from: number): Agent => agent('s1', { startedAt: from, timeline: { working: [[minute(from), minute(NOW)]], waiting: [] } });
  const q = (sel: string): Element | null => root().querySelector(sel);
  const qa = (sel: string): Element[] => [...root().querySelectorAll(sel)];
  const txt = (sel: string): string => q(sel)?.textContent.trim() ?? '';

  test('state bar, count, full chart, KPI grid and one table row per task', async () => {
    await show(page({ session: card() }));
    const bar = q('.sbar');
    expect(bar?.getAttribute('role')).toBe('img');
    expect(bar?.getAttribute('aria-label')).toBe('5 done, 1 running, 1 in review, 1 blocked, 2 pending, of 10 tasks');
    expect(txt('.count')).toBe('5 of 10 tasks done');
    expect(q('.achart.summary .axis')).toBeNull();
    expect(q('.achart.summary')?.getAttribute('title')).toBe('3h 23m ago – now · 1 bar = 10 min');
    expect(q('.achart.mini')).toBeNull();
    expect(qa('.kpis .k').map((k) => k.textContent)).toEqual(['Waited on you', 'Subagents', 'Tokens · cost', 'Commits', 'Last done']);
    expect(qa('tr.task').map((r) => r.getAttribute('data-task'))).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(qa('th').map((h) => h.textContent.trim())).toEqual(['Task', 'What', 'Status', 'Note', 'Updated']);
    expect(txt('tr.task[data-task="6"] .spill')).toBe('In review');
    expect(q('tr.task[data-task="6"] .spill')?.classList.contains('st-review')).toBe(true);
    expect(txt('tr.task[data-task="6"] td.id')).toBe('#6');
    expect(root().querySelector('progress')).toBeNull();
  });

  test('Updated shows the last change as MMM D, h:mm A, local time', async () => {
    const at = new Date(2026, 11, 15, 15, 4).getTime();
    await show(page({ session: card({ taskList: [row('1', 'running', { since: at })] }) }));
    expect(txt('tr.task td.when')).toBe('Dec 15, 3:04 PM');
    const midnight = new Date(2026, 0, 2, 0, 30).getTime();
    await show(page({ session: card({ taskList: [row('1', 'running', { since: midnight })] }) }));
    expect(txt('tr.task td.when')).toBe('Jan 2, 12:30 AM');
  });

  test('the chart shows without tasks, the rest of the task parts do not', async () => {
    await show(page({ session: chartOnly(start) }));
    expect(q('.achart.summary')).not.toBeNull();
    expect(q('.kpis')).not.toBeNull();
    expect(q('.sbar')).toBeNull();
    expect(q('.count')).toBeNull();
    expect(q('table')).toBeNull();
    expect(q('.ghead')).toBeNull();
  });

  test('no summary: none of the new parts render', async () => {
    await show(page());
    for (const sel of ['.sbar', '.count', '.achart', '.kpis', 'table']) expect(q(sel)).toBeNull();
  });

  test('a task row opens its drill-down, a second click and Escape close it', async () => {
    await show(page({ session: card() }));
    const taskRow = q('tr.task[data-task="8"]');
    if (!(taskRow instanceof HTMLElement)) throw new Error('no row');
    expect(taskRow.getAttribute('role')).toBe('button');
    expect(taskRow.getAttribute('aria-expanded')).toBe('false');
    taskRow.click();
    await el.updateComplete;
    expect(txt('.drill')).toContain('Blocked: lint gate red');
    expect(txt('.drill')).toContain('Commits: —');
    expect(q('tr.task[data-task="8"]')?.getAttribute('aria-expanded')).toBe('true');
    taskRow.click();
    await el.updateComplete;
    expect(q('.drill')).toBeNull();
    q('tr.task[data-task="7"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await el.updateComplete;
    expect(q('.drill')).not.toBeNull();
    q('tr.task[data-task="7"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await el.updateComplete;
    expect(q('.drill')).toBeNull();
    expect(root().activeElement?.getAttribute('data-task')).toBe('7');
  });

  test('the KPI grid has one column per KPI cell on the page', () => {
    expect(PAGE_STYLES).toContain('.hcard .kpis { grid-template-columns:repeat(5, minmax(0, 1fr)); }');
    expect(PAGE_STYLES).not.toContain('repeat(6');
  });


  test('Subagents counts m.subagents', async () => {
    const sub = agent('a1', { kind: 'subagent', sessionId: 's1', name: 'Explore' });
    await show(page({ session: card(), subagents: [sub] }));
    expect(qa('.kpis .v')[1]?.textContent).toBe('1');
  });

  test('bars advance with time: a second message 10 minutes later gives 10 more idle bars', async () => {
    const short = chartOnly(NOW - 10 * MIN);
    await show(page({ session: short }));
    const before = qa('.achart.summary .bars > .bs > i[class^="b-"]').length;
    await show(page({ session: short, nowMs: NOW + 10 * MIN }));
    const bars = qa('.achart.summary .bars > .bs > i[class^="b-"]');
    expect(bars.length).toBe(before + 10);
    expect(bars.slice(-10).every((b) => b.className === 'b-idle')).toBe(true);
  });

  test('the needs-you pill shows for a question or an ask, and the ask card and question stay', async () => {
    await show(page({ session: card({ question: 'Allow Bash?' }) }));
    expect(txt('.head .pill')).toBe('needs you');
    expect(txt('.q')).toBe('Allow Bash?');
    await show(page({ session: card(), ask: { id: 'k', spec: { kind: 'text', question: 'Which name?' }, openedAt: NOW - MIN } }));
    expect(txt('.head .pill')).toBe('needs you');
    expect(q('.card.ask')).not.toBeNull();
    await show(page({ session: card() }));
    expect(q('.pill')).toBeNull();
  });

  test('the monitor link stays', async () => {
    await show(page({ session: card({ monitorUrl: 'https://claude.ai/task/1' }) }));
    expect(q('a')?.getAttribute('href')).toBe('https://claude.ai/task/1');
  });
});

describe('layout', () => {
  const MIN = 60_000;
  const minute = (ms: number): number => Math.floor(ms / MIN);
  const start = NOW - 60 * MIN;
  const row = (id: string, subject: string, state: SessionTask['state'], over: Partial<SessionTask> = {}): SessionTask => ({ id, subject, state, since: NOW - 9 * MIN, reviewRounds: 0, ...over });
  const withTasks = (taskList: SessionTask[]): Agent => agent('s1', { startedAt: start, taskList, timeline: { working: [[minute(start), minute(NOW)]], waiting: [] } });
  const grouped = (): Agent => withTasks([
    row('1', 'Design · Design doc', 'done', { doneAt: NOW - MIN, startedAt: start, endedAt: NOW - MIN, work: [[minute(start), minute(start) + 5]] }),
    row('2', 'Design · Plan', 'done', { doneAt: NOW - MIN, startedAt: start, endedAt: NOW - MIN, work: [[minute(start), minute(start) + 5]] }),
    row('3', 'Plan · T1', 'running', { startedAt: start, work: [[minute(start), minute(start) + 5]] }),
  ]);
  const q = (sel: string): Element | null => root().querySelector(sel);
  const qa = (sel: string): Element[] => [...root().querySelectorAll(sel)];
  const flat = (e: Element | null | undefined): string => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const section = (name: string): Element => {
    const found = qa('section.group').find((g) => flat(g.querySelector('.ghead .gname')) === name);
    if (found === undefined) throw new Error(`no group ${name}`);
    return found;
  };

  const heading = (name: string): HTMLElement => {
    const h = section(name).querySelector('.ghead');
    if (!(h instanceof HTMLElement)) throw new Error(`no heading ${name}`);
    return h;
  };
  const openGroup = async (name: string): Promise<void> => {
    if (heading(name).getAttribute('aria-expanded') === 'false') {
      heading(name).click();
      await el.updateComplete;
    }
  };

  test('header: name, repo · place, live state', async () => {
    await show(page({ session: agent('s1', { name: 'Fix login' }) }));
    expect(flat(q('header h1'))).toBe('Fix login');
    expect(flat(q('header .hsub'))).toContain('api · main');
    expect(flat(q('header .live'))).toBe('Live');
    el.connection = 'retrying';
    await el.updateComplete;
    expect(flat(q('header .live'))).toBe('Reconnecting…');
  });

  test('summary card counts and legend', async () => {
    await show(page({ session: withTasks([
      ...['1', '2', '3', '4'].map((id) => row(id, `Task ${id}`, 'done')),
      row('5', 'Task 5', 'running'),
      row('6', 'Task 6', 'pending'),
    ]) }));
    expect(flat(q('.summary .count'))).toBe('4 of 6 tasks done');
    expect(flat(q('.summary .count big'))).toBe('4');
    expect(qa('.summary .legend > span').map(flat)).toEqual(['Done 4', 'Running 1', 'Pending 1']);
    expect(q('.summary .achart.summary')).not.toBeNull();
    expect(q('.summary .kpis')).not.toBeNull();
  });

  test('groups from subjects with headers and counts', async () => {
    await show(page({ session: grouped() }));
    await openGroup('Design');
    expect(qa('.ghead').map((h) => flat(h.querySelector('h2')))).toEqual(['Design 2 of 2 done', 'Plan 0 of 1 done']);
    expect(flat(section('Design').querySelector('tr.task[data-task="1"] .wt'))).toBe('Design doc');
    expect(section('Plan').querySelectorAll('tr.task')).toHaveLength(1);
  });

  test('unnamed group has no header', async () => {
    await show(page({ session: withTasks([row('1', 'Write tests', 'running'), row('2', 'Ship it', 'pending')]) }));
    expect(qa('section.group')).toHaveLength(1);
    expect(q('.ghead')).toBeNull();
    expect(qa('tr.task')).toHaveLength(2);
  });

  test('collapse done folds per group and persists', async () => {
    await show(page({ session: grouped() }));
    await openGroup('Design');
    const toggle = button('Collapse done tasks');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    toggle.click();
    await el.updateComplete;
    expect(localStorage.getItem('herd-page:collapse-done')).toBe('1');
    expect(button('Show done tasks').getAttribute('aria-pressed')).toBe('true');
    const design = (): Element => section('Design');
    expect(design().querySelectorAll('tr.task')).toHaveLength(0);
    expect([...design().querySelectorAll('tr.dfold')].map(flat)).toEqual(['✓ 2 done tasks']);
    expect(section('Plan').querySelector('tr.dfold')).toBeNull();
    expect(section('Plan').querySelectorAll('tr.task')).toHaveLength(1);

    const fold = design().querySelector('tr.dfold button');
    if (!(fold instanceof HTMLButtonElement)) throw new Error('no fold button');
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    fold.click();
    await el.updateComplete;
    expect(design().querySelectorAll('tr.task')).toHaveLength(2);
    expect(design().querySelector('tr.dfold button')?.getAttribute('aria-expanded')).toBe('true');
    expect(flat(design().querySelector('tr.dfold:last-child'))).toBe('Hide done tasks');

    el.remove();
    el = new SessionPage();
    document.body.append(el);
    await show(page({ session: grouped() }));
    await openGroup('Design');
    expect(design().querySelectorAll('tr.task')).toHaveLength(0);
    button('Show done tasks').click();
    await el.updateComplete;
    expect(localStorage.getItem('herd-page:collapse-done')).toBe('0');
    expect(design().querySelectorAll('tr.task')).toHaveLength(2);
    expect(q('tr.dfold')).toBeNull();
  });

  test('no collapse toggle while no task is done', async () => {
    await show(page({ session: withTasks([row('1', 'Write tests', 'running')]) }));
    expect(qa('button').map((b) => b.textContent.trim())).not.toContain('Collapse done tasks');
  });

  test('blocked row shows its reason in Note', async () => {
    await show(page({ session: withTasks([
      row('1', 'Write tests', 'blocked', { note: 'old note', blockedReason: 'lint gate red' }),
      row('2', 'Ship it', 'running', { note: 'halfway' }),
    ]) }));
    expect(flat(q('tr.task[data-task="1"] td.note'))).toBe('lint gate red');
    expect(flat(q('tr.task[data-task="2"] td.note'))).toBe('halfway');
    expect(flat(q('tr.task[data-task="1"] .spill'))).toBe('Blocked');
  });

  test('each row and group header has a task chart', async () => {
    await show(page({ session: grouped() }));
    await openGroup('Design');
    expect(qa('tr.task')).toHaveLength(3);
    for (const r of qa('tr.task')) expect(r.querySelector('td.what .achart.task')).not.toBeNull();
    for (const h of qa('.ghead')) expect(h.querySelector('.achart.task')).not.toBeNull();
    expect(section('Design').querySelector('.ghead .achart')?.getAttribute('aria-label')).toMatch(/^Design activity: \d+% working$/);
  });

  test('a task that never ran has no chart; a skipped row has its own pill and legend entry', async () => {
    await show(page({ session: withTasks([
      row('1', 'G · a', 'skipped', { endedAt: NOW - MIN }),
      row('2', 'G · b', 'pending'),
    ]) }));
    expect(q('tr.task[data-task="2"] .achart')).toBeNull();
    expect(q('tr.task[data-task="1"] .achart')).toBeNull();
    expect(q('.ghead .achart')).toBeNull();
    expect(flat(q('tr.task[data-task="1"] .spill'))).toBe('Skipped');
    expect(q('tr.task[data-task="1"] .spill')?.classList.contains('st-skipped')).toBe(true);
    expect(qa('.summary .legend > span').map(flat)).toEqual(['Skipped 1', 'Pending 1']);
    expect(flat(q('.summary .count'))).toBe('1 of 2 tasks done');
  });

  describe('groups and folds', () => {
    const designRows = (): number => section('Design').querySelectorAll('tr.task').length;

    test('finished group starts collapsed and opens on click', async () => {
      await show(page({ session: grouped() }));
      expect(heading('Design').getAttribute('aria-expanded')).toBe('false');
      expect(flat(heading('Design').querySelector('.caret'))).toBe('▸');
      expect(section('Design').querySelector('table')).toBeNull();
      expect(heading('Plan').getAttribute('aria-expanded')).toBe('true');
      expect(section('Plan').querySelector('table')).not.toBeNull();
      heading('Design').click();
      await el.updateComplete;
      expect(heading('Design').getAttribute('aria-expanded')).toBe('true');
      expect(flat(heading('Design').querySelector('.caret'))).toBe('▾');
      expect(designRows()).toBe(2);
    });

    test('opened finished group closes again on heading click, and stays open across updates; nothing is stored', async () => {
      await show(page({ session: grouped() }));
      heading('Design').click();
      await el.updateComplete;
      await show(page({ session: grouped(), nowMs: NOW + MIN }));
      expect(designRows()).toBe(2);
      heading('Design').click();
      await el.updateComplete;
      expect(designRows()).toBe(0);
      expect(heading('Design').getAttribute('aria-expanded')).toBe('false');
      expect(localStorage.length).toBe(0);
    });

    test('a running group can be closed by hand', async () => {
      await show(page({ session: grouped() }));
      heading('Plan').click();
      await el.updateComplete;
      expect(section('Plan').querySelector('table')).toBeNull();
    });

    test('heading is a keyboard button: Enter and Space toggle', async () => {
      await show(page({ session: grouped() }));
      expect(heading('Design').getAttribute('role')).toBe('button');
      expect(heading('Design').getAttribute('tabindex')).toBe('0');
      heading('Design').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await el.updateComplete;
      expect(designRows()).toBe(2);
      heading('Design').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      await el.updateComplete;
      expect(designRows()).toBe(0);
    });

    test('fold row expands and Hide done tasks folds again', async () => {
      await show(page({ session: grouped() }));
      await openGroup('Design');
      button('Collapse done tasks').click();
      await el.updateComplete;
      expect(flat(section('Design').querySelector('tr.dfold'))).toBe('✓ 2 done tasks');
      button('✓ 2 done tasks').click();
      await el.updateComplete;
      expect(designRows()).toBe(2);
      const last = section('Design').querySelector('tbody > tr:last-child');
      expect(flat(last)).toBe('Hide done tasks');
      button('Hide done tasks').click();
      await el.updateComplete;
      expect(designRows()).toBe(0);
      expect(flat(section('Design').querySelector('tr.dfold'))).toBe('✓ 2 done tasks');
    });

    test('group heading has caret, mini state bar and group chart in that order', async () => {
      await show(page({ session: grouped() }));
      const h = heading('Design');
      expect([...h.children].map((c) => c.className.split(' ')[0] || c.tagName)).toEqual(['caret', 'H2', 'sbar', 'achart']);
      expect(h.querySelector('.sbar')?.getAttribute('aria-label')).toBe('2 done, of 2 tasks');
      expect(h.querySelector('.achart')?.getAttribute('aria-label')).toMatch(/^Design activity: /);
      expect(PAGE_STYLES).toMatch(/\.ghead \.sbar\s*\{[^}]*width:72px[^}]*height:5px/);
      expect(PAGE_STYLES).toMatch(/\.ghead \.achart\.task\s*\{ width:100px/);
      expect(PAGE_STYLES).toMatch(/\.wbox \.achart\.task \.bars\s*\{ width:84px; height:13px/);
    });
  });

  describe('task chart times', () => {
    const at = (h: number, m: number): number => new Date(2026, 11, 15, h, m).getTime();
    const lines = (id: string): string[] => qa(`tr.task[data-task="${id}"] .achart .times span`).map(flat);

    test('page task chart shows start and end times', async () => {
      const t0 = at(9, 5);
      const t1 = at(10, 40);
      await show(page({ nowMs: at(12, 0), session: agent('s1', { startedAt: t0, taskList: [row('1', 'Write tests', 'done', { startedAt: t0, endedAt: t1, work: [[minute(t0), minute(t1)]] })], timeline: { working: [[minute(t0), minute(t1)]], waiting: [] } }) }));
      expect(lines('1')).toEqual(['09:05', '10:40']);
    });

    test('open task shows now as end', async () => {
      const t0 = at(9, 5);
      await show(page({ nowMs: at(12, 0), session: agent('s1', { startedAt: t0, taskList: [row('1', 'Write tests', 'running', { startedAt: t0, work: [[minute(t0), minute(at(12, 0))]] })], timeline: { working: [[minute(t0), minute(at(12, 0))]], waiting: [] } }) }));
      expect(lines('1')).toEqual(['09:05', 'now']);
    });

    test('a task with no work has no chart and no times', async () => {
      await show(page({ session: withTasks([row('1', 'Write tests', 'pending')]) }));
      expect(q('tr.task .times')).toBeNull();
    });

    test('the group chart shows no times', async () => {
      await show(page({ session: grouped() }));
      expect(q('.ghead .times')).toBeNull();
    });
  });

  test('group name is title case at 14px 700', async () => {
    await show(page({ session: grouped() }));
    expect(flat(q('.ghead .gname'))).toBe('Design');
    expect(PAGE_STYLES).toMatch(/\.ghead h2\s*\{[^}]*font-size:14px; font-weight:700; letter-spacing:\.05em; text-transform:none/);
    expect(PAGE_STYLES).not.toMatch(/\.ghead h2\s*\{[^}]*text-transform:uppercase/);
    expect(PAGE_STYLES).toMatch(/\.ghead \.gcount\s*\{[^}]*text-transform:none/);
    expect(PAGE_STYLES).toMatch(/\.ghead \.achart\.task \.bars\s*\{ width:100px; height:12px/);
  });

  describe('summary chart', () => {
    const long = (): Agent => {
      const t0 = NOW - 10 * 60 * MIN;
      return agent('s1', { startedAt: t0, taskList: [row('1', 'Task 1', 'running')], timeline: { working: [[minute(t0), minute(NOW)]], waiting: [] } });
    };

    test('summary chart sits in the progress row after the bar', async () => {
      await show(page({ session: withTasks([row('1', 'Task 1', 'running')]) }));
      const prow = q('.summary .prow');
      expect([...(prow?.children ?? [])].map((c) => c.className.split(' ').slice(0, 2).join(' '))).toEqual(['sbar', 'achart summary']);
      expect(q('.summary .achart.full')).toBeNull();
      expect(PAGE_STYLES).toMatch(/\.sbar\s*\{[^}]*height:7px/);
      expect(PAGE_STYLES).toMatch(/\.prow\s*\{[^}]*gap:8px 18px/);
      expect(PAGE_STYLES).toMatch(/\.prow \.sbar\s*\{[^}]*flex:1/);
      expect(PAGE_STYLES).toMatch(/\.achart\.summary \.bars\s*\{ width:150px; height:15px/);
      expect(PAGE_STYLES).not.toMatch(/\.achart\.summary \{ flex:1 1 100%/);
      expect(qa('.card.summary > *').map((e) => e.className.split(' ')[0])).toEqual(['srow', 'prow', 'legend', 'kpis']);
    });

    test('summary chart has no axis line and carries the range in its title', async () => {
      const t0 = NOW - (3 * 60 + 20) * MIN;
      await show(page({ session: agent('s1', { startedAt: t0, taskList: [row('1', 'Task 1', 'running')], timeline: { working: [[minute(t0), minute(NOW)]], waiting: [] } }) }));
      expect(q('.summary .axis')).toBeNull();
      expect(q('.summary .achart.summary')?.getAttribute('title')).toBe('3h 20m ago – now · 1 bar = 10 min');
    });

    test('summary chart has at most 34 bars', async () => {
      await show(page({ session: long() }));
      const n = qa('.summary .achart.summary .bars > .bs').length;
      expect(n).toBeGreaterThan(0);
      expect(n).toBeLessThanOrEqual(34);
      expect(q('.summary .achart.summary')?.getAttribute('title')).toBe('10h 00m ago – now · 1 bar = 30 min');
    });

    test('page charts use the muted bar style', () => {
      expect(PAGE_STYLES).toMatch(/\.hcard \.achart \.bars, \.hcard \.achart\.task \.bars\s*\{ gap:1\.5px/);
      expect(PAGE_STYLES).toMatch(/\.achart \.bs > i\s*\{ border-radius:1\.5px 1\.5px 0 0/);
      expect(PAGE_STYLES).toMatch(/i\.b-working\s*\{ opacity:\.7/);
      for (const [state, color] of [['running', 'run'], ['review', 'review'], ['fixing', 'fixing'], ['failed', 'red'], ['done', 'green']] as const) {
        expect(PAGE_STYLES).toContain(`i.b-st-${state}`);
        expect(PAGE_STYLES).toContain(`background:color-mix(in srgb, var(--${color}) 55%, var(--card))`);
      }
      expect(PAGE_STYLES).not.toMatch(/b-idle\s*\{[^}]*color-mix/);
    });
  });

  test('current question line shows between the summary and the groups', async () => {
    await show(page({ session: { ...grouped(), question: 'Allow Bash?' } }));
    const order = qa('.card.summary, .q, section.group').map((e) => (e.matches('.card.summary') ? 'summary' : e.matches('.q') ? 'q' : 'group'));
    expect(order).toEqual(['summary', 'q', 'group', 'group']);
  });
  describe('narrow layout (below 600px)', () => {
    const narrow = (): string => [...PAGE_STYLES.matchAll(/@media \(max-width: 599px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1] ?? '').join('\n');
    const rows = (): SessionTask[] => [
      row('1', 'Write tests', 'blocked', { note: 'old note', blockedReason: 'lint gate red' }),
      row('2', 'Ship it', 'running', { note: 'halfway' }),
      row('3', 'No note', 'pending'),
    ];

    test('narrow table has Task, What and Status columns only', () => {
      expect(narrow()).toMatch(/th:nth-child\(4\), th:nth-child\(5\), td\.note, td\.when\s*\{ display:none; \}/);
      expect(narrow()).toMatch(/table\s*\{ min-width:0; \}/);
      expect(narrow()).toMatch(/\.wt\s*\{[^}]*flex:1 1 100%/);
    });

    test('narrow row shows the note under the title', async () => {
      await show(page({ session: withTasks(rows()) }));
      const cell = (id: string): Element | null => q(`tr.task[data-task="${id}"] td.what`);
      expect([...(cell('1')?.children ?? [])].map((c) => c.className.split(' ')[0])).toEqual(['wbox', 'nline']);
      expect(flat(cell('1')?.querySelector('.nline'))).toBe('lint gate red');
      expect(flat(cell('2')?.querySelector('.nline'))).toBe('halfway');
      expect(cell('3')?.querySelector('.nline')).toBeNull();
      expect(PAGE_STYLES).toMatch(/\.nline\s*\{ display:none; \}/);
      expect(narrow()).toMatch(/\.nline\s*\{[^}]*display:block[^}]*color:var\(--dim\)/);
    });

    test('narrow drill shows the updated time', async () => {
      const at = new Date(2026, 11, 15, 15, 4).getTime();
      await show(page({ session: withTasks([row('1', 'Write tests', 'running', { since: at })]) }));
      expect(q('.drow')).toBeNull();
      (q('tr.task') as HTMLElement).click();
      await el.updateComplete;
      expect(flat(q('.drow .dwhen'))).toBe('Updated Dec 15, 3:04 PM');
      expect(PAGE_STYLES).toMatch(/\.dwhen\s*\{ display:none; \}/);
      expect(narrow()).toMatch(/\.dwhen\s*\{[^}]*display:block/);
    });

    test('stats values are never truncated', () => {
      const rules = [...PAGE_STYLES.matchAll(/\.hcard \.kpis \.v\s*\{([^}]*)\}/g)].map((m) => m[1] ?? '').filter((r) => r.includes('white-space'));
      const last = rules[rules.length - 1] ?? '';
      expect(last).toMatch(/white-space:normal/);
      expect(last).toMatch(/text-overflow:clip/);
      expect(last).not.toMatch(/ellipsis|nowrap/);
    });

    test('narrow summary chart stays on the progress row', () => {
      expect(PAGE_STYLES).not.toMatch(/\.achart\.summary \{ flex:1 1 100%/);
      expect(narrow()).not.toMatch(/achart\.summary/);
      expect(PAGE_STYLES).toMatch(/\.prow\s*\{[^}]*flex-wrap:nowrap/);
      expect(PAGE_STYLES).toMatch(/\.prow \.sbar\s*\{[^}]*flex:1; min-width:60px/);
      expect(PAGE_STYLES).toMatch(/\.achart\.summary \.bars\s*\{ width:150px; height:15px/);
    });

    test('narrow stat values are 13px', () => {
      expect(narrow()).toMatch(/\.hcard \.kpis\s*\{ grid-template-columns:repeat\(3, minmax\(0, 1fr\)\); \}/);
      expect(narrow()).toMatch(/\.hcard \.kpis \.v\s*\{ font-size:13px; \}/);
      expect(narrow()).toMatch(/\.hcard \.kpis \.k\s*\{ font-size:11px; \}/);
    });
  });
});

describe('Chrome profile picker', () => {
  const URL_OK = 'https://claude.ai/task/1';
  const WORK = { dir: 'Default', name: 'Work', email: 'a@example.com' };
  const PERSONAL = { dir: 'Profile 1', name: 'Personal', email: 'b@example.com' };
  const withChrome = (chrome: ChromeInfo | undefined): Promise<void> =>
    show(page({ session: agent('s1', { monitorUrl: URL_OK }), ...(chrome === undefined ? {} : { chrome }) }));
  const q = (sel: string): Element | null => root().querySelector(sel);
  const press = (sel: string): void => {
    const found = q(sel);
    if (!(found instanceof HTMLElement)) throw new Error(`no element ${sel}`);
    found.click();
  };
  const radio = (dir: string): HTMLInputElement => {
    const found = [...root().querySelectorAll('.ppick input[type=radio]')].find((r) => r instanceof HTMLInputElement && r.value === dir);
    if (!(found instanceof HTMLInputElement)) throw new Error(`no radio ${dir}`);
    return found;
  };
  const choose = async (dir: string): Promise<void> => {
    const r = radio(dir);
    r.checked = true;
    r.dispatchEvent(new Event('change', { bubbles: true }));
    await el.updateComplete;
  };
  const remember = (): HTMLInputElement => {
    const box = q('.ppick input[type=checkbox]');
    if (!(box instanceof HTMLInputElement)) throw new Error('no checkbox');
    return box;
  };
  const reply = async (ok: boolean, message?: string): Promise<void> => {
    el.receive({ type: 'open-page-result', sessionId: 's1', ok, ...(message === undefined ? {} : { message }) });
    await el.updateComplete;
  };

  test('two profiles and no default: click shows picker', async () => {
    await withChrome({ profiles: [WORK, PERSONAL] });
    expect(q('.pgrow')?.textContent.trim()).toBe('Task page on claude.ai ↗');
    press('.pgrow a');
    await el.updateComplete;
    expect(sent).toEqual([]);
    const picker = q('.ppick')?.textContent ?? '';
    expect(picker).toContain('Open in which Chrome profile?');
    expect(picker).toContain('Work · a@example.com');
    expect(picker).toContain('Personal · b@example.com');
    expect(picker).toContain('Remember my choice');
    expect(picker).not.toContain('Clear default');
    expect(remember().checked).toBe(true);
    await choose('Profile 1');
    button('Open').click();
    await el.updateComplete;
    expect(sent).toEqual([{ type: 'open-page', profile: 'Profile 1', remember: true }]);
    expect(q('.ppick')).toBeNull();
  });

  test('default set: click sends open-page with no picker', async () => {
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
    expect(q('.pgrow')?.textContent.replace(/\s+/g, ' ').trim()).toBe('Task page on claude.ai ↗ ✎ Work');
    press('.pgrow a');
    await el.updateComplete;
    expect(sent).toEqual([{ type: 'open-page' }]);
    expect(q('.ppick')).toBeNull();
  });

  test('a second click while the first open waits sends nothing', async () => {
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
    press('.pgrow a');
    press('.pgrow a');
    expect(sent).toHaveLength(1);
    await reply(true);
    press('.pgrow a');
    expect(sent).toHaveLength(2);
  });

  test('with no answer, the wait ends after a while and a click sends again', async () => {
    vi.useFakeTimers();
    try {
      await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
      press('.pgrow a');
      vi.advanceTimersByTime(OPEN_WAIT_MS - 1);
      press('.pgrow a');
      expect(sent).toHaveLength(1);
      vi.advanceTimersByTime(1);
      press('.pgrow a');
      expect(sent).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('remember unchecked sends remember false', async () => {
    await withChrome({ profiles: [WORK, PERSONAL] });
    press('.pgrow a');
    await el.updateComplete;
    const box = remember();
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await withChrome({ profiles: [WORK, PERSONAL] });
    expect(remember().checked).toBe(false);
    await choose('Default');
    button('Open').click();
    expect(sent).toEqual([{ type: 'open-page', profile: 'Default', remember: false }]);
  });

  test('✎ shows picker with default selected and Clear default', async () => {
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Profile 1' });
    press('.ppedit');
    await el.updateComplete;
    expect(sent).toEqual([]);
    expect(radio('Profile 1').checked).toBe(true);
    expect(radio('Default').checked).toBe(false);
    expect(q('.ppick')?.textContent).toContain('Clear default');
  });

  test('Clear default sends set-chrome-profile null', async () => {
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
    press('.ppedit');
    await el.updateComplete;
    button('Clear default').click();
    await el.updateComplete;
    expect(sent).toEqual([{ type: 'set-chrome-profile', profile: null }]);
    expect(q('.ppick')).toBeNull();
  });

  test('Enter on a profile opens; Escape closes', async () => {
    await withChrome({ profiles: [WORK, PERSONAL] });
    press('.pgrow a');
    await el.updateComplete;
    await choose('Profile 1');
    radio('Profile 1').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    expect(sent).toEqual([{ type: 'open-page', profile: 'Profile 1', remember: true }]);
    await reply(true);
    press('.pgrow a');
    await el.updateComplete;
    radio('Default').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
    await el.updateComplete;
    expect(q('.ppick')).toBeNull();
  });

  test('one profile: plain link', async () => {
    await withChrome({ profiles: [WORK], defaultProfile: 'Default' });
    press('.pgrow a');
    expect(sent).toEqual([]);
    expect(q('.ppedit')).toBeNull();
    expect(q('.pgrow a')?.getAttribute('href')).toBe(URL_OK);
  });

  test('no chrome from an older service, or the connection down: plain link', async () => {
    await withChrome(undefined);
    press('.pgrow a');
    expect(sent).toEqual([]);
    el.connection = 'retrying';
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
    press('.pgrow a');
    expect(sent).toEqual([]);
    expect(q('.ppedit')).toBeNull();
  });

  test('chrome not found falls back to the plain open', async () => {
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
    press('.pgrow a');
    await reply(false, 'Chrome not found');
    const note = q('.pgnote');
    expect(note?.textContent).toContain('Chrome not found');
    const link = note?.querySelector('a');
    expect(link?.textContent.trim()).toBe('Task page on claude.ai ↗');
    expect(link?.getAttribute('href')).toBe(URL_OK);
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  test('another failure shows the message with no fallback link; a later success clears it', async () => {
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
    press('.pgrow a');
    await reply(false, 'could not open Chrome');
    expect(q('.pgnote')?.textContent).toContain('could not open Chrome');
    expect(q('.pgnote a')).toBeNull();
    press('.pgrow a');
    await reply(true);
    expect(q('.pgnote')).toBeNull();
  });

  test('a result for another session is ignored', async () => {
    await withChrome({ profiles: [WORK, PERSONAL], defaultProfile: 'Default' });
    press('.pgrow a');
    el.receive({ type: 'open-page-result', sessionId: 'other', ok: false, message: 'Chrome not found' });
    await el.updateComplete;
    expect(q('.pgnote')).toBeNull();
  });
});
