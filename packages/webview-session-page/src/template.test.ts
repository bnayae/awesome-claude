// @vitest-environment happy-dom
import { AGENT_KIND_BADGE, AGENT_STATE_GLYPH, AGENTS_HEADING, CHART, CHART_TEXT, chartCssVars, chartLabel, GLYPH, GUESSED_WORD, NOTE_MARK, PICTURE_AGENT_STATE, PAGE_TOKEN_MARKERS, pageTokenCss, pageTokenScript, TASK_STATE_GLYPH, TASK_STATE_LABEL, TASK_STATE_ORDER, TASK_STATE_TONE, TIME_FIXTURES, WAIT_LABEL, type Ask, type MinuteDetail, type Agent, type PageClientMessage, type SessionTask, type ShellJob, type TaskLink, type TurnCard, type TurnReplyState, type UntrustedRuleFile } from '@herd/model';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ANSWER_WORDS, AUTO_SENSITIVITIES, AUTO_WAIT_DEFAULT_S, AUTO_WAIT_WORDS, DOCS_WORDS, HERD_DOCS, SENSITIVITY_WORDS, undoText, UNDO_TEXT_MAX, type AutoContinue, type AutoStop, type OldAutoContinue } from '@herd/model';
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

describe('project line', () => {
  test('sits between the title and the status, and follows the session', () => {
    expect([...document.querySelectorAll('header > div > *')].map((e) => e.id || e.tagName)).toEqual(['H1', 'project', 'sub']);
    herd.receive(page());
    expect(byId('project').textContent).toBe('api · main');
    expect(byId('sub').textContent).toBe('Running');
  });

  test('stays when Herd goes away and when the session is no longer tracked', () => {
    herd.receive(page());
    herd.offline();
    expect(byId('project').textContent).toBe('api · main');
    herd.receive(page({ session: null }));
    expect(byId('project').textContent).toBe('api · main');
    expect(byId('sub').textContent).toBe('This session is no longer tracked.');
  });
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
  test('a row shows #id before the title, the state icon and the group heading; the count reads', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { subject: 'Setup · Install deps', state: 'running' })] }) }));
    const row = document.querySelector('#groups tbody tr');
    expect(row?.querySelector('td.id')).toBeNull();
    const what = row?.children[0];
    expect(what?.querySelector('.tid')?.textContent).toBe('#1');
    expect(what?.querySelector('.tid')?.nextElementSibling?.classList.contains('ttl')).toBe(true);
    expect(what?.querySelector('.ttl')?.textContent).toBe('Install deps');
    const st = row?.querySelector('.st');
    expect(st?.classList.contains('s-running')).toBe(true);
    expect(st?.querySelector('.st-icon')?.textContent).toBe(TASK_STATE_GLYPH.running);
    expect(st?.querySelector('.st-icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(st?.querySelector('.st-label')?.textContent).toBe('Running');
    expect(st?.getAttribute('title')).toBe('Running');
    expect(document.querySelector('#groups section h2')?.firstChild?.textContent).toBe('Setup');
    expect(byId('count').textContent).toBe('0 of 1 tasks done');
    expect(byId('liveText').textContent).toBe('Live');
  });

  test('done and skipped both count as finished, as on the band, the pane and the sidebar', () => {
    herd.receive(page({ session: agent({ taskList: [
      task('1', { subject: 'G · a', state: 'done' }), task('2', { subject: 'G · b', state: 'skipped' }), task('3', { subject: 'G · c', state: 'running' }),
    ] }) }));
    expect(byId('count').textContent).toBe('2 of 3 tasks done');
    expect(document.querySelector('#groups section h2 .gcount')?.textContent).toBe('2/3 done');
  });

  test('a task added mid-session (tasks.mjs) grows the count and adds its row', () => {
    const first = task('1', { subject: 'G · a', state: 'running' });
    herd.receive(page({ session: agent({ taskList: [first] }) }));
    expect(byId('count').textContent).toBe('0 of 1 tasks done');
    herd.receive(page({ session: agent({ taskList: [first, task('2', { subject: 'G · b' })] }) }));
    expect(byId('count').textContent).toBe('0 of 2 tasks done');
    expect([...document.querySelectorAll('#groups tbody tr .ttl')].map((t) => t.textContent)).toEqual(['a', 'b']);
  });

  test('an empty task list clears the task rows, the count and the meter', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { state: 'running' })] }) }));
    expect(document.querySelectorAll('#groups tbody tr')).toHaveLength(1);
    herd.receive(page({ session: agent({ taskList: [] }) }));
    // The one row left is the main session's own (see "a session with no task list").
    expect([...document.querySelectorAll('#groups tbody tr')].map((r) => r.className)).toEqual(['agent main']);
    expect(byId('count').textContent).toBe('');
    expect(byId('meter').children).toHaveLength(0);
    expect(byId('legend').children).toHaveLength(0);
  });

  test('a fold button keeps the keyboard focus when the page draws again', () => {
    const session = agent({ taskList: [task('1', { subject: 'G · a', state: 'done' }), task('2', { subject: 'G · b', state: 'running' })] });
    // Collapse done tasks is on by default.
    herd.receive(page({ session }));
    const fold = (): HTMLElement | null => document.querySelector('#groups .done-fold button');
    fold()?.focus();
    expect(document.activeElement).toBe(fold());
    // A new summary changes meta/page, so the page draws the groups again.
    herd.receive(page({ session: { ...session, task: 'Now this' } }));
    expect(byId('summary').textContent).toBe('Now this');
    expect(fold()).not.toBeNull();
    expect(document.activeElement).toBe(fold());
  });

  test('each state shows its icon and label from the tokens, in its tone class', () => {
    // Show done tasks: every state has its own row.
    byId('collapseDone').click();
    herd.receive(page({ session: agent({ taskList: TASK_STATE_ORDER.map((state, i) => task(String(i + 1), { state })) }) }));
    const cells = [...document.querySelectorAll('#groups tbody .st')];
    expect(cells.map((c) => c.querySelector('.st-icon')?.textContent)).toEqual(TASK_STATE_ORDER.map((s) => TASK_STATE_GLYPH[s]));
    expect(cells.map((c) => c.querySelector('.st-label')?.textContent)).toEqual(TASK_STATE_ORDER.map((s) => TASK_STATE_LABEL[s]));
    expect(cells.map((c) => c.getAttribute('title'))).toEqual(TASK_STATE_ORDER.map((s) => TASK_STATE_LABEL[s]));
    expect(cells.map((c) => [...c.classList].find((k) => k.startsWith('s-')))).toEqual(TASK_STATE_ORDER.map((s) => `s-${s}`));
  });

  test('the Docs link is in the header and gives GitHub no page address, which can hold a key', () => {
    const link = document.querySelector('header a');
    if (!(link instanceof HTMLAnchorElement)) throw new Error('no Docs link');
    expect([link.textContent, link.getAttribute('aria-label'), link.title]).toEqual([DOCS_WORDS.label, DOCS_WORDS.name, DOCS_WORDS.name]);
    expect([link.getAttribute('href'), link.target, link.rel]).toEqual([HERD_DOCS.page, '_blank', 'noopener noreferrer']);
    expect(document.activeElement).toBe(document.body);
  });

  test('the table heads read What, Note and Activity; the status column has no visible header', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { state: 'running' })] }) }));
    const heads = [...document.querySelectorAll('#groups thead th')];
    expect(heads).toHaveLength(4);
    expect(heads[0]?.textContent).toBe('What');
    expect(heads[1]?.children).toHaveLength(1);
    expect(heads[1]?.firstElementChild?.classList.contains('sr')).toBe(true);
    expect(heads[2]?.textContent).toBe('Note');
    expect(heads[3]?.textContent).toBe('Activity');
    expect(heads.map((h) => h.textContent)).not.toContain('Task');
    expect(heads.map((h) => h.textContent)).not.toContain('Updated');
    expect(document.querySelectorAll('#groups td.when')).toHaveLength(0);
  });

  test('the legend shows each present state with its icon, its label and its count', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { state: 'done' }), task('2', { state: 'done' }), task('3', { state: 'blocked' })] }) }));
    const items = [...byId('legend').children];
    expect(items.map((i) => i.querySelector('.st-icon')?.textContent)).toEqual([TASK_STATE_GLYPH.done, TASK_STATE_GLYPH.blocked]);
    expect(items[0]?.querySelector('.st-icon')?.classList.contains('s-done')).toBe(true);
    expect(items.map((i) => i.textContent)).toEqual([`${TASK_STATE_GLYPH.done}Done 2`, `${TASK_STATE_GLYPH.blocked}Blocked 1`]);
  });

  test('a row with a note carries it for the narrow card, is focusable and marks its title; a row without one does not', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { state: 'blocked', note: 'Waiting on <b>fonts</b>' }), task('2', { state: 'running' })] }) }));
    const [withNote, without] = [...document.querySelectorAll('#groups tbody tr')];
    expect(withNote?.getAttribute('data-note')).toBe('Waiting on <b>fonts</b>');
    expect(withNote?.getAttribute('tabindex')).toBe('0');
    expect(withNote?.querySelector('td.note')?.textContent).toBe('Waiting on <b>fonts</b>');
    expect(withNote?.querySelectorAll('b')).toHaveLength(0);
    const mark = withNote?.querySelector('.note-mark');
    expect(mark?.textContent).toBe(NOTE_MARK);
    expect(mark?.previousElementSibling?.classList.contains('ttl')).toBe(true);
    expect(without?.hasAttribute('data-note')).toBe(false);
    expect(without?.hasAttribute('tabindex')).toBe(false);
    expect(without?.querySelector('.note-mark')).toBeNull();
  });

  test('a focused row keeps the focus when the page draws again, so its note card stays open', () => {
    const session = agent({ taskList: [task('1', { state: 'blocked', note: 'Why' }), task('2', { state: 'running' })] });
    herd.receive(page({ session }));
    const row = (): HTMLElement | null => document.querySelector('#groups tbody tr[data-note]');
    row()?.focus();
    expect(document.activeElement).toBe(row());
    herd.receive(page({ session: { ...session, task: 'Now this' } }));
    expect(byId('summary').textContent).toBe('Now this');
    expect(document.activeElement).toBe(row());
  });

  test('a state icon is the bare glyph with the state-colour halo from the tokens; no icon has a ring, disc or tile', () => {
    const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
    const rule = (selector: string): string => style.split('\n').find((line) => line.startsWith(`${selector} {`)) ?? '';
    expect(rule('.st-icon .g')).toBe('.st-icon .g { filter: var(--state-glow); }');
    for (const line of style.split('\n').filter((l) => /\.st-icon[^{]*\{/.test(l))) expect(line).not.toMatch(/border|background|box-shadow/);
    byId('collapseDone').click();
    herd.receive(page({ session: agent({ taskList: TASK_STATE_ORDER.map((state, i) => task(String(i + 1), { state })) }) }));
    const icons = [...document.querySelectorAll('#groups tbody .st-icon')];
    expect(icons.map((i) => i.querySelector('.g')?.textContent)).toEqual(TASK_STATE_ORDER.map((s) => TASK_STATE_GLYPH[s]));
    expect(icons.every((i) => i.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  test('a waiting session puts the wait mark on its blocked tasks only, says so to screen readers; the legend counts them', () => {
    const states = ['blocked', 'running', 'pending', 'review', 'fixing', 'blocked'] as const;
    herd.receive(page({ session: agent({ taskList: states.map((state, i) => task(String(i + 1), { state })) }), ask: choiceAsk }));
    const marks = [...document.querySelectorAll('#groups tbody .st')];
    expect(marks.map((m) => m.querySelector('.st-icon .wm')?.textContent ?? null)).toEqual([GLYPH.waitMark, null, null, null, null, GLYPH.waitMark]);
    expect(marks.map((m) => m.querySelector('.sr')?.textContent ?? null)).toEqual([', waiting for you', null, null, null, null, ', waiting for you']);
    expect(marks[1]?.getAttribute('title')).toBe(TASK_STATE_LABEL.running);
    expect(marks[0]?.getAttribute('title')).toBe(`${TASK_STATE_LABEL.blocked} · waiting for you`);
    expect(marks[2]?.getAttribute('title')).toBe(TASK_STATE_LABEL.pending);
    // The hand sits inside the icon, so it hides from screen readers with it, and has no halo of the state.
    expect(marks[0]?.querySelector('.wm')?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(marks[0]?.querySelector('.g .wm')).toBeNull();
    const legend = [...byId('legend').children].at(-1);
    expect(legend?.textContent).toBe(`${GLYPH.waitMark}${WAIT_LABEL} 2`);
    expect(legend?.querySelector('.st-icon')?.classList.contains('s-wait')).toBe(true);
    const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
    expect(style.split('\n').find((line) => line.startsWith('.st-icon .wm {'))).toMatch(/position: absolute; right: -\d+px; top: -\d+px;/);
  });

  test('a blocked task with no open question or ask has no wait mark, and the legend no waiting entry (Ruling 27)', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { state: 'blocked' })] }) }));
    expect(document.querySelectorAll('#groups .wm, #groups .st .sr')).toHaveLength(0);
    expect([...byId('legend').children].map((i) => i.textContent)).toEqual([`${TASK_STATE_GLYPH.blocked}Blocked 1`]);
  });

  test('a waiting session with no blocked task has no wait mark, and the legend no waiting entry', () => {
    herd.receive(page({ session: agent({ taskList: (['running', 'review', 'fixing'] as const).map((state, i) => task(String(i + 1), { state })) }), ask: choiceAsk }));
    expect(document.querySelectorAll('#groups .wm, #groups .st .sr')).toHaveLength(0);
    expect([...byId('legend').children].map((i) => i.textContent).filter((x) => x.includes(WAIT_LABEL))).toEqual([]);
  });

  test('a title with markup adds no element', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { subject: '<img src=x onerror=alert(1)>' })] }) }));
    expect(document.querySelectorAll('img')).toHaveLength(0);
    expect(document.querySelector('#groups tbody tr .ttl')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('narrow windows (600 px or less)', () => {
  const style = (): string => /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
  /** The body of the one container query for narrow pages. The harness sets the page width, not the window: a media query would not see it. */
  const narrow = (): string => {
    const css = style();
    const from = css.indexOf('@container (max-width: 600px) {');
    expect(from, 'one narrow container query').toBeGreaterThanOrEqual(0);
    expect(css.indexOf('@container (max-width: 600px) {', from + 1)).toBe(-1);
    const end = css.indexOf('\n}\n', from);
    return css.slice(from, end);
  };
  const rule = (body: string, selector: string): string => body.split('\n').find((line) => line.trim().startsWith(`${selector} {`)) ?? '';

  test('the page root is the size container', () => {
    expect(style().split('\n').find((line) => line.startsWith('html {'))).toContain('container-type: inline-size;');
  });

  test('the Note column hides and the tables drop their minimum width', () => {
    expect(style().split('\n').find((line) => line.startsWith('table {'))).toContain('min-width: 560px;');
    expect(rule(narrow(), 'td.note, th.note')).toContain('display: none;');
    expect(rule(narrow(), 'table')).toContain('min-width: 0;');
  });

  test('the state label hides visually but stays for screen readers; wide windows show it', () => {
    expect(rule(narrow(), '.st .st-label')).toMatch(/position: absolute;.*clip: rect\(0 0 0 0\);/);
    expect(narrow()).not.toMatch(/\.st-label[^{]*\{[^}]*display: none/);
    expect(style().split('\n').find((line) => line.startsWith('.st {'))).toContain('border: 1px solid currentColor;');
  });

  test('the note shows as a card on hover and on focus, from the data attribute; the title gets its mark', () => {
    const card = rule(narrow(), 'tr[data-note]:hover::after, tr[data-note]:focus::after, tr[data-note]:focus-within::after');
    expect(card).toContain('content: attr(data-note);');
    expect(card).toContain('position: absolute;');
    expect(style().split('\n').find((line) => line.startsWith('.note-mark, .note-sr {'))).toContain('display: none;');
    expect(rule(narrow(), '.note-mark')).toContain('display: inline;');
    expect(rule(narrow(), '.tablewrap')).toContain('overflow: visible;');
  });

  test('screen readers still reach the note: a visually hidden copy in the What cell, not display: none (wide pages hide it, the Note cell reads)', () => {
    expect(rule(narrow(), '.note-sr')).toMatch(/display: inline; position: absolute;.*clip: rect\(0 0 0 0\);/);
    expect(narrow()).not.toMatch(/\.note-sr[^{]*\{[^}]*display: none/);
    herd.receive(page({ session: agent({ taskList: [task('1', { state: 'blocked', note: 'Waiting on <b>fonts</b>' }), task('2', { state: 'running' })] }) }));
    const [withNote, without] = [...document.querySelectorAll('#groups tbody tr')];
    const copy = withNote?.querySelector('td.what .note-sr');
    expect(copy?.textContent).toBe(', note: Waiting on <b>fonts</b>');
    expect(copy?.hasAttribute('aria-hidden')).toBe(false);
    expect(withNote?.querySelectorAll('b')).toHaveLength(0);
    expect(without?.querySelector('.note-sr')).toBeNull();
  });

  test('the narrow icon has no ring or disc: the bare glyph, as on wide pages', () => {
    expect(rule(narrow(), '.st .st-icon')).not.toMatch(/border|border-radius|background/);
  });
});

describe('meta', () => {
  test('title sets the h1 and the tab title; summary shows', () => {
    herd.receive(page({ session: agent({ name: 'Fix login', task: 'Fix the login flow.' }) }));
    expect(document.querySelector('h1')?.textContent).toBe('Fix login');
    expect(document.title).toBe('Fix login');
    expect(byId('sub').textContent).toBe('Running');
    expect(byId('summary').hidden).toBe(false);
    expect(byId('summary').textContent).toBe('Fix the login flow.');
  });

  test('a notice shows its text and command in the orange notice box, and hides when it goes away', () => {
    herd.receive(page());
    expect(byId('notice').hidden).toBe(false);
    expect(byId('noticeText').textContent).toContain('no steps');
    expect(byId('noticeCmd').textContent).toBe('/herd:monitor');
    expect(byId('notice').classList.contains('notice')).toBe(true);
    herd.receive(page({ session: agent({ taskGuide: true }) }));
    expect(byId('notice').hidden).toBe(true);
  });

  test('the notice box is orange: its border and heading use the orange tone', () => {
    const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
    const rule = (selector: string): string => style.split('\n').find((line) => line.startsWith(`${selector} {`)) ?? '';
    expect(rule('.notice')).toContain('var(--fix)');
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
  test('a choice ask: two buttons and a reply box; a click sends the answer', async () => {
    herd.receive(page({ ask: choiceAsk }));
    expect(byId('ask').hidden).toBe(false);
    const buttons = [...byId('askOpts').querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Postgres', 'SQLite']);
    expect(byId('askReply').hidden).toBe(false);
    expect(byId('askReply').querySelector('label')?.textContent).toBe('Or write your own answer');
    buttons[0]?.click();
    await settle();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k1', answer: { kind: 'choice', choice: 'Postgres' } }]);
  });

  test('a typed answer to a choice ask is sent as other, also with task rows on the page', async () => {
    herd.receive(page({ session: agent({ taskList: [task('1')] }), ask: choiceAsk }));
    textArea('askText').value = 'postgres, in a container';
    byId('askSend').click();
    await settle();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k1', answer: { kind: 'choice', other: 'postgres, in a container' } }]);
  });

  test('typed text that equals a label is sent as that option', async () => {
    herd.receive(page({ ask: choiceAsk }));
    textArea('askText').value = ' SQLite ';
    byId('askSend').click();
    await settle();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k1', answer: { kind: 'choice', choice: 'SQLite' } }]);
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
    byId('collapseDone').click();
    herd.receive(charted(9));
    expect(document.querySelectorAll('.meter-row .act')).toHaveLength(1);
    expect(document.querySelector('#groups section h2 .act')).not.toBeNull();
    const row = document.querySelector('#groups tbody tr');
    expect(row?.querySelector('.ttl')?.textContent).toBe('Build');
    expect(row?.children[0]?.querySelector('.act')).toBeNull();
    const cell = row?.lastElementChild;
    expect(cell?.classList.contains('activity')).toBe(true);
    expect(cell?.querySelector('.act-times')).toBeNull();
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
    // Collapse done tasks is on by default.
    herd.receive(charted(9));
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
    await loosePage([row('1', [0, 0.5, 1]), row('2', Array.from({ length: 11 }, (_, i) => i / 10))]);
    const charts = [...document.querySelectorAll('#groups .act')];
    expect(charts.map((c) => c.querySelectorAll('i').length)).toEqual([3, 11]);
    expect(template).not.toContain('style="');
  });

  test('a task row chart shows at most CHART.rowBars bars, the newest at the right, and its label starts at the first bar shown', async () => {
    const bars = Array.from({ length: 24 }, (_, i) => Math.round(((i + 1) / 24) * 100) / 100);
    await loosePage([row('1', bars)]);
    const chartEl = document.querySelector('#groups td.activity .act');
    const drawn = [...(chartEl?.querySelectorAll('i') ?? [])].flatMap((i) => (i instanceof HTMLElement ? [i.style.height] : []));
    expect(drawn).toHaveLength(CHART.rowBars);
    expect(drawn).toEqual(bars.slice(-CHART.rowBars).map((v) => `${String(Math.round(v * 100))}%`));
    // 12 bars of 2 minutes cut from the start: the label starts 24 minutes after the data's from.
    const shown = new Date(new Date('2026-12-16T09:00:00.000Z').getTime() + (24 - CHART.rowBars) * 2 * 60_000);
    const hhmm = `${String(shown.getHours()).padStart(2, '0')}:${String(shown.getMinutes()).padStart(2, '0')}`;
    expect(chartEl?.getAttribute('title')?.endsWith(`${hhmm}${CHART_TEXT.range}${CHART_TEXT.open}${CHART_TEXT.join}1 bar = 2 min`)).toBe(true);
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

  test('task groups have room between them, and a group heading reads larger than a table heading', () => {
    const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
    const rule = (selector: string): string => style.split('\n').find((line) => line.startsWith(`${selector} {`)) ?? '';
    // A grid gap keeps the next heading (and its chart) clear of the table above it.
    expect(rule('#groups')).toContain(' display: grid;');
    expect(rule('#groups')).toMatch(/ gap: (2[4-9]|3\d)px;/);
    const size = (selector: string): number => Number(/font-size: ([\d.]+)rem;/.exec(rule(selector))?.[1] ?? 0);
    expect(size('section h2')).toBeGreaterThanOrEqual(0.9);
    expect(size('section h2')).toBeGreaterThan(size('th, td') || 0.75);
  });

  describe('times', () => {
    /** ISO of a local time on Dec 16 2026 (or another day): the page shows the viewer's local time. */
    const local = (h: number, m: number, day = 16): string => new Date(2026, 11, day, h, m).toISOString();
    const timed = (over: Partial<LooseRow>): LooseRow => ({ ...row('1', [0.5, 1, 0.2]), ...over });
    const groupTime = (): Element | null => document.querySelector('#groups section h2 .gtime');

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 11, 16, 12, 32));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    test('a task row shows its start, end and duration right after its chart; narrow pages keep it in the tooltip only', async () => {
      await loosePage([{ ...timed({ startedAt: local(11, 27), endedAt: local(11, 40) }), activity: { bars: [0.5, 1], barMinutes: 2, from: local(11, 27) } }]);
      const cell = document.querySelector('#groups td.activity');
      // The chart's own tooltip wins on hover: it leads with the task span, then the bars' label.
      expect(cell?.firstElementChild?.getAttribute('title')).toBe(`11:27 – 11:40 · 13m\n${chartLabel('11:27', CHART_TEXT.open, 2)}`);
      expect(cell?.firstElementChild?.getAttribute('aria-label')).toBe(chartLabel('11:27', CHART_TEXT.open, 2));
      const time = cell?.querySelector('.ttime');
      expect(cell?.lastElementChild).toBe(time);
      expect(time?.textContent).toBe('11:27 – 11:40 · 13m');
      expect(cell?.getAttribute('title')).toBe('11:27 – 11:40 · 13m');
      const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
      const narrowBlock = style.slice(style.indexOf('@container (max-width: 600px)'));
      expect(narrowBlock).toMatch(/\.ttime \{[^}]*display: none;/);
    });

    test('an open task shows "now"; a task that never started shows no time', async () => {
      await loosePage([timed({ startedAt: local(12, 10) }), { ...row('2', [0.5]) }]);
      const [first, second] = [...document.querySelectorAll('#groups td.activity')];
      expect(first?.querySelector('.ttime')?.textContent).toBe('12:10 – now · 22m');
      expect(second?.querySelector('.ttime')).toBeNull();
    });

    test('an ended group shows start, end and duration right after its chart, on every page width', async () => {
      await loosePage([timed({})], { groups: [{ name: 'Tasks', startedAt: local(11, 27), endedAt: local(11, 40) }] });
      expect(groupTime()?.textContent).toBe('11:27 – 11:40 · 13m');
      expect(groupTime()?.children).toHaveLength(0);
      expect(document.querySelector('#groups section h2')?.lastElementChild).toBe(groupTime());
      const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
      expect(style.split('\n').find((line) => line.startsWith('section h2 .gtime {'))).not.toContain('margin-left: auto');
      expect(style.slice(style.indexOf('@container (max-width: 600px)'))).not.toContain('.gtime');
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
          // The chart label uses the page clock: no locale form. (The tooltip leads with the task span, then this label.)
          expect(document.querySelector('#groups td .act')?.getAttribute('aria-label'), f.text).toBe(chartLabel(f.text, CHART_TEXT.open, 2));
          expect(document.querySelector('#groups td .act')?.getAttribute('title')?.endsWith(chartLabel(f.text, CHART_TEXT.open, 2)), f.text).toBe(true);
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

describe('task picture', () => {
  const job = (id: string, state: ShellJob['state'], link?: TaskLink, over: Partial<ShellJob> = {}): ShellJob =>
    ({ toolUseId: `tu-${id}`, jobId: id, label: `Job ${id}`, startedAt: NOW - 90_000, state, ...(link === undefined ? {} : { link }), ...over });
  const sub = (id: string, description: string, link?: TaskLink, over: Partial<Agent> = {}): Agent =>
    agent({ id: `s1/${id}`, kind: 'subagent', name: 'Explore', description, startedAt: NOW - 60_000, ...(link === undefined ? {} : { link }), ...over });
  const m6 = [task('T6', { subject: 'M6 · Docs', state: 'running', startedAt: NOW - 120_000 }), task('T7', { subject: 'M6 · Final review' })];
  const rowsAfter = (taskId: string): Element[] => {
    const out: Element[] = [];
    let next = document.querySelector(`tr[data-task="${taskId}"]`)?.nextElementSibling ?? null;
    while (next !== null && !next.hasAttribute('data-task')) { out.push(next); next = next.nextElementSibling; }
    return out;
  };
  const headings = (): string[] => [...document.querySelectorAll('#groups section h2')].map((h) => h.firstChild?.textContent ?? '');

  // Agent durations run to the viewer's clock, as task spans do.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('nests a guessed agent under its task, dimmed with the word', () => {
    herd.receive(page({ session: agent({ taskList: m6, shellJobs: [job('j1', 'running', { taskId: 'T7', by: 'guess' }, { label: 'Explore key handling' })] }) }));
    const [row] = rowsAfter('T7');
    expect(row?.classList.contains('agent')).toBe(true);
    expect(row?.classList.contains('guessed')).toBe(true);
    expect(row?.hasAttribute('data-task')).toBe(false);
    expect(row?.querySelector('.kind')?.textContent).toBe(AGENT_KIND_BADGE.shell);
    expect(row?.querySelector('.alabel')?.textContent).toBe('Explore key handling');
    expect(row?.querySelector('.alabel')?.nextElementSibling?.textContent).toBe(GUESSED_WORD);
    expect(row?.querySelector('.st-icon')?.textContent).toBe(TASK_STATE_GLYPH.running);
    expect(row?.querySelector('.adur')?.textContent).toBe('1m');
    const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
    expect(style).toMatch(/tr\.agent\.guessed \{[^}]*opacity: 0\.6;/);
  });

  test('a tagged agent has no guessed word; a finished shell shows its exit code once its fold is opened', () => {
    herd.receive(page({
      session: agent({ taskList: m6, shellJobs: [job('j1', 'failed', { taskId: 'T6', by: 'tag' }, { endedAt: NOW - 30_000, exitCode: 2 })] }),
      subagents: [sub('a', 'Write docs', { taskId: 'T6', by: 'tag' })],
    }));
    const rows = rowsAfter('T6');
    expect(rows.map((r) => r.className)).toEqual(['agent', 'agent-fold']);
    expect(rows[0]?.querySelector('.alabel')?.textContent).toBe('Write docs');
    expect(rows[0]?.querySelector('.kind')?.textContent).toBe(AGENT_KIND_BADGE.agent);
    expect(rows[0]?.textContent).not.toContain(GUESSED_WORD);
    expect(rows[1]?.textContent).toBe('+ 1 finished agent');
  });

  test('the finished agents line opens on click, lists them, and stays open when the page draws again', () => {
    const session = agent({ taskList: m6, shellJobs: [
      job('j1', 'failed', { taskId: 'T6', by: 'tag' }, { endedAt: NOW - 30_000, exitCode: 2 }),
      job('j2', 'done', { taskId: 'T6', by: 'tag' }, { endedAt: NOW - 20_000, exitCode: 0 }),
    ] });
    herd.receive(page({ session }));
    const button = (): HTMLElement | null => document.querySelector('tr.agent-fold button');
    expect(button()?.textContent).toBe('+ 2 finished agents');
    expect(button()?.getAttribute('aria-expanded')).toBe('false');
    button()?.click();
    expect(button()?.getAttribute('aria-expanded')).toBe('true');
    const listed = rowsAfter('T6').filter((r) => r.classList.contains('agent'));
    expect(listed.map((r) => r.querySelector('.alabel')?.textContent)).toEqual(['Job j1', 'Job j2']);
    expect(listed.map((r) => r.querySelector('.exit')?.textContent)).toEqual(['exit 2', 'exit 0']);
    expect(listed[0]?.querySelector('.st-icon')?.textContent).toBe(TASK_STATE_GLYPH.failed);
    // Screen readers hear the token label of the agent's mapped task state.
    expect(listed.map((r) => r.querySelector('.sr')?.textContent)).toEqual([`${TASK_STATE_LABEL.failed}, `, `${TASK_STATE_LABEL.done}, `]);
    expect(listed[0]?.querySelector('.adur')?.textContent).toBe('1m');
    button()?.focus();
    herd.receive(page({ session: { ...session, task: 'Draw again' } }));
    expect(button()?.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(button());
  });

  test('a stopped agent reads as the Skipped token label to screen readers, with its glyph', () => {
    herd.receive(page({ session: agent({ taskList: m6, shellJobs: [job('j1', 'stopped', undefined, { endedAt: NOW - 1_000 })] }) }));
    document.querySelector<HTMLElement>('tr.agent-fold button')?.click();
    const row = document.querySelector('tr.agent');
    expect(row?.querySelector('.sr')?.textContent).toBe(`${TASK_STATE_LABEL[PICTURE_AGENT_STATE.stopped]}, `);
    expect(row?.querySelector('.sr')?.textContent).toBe('Skipped, ');
    expect(row?.querySelector('.st-icon')?.textContent).toBe(TASK_STATE_GLYPH.skipped);
  });

  test('the task the main session works on ends with main ▶; other rows do not', () => {
    herd.receive(page({ session: agent({ taskList: m6 }) }));
    const mark = (id: string): string | null | undefined => document.querySelector(`tr[data-task="${id}"] .main-mark`)?.textContent;
    expect(mark('T6')).toBe(`${AGENT_KIND_BADGE.main} ${TASK_STATE_GLYPH.running}`);
    expect(document.querySelector('tr[data-task="T6"]')?.lastElementChild?.lastElementChild?.classList.contains('main-mark')).toBe(true);
    expect(mark('T7')).toBeUndefined();
  });

  test('an agent with no task shows in With no task; no section when none', () => {
    herd.receive(page({ session: agent({ taskList: m6 }) }));
    expect(headings()).not.toContain('With no task');
    herd.receive(page({ session: agent({ taskList: m6, shellJobs: [job('j1', 'running', undefined, { label: 'Port-forward Ollama' }), job('j2', 'running', { taskId: 'T99', by: 'tag' })] }) }));
    expect(headings().at(-1)).toBe('With no task');
    const section = [...document.querySelectorAll('#groups section')].at(-1);
    expect([...(section?.querySelectorAll('tr.agent .alabel') ?? [])].map((l) => l.textContent)).toEqual(['Port-forward Ollama', 'Job j2']);
  });

  test('the agents and the earlier lines show even before the task list has rows, under Agents', () => {
    herd.receive(page({ session: agent({ taskList: [], pastGroups: [{ name: 'M4', done: 2, total: 2 }], shellJobs: [job('j1', 'running')] }) }));
    expect(document.querySelector('#groups .empty')).toBeNull();
    expect(headings()).toEqual([AGENTS_HEADING]);
    expect([...document.querySelectorAll('#groups tr.agent .alabel')].map((l) => l.textContent)).toEqual(['Running', 'Job j1']);
    expect([...document.querySelectorAll('#groups .earlier')].map((e) => e.textContent)).toEqual([`${TASK_STATE_GLYPH.done} M4  2/2 done`]);
    expect(document.querySelector('#groups')?.lastElementChild?.classList.contains('earlier')).toBe(true);
  });

  test('an earlier milestone is one line after everything, and has no section', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { subject: 'M5 · grow', state: 'done' }), ...m6], shellJobs: [job('j1', 'running')] }) }));
    expect(headings()).toEqual(['M6', 'With no task']);
    const lines = [...document.querySelectorAll('#groups .earlier')];
    expect(lines.map((e) => e.textContent)).toEqual([`${TASK_STATE_GLYPH.done} M5  1/1 done`]);
    expect(document.querySelector('#groups')?.lastElementChild).toBe(lines.at(-1));
  });

  test('each group heading has a stacked state bar next to its count, in state order and tone colours', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { subject: 'G · a', state: 'done' }), task('2', { subject: 'G · b', state: 'running' }), task('3', { subject: 'G · c' }), task('4', { subject: 'G · d' })] }) }));
    const bar = document.querySelector('#groups section h2 .gbar');
    expect(bar?.previousElementSibling?.classList.contains('gcount')).toBe(true);
    const segs = [...(bar?.children ?? [])].map((s) => (s instanceof HTMLElement ? [s.style.width, s.style.background] : []));
    expect(segs).toEqual([['25%', 'var(--ok)'], ['25%', 'var(--run)'], ['50%', 'var(--wait)']]);
    const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
    expect(style).toMatch(/\.gbar \{[^}]*width: 90px;/);
  });

  test('without agents/main/earlier the page renders as before', async () => {
    const rows = [{ id: '1', title: 'Build', group: 'Setup', status: 'running', order: 0 }, { id: '2', title: 'Ship', group: 'Setup', status: 'pending', order: 1 }];
    const snap = <T>(value: T) => ({ exists: true, data: () => value });
    const fake = {
      doc: (path: string) => ({ onSnapshot: (next: (s: { exists: boolean; data: () => object }) => void) => { next(snap(path === 'meta/page' ? { subtitle: 'claude.ai' } : {})); return () => undefined; }, update: () => Promise.resolve() }),
      // A claude.ai db: only the tasks collection has documents.
      collection: (name: string) => ({ orderBy: () => ({ onSnapshot: (next: (s: { docs: { data: () => object }[] }) => void) => { next({ docs: name === 'tasks' ? rows.map((r) => ({ data: () => r })) : [] }); return () => undefined; } }) }),
    };
    Object.defineProperty(window, 'claude', { configurable: true, writable: true, value: { use: () => Promise.resolve(fake) } });
    document.body.innerHTML = bodyMarkup();
    runScript();
    await settle();
    expect([...document.querySelectorAll('#groups tbody tr')].map((r) => r.getAttribute('data-task'))).toEqual(['1', '2']);
    expect(headings()).toEqual(['Setup']);
    expect(document.querySelectorAll('#groups .agent, #groups .agent-fold, #groups .earlier, #groups .main-mark')).toHaveLength(0);
    expect(byId('liveText').textContent).toBe('Live');
  });

  test('task rows fed to the agents collection by a loose db draw no agent rows', async () => {
    const rows = [{ id: '1', title: 'Build', group: 'Setup', status: 'running', order: 0, taskId: '1' }];
    const fake = {
      doc: () => ({ onSnapshot: (next: (s: { exists: boolean; data: () => object }) => void) => { next({ exists: false, data: () => ({}) }); return () => undefined; }, update: () => Promise.resolve() }),
      collection: () => ({ orderBy: () => ({ onSnapshot: (next: (s: { docs: { data: () => object }[] }) => void) => { next({ docs: rows.map((r) => ({ data: () => r })) }); return () => undefined; } }) }),
    };
    Object.defineProperty(window, 'claude', { configurable: true, writable: true, value: { use: () => Promise.resolve(fake) } });
    document.body.innerHTML = bodyMarkup();
    runScript();
    await settle();
    expect(document.querySelectorAll('#groups tr.agent')).toHaveLength(0);
    expect(document.querySelectorAll('#groups tbody tr')).toHaveLength(1);
  });

  describe('collapse done tasks', () => {
    const mixed = [task('1', { subject: 'G · a', state: 'done' }), task('2', { subject: 'G · b', state: 'skipped' }), task('3', { subject: 'G · c', state: 'running' })];
    const shown = (): (string | null)[] => [...document.querySelectorAll('#groups tr[data-task]')].map((r) => r.getAttribute('data-task'));

    test('collapse is on by default and folds skipped tasks too', () => {
      herd.receive(page({ session: agent({ taskList: mixed }) }));
      expect(byId('collapseDone').getAttribute('aria-pressed')).toBe('true');
      expect(shown()).toEqual(['3']);
      expect(document.querySelector('#groups .done-fold button')?.textContent).toBe(`${TASK_STATE_GLYPH.done} 2 done: 1, 2 · show`);
    });

    test('the fold line names the folded ids in list order, cut after 8; open, it says hide', () => {
      const many = Array.from({ length: 10 }, (_, i) => task(`T${String(i + 1)}`, { subject: 'G · x', state: 'done' }));
      herd.receive(page({ session: agent({ taskList: [...many, task('R', { subject: 'G · r', state: 'running' })] }) }));
      const fold = (): HTMLElement | null => document.querySelector('#groups .done-fold button');
      expect(fold()?.textContent).toBe(`${TASK_STATE_GLYPH.done} 10 done: T1, T2, T3, T4, T5, T6, T7, T8, … · show`);
      expect(document.querySelector('#groups section h2 .gcount')?.textContent).toBe('10/11 done');
      fold()?.click();
      expect(fold()?.getAttribute('aria-expanded')).toBe('true');
      expect(fold()?.textContent.endsWith(' · hide')).toBe(true);
    });

    test('a finished task with a running agent stays as its own row', () => {
      herd.receive(page({ session: agent({ taskList: mixed, shellJobs: [job('j1', 'running', { taskId: '1', by: 'tag' })] }) }));
      expect(shown()).toEqual(['1', '3']);
    });

    test('a stored "0" turns it off', async () => {
      localStorage.setItem('task-monitor:collapse-done', '0');
      document.body.innerHTML = bodyMarkup();
      herd = createDb({ send: () => true });
      window.claude = claudeApi(herd.db);
      runScript();
      await settle();
      herd.receive(page({ session: agent({ taskList: mixed }) }));
      expect(byId('collapseDone').getAttribute('aria-pressed')).toBe('false');
      expect(shown()).toEqual(['1', '2', '3']);
    });

    test('the toggle shows when only skipped tasks are finished', () => {
      herd.receive(page({ session: agent({ taskList: [task('2', { subject: 'G · b', state: 'skipped' }), task('3', { subject: 'G · c', state: 'running' })] }) }));
      expect(byId('collapseDone').hidden).toBe(false);
    });
  });
});

describe('a session with no task list', () => {
  const MIN = 60_000;
  const job = (id: string, state: ShellJob['state'], over: Partial<ShellJob> = {}): ShellJob =>
    ({ toolUseId: `tu-${id}`, jobId: id, label: `Job ${id}`, startedAt: NOW - 90_000, state, ...over });
  const sub = (id: string, description: string): Agent =>
    agent({ id: `s1/${id}`, kind: 'subagent', name: 'Explore', description, startedAt: NOW - 60_000 });
  const headings = (): string[] => [...document.querySelectorAll('#groups section h2')].map((h) => h.firstChild?.textContent ?? '');
  const mainRow = (): HTMLElement | null => document.querySelector('#groups tr.agent.main');
  const iconOf = (row: Element | null): HTMLElement | null => row?.querySelector('.st-icon') ?? null;
  /** A page whose db has no agent data and no main session row, as on claude.ai. */
  async function claudeAiPage(rows: readonly object[]): Promise<void> {
    const fake = {
      doc: (path: string) => ({ onSnapshot: (next: (s: { exists: boolean; data: () => object }) => void) => { next({ exists: true, data: () => (path === 'meta/page' ? { subtitle: 'claude.ai' } : {}) }); return () => undefined; }, update: () => Promise.resolve() }),
      collection: (name: string) => ({ orderBy: () => ({ onSnapshot: (next: (s: { docs: { data: () => object }[] }) => void) => { next({ docs: name === 'tasks' ? rows.map((r) => ({ data: () => r })) : [] }); return () => undefined; } }) }),
    };
    Object.defineProperty(window, 'claude', { configurable: true, writable: true, value: { use: () => Promise.resolve(fake) } });
    document.body.innerHTML = bodyMarkup();
    runScript();
    await settle();
  }

  // Run times count to the viewer's clock, as agent durations do.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('the summary card (count, bar, legend) shows only while the list has tasks', () => {
    expect(byId('summaryCard').hidden).toBe(true);
    herd.receive(page());
    expect(byId('summaryCard').hidden).toBe(true);
    herd.receive(page({ session: agent({ taskList: [task('1', { state: 'running' })] }) }));
    expect(byId('summaryCard').hidden).toBe(false);
    expect(byId('summaryCard').contains(byId('meter'))).toBe(true);
    herd.receive(page({ session: agent({ taskList: [] }) }));
    expect(byId('summaryCard').hidden).toBe(true);
  });

  test('an Agents section replaces the placeholder; the main row shows its state icon in its tone, the main badge, what it does now and its run time', () => {
    expect(document.querySelector('#groups .empty')).not.toBeNull();
    herd.receive(page({ session: agent({ currentStep: 'Edit a.ts', startedAt: NOW - 125 * MIN }) }));
    expect(document.querySelector('#groups .empty')).toBeNull();
    expect(headings()).toEqual([AGENTS_HEADING]);
    expect(document.querySelectorAll('#groups tbody tr')).toHaveLength(1);
    const row = mainRow();
    expect(iconOf(row)?.textContent).toBe(AGENT_STATE_GLYPH.running);
    expect(iconOf(row)?.style.color).toBe('var(--run)');
    expect(row?.querySelector('.kind')?.textContent).toBe(AGENT_KIND_BADGE.main);
    expect(row?.querySelector('.alabel')?.textContent).toBe('Running · Edit a.ts');
    expect(row?.querySelector('.adur')?.textContent).toBe('2h 05m');
  });

  test('an idle session reads Idle · waiting for your prompt, with the idle icon; its run time counts to now', () => {
    herd.receive(page({ session: agent({ startedAt: NOW - 7 * MIN, endedAt: NOW - 5 * MIN, currentStep: 'Edit a.ts' }), live: true }));
    const row = mainRow();
    expect(iconOf(row)?.textContent).toBe(AGENT_STATE_GLYPH.idle);
    expect(iconOf(row)?.style.color).toBe('var(--wait)');
    expect(row?.querySelector('.alabel')?.textContent).toBe('Idle · waiting for your prompt');
    expect(row?.querySelector('.adur')?.textContent).toBe('7m');
  });

  test('a state with nothing to add shows its label alone; a session that ended stops its run time', () => {
    herd.receive(page({ session: agent({ question: 'Allow?' }) }));
    expect(mainRow()?.querySelector('.alabel')?.textContent).toBe('Needs you');
    expect(iconOf(mainRow())?.style.color).toBe('var(--review)');
    herd.receive(page({ session: agent({ startedAt: NOW - 30 * MIN, endedAt: NOW - 20 * MIN }), live: false }));
    expect(mainRow()?.querySelector('.alabel')?.textContent).toBe('Shipped');
    expect(mainRow()?.querySelector('.adur')?.textContent).toBe('10m');
  });

  test('subagents and shell jobs follow the main row; finished ones stay behind the fold line', () => {
    herd.receive(page({
      session: agent({ shellJobs: [job('j1', 'running'), job('j2', 'done', { endedAt: NOW - 1_000, exitCode: 0 })] }),
      subagents: [sub('a', 'Explore job tables')],
    }));
    expect(headings()).toEqual([AGENTS_HEADING]);
    const rows = [...document.querySelectorAll('#groups tbody tr')];
    expect(rows.map((r) => r.className)).toEqual(['agent main', 'agent', 'agent', 'agent-fold']);
    expect(rows.slice(1, 3).map((r) => r.querySelector('.alabel')?.textContent)).toEqual(['Job j1', 'Explore job tables']);
    expect(rows.slice(1, 3).map((r) => r.querySelector('.kind')?.textContent)).toEqual([AGENT_KIND_BADGE.shell, AGENT_KIND_BADGE.agent]);
    expect(rows[3]?.textContent).toBe('+ 1 finished agent');
  });

  test('the session chart sits in the main row, and in the meter row once the list has tasks', () => {
    const M0 = Math.floor(NOW / MIN) - 9;
    const timeline = { working: [[M0, M0 + 9]] as [number, number][], waiting: [], detail: Array.from({ length: 10 }, (_, i): MinuteDetail => ({ minute: M0 + i, kinds: { commands: 3 }, agents: 0 })) };
    herd.receive(page({ session: agent({ startedAt: M0 * MIN, timeline }) }));
    expect(document.querySelectorAll('.act')).toHaveLength(1);
    const chart = mainRow()?.querySelector('.agent-line .act');
    expect(chart?.querySelectorAll('i').length).toBeGreaterThan(1);
    expect(chart?.nextElementSibling?.classList.contains('adur')).toBe(true);
    // The line may cut the chart's oldest bars, never squeeze them: the chart shrinks, its bars keep their width.
    const style = /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';
    expect(style).toMatch(/\.agent-line \.act \{[^}]*flex: 0 1 auto;[^}]*min-width: 0;/);
    herd.receive(page({ session: agent({ startedAt: M0 * MIN, timeline, taskList: [task('1')] }) }));
    expect(mainRow()).toBeNull();
    expect(document.querySelectorAll('.meter-row .act')).toHaveLength(1);
    herd.receive(page({ session: agent({ startedAt: M0 * MIN, timeline }) }));
    expect(document.querySelectorAll('.act')).toHaveLength(1);
    expect(mainRow()?.querySelector('.act')).not.toBeNull();
  });

  test('a session with tasks has no main row and no Agents section: its task carries the main mark', () => {
    herd.receive(page({ session: agent({ taskList: [task('1', { state: 'running' })] }) }));
    expect(mainRow()).toBeNull();
    expect(headings()).not.toContain(AGENTS_HEADING);
    expect(document.querySelector('tr[data-task="1"] .main-mark')).not.toBeNull();
  });

  test('a page with no main session data (claude.ai) keeps the placeholder, with no summary card and no Agents section', async () => {
    await claudeAiPage([]);
    expect(document.querySelector('#groups .empty')).not.toBeNull();
    expect(headings()).toEqual([]);
    expect(byId('summaryCard').hidden).toBe(true);
    await claudeAiPage([{ id: '1', title: 'Build', group: 'Setup', status: 'running', order: 0 }]);
    expect(document.querySelector('#groups .empty')).toBeNull();
    expect(byId('summaryCard').hidden).toBe(false);
  });

  test('an untracked session keeps the placeholder', () => {
    herd.receive(page({ session: null }));
    expect(document.querySelector('#groups .empty')).not.toBeNull();
    expect(mainRow()).toBeNull();
  });

  test('a main session row with an unknown state or no start draws no row', async () => {
    const page2 = async (session: object): Promise<void> => {
      const fake = {
        doc: (path: string) => ({ onSnapshot: (next: (s: { exists: boolean; data: () => object }) => void) => { next({ exists: true, data: () => (path === 'meta/page' ? { session } : {}) }); return () => undefined; }, update: () => Promise.resolve() }),
        collection: () => ({ orderBy: () => ({ onSnapshot: (next: (s: { docs: { data: () => object }[] }) => void) => { next({ docs: [] }); return () => undefined; } }) }),
      };
      Object.defineProperty(window, 'claude', { configurable: true, writable: true, value: { use: () => Promise.resolve(fake) } });
      document.body.innerHTML = bodyMarkup();
      runScript();
      await settle();
    };
    await page2({ state: 'dancing', startedAt: '2026-12-16T09:00:00.000Z' });
    expect(mainRow()).toBeNull();
    await page2({ state: 'idle' });
    expect(mainRow()).toBeNull();
    expect(document.querySelector('#groups .empty')).not.toBeNull();
    await page2({ state: 'idle', startedAt: '2026-12-16T09:00:00.000Z' });
    expect(mainRow()).not.toBeNull();
  });
});

describe('automation', () => {
  const file: UntrustedRuleFile = {
    path: '/r/api/.claude/herd-auto.json', scope: 'project', hash: 'f'.repeat(64),
    rules: [{ id: 'plan-gate', when: 'the plan is approved' }, { id: 'evil', when: '<img src=x onerror="window.pwned=1">' }],
  };

  test('an untrusted file shows its path, scope, each rule as <id>: <when>, and a Trust button; rule text stays text', () => {
    herd.receive(page({ untrusted: [file] }));
    const box = byId('autoTrust');
    expect(box.hidden).toBe(false);
    const item = box.querySelector('.trust-file');
    expect(item?.querySelector('.trust-path')?.textContent).toBe(file.path);
    expect(item?.querySelector('.trust-scope')?.textContent).toBe('project');
    expect([...(item?.querySelectorAll('.trust-rule') ?? [])].map((r) => r.textContent)).toEqual(['plan-gate: the plan is approved', 'evil: <img src=x onerror="window.pwned=1">']);
    expect(box.querySelector('img')).toBeNull();
    const button = item?.querySelector('button');
    expect(button?.textContent).toBe('Trust');
  });

  test('a rule that answers shows how, as text in its own element', () => {
    herd.receive(page({ untrusted: [{ ...file, rules: [{ id: 'a', when: 'a question', how: '<img src=x onerror="window.pwned=1">' }, { id: 'b', when: 'a plan' }] }] }));
    const box = byId('autoTrust');
    expect([...box.querySelectorAll('.trust-how')].map((e) => e.textContent)).toEqual(['How to answer: <img src=x onerror="window.pwned=1">']);
    expect(box.querySelectorAll('.trust-rule')).toHaveLength(2);
    expect(box.querySelector('img')).toBeNull();
  });

  test('each rule shows how long Herd waits, the default for one with no value', () => {
    herd.receive(page({ untrusted: [{ ...file, rules: [{ id: 'a', when: 'w', waitSeconds: 30 }, { id: 'b', when: 'w' }] }] }));
    expect([...byId('autoTrust').querySelectorAll('.trust-wait')].map((e) => e.textContent)).toEqual(['waits 30 s', `waits ${String(AUTO_WAIT_DEFAULT_S)} s`]);
  });

  test('each rule shows its sensitivity, Strict for one with no value', () => {
    const levels = AUTO_SENSITIVITIES.map((sensitivity) => ({ id: sensitivity, when: 'w', sensitivity }));
    herd.receive(page({ untrusted: [{ ...file, rules: [{ id: 'old', when: 'w' }, ...levels] }] }));
    expect([...byId('autoTrust').querySelectorAll('.trust-level')].map((e) => e.textContent)).toEqual(['Sensitivity: Strict', ...AUTO_SENSITIVITIES.map((level) => `Sensitivity: ${SENSITIVITY_WORDS[level].name}`)]);
    expect([...byId('autoTrust').querySelectorAll('.trust-hint')].map((e) => e.textContent)).toEqual([SENSITIVITY_WORDS.strict.hint, ...AUTO_SENSITIVITIES.map((level) => SENSITIVITY_WORDS[level].hint)]);
  });

  test('a level that the page does not know shows as unknown', () => {
    const rules = ['loose', 'Strict', '', null, 1].map((sensitivity) => Object.assign({ id: 'a', when: 'w' }, { sensitivity }));
    const message = page({ untrusted: [file] });
    Object.assign(message, { untrusted: [{ ...file, rules }] });
    herd.receive(message);
    expect([...byId('autoTrust').querySelectorAll('.trust-level')].map((e) => e.textContent)).toEqual(rules.map(() => 'Sensitivity: unknown'));
    expect(byId('autoTrust').querySelectorAll('.trust-hint')).toHaveLength(0);
  });

  test('Trust sends exactly the trust-rules message with the shown path and hash', async () => {
    herd.receive(page({ untrusted: [file] }));
    const button = byId('autoTrust').querySelector('button');
    if (!(button instanceof HTMLButtonElement)) throw new Error('no Trust button');
    button.click();
    await settle();
    expect(sent).toEqual([{ type: 'trust-rules', path: file.path, hash: file.hash }]);
  });

  test('with no untrusted files nothing is shown', () => {
    herd.receive(page());
    expect(byId('autoTrust').hidden).toBe(true);
    expect(byId('autoTrust').querySelector('button')).toBeNull();
    herd.receive(page({ untrusted: [file] }));
    herd.receive(page({ untrusted: [] }));
    expect(byId('autoTrust').hidden).toBe(true);
  });
});

describe('the card of a turn end', () => {
  const build = { question: 'Subagent-driven or in-session build?', options: ['Subagent-driven', 'In-session'] };
  const start = { question: 'Create the worktree and start?', options: ['Yes', 'No'] };
  const one: TurnCard = { kind: 'questions', asks: [build] };
  const two: TurnCard = { kind: 'questions', asks: [build, start] };
  const next: TurnCard = { kind: 'next', done: 'The spec is written.', suggestion: 'Write the plan.' };
  const FAILED = 'Could not send. Try again, or answer in the chat.';
  const UNKNOWN = 'It may not have arrived. Check the chat before you send it again.';
  interface Shown { readonly turn?: number; readonly reply?: TurnReplyState; readonly canSend?: boolean; readonly over?: Partial<Agent> }
  const show = (card?: TurnCard, { turn = NOW, reply, canSend = true, over = {} }: Shown = {}): void => {
    const turnQuestion = { text: 'Which build?', endedAt: turn, counted: true, ...(card === undefined ? {} : { card }), ...(reply === undefined ? {} : { reply }) };
    herd.receive(page({ session: agent({ question: 'Which build?', stoppedAt: turn, turnQuestion, ...(canSend ? { replyReady: true } : {}), ...over }) }));
  };
  const buttonOf = (id: string): HTMLButtonElement => {
    const found = byId(id);
    if (!(found instanceof HTMLButtonElement)) throw new Error(`#${id} is not a button`);
    return found;
  };
  const send = (): HTMLButtonElement => buttonOf('askSend');
  const dismiss = (): HTMLButtonElement => buttonOf('askDismiss');
  const options = (): HTMLButtonElement[] => [...byId('askTurn').querySelectorAll('button')];
  const option = (label: string): HTMLButtonElement => {
    const found = options().find((b) => b.textContent === label);
    if (found === undefined) throw new Error(`no option ${label}`);
    return found;
  };
  const pressed = (): (string | null)[] => options().map((b) => b.getAttribute('aria-pressed'));
  const isOff = (b: HTMLButtonElement): boolean => b.disabled || b.getAttribute('aria-disabled') === 'true';
  const type = (value: string): void => {
    textArea('askText').value = value;
    textArea('askText').dispatchEvent(new Event('input', { bubbles: true }));
  };
  const status = (): string => byId('askStatus').textContent;
  const copies: string[] = [];
  const clipboard = (writeText: (text: string) => Promise<void>): void => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } }); };
  beforeEach(() => {
    copies.length = 0;
    clipboard((text) => { copies.push(text); return Promise.resolve(); });
  });

  test('one question: a button for each option and a text box; a click on an option sends it', async () => {
    show(one);
    expect(byId('askHead').textContent).toBe('Waiting for you');
    expect(byId('askQ').textContent).toBe(build.question);
    expect(options().map((b) => b.textContent)).toEqual(build.options);
    expect(byId('askReply').hidden).toBe(false);
    expect(byId('askReplyLabel').textContent).toBe('Or write your own answer');
    expect(status()).toBe('');
    expect(document.title).toBe('● Waiting for you · Fix login');
    option('In-session').click();
    await settle();
    expect(sent).toEqual([{ type: 'turn-reply', turn: NOW, picks: [1], text: '' }]);
  });

  test('one question: typed text alone goes with Send', async () => {
    show(one);
    expect(send().disabled).toBe(true);
    type('Neither');
    send().click();
    await settle();
    expect(sent).toEqual([{ type: 'turn-reply', turn: NOW, picks: [null], text: 'Neither' }]);
  });

  test('one question with a draft: a click on an option only selects, and Send sends both', async () => {
    show(one);
    expect(send().classList.contains('secondary')).toBe(true);
    type('In-ses');
    expect(pressed()).toEqual(['false', 'false']);
    expect(send().classList.contains('secondary')).toBe(false);
    expect(byId('askReplyLabel').textContent).toBe('Or write your own answer');
    option('In-session').click();
    await settle();
    expect(sent).toEqual([]);
    expect(pressed()).toEqual(['false', 'true']);
    expect(byId('askReplyLabel').textContent).toBe('Sent with the option you selected');
    type('In-session, slowly');
    expect(pressed()).toEqual(['false', 'true']);
    send().click();
    await settle();
    expect(sent).toEqual([{ type: 'turn-reply', turn: NOW, picks: [1], text: 'In-session, slowly' }]);
    show(one, { reply: 'failed' });
    type('In-session, very slowly');
    expect(pressed()).toEqual(['false', 'true']);
  });

  test.each(['', '  '])('one question: a box cleared to "%s" lets a click send at once again', async (empty) => {
    show(one);
    type('draft');
    option('In-session').click();
    type(empty);
    expect(byId('askReplyLabel').textContent).toBe('Or write your own answer');
    option('Subagent-driven').click();
    await settle();
    expect(sent).toEqual([{ type: 'turn-reply', turn: NOW, picks: [0], text: empty }]);
  });

  test.each([['one question', one], ['two questions', two]] as const)('%s with a command in the box: a click selects, and nothing can be sent', async (_name, card) => {
    show(card);
    type('/clear');
    option('In-session').click();
    expect(option('In-session').getAttribute('aria-pressed')).toBe('true');
    expect(send().disabled).toBe(true);
    expect(status()).toBe('It must not start with /.');
    send().click();
    await settle();
    expect(sent).toEqual([]);
  });

  test('two questions: a click selects and sends nothing; Send sends both picks and the text', async () => {
    show(two);
    expect([byId('askQ').textContent, byId('askTurn').querySelector('.ask-q')?.textContent]).toEqual([build.question, start.question]);
    expect([...byId('askTurn').querySelectorAll('[role="group"]')].map((g) => document.getElementById(g.getAttribute('aria-labelledby') ?? '')?.textContent)).toEqual([build.question, start.question]);
    expect(pressed()).toEqual(['false', 'false', 'false', 'false']);
    expect(send().disabled).toBe(true);
    option('Subagent-driven').click();
    option('In-session').click();
    option('Yes').click();
    expect(pressed()).toEqual(['false', 'true', 'true', 'false']);
    expect(send().disabled).toBe(false);
    expect(sent).toEqual([]);
    type('use pnpm');
    send().click();
    await settle();
    expect(sent).toEqual([{ type: 'turn-reply', turn: NOW, picks: [1, 0], text: 'use pnpm' }]);
  });

  test('a message with more questions than the card shows says so, under the last one', () => {
    show(two);
    expect(byId('ask').textContent).not.toContain('Claude asked more');
    show({ ...two, more: true });
    expect(byId('askTurn').lastElementChild?.textContent).toBe('Claude asked more. See the chat.');
    show(two);
    expect(byId('ask').textContent).not.toContain('Claude asked more');
  });

  test('two questions: a second click on an option takes it back', () => {
    show(two);
    option('Yes').click();
    option('Yes').click();
    expect(pressed()).toEqual(['false', 'false', 'false', 'false']);
    expect(send().disabled).toBe(true);
  });

  test('no card yet: only the text box, and it sends', async () => {
    show();
    expect(byId('askQ').textContent).toBe('Which build?');
    expect(options()).toEqual([]);
    expect(byId('askReplyLabel').textContent).toBe('Write your answer');
    type('In-session');
    send().click();
    await settle();
    expect(sent).toEqual([{ type: 'turn-reply', turn: NOW, picks: [], text: 'In-session' }]);
  });

  describe('while a rule may answer', () => {
    const counting = (id = 'w1'): void => { show(undefined, { over: { autoWait: { id, openedAt: NOW, endsAt: NOW + 90_000 } } }); };
    const hold = (waitId: string): PageClientMessage => ({ type: 'auto-hold', waitId });

    test('the first text in the box leaves the question to the owner, once for each wait', async () => {
      counting();
      for (const blank of ['', ' ', '\n ']) type(blank);
      expect(sent).toEqual([]);
      type('I');
      type('In');
      type('');
      type('In-session');
      await settle();
      expect(sent).toEqual([hold('w1')]);
      show(undefined, { over: {} });
      type('In-session, slowly');
      expect(sent).toHaveLength(1);
      counting('w2');
      type('In-session, very slowly');
      expect(sent).toEqual([hold('w1'), hold('w2')]);
      expect(textArea('askText').value).toBe('In-session, very slowly');
    });

    test('a hold that did not go out is tried again with the next text', async () => {
      counting();
      sendOk = false;
      type('I');
      await settle();
      sendOk = true;
      type('In');
      expect(sent).toEqual([hold('w1')]);
    });
  });

  test('typing with no countdown holds nothing', () => {
    show(next);
    type('Write the tests first.');
    show(one, { turn: NOW + 1 });
    type('Neither');
    expect(sent).toEqual([]);
  });

  test('options that arrive later leave the typed text and the focus', () => {
    show();
    type('In-ses');
    textArea('askText').focus();
    show(two);
    expect(options()).toHaveLength(4);
    expect(textArea('askText').value).toBe('In-ses');
    expect(document.activeElement).toBe(textArea('askText'));
    expect(send().disabled).toBe(false);
  });

  test('options that arrive on an open card take no click for a moment; those of a new card do', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    try {
      show();
      show(one);
      option('In-session').click();
      vi.advanceTimersByTime(599);
      option('In-session').click();
      await settle();
      expect(sent).toEqual([]);
      vi.advanceTimersByTime(1);
      option('In-session').click();
      await settle();
      expect(sent).toHaveLength(1);
      show(one, { turn: NOW + 1 });
      option('In-session').click();
      await settle();
      expect(sent).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('another turn starts empty', () => {
    show(two);
    option('Yes').click();
    type('use pnpm');
    show(two, { turn: NOW + 1 });
    expect(textArea('askText').value).toBe('');
    expect(pressed()).toEqual(['false', 'false', 'false', 'false']);
  });

  test('a permission prompt over the question is read-only; the text and picks are back after it', () => {
    show(two);
    option('Yes').click();
    type('use pnpm');
    show(two, { over: { question: 'Allow Bash?' } });
    expect(byId('askQ').textContent).toBe('Allow Bash?');
    expect([byId('askTurn').hidden, byId('askReply').hidden]).toEqual([true, true]);
    expect(status()).toBe('Answer it in the Claude chat.');
    show(two);
    expect(textArea('askText').value).toBe('use pnpm');
    expect(pressed()).toEqual(['false', 'false', 'true', 'false']);
    expect(status()).toBe('');
  });

  test('with no way to send it is copied: an option selects, and the button copies the whole answer', async () => {
    show(one, { canSend: false });
    expect(send().textContent).toBe('Copy the answer');
    option('In-session').click();
    expect(pressed()).toEqual(['false', 'true']);
    type('but slowly');
    send().click();
    await settle();
    expect(copies).toEqual(['In-session\n\nbut slowly']);
    expect(status()).toBe('Paste it into Claude\'s chat.');
    expect(sent).toEqual([]);
  });

  test('a browser that refuses the clipboard shows the answer, selected', async () => {
    clipboard(() => Promise.reject(new Error('refused')));
    show(two, { canSend: false });
    option('Yes').click();
    send().click();
    await settle();
    expect(status()).toBe('Press Ctrl+C or ⌘C to copy it.');
    expect(byId('askCmd').hidden).toBe(false);
    expect(byId('askCmd').textContent).toBe(`${start.question} Yes`);
    expect(document.getSelection()?.toString()).toBe(`${start.question} Yes`);
    option('Yes').click();
    expect(byId('askCmd').hidden).toBe(true);
  });

  test('sending: every control is off, the focus stays, and nothing says that it was sent', async () => {
    show(two);
    option('Yes').click();
    send().focus();
    send().click();
    send().click();
    await settle();
    expect(status()).toBe('Sending…');
    show(two, { reply: 'sending' });
    expect([send(), ...options()].every(isOff)).toBe(true);
    expect(textArea('askText').readOnly).toBe(true);
    expect(document.activeElement).toBe(send());
    expect(status()).toBe('Sending…');
    option('No').click();
    send().click();
    await settle();
    expect(sent).toHaveLength(1);
    expect(byId('ask').textContent).not.toMatch(/\bsent\b/i);
  });

  test.each([['failed', FAILED], ['unknown', UNKNOWN]] as const)('%s: the controls work again, with the text and the picks', async (reply, words) => {
    show(two);
    option('Yes').click();
    type('use pnpm');
    send().click();
    await settle();
    show(two, { reply: 'sending' });
    show(two, { reply });
    expect(status()).toBe(words);
    expect([send(), ...options()].some(isOff)).toBe(false);
    expect(textArea('askText').readOnly).toBe(false);
    expect(textArea('askText').value).toBe('use pnpm');
    expect(pressed()).toEqual(['false', 'false', 'true', 'false']);
    send().click();
    await settle();
    expect(sent).toHaveLength(2);
  });

  test('one question: the option that failed stays marked, until the owner writes another answer', async () => {
    show(one);
    option('In-session').click();
    await settle();
    show(one, { reply: 'failed' });
    expect(pressed()).toEqual(['false', 'true']);
    type('Neither');
    expect(pressed()).toEqual(['false', 'false']);
    send().click();
    await settle();
    expect(sent.at(-1)).toEqual({ type: 'turn-reply', turn: NOW, picks: [null], text: 'Neither' });
  });

  test('a lost connection says so at once and keeps the text', async () => {
    show(one);
    type('Neither');
    sendOk = false;
    send().click();
    await settle();
    expect(status()).toBe(FAILED);
    expect(textArea('askText').value).toBe('Neither');
    expect(isOff(send())).toBe(false);
  });

  test('a reply that the service does not take opens the card again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      show(one);
      option('In-session').click();
      await vi.advanceTimersByTimeAsync(4_900);
      expect(isOff(option('In-session'))).toBe(true);
      await vi.advanceTimersByTimeAsync(200);
      expect(isOff(option('In-session'))).toBe(false);
      expect(status()).toBe(UNKNOWN);
      // The service was only slow.
      show(one, { reply: 'sending' });
      expect([send(), ...options()].every(isOff)).toBe(true);
      expect(status()).toBe('Sending…');
    } finally {
      vi.useRealTimers();
    }
  });

  test.each(['the service', 'the time'])('a reply that may have arrived, as %s says: a later one that cannot go out keeps the warning', async (by) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      show(one);
      option('In-session').click();
      if (by === 'the time') await vi.advanceTimersByTimeAsync(5_100);
      else show(one, { reply: 'unknown' });
      expect(status()).toBe(UNKNOWN);
      sendOk = false;
      option('In-session').click();
      await vi.advanceTimersByTimeAsync(0);
      expect(isOff(option('In-session'))).toBe(false);
      expect(status()).toBe(UNKNOWN);
      type('Neither');
      expect(status()).toBe(UNKNOWN);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a retry with no word from the service warns, also after an edit; a failure that the service then tells ends the warning', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      show(one, { reply: 'failed' });
      option('In-session').click();
      await vi.advanceTimersByTimeAsync(5_100);
      type('Neither');
      expect(status()).toBe(UNKNOWN);
      show(one, { reply: 'sending' });
      show(one, { reply: 'failed' });
      expect(status()).toBe(FAILED);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a push that changes no word writes no word again, so a screen reader says each state once', () => {
    show(two, { reply: 'failed' });
    const seen: MutationRecord[] = [];
    const watch = new MutationObserver((records) => { seen.push(...records); });
    watch.observe(byId('ask'), { subtree: true, childList: true, characterData: true });
    show(two, { reply: 'failed', canSend: true, over: { toolCalls: 9 } });
    type('use pnpm');
    show(two, { reply: 'sending' });
    seen.push(...watch.takeRecords());
    watch.disconnect();
    expect(new Set(seen.map((r) => r.target))).toEqual(new Set([byId('askStatus')]));
  });

  describe('a reply that surely or perhaps did not arrive when its card goes', () => {
    const LOST = 'A rule answered this question first. Your reply may not have arrived. Check the chat before you send it again.';
    const lost = (): HTMLElement => byId('replyLost');
    const given = (id: string, over: Partial<AutoContinue> = {}): AutoContinue =>
      ({ id, at: NOW, kind: 'chat', ruleId: 'a', scope: 'user', question: 'Which build?', answer: 'In-session', why: '', ...over });
    /** The card is gone, and Claude works. */
    const gone = (over: Partial<Agent> = {}): void => { herd.receive(page({ session: agent({ replyReady: true, ...over }) })); };
    async function sending(text = 'Neither', over: Partial<Agent> = {}): Promise<void> {
      show(one, { over });
      type(text);
      send().click();
      await settle();
      show(one, { reply: 'sending', over });
    }

    test("a rule's answer took its place: the text stays, to copy, until the owner closes it", async () => {
      await sending('Neither <b>one</b>', { autoContinues: [given('old')] });
      gone({ autoContinues: [given('old'), given('new')], autoSincePrompt: 1 });
      expect(byId('ask').hidden).toBe(true);
      expect(lost().hidden).toBe(false);
      expect(byId('replyLostSay').textContent).toBe(LOST);
      expect(byId('replyLostText').textContent).toBe('Neither <b>one</b>');
      buttonOf('replyLostCopy').click();
      await settle();
      expect(copies).toEqual(['Neither <b>one</b>']);
      show(two, { turn: NOW + 1 });
      expect(lost().hidden).toBe(false);
      buttonOf('replyLostClose').click();
      expect(lost().hidden).toBe(true);
      gone();
      expect(lost().hidden).toBe(true);
    });

    test('the options that were picked are in the text too', async () => {
      show(two);
      option('Yes').click();
      type('use pnpm');
      send().click();
      await settle();
      gone({ autoContinues: [given('new')], autoSincePrompt: 1 });
      expect(byId('replyLostText').textContent).toBe(`${start.question} Yes\n\nuse pnpm`);
    });

    test('the answer of the rule shows only after its card went', async () => {
      await sending();
      gone({ autoSincePrompt: 1 });
      expect(lost().hidden).toBe(true);
      gone({ autoContinues: [given('new')], autoSincePrompt: 2 });
      expect(lost().hidden).toBe(false);
    });

    test('a browser that refuses the clipboard selects the text', async () => {
      clipboard(() => Promise.reject(new Error('refused')));
      await sending();
      gone({ autoContinues: [given('new')], autoSincePrompt: 1 });
      buttonOf('replyLostCopy').click();
      await settle();
      expect(document.getSelection()?.toString()).toBe('Neither');
    });

    test.each<[string, readonly Partial<Agent>[]]>([
      ['it went in', [{}]],
      ['it went in after older answers of rules', [{ autoContinues: [given('old')] }]],
      ['a rule answers a dialog later in the same turn', [{}, { autoContinues: [given('new', { kind: 'dialog' })], autoSincePrompt: 1 }]],
      ['a rule answers the next question from the chat', [{}, { stoppedAt: NOW + 9 }, { autoContinues: [given('new')], autoSincePrompt: 1 }]],
      ['an answer of a rule that was taken for lost is told late, and the reply went in after it', [{}, { autoContinues: [given('new')] }]],
    ])('no false alarm: %s', async (_name, steps) => {
      await sending('Neither', { autoContinues: [given('old')] });
      for (const step of steps) {
        gone(step);
        expect([byId('ask').hidden, lost().hidden]).toEqual([true, true]);
      }
    });

    test('no reply was sent: a draft that a rule was faster than is no lost reply', () => {
      show(one);
      type('Neither');
      gone({ autoContinues: [given('new')], autoSincePrompt: 1 });
      expect(lost().hidden).toBe(true);
    });

    test('the service is gone while it sends: the card keeps the text, to copy, and says to check the chat', async () => {
      await sending();
      herd.offline();
      expect(byId('ask').hidden).toBe(false);
      expect(status()).toBe(UNKNOWN);
      expect([textArea('askText').value, textArea('askText').readOnly, send().textContent, isOff(send())]).toEqual(['Neither', false, 'Copy the answer', false]);
      send().click();
      await settle();
      expect(copies).toEqual(['Neither']);
    });

    test('only the connection was gone: the card sends on, and closes when the reply went in', async () => {
      await sending();
      herd.offline();
      show(one, { reply: 'sending' });
      expect([status(), send().textContent]).toEqual(['Sending…', 'Send']);
      gone();
      expect([byId('ask').hidden, lost().hidden]).toEqual([true, true]);
    });

    test('with no reply on its way, a lost service changes nothing on the card', () => {
      show(one);
      type('Neither');
      herd.offline();
      expect([status(), send().textContent]).toEqual(['', 'Send']);
    });
  });

  test.each(['/clear', '  /clear'])('the text "%s" sends nothing and says why', async (text) => {
    show(one);
    type(text);
    expect(status()).toBe('It must not start with /.');
    send().click();
    await settle();
    expect(sent).toEqual([]);
    type('clear');
    expect(status()).toBe('');
  });

  test('a text that is too long says so', () => {
    show();
    type('x'.repeat(UNDO_TEXT_MAX + 1));
    expect(send().disabled).toBe(true);
    expect(status()).toBe('It cannot be sent. It may be too long.');
  });

  test('a next step: what is done, the step in a field, Go and Dismiss', async () => {
    show(next);
    expect(byId('askHead').textContent).toBe('Stage done');
    expect(byId('askQ').textContent).toBe('The spec is written.');
    expect(byId('askReplyLabel').textContent).toBe('Next step');
    expect(byId('askReplyLabel').getAttribute('for')).toBe('askText');
    expect(textArea('askText').value).toBe('Write the plan.');
    expect([send().textContent, dismiss().textContent, dismiss().hidden]).toEqual(['Go', 'Dismiss', false]);
    expect(byId('ask').classList.contains('next-step')).toBe(true);
    expect(document.title).toBe('● Next step · Fix login');
    show(next, { over: { name: 'Fix signup' } });
    expect(document.title).toBe('● Next step · Fix signup');
    send().click();
    await settle();
    expect(sent).toEqual([{ type: 'turn-reply', turn: NOW, picks: [], text: 'Write the plan.' }]);
  });

  test('a next step: an edit stays in the same turn and goes with a new one', () => {
    show(next);
    type('Write the tests first.');
    show(next, { reply: 'failed' });
    expect(textArea('askText').value).toBe('Write the tests first.');
    type('');
    show(next, { reply: 'unknown' });
    expect(textArea('askText').value).toBe('');
    expect(send().disabled).toBe(true);
    show(next, { turn: NOW + 1 });
    expect(textArea('askText').value).toBe('Write the plan.');
  });

  test('a next step with no suggestion waits for one', () => {
    show({ kind: 'next', done: 'The spec is written.' });
    expect(textArea('askText').value).toBe('');
    expect(send().disabled).toBe(true);
  });

  test.each([['a next step', next], ['one question', one], ['two questions', two], ['a question with no card yet', undefined]] as const)('Dismiss on %s names the turn, also when nothing can be sent; the card then closes', async (_name, card) => {
    show(card, { canSend: false });
    expect([dismiss().textContent, dismiss().hidden]).toEqual(['Dismiss', false]);
    dismiss().click();
    dismiss().click();
    await settle();
    expect(sent).toEqual([{ type: 'turn-dismiss', turn: NOW }]);
    herd.receive(page());
    expect(byId('ask').hidden).toBe(true);
    expect(document.title).toBe('Fix login');
  });

  test('Dismiss is off while a reply is on its way', async () => {
    show(one, { reply: 'sending' });
    expect(isOff(dismiss())).toBe(true);
    dismiss().click();
    await settle();
    expect(sent).toEqual([]);
  });

  test('a Dismiss with no connection says so', async () => {
    show(next);
    sendOk = false;
    dismiss().click();
    await settle();
    expect(status()).toBe('Could not dismiss it. Try again.');
    expect(isOff(dismiss())).toBe(false);
  });

  test('a Dismiss that the service does not take says so', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      show(next);
      dismiss().click();
      await vi.advanceTimersByTimeAsync(4_900);
      expect([isOff(dismiss()), status()]).toEqual([true, '']);
      await vi.advanceTimersByTimeAsync(200);
      expect([isOff(dismiss()), status()]).toEqual([false, 'Could not dismiss it. Try again.']);
    } finally {
      vi.useRealTimers();
    }
  });

  test('the box of a next step asks for the step; every other card asks for an answer', () => {
    const hint = (): string => textArea('askText').placeholder;
    show({ kind: 'next', done: 'The spec is written.' });
    expect(hint()).toBe('What should Claude do next?');
    show(one, { turn: NOW + 1 });
    expect(hint()).toBe('Your answer…');
    show(next, { turn: NOW + 2 });
    expect(hint()).toBe('What should Claude do next?');
    herd.receive(page({ ask: choiceAsk }));
    expect(hint()).toBe('Your answer…');
  });

  test('a page question after a next step has its own card, with nothing of the one before', async () => {
    show(next, { reply: 'sending' });
    expect([byId('askD').hidden, byId('askOpts').hidden]).toEqual([true, true]);
    herd.receive(page({ ask: choiceAsk }));
    expect([byId('askD').hidden, byId('askOpts').hidden]).toEqual([false, false]);
    expect(byId('ask').classList.contains('next-step')).toBe(false);
    expect([byId('askTurn').hidden, dismiss().hidden, textArea('askText').value, textArea('askText').readOnly, send().textContent, isOff(send()), status()]).toEqual([true, true, '', false, 'Send reply', false, '']);
    type('/tmp is fine');
    expect(status()).toBe('');
    send().click();
    await settle();
    expect(sent).toEqual([{ type: 'ask-answer', askId: 'k1', answer: { kind: 'choice', other: '/tmp is fine' } }]);
  });

  test('text with markup adds no element', () => {
    const bad = '<img src=x onerror=alert(1)>';
    show({ kind: 'questions', asks: [{ question: bad, options: [bad] }, { question: `${bad}2`, options: ['Yes'] }] });
    expect(option(bad).textContent).toBe(bad);
    show({ kind: 'next', done: bad, suggestion: bad }, { turn: NOW + 1 });
    expect(byId('askQ').textContent).toBe(bad);
    expect(textArea('askText').value).toBe(bad);
    expect(document.querySelectorAll('img')).toHaveLength(0);
  });

  test('a db that takes no reply, as on claude.ai, ignores the turn', async () => {
    document.body.innerHTML = bodyMarkup();
    const doc = { open: true, question: 'Which DB?', options: [{ label: 'A' }], turn: { id: NOW, asks: [build], canSend: true } };
    const none = { onSnapshot: () => () => undefined };
    const db = { doc: (path: string) => (path === 'asks/current' ? { onSnapshot: (on: (s: object) => void) => { on({ exists: true, data: () => doc }); } } : none), collection: () => ({ orderBy: () => none }) };
    Object.assign(window, { claude: { use: () => Promise.resolve(db) } });
    runScript();
    await settle();
    expect([...byId('askOpts').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['A']);
    expect([byId('askTurn').hidden, dismiss().hidden, send().textContent]).toEqual([true, true, 'Send reply']);
  });

  test('the next step has a colour of its own', () => {
    expect(template).toContain('.ask.next-step { border-color: var(--run); }');
  });
});

describe('the countdown line', () => {
  const autoWait = { id: 'w1', openedAt: NOW, endsAt: NOW + 90_000 };
  const dialog = (over: Partial<Agent> = {}): Agent => agent({ question: 'Which color?', dialogQuestion: true, waitingSince: NOW, autoWait, ...over });
  const { autoWait: _wait, ...withoutWait } = dialog();
  const line = (): HTMLElement => byId('askAuto');
  const arc = (): SVGElement => {
    const found = line().querySelector('.arc');
    if (!(found instanceof SVGElement)) throw new Error('no arc');
    return found;
  };
  const ringOf = (): { ms: number; at: number } => ({ ms: parseFloat(arc().style.getPropertyValue('--ring-ms')), at: parseFloat(arc().style.getPropertyValue('--ring-at')) });
  /** The part of the ring that is left right after it was drawn. */
  const left = (): number => 1 + ringOf().at / ringOf().ms;
  const button = (): HTMLButtonElement => {
    const found = byId('askHold');
    if (!(found instanceof HTMLButtonElement)) throw new Error('no button');
    return found;
  };
  const isShown = (): boolean => !line().hidden && !line().classList.contains('gone');
  const css = (): string => /<style>([\s\S]*?)<\/style>/.exec(template)?.[1] ?? '';

  // The page's steady clock stands still, so a slow test run does not move the ring.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] }); });
  afterEach(() => { vi.useRealTimers(); });

  test('shows only while a rule may answer, below the question; the dot stands still meanwhile', () => {
    herd.receive(page({ session: withoutWait }));
    expect(line().hidden).toBe(true);
    herd.receive(page({ session: dialog() }));
    expect(isShown()).toBe(true);
    expect(byId('askAutoText').textContent).toBe(AUTO_WAIT_WORDS.line);
    expect(button().textContent).toBe(AUTO_WAIT_WORDS.hold);
    expect(byId('askQ').compareDocumentPosition(line()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(byId('ask').classList.contains('counting')).toBe(true);
    expect(css()).toContain('.ask.counting .pulse { animation: none; }');
  });

  test('a dialog question has its card, no choices, and says where to answer', () => {
    herd.receive(page({ session: dialog() }));
    expect(byId('ask').hidden).toBe(false);
    expect(byId('askQ').textContent).toBe('Which color?');
    expect(byId('askOpts').children).toHaveLength(0);
    expect(byId('askReply').hidden).toBe(true);
    expect(byId('askStatus').textContent).toBe('Answer it in the Claude chat.');
  });

  test('a decided chat question has its card with the line and a text box; the line keeps its room when a reply ends the wait', () => {
    const chat = (over: Partial<Agent>, reply?: 'sending'): Agent => agent({ question: 'Tabs or spaces?', replyReady: true, stoppedAt: NOW, waitingSince: NOW, turnQuestion: { text: 'Tabs or spaces?', endedAt: NOW, counted: true, ...(reply === undefined ? {} : { reply }) }, ...over });
    herd.receive(page({ session: chat({ autoWait }) }));
    expect(byId('askQ').textContent).toBe('Tabs or spaces?');
    expect(isShown()).toBe(true);
    expect(byId('askReply').hidden).toBe(false);
    expect(byId('askStatus').textContent).toBe('');
    herd.receive(page({ session: chat({}, 'sending') }));
    expect(isShown()).toBe(false);
    expect(line().hidden).toBe(false);
  });

  test('a plan has its card with the line, no choices, and says where to answer', () => {
    herd.receive(page({ session: agent({ question: 'Approve the plan?', dialogQuestion: true, waitingSince: NOW, autoWait }) }));
    expect(byId('ask').hidden).toBe(false);
    expect(byId('askQ').textContent).toBe('Approve the plan?');
    expect(isShown()).toBe(true);
    expect(byId('askOpts').children).toHaveLength(0);
    expect(byId('askReply').hidden).toBe(true);
    expect(byId('askStatus').textContent).toBe('Answer it in the Claude chat.');
  });

  test('a page question keeps its choices next to the line', () => {
    herd.receive(page({ session: agent({ question: 'Which DB?', ask: choiceAsk, autoWait }), ask: choiceAsk }));
    expect(isShown()).toBe(true);
    expect(byId('askOpts').children).toHaveLength(2);
  });

  test('a chat question the agent has not read yet shows nothing, and nothing changes when it is gone', () => {
    herd.receive(page({ session: agent() }));
    const before = document.body.innerHTML;
    herd.receive(page({ session: agent({ stoppedAt: NOW, autoWait }) }));
    expect(document.body.innerHTML).toBe(before);
    herd.receive(page({ session: agent() }));
    expect(document.body.innerHTML).toBe(before);
  });

  test('the ring follows the service clock, not the clock of the page', () => {
    herd.receive(page({ session: dialog(), nowMs: NOW + 30_000 }));
    expect(ringOf()).toEqual({ ms: 90_000, at: -30_000 });
    expect(Math.abs(Date.now() - NOW)).toBeGreaterThan(90_000);
  });

  test('another message about the same wait draws nothing again', () => {
    herd.receive(page({ session: dialog() }));
    const was = arc();
    const seen: MutationRecord[] = [];
    const watch = new MutationObserver((records) => { seen.push(...records); });
    watch.observe(line(), { subtree: true, childList: true, characterData: true, attributes: true });
    herd.receive(page({ session: dialog({ toolCalls: 4 }), nowMs: NOW + 1 }));
    seen.push(...watch.takeRecords());
    watch.disconnect();
    expect(seen).toEqual([]);
    expect(arc()).toBe(was);
  });

  test('a service clock that jumped, as after a sleep, draws the ring at its new place', () => {
    herd.receive(page({ session: dialog() }));
    herd.receive(page({ session: dialog(), nowMs: NOW + 45_000 }));
    expect(left()).toBeCloseTo(0.5);
  });

  test.each([['shorter', 30_000], ['longer', 600_000]])('an end that moves to a %s time: the ring goes on from its place and is empty at the new end', (_name, ms) => {
    herd.receive(page({ session: dialog(), nowMs: NOW + 9_000 }));
    herd.receive(page({ session: dialog({ autoWait: { ...autoWait, endsAt: NOW + ms } }), nowMs: NOW + 9_000 }));
    expect(left()).toBeCloseTo(0.9);
    expect(ringOf().ms + ringOf().at).toBeCloseTo(ms - 9_000);
  });

  test('a time that is over: an empty ring, and a tooltip without seconds', () => {
    herd.receive(page({ session: dialog(), nowMs: NOW + 95_000 }));
    expect(isShown()).toBe(true);
    expect(left()).toBeLessThanOrEqual(0);
    byId('askAutoSay').dispatchEvent(new Event('mouseenter'));
    expect(byId('askAutoSay').hasAttribute('title')).toBe(false);
  });

  test('the tooltip counts whole seconds while the pointer is on it', () => {
    herd.receive(page({ session: dialog(), nowMs: NOW + 30_500 }));
    const say = byId('askAutoSay');
    expect(say.hasAttribute('title')).toBe(false);
    say.dispatchEvent(new Event('mouseenter'));
    expect(say.title).toBe('60 s left');
    vi.advanceTimersByTime(1_000);
    expect(say.title).toBe('59 s left');
    say.dispatchEvent(new Event('mouseleave'));
    vi.advanceTimersByTime(5_000);
    expect(say.title).toBe('59 s left');
  });

  test('when the wait ends the line fades and keeps its height until the card changes', () => {
    herd.receive(page({ session: dialog() }));
    herd.receive(page({ session: withoutWait }));
    expect(line().hidden).toBe(false);
    expect(line().classList.contains('gone')).toBe(true);
    expect(byId('askAutoText').textContent).toBe(AUTO_WAIT_WORDS.line);
    expect(byId('ask').classList.contains('counting')).toBe(false);
    expect(css()).toMatch(/\.auto-wait \{ height: 24px;/);
    expect(css()).toMatch(/\.auto-wait\.gone \{ opacity: 0; visibility: hidden;/);
    herd.receive(page({ session: { ...withoutWait, question: 'Which size?' } }));
    expect(line().hidden).toBe(true);
  });

  test('a new question in the same message as the end of the wait has no line', () => {
    herd.receive(page({ session: dialog() }));
    herd.receive(page({ session: { ...withoutWait, question: 'Which size?' } }));
    expect(line().hidden).toBe(true);
  });

  test('a lost service answers nothing: the line goes', () => {
    herd.receive(page({ session: dialog() }));
    herd.offline();
    expect(isShown()).toBe(false);
  });

  test('the same wait back after a lost service goes on from its place, and is not read again', () => {
    const long = dialog({ autoWait: { ...autoWait, endsAt: NOW + 600_000 } });
    herd.receive(page({ session: dialog(), nowMs: NOW }));
    vi.advanceTimersByTime(45_000);
    herd.receive(page({ session: long, nowMs: NOW + 45_000 }));
    const was = arc();
    const seen: MutationRecord[] = [];
    const watch = new MutationObserver((records) => { seen.push(...records); });
    watch.observe(byId('askAutoText'), { subtree: true, childList: true, characterData: true });
    button().focus();
    button().click();
    herd.offline();
    expect(isShown()).toBe(false);
    vi.advanceTimersByTime(10_000);
    herd.receive(page({ session: long, nowMs: NOW + 55_000 }));
    seen.push(...watch.takeRecords());
    watch.disconnect();
    expect(isShown()).toBe(true);
    expect(byId('ask').classList.contains('counting')).toBe(true);
    expect(button().hasAttribute('aria-disabled')).toBe(false);
    expect(seen).toEqual([]);
    // The running animation is still right: half was left at 45 s, and it ends at the new end.
    expect(arc()).toBe(was);
    expect(left()).toBeCloseTo(0.5);
  });

  test("I'll answer sends the hold once, and works again when the message could not go out", async () => {
    herd.receive(page({ session: dialog() }));
    sendOk = false;
    button().click();
    await settle();
    expect(button().hasAttribute('aria-disabled')).toBe(false);
    sendOk = true;
    button().click();
    button().click();
    await settle();
    expect(sent).toEqual([{ type: 'auto-hold', waitId: 'w1' }]);
    expect(button().getAttribute('aria-disabled')).toBe('true');
    // The next question gets a fresh button.
    herd.receive(page({ session: dialog({ question: 'Which size?', autoWait: { ...autoWait, id: 'w2' } }) }));
    expect(button().hasAttribute('aria-disabled')).toBe(false);
  });

  test('a real button with a focus ring; the keyboard focus moves to the question when it goes', () => {
    herd.receive(page({ session: dialog() }));
    expect(button().type).toBe('button');
    expect(css()).toContain('.auto-hold:focus-visible');
    button().focus();
    herd.receive(page({ session: withoutWait }));
    expect(document.activeElement).toBe(byId('askQ'));
  });

  test('reduced motion: four still steps and no fade; the drawing is hidden from screen readers', () => {
    expect(css()).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.auto-ring \.arc \{ animation-timing-function: steps\(4, end\); \} \.auto-wait, \.auto-wait\.gone \{ transition: none; \} \}/);
    expect(line().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(byId('askAutoText').getAttribute('aria-live')).toBe('polite');
    // The card is a live region: only the words are read, not the button.
    expect(button().closest('[aria-live]')?.getAttribute('aria-live')).toBe('off');
  });

  test('a db without hold, as on claude.ai, shows no line', async () => {
    document.body.innerHTML = bodyMarkup();
    const { db } = herd;
    const bare = { ...db, doc: (path: string) => (path === 'auto/wait' ? { onSnapshot: (next: (s: object) => void) => { next({ exists: true, data: () => ({ ...autoWait, nowMs: NOW }) }); } } : db.doc(path)) };
    Object.assign(window, { claude: { use: () => Promise.resolve(bare) } });
    runScript();
    await settle();
    expect(line().hidden).toBe(true);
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

describe('answers that Herd gave', () => {
  const given = (id: string, over: Partial<AutoContinue> = {}): AutoContinue => ({ at: NOW, ruleId: 'take-recommended', scope: 'local', question: `Question ${id}?`, id, kind: 'dialog', answer: `Answer ${id}`, why: 'It is recommended.', ...over });
  const show = (autoContinues: readonly (AutoContinue | OldAutoContinue)[], over: Partial<Agent> = {}): void => {
    herd.receive(page({ session: agent({ autoContinues, autoSincePrompt: autoContinues.length, undoReady: true, ...over }) }));
  };
  const showWithoutMod = (answer = given('a')): void => { herd.receive(page({ session: agent({ autoContinues: [answer] }) })); };
  const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#answered > .ask')];
  const recent = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#answeredList > *')];
  const only = (list: readonly HTMLElement[]): HTMLElement => {
    const [first, ...more] = list;
    if (first === undefined || more.length > 0) throw new Error(`${String(list.length)} elements`);
    return first;
  };
  const isHidden = (e: Element): boolean => e.closest('[hidden]') !== null;
  const buttons = (box: Element): string[] => [...box.querySelectorAll('button')].filter((b) => !isHidden(b)).map((b) => b.getAttribute('aria-label') ?? b.textContent);
  const button = (box: Element, name: string): HTMLButtonElement => {
    const found = [...box.querySelectorAll('button')].find((b) => !isHidden(b) && (b.getAttribute('aria-label') ?? b.textContent) === name);
    if (found === undefined) throw new Error(`no ${name}`);
    return found;
  };
  const boxText = (box: Element): HTMLTextAreaElement => {
    const found = box.querySelector('textarea');
    if (found === null || isHidden(found)) throw new Error('no text box');
    return found;
  };
  const type = (box: Element, value: string): void => {
    boxText(box).value = value;
    boxText(box).dispatchEvent(new Event('input', { bubbles: true }));
  };
  const copies: string[] = [];
  const clipboard = (writeText: (text: string) => Promise<void>): void => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } }); };
  beforeEach(() => {
    copies.length = 0;
    clipboard((text) => { copies.push(text); return Promise.resolve(); });
  });

  test('a card says what was asked, the answer, why, and what Claude does, with Undo and a close button', () => {
    show([given('a', { question: '<b>Which</b> storage?', answer: '<i>JSON</i>' })]);
    const card = only(cards());
    for (const text of [ANSWER_WORDS.title, '<b>Which</b> storage?', '<i>JSON</i>', 'It is recommended. Your rule: take-recommended.', 'Claude goes on with it']) expect(card.textContent).toContain(text);
    expect(card.querySelector('b, i')).toBeNull();
    expect(buttons(card)).toEqual([ANSWER_WORDS.close, ANSWER_WORDS.undo]);
    expect(button(card, ANSWER_WORDS.close).title).toBe(ANSWER_WORDS.closeHint);
    expect(button(card, ANSWER_WORDS.close).textContent).toBe('✕');
    show([given('a')], { stoppedAt: NOW });
    expect(only(cards()).textContent).toContain('Claude finished the work');
  });

  test('it is gray and still, below the open question, which keeps its orange border', () => {
    show([given('a')], { question: 'Which size?', dialogQuestion: true, waitingSince: NOW });
    const card = only(cards());
    expect(byId('ask').hidden).toBe(false);
    expect(byId('ask').contains(card)).toBe(false);
    expect(byId('ask').compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(byId('summaryCard').compareDocumentPosition(card) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(card.classList.contains('soft')).toBe(true);
    expect(byId('ask').classList.contains('soft')).toBe(false);
    expect(template).toContain('.ask.soft { border: 1px solid var(--line); }');
    expect(template).toContain('.soft .pulse { background: var(--muted); animation: none; }');
  });

  test('newest first, at most 3 cards; the others are in the list, each with its own Undo', () => {
    show(['a', 'b', 'c', 'd', 'e'].map((id) => given(id)));
    expect(cards().map((c) => c.querySelector('.ask-q')?.textContent)).toEqual(['Question e?', 'Question d?', 'Question c?']);
    expect(byId('answeredLog').querySelector('h2')?.textContent).toBe(ANSWER_WORDS.recent);
    expect(recent().map((r) => r.querySelector('.recent-q')?.textContent)).toEqual(['Question b? → Answer b', 'Question a? → Answer a']);
    expect(recent().map(buttons)).toEqual([[ANSWER_WORDS.undo], [ANSWER_WORDS.undo]]);
  });

  test('with no answers there is no card and no list', () => {
    herd.receive(page());
    expect([byId('answered').hidden, byId('answeredLog').hidden]).toEqual([true, true]);
  });

  test('the close button sends auto-close; the closed answer is in the list with its Undo', async () => {
    show([given('a')]);
    button(only(cards()), ANSWER_WORDS.close).focus();
    button(only(cards()), ANSWER_WORDS.close).click();
    await settle();
    expect(sent).toEqual([{ type: 'auto-close', answerId: 'a' }]);
    show([given('a', { closed: true })]);
    expect(cards()).toEqual([]);
    expect(document.activeElement).toBe(button(only(recent()), ANSWER_WORDS.undo));
  });

  test('Undo opens the message, which can be changed and sent', async () => {
    show([given('a')]);
    const card = only(cards());
    button(card, ANSWER_WORDS.undo).click();
    const box = boxText(card);
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe(undoText('Question a?', 'Answer a'));
    expect(box.maxLength).toBe(UNDO_TEXT_MAX);
    expect(card.querySelector(`label[for="${box.id}"]`)?.textContent).toBe(ANSWER_WORDS.label);
    expect(buttons(card)).toEqual([ANSWER_WORDS.close, ANSWER_WORDS.send, ANSWER_WORDS.keep]);
    type(card, 'Stop. Use SQLite.');
    button(card, ANSWER_WORDS.send).click();
    button(card, ANSWER_WORDS.send).click();
    await settle();
    expect(sent).toEqual([{ type: 'auto-undo', answerId: 'a', text: 'Stop. Use SQLite.' }]);
  });

  test('an undo that did not arrive can be sent again also when the card went to the list in the meantime', async () => {
    show([given('a')]);
    vi.useFakeTimers();
    try {
      button(only(cards()), ANSWER_WORDS.undo).click();
      button(only(cards()), ANSWER_WORDS.send).click();
      await vi.advanceTimersByTimeAsync(1_000);
      show([given('a', { closed: true })]);
      const again = button(only(recent()), ANSWER_WORDS.send);
      expect(again.getAttribute('aria-disabled')).toBe('true');
      await vi.advanceTimersByTimeAsync(6_000);
      expect(again.hasAttribute('aria-disabled')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test('an empty message cannot be sent', () => {
    show([given('a')]);
    const card = only(cards());
    button(card, ANSWER_WORDS.undo).click();
    type(card, '  ');
    expect(button(card, ANSWER_WORDS.send).disabled).toBe(true);
    type(card, 'Stop.');
    expect(button(card, ANSWER_WORDS.send).disabled).toBe(false);
  });

  test('a new push keeps the open box, its text and the focus, also when the card moves to the list', () => {
    show([given('a')]);
    button(only(cards()), ANSWER_WORDS.undo).click();
    type(only(cards()), 'My words');
    const box = boxText(only(cards()));
    show([given('a'), given('b')], { toolCalls: 9, stoppedAt: NOW });
    expect(boxText(cards()[1] ?? document.body)).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe('My words');
    show([given('a', { closed: true }), given('b')]);
    expect(boxText(only(recent())).value).toBe('My words');
  });

  test('Keep the answer and Escape close the box and send nothing; the text is still there', () => {
    show([given('a')]);
    const card = only(cards());
    button(card, ANSWER_WORDS.undo).click();
    type(card, 'My words');
    button(card, ANSWER_WORDS.keep).click();
    expect(document.activeElement).toBe(button(card, ANSWER_WORDS.undo));
    button(card, ANSWER_WORDS.undo).click();
    expect(boxText(card).value).toBe('My words');
    boxText(card).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(buttons(card)).toEqual([ANSWER_WORDS.close, ANSWER_WORDS.undo]);
    expect(sent).toEqual([]);
  });

  test('after it is sent the card says Undoing, with no buttons, then the item says Undone', () => {
    show([given('a')]);
    button(only(cards()), ANSWER_WORDS.undo).click();
    show([given('a', { undoing: true })]);
    const card = only(cards());
    expect(card.querySelector('.ask-head span:not(.pulse)')?.textContent).toBe(ANSWER_WORDS.undoing);
    expect(card.textContent).toContain('Claude is undoing the work that used "Answer a"');
    expect(buttons(card)).toEqual([]);
    expect(card.contains(document.activeElement)).toBe(true);
    show([given('a', { undone: true })]);
    expect(cards()).toEqual([]);
    expect(only(recent()).textContent).toContain(ANSWER_WORDS.undone);
    expect(buttons(only(recent()))).toEqual([]);
  });

  test('a message that cannot be sent says so and can be sent again', async () => {
    show([given('a')]);
    const card = only(cards());
    button(card, ANSWER_WORDS.undo).click();
    sendOk = false;
    button(card, ANSWER_WORDS.send).click();
    await settle();
    expect(card.textContent).toContain('Could not send (herd-offline).');
    sendOk = true;
    button(card, ANSWER_WORDS.send).click();
    await settle();
    expect(sent).toHaveLength(1);
  });

  test('a command is not sent, and the box says why', async () => {
    show([given('a')]);
    const card = only(cards());
    button(card, ANSWER_WORDS.undo).click();
    type(card, '/clear');
    button(card, ANSWER_WORDS.send).click();
    await settle();
    expect(sent).toEqual([]);
    expect(card.textContent).toContain(ANSWER_WORDS.noCommand);
  });

  test('an undo that did not reach Claude is back with its text', () => {
    show([given('a')]);
    const card = only(cards());
    button(card, ANSWER_WORDS.undo).click();
    type(card, 'My words');
    show([given('a', { undoing: true })]);
    expect(buttons(card)).toEqual([]);
    show([given('a')]);
    expect(boxText(card).value).toBe('My words');
  });

  test('with no mod the message is copied, and Herd is told which text to expect', async () => {
    showWithoutMod();
    const card = only(cards());
    button(card, ANSWER_WORDS.undo).click();
    expect(card.querySelector('label')?.textContent).toBe(ANSWER_WORDS.copyLabel);
    expect(buttons(card)).toEqual([ANSWER_WORDS.close, ANSWER_WORDS.copy, ANSWER_WORDS.keep]);
    button(card, ANSWER_WORDS.copy).click();
    await settle();
    expect(copies).toEqual([undoText('Question a?', 'Answer a')]);
    expect(sent).toEqual([{ type: 'auto-undo', answerId: 'a', text: undoText('Question a?', 'Answer a') }]);
    expect(card.textContent).toContain(ANSWER_WORDS.copied);
  });

  test("the question's words name no file and hide nothing, in the box and in the copy", async () => {
    showWithoutMod(given('a', { question: 'Use @src/x.ts or "y"?\u001b[31m' }));
    const card = only(cards());
    button(card, ANSWER_WORDS.undo).click();
    const text = boxText(card).value;
    expect(text).toContain('"Use @ src/x.ts or \'y\'?\uFFFD[31m"');
    button(card, ANSWER_WORDS.copy).click();
    await settle();
    expect(copies).toEqual([text]);
  });

  test('a browser that refuses the clipboard gets the text selected', async () => {
    clipboard(() => Promise.reject(new Error('refused')));
    showWithoutMod();
    const card = only(cards());
    button(card, ANSWER_WORDS.undo).click();
    button(card, ANSWER_WORDS.copy).click();
    await settle();
    expect(card.textContent).toContain('Press Ctrl+C or ⌘C to copy it.');
    const box = boxText(card);
    expect(document.activeElement).toBe(box);
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, box.value.length]);
  });

  test('a new answer and an undo are read out once; the answers that were there at the start are not', () => {
    show([given('a')]);
    const said = (): string | null => byId('answeredSay').textContent;
    expect(byId('answeredSay').getAttribute('aria-live')).toBe('polite');
    expect(said()).toBe('');
    show([given('a'), given('b')]);
    expect(said()).toBe('Answered for you: Question b? Answer b');
    show([given('a', { undoing: true }), given('b')]);
    expect(said()).toBe('Claude is undoing the work that used "Answer a"');
  });

  test('a db without undo and close (claude.ai) shows nothing', async () => {
    const data = { cards: [{ id: 'a', at: new Date(NOW).toISOString(), question: 'Q', answer: 'A', reason: 'R', state: 'given', status: '' }], recent: [] };
    const fake = {
      doc: (path: string) => ({ onSnapshot: (next: (s: { exists: boolean; data: () => object }) => void) => { next({ exists: true, data: () => (path === 'auto/continues' ? data : {}) }); return () => undefined; }, update: () => Promise.resolve() }),
      collection: () => ({ orderBy: () => ({ onSnapshot: (next: (s: { docs: never[] }) => void) => { next({ docs: [] }); return () => undefined; } }) }),
    };
    Object.defineProperty(window, 'claude', { configurable: true, writable: true, value: { use: () => Promise.resolve(fake) } });
    document.body.innerHTML = bodyMarkup();
    runScript();
    await settle();
    expect([byId('answered').hidden, byId('answeredLog').hidden]).toEqual([true, true]);
  });

  describe('the decision behind an answer or a stop', () => {
    const WHY = 'It is recommended. Your rule: take-recommended.';
    const STOPPED = 'Stopped by the word "overwrite".';
    const levelled = (id: string, over: Partial<AutoContinue> = {}): AutoContinue => given(id, { sensitivity: 'strict', ...over });
    const stop = (id: string, over: Partial<AutoStop> = {}): AutoStop => ({ id, at: NOW, kind: 'dialog', question: `Question ${id}?`, stop: { by: 'word', word: 'overwrite', ruleId: 'next-stage' }, scope: 'user', sensitivity: 'strict', ...over });
    const byAgent = (id: string): AutoStop => ({ id, at: NOW, kind: 'chat', question: `Question ${id}?`, stop: { by: 'agent', why: 'It <b>deletes</b> a table.' } });
    const stops = (...autoStops: readonly AutoStop[]): void => { show([], { autoStops }); };
    const reason = (box: Element): HTMLButtonElement => {
      const found = box.querySelector('button[data-act=why]');
      if (!(found instanceof HTMLButtonElement)) throw new Error('the reason is no button');
      return found;
    };
    const picker = (box: Element): HTMLSelectElement => {
      const found = box.querySelector('select');
      if (found === null || isHidden(found)) throw new Error('no list');
      return found;
    };
    const pick = (box: Element, level: string): void => {
      picker(box).focus();
      picker(box).value = level;
      picker(box).dispatchEvent(new Event('change', { bubbles: true }));
    };
    const open = (box: Element): void => { reason(box).focus(); reason(box).click(); };
    const shown = (box: Element): string => [...box.querySelectorAll('*')].filter((e) => e.children.length === 0 && !isHidden(e)).map((e) => e.textContent).join('\n');
    const note = (box: Element): string | undefined => box.querySelector('.level-note')?.textContent;

    test('the reason is a button that opens the rule, the level and a native list', () => {
      show([levelled('a', { sensitivity: 'balanced' })]);
      const card = only(cards());
      expect(reason(card).textContent).toContain(WHY);
      expect(reason(card).getAttribute('aria-expanded')).toBe('false');
      expect(() => picker(card)).toThrow('no list');
      open(card);
      expect(reason(card).getAttribute('aria-expanded')).toBe('true');
      expect(shown(card)).toContain('Your rule: take-recommended');
      expect(picker(card).value).toBe('balanced');
      expect([...picker(card).options].map((o) => [o.value, o.textContent])).toEqual(AUTO_SENSITIVITIES.map((level) => [level, SENSITIVITY_WORDS[level].name]));
      expect(picker(card).labels[0]?.textContent).toContain('Sensitivity');
      open(card);
      expect(() => picker(card)).toThrow('no list');
    });

    test('a pick sends the item and the level; every pick goes out', async () => {
      show([levelled('a')]);
      const card = only(cards());
      open(card);
      pick(card, 'balanced');
      pick(card, 'relaxed');
      await settle();
      expect(sent).toEqual([{ type: 'auto-sensitivity', itemId: 'a', sensitivity: 'balanced' }, { type: 'auto-sensitivity', itemId: 'a', sensitivity: 'relaxed' }]);
    });

    test('the pick stays through a push while the service works; then the list shows what the file has', () => {
      show([levelled('a')]);
      const card = only(cards());
      open(card);
      pick(card, 'relaxed');
      show([levelled('a'), levelled('b')]);
      expect(picker(card).value).toBe('relaxed');
      expect(document.activeElement).toBe(picker(card));
      show([levelled('a', { sensitivity: 'relaxed' })]);
      show([levelled('a', { sensitivity: 'balanced' })]);
      expect(picker(card).value).toBe('balanced');
    });

    test('the picker says what its level gives up, also right after a pick', () => {
      const described = (box: Element): (string | null)[] => (picker(box).getAttribute('aria-describedby') ?? '').split(' ').map((id) => byId(id).textContent);
      show([levelled('a', { scope: 'project' }), levelled('b')]);
      const [own, shared] = cards();
      if (shared === undefined || own === undefined) throw new Error('two cards expected');
      open(shared);
      for (const level of AUTO_SENSITIVITIES) {
        pick(shared, level);
        expect(described(shared)).toEqual([SENSITIVITY_WORDS[level].hint, ANSWER_WORDS.shared]);
      }
      open(own);
      expect(described(own)).toEqual([SENSITIVITY_WORDS.strict.hint]);
    });

    test('a refused pick says why and goes back; the same refusal again, which makes no push, goes back too', async () => {
      const refused = 'The level did not change: the rule is gone or was changed.';
      show([levelled('a')]);
      const card = only(cards());
      open(card);
      expect(card.querySelector('.level-note')?.getAttribute('role')).toBe('status');
      pick(card, 'relaxed');
      show([levelled('a', { levelRefused: 'gone' })]);
      expect([picker(card).value, note(card)]).toEqual(['strict', refused]);
      vi.useFakeTimers();
      try {
        pick(card, 'relaxed');
        expect([picker(card).value, note(card)]).toEqual(['relaxed', '']);
        await vi.advanceTimersByTimeAsync(6_000);
        expect([picker(card).value, note(card)]).toEqual(['strict', refused]);
      } finally {
        vi.useRealTimers();
      }
      open(card);
      expect(shown(card)).toContain(refused);
    });

    test('a level that cannot be sent goes back and says so', async () => {
      show([levelled('a')]);
      const card = only(cards());
      open(card);
      sendOk = false;
      pick(card, 'relaxed');
      await settle();
      expect([picker(card).value, note(card)]).toEqual(['strict', 'Could not change the level (herd-offline).']);
    });

    test('a refused pick goes back also when the card went to the list in the meantime', async () => {
      const refused = levelled('a', { levelRefused: 'gone' });
      show([refused]);
      open(only(cards()));
      vi.useFakeTimers();
      try {
        pick(only(cards()), 'relaxed');
        await vi.advanceTimersByTimeAsync(1_000);
        show([levelled('a', { levelRefused: 'gone', closed: true })]);
        expect(picker(only(recent())).value).toBe('relaxed');
        await vi.advanceTimersByTimeAsync(6_000);
        const row = only(recent());
        expect([picker(row).value, note(row)]).toEqual(['strict', 'The level did not change: the rule is gone or was changed.']);
      } finally {
        vi.useRealTimers();
      }
    });

    test.each([
      ['a new level', { sensitivity: 'relaxed' }, ['relaxed', '']],
      ['a refusal', { levelRefused: 'gone' }, ['strict', 'The level did not change: the rule is gone or was changed.']],
      ['a rule that is not in use', { levelRefused: 'inactive' }, ['strict', 'The level did not change: this rule is off, or another rule with its id is in use.']],
    ] as const)('%s takes the place of the note that nothing was sent', async (_name, change, after) => {
      show([levelled('a')]);
      const card = only(cards());
      open(card);
      sendOk = false;
      pick(card, 'relaxed');
      await settle();
      sendOk = true;
      show([levelled('a'), levelled('b')]);
      expect(note(card)).toBe('Could not change the level (herd-offline).');
      show([levelled('a', change)]);
      expect([picker(card).value, note(card)]).toEqual(after);
      show([levelled('a')]);
      expect([picker(card).value, note(card)]).toEqual(['strict', '']);
    });

    test('the undo box and the decision stay open through a push', () => {
      show([levelled('a')]);
      const card = only(cards());
      open(card);
      button(card, ANSWER_WORDS.undo).click();
      const box = boxText(card);
      box.value = 'mine';
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.focus();
      show([levelled('a', { sensitivity: 'balanced' }), levelled('b')]);
      expect([box.value, isHidden(box), picker(card).value]).toEqual(['mine', false, 'balanced']);
      expect(document.activeElement).toBe(box);
    });

    test('a screen reader knows the places of the notes before a note comes', () => {
      show([levelled('a')]);
      const card = only(cards());
      const places = [...card.querySelectorAll('[role=status]')];
      expect(places.map((e) => [e.textContent, isHidden(e)])).toEqual([['', false], ['', false]]);
      // Only `display` takes a place out of the page. An empty one is out of the flow, so it leaves no gap.
      expect(places.map((e) => e.className)).toEqual(['level-note', 'ask-status undo-note']);
      expect(template.match(/^.*(?:level|undo)-note:empty.*$/gm)).toEqual(['.level-note:empty, .undo-note:empty { position: absolute; }']);
    });

    test('Escape closes the decision and gives the focus back to the reason', () => {
      show([levelled('a')]);
      const card = only(cards());
      for (const from of [picker, reason]) {
        open(card);
        picker(card).focus();
        from(card).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(() => picker(card)).toThrow('no list');
        expect(document.activeElement).toBe(reason(card));
      }
      expect(sent).toEqual([]);
    });

    test('only a project rule says that its file is shared', () => {
      show([levelled('a', { scope: 'project' }), levelled('b', { scope: 'local' })]);
      const [local, project] = cards();
      if (local === undefined || project === undefined) throw new Error('two cards');
      open(local);
      open(project);
      expect(shown(project)).toContain('This file is shared through git.');
      expect(shown(local)).not.toContain('git');
    });

    test('a stopped card: Left for you, the question, the word, the rule and its level, the list and a close button', async () => {
      stops(stop('x', { stop: { by: 'word', word: '<i>overwrite', ruleId: '<b>next' } }));
      const card = only(cards());
      expect(card.querySelector('.ask-head span:not(.pulse)')?.textContent).toBe('Left for you');
      expect(card.getAttribute('aria-label')).toBe('Left for you: Question x?');
      for (const text of ['Question x?', 'Stopped by the word "<i>overwrite".', 'Your rule: <b>next · Sensitivity: Strict']) expect(shown(card)).toContain(text);
      expect(card.querySelector('b, i')).toBeNull();
      expect(card.textContent).not.toContain(ANSWER_WORDS.title);
      expect(card.querySelector('.answer')).toBeNull();
      expect(buttons(card)).not.toContain(ANSWER_WORDS.undo);
      expect(button(card, ANSWER_WORDS.close).title).toBe('Close');
      open(card);
      pick(card, 'balanced');
      button(card, ANSWER_WORDS.close).click();
      await settle();
      expect(sent).toEqual([{ type: 'auto-sensitivity', itemId: 'x', sensitivity: 'balanced' }, { type: 'auto-close', answerId: 'x' }]);
      stops(stop('x', { sensitivity: 'balanced' }));
      open(card);
      expect(shown(card)).toContain('Sensitivity: Balanced');
    });

    test('a closed stop is in the list with its reason, and keeps the focus', () => {
      stops(stop('x'));
      button(only(cards()), ANSWER_WORDS.close).focus();
      stops(stop('x', { closed: true }));
      expect(cards()).toEqual([]);
      const row = only(recent());
      expect(row.querySelector('.recent-q')?.textContent).toBe('Left for you: Question x?');
      expect(reason(row).textContent).toContain(STOPPED);
      expect(reason(row).previousElementSibling?.textContent).toMatch(/^\S.* ·$/);
      expect(document.activeElement).toBe(reason(row));
    });

    test('an open decision goes with its item to the list, with the focus', () => {
      show([levelled('a')]);
      open(only(cards()));
      picker(only(cards())).focus();
      show([levelled('a', { closed: true })]);
      expect(document.activeElement).toBe(picker(only(recent())));
    });

    test('a stop by the agent is only in the list, with its reason as text and the fixed sentence', () => {
      stops(byAgent('g'));
      expect(cards()).toEqual([]);
      const row = only(recent());
      expect(row.getAttribute('aria-label')).toBe('Left for you: Question g?');
      for (const text of ['Left for you: Question g?', 'It <b>deletes</b> a table.', 'Sensitivity does not change this.']) expect(shown(row)).toContain(text);
      expect(row.querySelector('b')).toBeNull();
      expect(buttons(row)).toEqual([]);
    });

    test('an answer with no level is drawn as before: its reason is text', () => {
      show([given('a')]);
      const card = only(cards());
      expect(card.querySelector('.ask-d')?.textContent).toBe(WHY);
      expect(card.querySelector('[data-act=why], select, .level-note')).toBeNull();
    });

    test('a new stop is read out once with its reason; those of the start are not', () => {
      const said = (): string | null => byId('answeredSay').textContent;
      stops(stop('x'));
      expect(said()).toBe('');
      stops(stop('x'), stop('y'));
      expect(said()).toBe(`Left for you: Question y? ${STOPPED}`);
      stops(stop('x'), stop('y'), byAgent('g'));
      expect(said()).toBe('Left for you: Question g? It <b>deletes</b> a table.');
    });
  });
});
