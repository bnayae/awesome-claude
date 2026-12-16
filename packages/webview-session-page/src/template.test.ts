// @vitest-environment happy-dom
import type { Ask, PageClientMessage, SessionTask } from '@herd/model';
import { beforeEach, describe, expect, test } from 'vitest';
import template from '../../../claude-plugins/herd/skills/monitor/assets/monitor.html?raw';
import { claudeApi, createDb } from './db.js';
import { agent, NOW, page } from './fixtures.js';

/** The markup between the style block and the script: what the page body holds. */
function bodyMarkup(): string {
  const start = template.indexOf('</style>') + '</style>'.length;
  const end = template.indexOf('<script>');
  return template.slice(start, end);
}

function scriptText(): string {
  const match = /<script>([\s\S]*?)<\/script>/.exec(template);
  if (match?.[1] === undefined) throw new Error('no inline script');
  return match[1];
}

/**
 * Runs the template's own inline script, as the browser runs it once. happy-dom does not run `<script>` from markup.
 * The function wrapper keeps its top-level `const`s out of the global scope, so each test can run it again.
 */
function runScript(): void {
  window.eval(`(function () {\n${scriptText()}\n})();`);
}

/** Lets the script's async start and any answer promise settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

function byId(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`no #${id}`);
  return found;
}

function textArea(id: string): HTMLTextAreaElement {
  const found = byId(id);
  if (!(found instanceof HTMLTextAreaElement)) throw new Error(`#${id} is not a textarea`);
  return found;
}

function task(id: string, over: Partial<SessionTask> = {}): SessionTask {
  return { id, state: 'pending', since: NOW, reviewRounds: 0, ...over };
}

const choiceAsk: Ask = { id: 'k1', spec: { kind: 'choice', question: 'Which DB?', options: ['Postgres', 'SQLite'] }, openedAt: NOW };
const approvalAsk = (link: string): Ask => ({ id: 'k2', spec: { kind: 'approval', question: 'Ship it?', link }, openedAt: NOW });

let sent: PageClientMessage[];
let sendOk: boolean;
let herd: ReturnType<typeof createDb>;

beforeEach(async () => {
  localStorage.clear();
  document.title = 'Herd page';
  document.body.innerHTML = bodyMarkup();
  sent = [];
  sendOk = true;
  herd = createDb({ send: (m) => { if (sendOk) sent.push(m); return sendOk; } });
  window.claude = claudeApi(herd.db);
  runScript();
  await settle();
});

describe('template shape', () => {
  test('one inline style, one inline script, no style attributes', () => {
    expect(template.split('<style>')).toHaveLength(2);
    expect(template.split('<script')).toHaveLength(2);
    expect(template).not.toContain('style="');
  });
});

describe('tasks', () => {
  test('a row shows id, title, pill and group heading; the count reads', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { subject: 'Setup · Install deps', state: 'running' })] }) }));
    const row = document.querySelector('#groups tbody tr');
    expect(row?.querySelector('td.id')?.textContent).toBe('1');
    expect(row?.children[1]?.textContent).toBe('Install deps');
    expect(row?.querySelector('.pill')?.textContent).toBe('Running');
    expect(document.querySelector('#groups section h2')?.firstChild?.textContent).toBe('Setup');
    expect(byId('count').textContent).toBe('0 of 1 tasks done');
    expect(byId('liveText').textContent).toBe('Live');
  });

  test('a failed task shows a Failed pill', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { state: 'failed' })] }) }));
    const pill = document.querySelector('#groups .pill');
    expect(pill?.textContent).toBe('Failed');
    expect(pill?.classList.contains('s-failed')).toBe(true);
  });

  test('a title with markup adds no element', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { subject: '<img src=x onerror=alert(1)>' })] }) }));
    expect(document.querySelectorAll('img')).toHaveLength(0);
    expect(document.querySelector('#groups tbody tr')?.children[1]?.textContent).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('meta', () => {
  test('title sets the h1 and the tab title; summary shows', () => {
    herd.receive(page({ session: agent({ name: 'Fix login', task: 'Fix the login flow.' }) }));
    expect(document.querySelector('h1')?.textContent).toBe('Fix login');
    expect(document.title).toBe('Fix login');
    expect(byId('sub').textContent).toBe('api · main · Running');
    expect(byId('summary').hidden).toBe(false);
    expect(byId('summary').textContent).toBe('Fix the login flow.');
  });

  test('without a summary the paragraph is hidden', () => {
    herd.receive(page());
    expect(byId('summary').hidden).toBe(true);
  });

  test('a new title keeps the waiting mark of the tab title', () => {
    herd.receive(page({ ask: choiceAsk }));
    expect(document.title).toBe('● Waiting for you · Fix login');
    herd.receive(page({ session: agent({ name: 'Fix signup' }), ask: choiceAsk }));
    expect(document.title).toBe('● Waiting for you · Fix signup');
  });
});

describe('asks', () => {
  test('a choice ask: two buttons, no reply box; a click sends the answer', async () => {
    herd.receive(page({ ask: choiceAsk }));
    expect(byId('ask').hidden).toBe(false);
    const buttons = [...byId('askOpts').querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Postgres', 'SQLite']);
    expect(byId('askReply').hidden).toBe(true);
    buttons[0]?.click();
    await settle();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k1', answer: { kind: 'choice', choice: 'Postgres' } }]);
  });

  test('an approval ask: the reason label and the link', () => {
    herd.receive(page({ ask: approvalAsk('https://example.com/pr/1') }));
    expect(byId('askReply').hidden).toBe(false);
    expect(byId('askReply').querySelector('label')?.textContent).toBe('Or reject with a reason');
    const link = byId('askLink').querySelector('a');
    expect(byId('askLink').hidden).toBe(false);
    expect(link?.textContent).toBe('https://example.com/pr/1');
    expect(link?.getAttribute('href')).toBe('https://example.com/pr/1');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  test('a typed reason rejects with that reason', async () => {
    herd.receive(page({ ask: approvalAsk('https://example.com/pr/1') }));
    textArea('askText').value = 'too risky';
    byId('askSend').click();
    await settle();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k2', answer: { kind: 'approval', decision: 'reject', reason: 'too risky' } }]);
  });

  test('a javascript: link is not shown', () => {
    herd.receive(page({ ask: approvalAsk('javascript:alert(1)') }));
    expect(byId('askLink').hidden).toBe(true);
    expect(document.querySelectorAll('#ask a')).toHaveLength(0);
  });

  test('a later ask does not keep the label or link of the one before', () => {
    herd.receive(page({ ask: approvalAsk('https://example.com/pr/1') }));
    herd.receive(page({ ask: { id: 'k3', spec: { kind: 'text', question: 'Name?' }, openedAt: NOW } }));
    expect(byId('askReply').querySelector('label')?.textContent).toBe('Or write a reply');
    expect(byId('askLink').hidden).toBe(true);
  });

  test('a waiting question with no ask: read-only, answered in the chat', () => {
    herd.receive(page({ session: agent({ question: 'Allow Bash?' }) }));
    expect(byId('ask').hidden).toBe(false);
    expect(byId('askQ').textContent).toBe('Allow Bash?');
    expect(byId('askOpts').querySelectorAll('button')).toHaveLength(0);
    expect(byId('askReply').hidden).toBe(true);
    expect(byId('askStatus').textContent).toBe('Answer it in the Claude chat.');
  });

  test('an answer that cannot be sent says so', async () => {
    herd.receive(page({ ask: choiceAsk }));
    sendOk = false;
    byId('askOpts').querySelector('button')?.click();
    await settle();
    expect(byId('askStatus').textContent.startsWith('Could not send')).toBe(true);
  });

  test('typed text survives a push whose ask is unchanged', () => {
    const textAsk: Ask = { id: 'k4', spec: { kind: 'text', question: 'Name?' }, openedAt: NOW };
    herd.receive(page({ ask: textAsk }));
    textArea('askText').value = 'Ada Lov';
    herd.receive(page({ ask: textAsk, nowMs: NOW + 2_000, subagents: [agent({ id: 'a1', kind: 'subagent' })] }));
    expect(textArea('askText').value).toBe('Ada Lov');
  });
});

describe('offline', () => {
  test('live text says updates stopped', () => {
    herd.receive(page());
    herd.offline();
    expect(byId('liveText').textContent).toBe('Live updates stopped (herd-offline). Reload to reconnect.');
    expect(byId('sub').textContent).toBe('Herd restarted or stopped. Open the monitor again from Herd.');
  });
});
