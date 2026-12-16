// @vitest-environment happy-dom
import { CHART, CHART_TEXT, chartCssVars, chartLabel, PAGE_TOKEN_MARKERS, pageTokenCss, pageTokenScript, TASK_STATE_TONE, TIME_FIXTURES, type Ask, type MinuteDetail, type PageClientMessage, type SessionTask } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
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

describe('design tokens', () => {
  /** The text between a block's start and end marker comments. */
  const between = ({ start, end }: { readonly start: string; readonly end: string }): string => {
    const from = template.indexOf(start);
    const to = template.indexOf(end);
    expect(from, start).toBeGreaterThanOrEqual(0);
    expect(template.indexOf(start, from + 1), 'one block only').toBe(-1);
    return template.slice(from + start.length, to);
  };
  const style = (): string => /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';

  test('the style token block is the generated palette (run pnpm gen:tokens after a token change)', () => {
    expect(between(PAGE_TOKEN_MARKERS.css)).toBe(pageTokenCss());
    expect(style()).toContain(PAGE_TOKEN_MARKERS.css.start);
  });

  test('the script token block is the generated labels, colour variables and chart sizes', () => {
    expect(between(PAGE_TOKEN_MARKERS.script)).toBe(pageTokenScript());
    expect(scriptText()).toContain(PAGE_TOKEN_MARKERS.script.start);
  });

  test('the clock and duration formatters live only in the generated block: the page keeps no copy of its own', () => {
    const block = between(PAGE_TOKEN_MARKERS.script);
    const rest = scriptText().replace(block, '');
    for (const name of [/const MONTHS =/, /const pad2 =/, /const clock =/, /function duration\(/]) {
      expect(block, String(name)).toMatch(name);
      expect(rest, String(name)).not.toMatch(name);
    }
  });

  test('each state pill takes the colour of its tone', () => {
    for (const [state, tone] of Object.entries(TASK_STATE_TONE)) expect(style()).toMatch(new RegExp(`\\.s-${state} \\{ color: var\\(--${tone}\\); \\}`));
  });

  test('the chart CSS sizes come from the generated token block', () => {
    const rule = (selector: string): string => style().split('\n').find((line) => line.startsWith(`${selector} {`)) ?? '';
    expect(between(PAGE_TOKEN_MARKERS.css)).toContain(`:root { ${chartCssVars()} --session-chart: ${String(CHART.sessionBars * (CHART.barPx + CHART.gapPx))}px; }`);
    expect(rule('.act i')).toContain(' flex: 0 0 var(--bar); width: var(--bar); min-width: var(--bar); max-width: var(--bar); min-height: var(--bar-min);');
    expect(rule('.act i.idle')).toContain(' height: var(--bar-idle); min-height: 0;');
    expect(rule('.act')).toContain(' gap: var(--gap);');
    expect(rule('.meter-row .act')).toContain('max-width: min(var(--session-chart), 60%)');
    // Outside the token block, no chart rule writes a size of its own.
    // (The corner radius is not a chart size.)
    for (const selector of ['.act', '.act i', '.act i.idle', '.meter-row .act']) expect(rule(selector).replace(/border-radius:[^;]*;/, ''), selector).not.toMatch(/\b[123]px\b|240px/);
    // A bar with any work is taller than the idle tick, in the 16px chart.
    expect(CHART.minBarPx).toBeGreaterThan(CHART.idlePx);
    expect(rule('.act')).toContain(' height: 16px;');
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

  test('done and skipped both count as finished, as on the band, the pane and the sidebar', () => {
    herd.receive(page({ session: agent({ taskList: [
      task('1', { subject: 'G · a', state: 'done' }), task('2', { subject: 'G · b', state: 'skipped' }), task('3', { subject: 'G · c', state: 'running' }),
    ] }) }));
    expect(byId('count').textContent).toBe('2 of 3 tasks done');
    expect(document.querySelector('#groups section h2 .gcount')?.textContent).toBe('2 of 3 done');
  });

  test('an empty task list clears the rows, the count and the meter', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { state: 'running' })] }) }));
    expect(document.querySelectorAll('#groups tbody tr')).toHaveLength(1);
    herd.receive(page({ session: agent({ taskList: [] }) }));
    expect(document.querySelectorAll('#groups tbody tr')).toHaveLength(0);
    expect(byId('count').textContent).toBe('');
    expect(byId('meter').children).toHaveLength(0);
    expect(byId('legend').children).toHaveLength(0);
  });

  test('a fold button keeps the keyboard focus when the page draws again', () => {
    const session = agent({ taskList: [task('1', { subject: 'G · a', state: 'done' }), task('2', { subject: 'G · b', state: 'running' })] });
    herd.receive(page({ session }));
    byId('collapseDone').click();
    const fold = (): HTMLElement | null => document.querySelector('#groups .done-fold button');
    fold()?.focus();
    expect(document.activeElement).toBe(fold());
    // A new summary changes meta/page, so the page draws the groups again.
    herd.receive(page({ session: { ...session, task: 'Now this' } }));
    expect(byId('summary').textContent).toBe('Now this');
    expect(fold()).not.toBeNull();
    expect(document.activeElement).toBe(fold());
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

describe('activity charts', () => {
  const MIN = 60_000;
  const M0 = 29_000_000;
  const at = (minute: number): number => (M0 + minute) * MIN;
  /** Busy and light minutes in turn: 8 calls, then 1. */
  const detail = (last: number): MinuteDetail[] =>
    Array.from({ length: last + 1 }, (_, i) => ({ minute: M0 + i, kinds: { commands: i % 2 === 0 ? 8 : 1 }, agents: 0 }));
  const tasks = [
    task('1', { subject: 'Setup · Build', state: 'running', startedAt: at(0) }),
    task('2', { subject: 'Setup · Install', state: 'done', startedAt: at(0), endedAt: at(2) }),
  ];
  const charted = (last: number) => page({
    session: agent({ startedAt: at(-20), timeline: { working: [[M0, M0 + last]], waiting: [], detail: detail(last) }, taskList: tasks }),
    nowMs: at(last) + 1_000,
  });

  /** Feeds the page rows and a meta document the adapter would never write. */
  async function loosePage(rows: readonly LooseRow[], meta: LooseMeta = {}): Promise<void> {
    const snap = <T>(value: T) => ({ exists: true, data: () => value });
    const fake = {
      doc: (path: string) => ({
        onSnapshot: (next: (s: { exists: boolean; data: () => LooseMeta }) => void) => { next(snap(path === 'meta/page' ? meta : {})); return () => undefined; },
        update: () => Promise.resolve(),
      }),
      collection: () => ({
        orderBy: () => ({
          onSnapshot: (next: (s: { docs: { data: () => LooseRow }[] }) => void) => { next({ docs: rows.map((r) => ({ data: () => r })) }); return () => undefined; },
        }),
      }),
    };
    // The page reads whatever a db gives it: this db gives data the typed adapter cannot.
    Object.defineProperty(window, 'claude', { configurable: true, writable: true, value: { use: () => Promise.resolve(fake) } });
    document.body.innerHTML = bodyMarkup();
    runScript();
    await settle();
  }
  const row = (id: string, bars: string | readonly number[]): LooseRow => ({ id, title: `Task ${id}`, status: 'running', order: Number(id), activity: { bars, barMinutes: 2, from: '2026-12-16T09:00:00.000Z' } });

  test('charts show in the meter row, the group heading and the task row', () => {
    herd.receive(charted(9));
    expect(document.querySelectorAll('.meter-row .act')).toHaveLength(1);
    expect(document.querySelector('#groups section h2 .act')).not.toBeNull();
    const cell = document.querySelector('#groups tbody tr')?.children[1];
    expect(cell?.firstChild?.textContent).toBe('Build');
    expect(cell?.querySelector('.act-times span:last-child')?.textContent).toBe('now');
    const bars = [...(cell?.querySelectorAll('.act i') ?? [])].filter((i) => i instanceof HTMLElement);
    expect(bars.length).toBeGreaterThan(1);
    expect(new Set(bars.map((i) => i.style.height)).size).toBeGreaterThanOrEqual(2);
    expect(cell?.querySelector('.act')?.getAttribute('role')).toBe('img');
    expect(cell?.querySelector('.act')?.getAttribute('title')).toMatch(/ – now · 1 bar = 1 min$/);
  });

  test('a worked bar takes its level as height, with no floor of its own: the least height is the CSS --bar-min', () => {
    herd.receive(charted(9));
    const heights = [...document.querySelectorAll('.act i:not(.idle)')].flatMap((i) => (i instanceof HTMLElement ? [i.style.height] : []));
    expect(heights.length).toBeGreaterThan(0);
    for (const h of heights) expect(h).toMatch(/^\d+%$/);
    expect(heights.some((h) => Number.parseInt(h, 10) < 15)).toBe(true);
  });

  test('a bar at level 0 is an idle tick', () => {
    herd.receive(charted(9));
    expect(document.querySelectorAll('.meter-row .act i.idle').length).toBeGreaterThan(0);
  });

  test('a session without a timeline shows no chart', () => {
    herd.receive(page({ session: agent({ taskList: tasks }) }));
    expect(document.querySelectorAll('.act')).toHaveLength(0);
  });

  test('a chart update keeps a group the viewer opened under Collapse done tasks open', () => {
    herd.receive(charted(9));
    byId('collapseDone').click();
    const fold = (): HTMLElement | null => document.querySelector('#groups .done-fold button');
    fold()?.click();
    expect(fold()?.getAttribute('aria-expanded')).toBe('true');
    const before = document.querySelectorAll('.meter-row .act i').length;
    herd.receive(charted(10));
    expect(document.querySelectorAll('.meter-row .act i').length).not.toBe(before);
    expect(document.querySelectorAll('.meter-row .act')).toHaveLength(1);
    expect(fold()?.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('#groups tbody tr:not(.done-fold)')).toHaveLength(2);
  });

  test('bad chart data draws no chart', async () => {
    await loosePage([row('1', '0.5,1'), row('2', Array.from({ length: 61 }, () => 1)), row('3', [0.5, Number.NaN])], { activity: { bars: 'x' } });
    expect(document.querySelectorAll('#groups tbody tr')).toHaveLength(3);
    expect(document.querySelectorAll('.act')).toHaveLength(0);
  });

  test('a session chart of 60 bars draws at the right end of the meter row; 61 bars draw none', async () => {
    const session = (n: number): LooseMeta => ({ activity: { bars: Array.from({ length: n }, () => 1), barMinutes: 30, from: '2026-12-16T09:00:00.000Z' } });
    await loosePage([row('1', [1])], session(60));
    const meterRow = byId('meter').parentElement;
    expect(meterRow?.lastElementChild?.classList.contains('act')).toBe(true);
    expect(meterRow?.querySelectorAll('.act i')).toHaveLength(60);
    await loosePage([row('1', [1])], session(61));
    expect(byId('meter').parentElement?.querySelector('.act')).toBeNull();
  });

  test('every bar is its own fixed-width element: one i per bar, 3px wide with a 1px gap, never stretched', async () => {
    await loosePage([row('1', [0, 0.5, 1]), row('2', Array.from({ length: 15 }, (_, i) => i / 14))]);
    const charts = [...document.querySelectorAll('#groups .act')];
    expect(charts.map((c) => c.querySelectorAll('i').length)).toEqual([3, 15]);
    expect(template).not.toContain('style="');
  });

  test('the chart CSS holds bars at one width in every layout, and the meter keeps room', () => {
    const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
    /** The body of the one-line rule whose selector is exactly `selector`. */
    const rule = (selector: string): string => style.split('\n').find((line) => line.startsWith(`${selector} {`)) ?? '';
    const wanted: readonly (readonly [string, readonly string[]])[] = [
      ['.act i', ['flex: 0 0 var(--bar)', 'width: var(--bar)', 'min-width: var(--bar)', 'max-width: var(--bar)', 'box-sizing: border-box']],
      ['.act', ['gap: var(--gap)', 'flex-wrap: nowrap', 'overflow: hidden', 'justify-content: flex-end']],
      ['.meter-row', ['flex-wrap: nowrap']],
      ['.meter-row .meter', ['flex: 1 1 auto', 'min-width: 40px']],
      ['.meter-row .act', ['flex: 0 1 auto', 'min-width: 0', 'max-width: min(var(--session-chart), 60%)']],
    ];
    for (const [selector, declarations] of wanted) {
      const body = rule(selector);
      for (const d of declarations) expect(body, selector).toContain(` ${d};`);
    }
  });

  describe('times', () => {
    /** ISO of a local time on Dec 16 2026 (or another day): the page shows the viewer's local time. */
    const local = (h: number, m: number, day = 16): string => new Date(2026, 11, day, h, m).toISOString();
    const timed = (over: Partial<LooseRow>): LooseRow => ({ ...row('1', [0.5, 1, 0.2]), ...over });
    const times = (): string[] => [...document.querySelectorAll('#groups .act-times span')].map((e) => e.textContent);
    const groupTime = (): Element | null => document.querySelector('#groups section h2 .gtime');

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 11, 16, 12, 32));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    test('a task shows its start at the left and its end at the right under its chart', async () => {
      await loosePage([timed({ startedAt: local(11, 27), endedAt: local(11, 40) })]);
      expect(times()).toEqual(['11:27', '11:40']);
      const box = document.querySelector('#groups td .act-box');
      expect(box?.firstElementChild?.classList.contains('act')).toBe(true);
      expect(box?.lastElementChild?.classList.contains('act-times')).toBe(true);
    });

    test('an open task ends with now; a time from another day shows its date', async () => {
      await loosePage([timed({ startedAt: local(23, 10, 15) })]);
      expect(times()).toEqual(['Dec 15, 23:10', 'now']);
    });

    test('a task without a start shows no times', async () => {
      await loosePage([timed({}), timed({ id: '2', startedAt: 'not a time' })]);
      expect(document.querySelectorAll('.act-times')).toHaveLength(0);
    });

    test('an ended group shows start, end and duration at the right end of its heading', async () => {
      await loosePage([timed({})], { groups: [{ name: 'Tasks', startedAt: local(11, 27), endedAt: local(11, 40) }] });
      expect(groupTime()?.textContent).toBe('11:27 – 11:40 · 13m');
      expect(groupTime()?.children).toHaveLength(0);
      expect(document.querySelector('#groups section h2')?.lastElementChild).toBe(groupTime());
      const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
      expect(style.split('\n').find((line) => line.startsWith('section h2 .gtime {'))).toContain(' margin-left: auto;');
    });

    test('an open group counts to now', async () => {
      await loosePage([timed({})], { groups: [{ name: 'Tasks', startedAt: local(11, 27) }] });
      expect(groupTime()?.textContent).toBe('11:27 – now · 1h 05m');
    });

    test('a group from yesterday shows the date on both ends', async () => {
      await loosePage([timed({})], { groups: [{ name: 'Tasks', startedAt: local(23, 10, 15), endedAt: local(0, 40) }] });
      expect(groupTime()?.textContent).toBe('Dec 15, 23:10 – Dec 16, 00:40 · 1h 30m');
    });

    test('the page formats the shared time fixtures as the model does', async () => {
      for (const f of TIME_FIXTURES) {
        if (f.kind === 'clock') {
          vi.setSystemTime(f.nowMs);
          const iso = new Date(f.ms).toISOString();
          await loosePage([{ ...timed({ startedAt: iso, updatedAt: iso }), activity: { bars: [1], barMinutes: 2, from: iso } }]);
          expect(times()[0], f.text).toBe(f.text);
          // The updated column and the chart tooltip use the same clock: no locale form.
          expect(document.querySelector('#groups td.when')?.textContent, f.text).toBe(f.text);
          expect(document.querySelector('#groups td .act')?.getAttribute('title'), f.text).toBe(chartLabel(f.text, CHART_TEXT.open, 2));
        } else {
          const start = new Date(2026, 11, 16, 9, 0).getTime();
          vi.setSystemTime(start + f.ms);
          await loosePage([timed({})], { groups: [{ name: 'Tasks', startedAt: new Date(start).toISOString(), endedAt: new Date(start + f.ms).toISOString() }] });
          expect(groupTime()?.textContent.split(' · ')[1], f.text).toBe(f.text);
        }
      }
    });

    test('a group without times or with a bad start shows no time text', async () => {
      await loosePage([timed({}), timed({ id: '2', group: 'Other' })], { groups: [{ name: 'Tasks' }, { name: 'Other', startedAt: 'soon' }] });
      expect(document.querySelectorAll('.gtime')).toHaveLength(0);
    });
  });
});

interface LooseRow {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly order: number;
  readonly group?: string;
  readonly activity: { readonly bars: string | readonly number[]; readonly barMinutes: number; readonly from: string };
  readonly startedAt?: string;
  readonly endedAt?: string;
  readonly updatedAt?: string;
}

interface LooseMeta {
  readonly activity?: { readonly bars: string | readonly number[]; readonly barMinutes?: number; readonly from?: string };
  readonly groups?: readonly { readonly name: string; readonly startedAt?: string; readonly endedAt?: string }[];
}

describe('offline', () => {
  test('live text says updates stopped', () => {
    herd.receive(page());
    herd.offline();
    expect(byId('liveText').textContent).toBe('Live updates stopped (herd-offline). Reload to reconnect.');
    expect(byId('sub').textContent).toBe('Herd restarted or stopped. Open the monitor again from Herd.');
  });
});
