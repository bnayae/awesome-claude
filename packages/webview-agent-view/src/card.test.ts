// @vitest-environment happy-dom
import { AGENT_KIND_BADGE, AGENT_STATE_TONE, CHART, CHART_TEXT, chartCssVars, chartLabel, GLYPH, GUESSED_WORD, INK, ON_TONE, PALETTE, STATE_ICON, TASK_STATE_GLYPH, TASK_STATE_LABEL, TASK_STATE_ORDER, TASK_STATE_TONE, TONES, taskPicture, type Agent, type ActivityLevels, type BarMarks, type SessionSummary, type SessionTask, type TaskState } from '@herd/model';
import { render } from 'lit';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { activityChart, barTitle, CARD_STYLES, kpiGrid, stateBar, stateIcon, taskList, type TaskListUi } from './card.js';
import { STYLES } from './styles.js';

const MIN = 60_000;
const NOW = 1_000 * MIN;

/**
 * The style rules of a stylesheet text, whatever its formatting: selector (whitespace collapsed) to its declarations
 * (property to value, whitespace collapsed). Rules inside an at-rule count by their own selector; rules that share a
 * selector merge. Comments are dropped.
 */
function cssRules(css: string): ReadonlyMap<string, ReadonlyMap<string, string>> {
  const squash = (t: string): string => t.replace(/\s+/g, ' ').trim();
  const rules = new Map<string, Map<string, string>>();
  for (const [, selector = '', body = ''] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const decls = rules.get(squash(selector)) ?? new Map<string, string>();
    for (const d of body.split(';')) {
      const at = d.indexOf(':');
      if (at > 0) decls.set(squash(d.slice(0, at)), squash(d.slice(at + 1)));
    }
    rules.set(squash(selector), decls);
  }
  return rules;
}
/** One declaration of one rule in `CARD_STYLES`, or undefined. */
const cardDecl = (selector: string, property: string): string | undefined => cssRules(CARD_STYLES).get(selector)?.get(property);

let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  host.remove();
});

const q = (sel: string): Element | null => host.querySelector(sel);
const qa = (sel: string): Element[] => [...host.querySelectorAll(sel)];
const text = (sel: string): string => (q(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
function el(sel: string): HTMLElement {
  const found = q(sel);
  if (!(found instanceof HTMLElement)) throw new Error(`no element ${sel}`);
  return found;
}

const counts = (over: Partial<Record<TaskState, number>>): Record<TaskState, number> => ({ done: 0, running: 0, review: 0, fixing: 0, blocked: 0, failed: 0, pending: 0, skipped: 0, ...over });
const session = (over: Partial<Agent> = {}): Agent => ({
  id: 's', kind: 'session', sessionId: 's', name: 'S', repo: { name: 'r', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
  startedAt: 0, lastStepAt: 0, toolCalls: 0, errors: 0, recentSteps: [], activity: [], ...over,
});
function summary(over: Partial<SessionSummary> = {}): SessionSummary {
  return { counts: counts({}), total: 0, done: 0, pct: 0, tasks: [], groups: [], durationMs: MIN, kpis: { waitedMs: 0, subagents: 0 }, picture: taskPicture(session(), []), ...over };
}
const task = (id: string, state: TaskState, over: Partial<SessionTask> = {}): SessionTask => ({ id, subject: `Task ${id}: work`, state, since: NOW - 9 * MIN, reviewRounds: 0, ...over });

describe('stateBar', () => {
  test('one segment per non-zero state, in order, with a label and tooltips', () => {
    render(stateBar(counts({ done: 5, running: 1, review: 1, blocked: 1, pending: 2 }), 10), host);
    const bar = el('.sbar');
    expect(bar.getAttribute('role')).toBe('img');
    expect(bar.getAttribute('aria-label')).toBe('5 done, 1 in review, 1 running, 1 blocked, 2 pending, of 10 tasks');
    expect(qa('.sbar > i').map((s) => s.getAttribute('title'))).toEqual(['5 done', '1 in review', '1 running', '1 blocked', '2 pending']);
    expect(qa('.sbar > i').map((s) => s.className)).toEqual(TASK_STATE_ORDER.filter((st) => ['done', 'running', 'review', 'blocked', 'pending'].includes(st)).map((st) => `st-${st}`));
    expect(qa('.sbar > i').map((s) => s.className)).toEqual(['st-done', 'st-review', 'st-running', 'st-blocked', 'st-pending']);
    expect(el('.sbar > i.st-done').style.width).toBe('50%');
  });

  test('a tiny state still shows: every segment is at least 1 px', () => {
    render(stateBar(counts({ done: 99, blocked: 1 }), 100), host);
    expect(el('.sbar > i.st-blocked').style.minWidth).toBe('1px');
    expect(el('.sbar > i.st-blocked').style.width).toBe('1%');
  });

  test('no tasks, no bar', () => {
    render(stateBar(counts({}), 0), host);
    expect(q('.sbar')).toBeNull();
  });
});

describe('activityChart', () => {
  /** Jan 2 2026, local time; `now` is the same day. */
  const day = (h: number, m: number): number => new Date(2026, 0, 2, h, m).getTime();
  const NOW_MS = day(15, 0);
  const levels = (bars: readonly number[], over: Partial<ActivityLevels> = {}): ActivityLevels => ({ bars, barMinutes: 1, fromMs: day(9, 0), ...over });
  const slots = (sel = '.achart'): Element[] => qa(`${sel} .bars > .bs`);
  const barsIn = (sel = '.achart'): HTMLElement[] => qa(`${sel} .bars > .bs > i.b`).filter((e): e is HTMLElement => e instanceof HTMLElement);

  test('the expanded chart draws every bar of the session, with start, bar size and now under it', () => {
    // A 14-hour session: 56 bars of 15 minutes.
    const bars = Array.from({ length: 56 }, (_, i) => (i === 3 ? 1 : i === 4 ? 0.17 : 0));
    render(activityChart(levels(bars, { barMinutes: 15, fromMs: day(1, 0) }), 'full', { nowMs: NOW_MS }), host);
    expect(slots('.achart.full')).toHaveLength(56);
    expect(qa('.achart.full .times span').map((e) => e.textContent)).toEqual(['01:00', '1 bar = 15 min', 'now']);
    const heights = barsIn('.achart.full').map((b) => b.style.height);
    // Heights follow the calls: the bar with 6 times the calls is taller.
    expect(heights[3]).toBe('100%');
    expect(heights[4]).toBe('17%');
    expect(el('.achart.full').getAttribute('aria-label')).toBe('01:00 – now · 1 bar = 15 min');
    expect(el('.achart.full').getAttribute('title')).toBe('01:00 – now · 1 bar = 15 min');
  });

  test('an ended session shows its end time; a time from another day shows its date', () => {
    render(activityChart(levels([1, 0.5], { fromMs: new Date(2026, 0, 1, 23, 10).getTime(), toMs: day(0, 40) }), 'full', { nowMs: NOW_MS }), host);
    expect(qa('.achart.full .times span').map((e) => e.textContent)).toEqual(['Jan 1, 23:10', '1 bar = 1 min', '00:40']);
  });

  test('a 3-minute session draws 3 bars, never one stretched bar', () => {
    render(activityChart(levels([0.5, 1, 0.25]), 'full', { nowMs: NOW_MS }), host);
    expect(slots()).toHaveLength(3);
    expect(barsIn().map((b) => b.style.height)).toEqual(['50%', '100%', '25%']);
  });

  test('a worked bar takes its level as height (the least height is in the CSS); an idle bar is a tick with no height of its own', () => {
    render(activityChart(levels([0.01, 0]), 'full', { nowMs: NOW_MS }), host);
    const [worked, idle] = barsIn();
    expect(worked?.className).toBe('b');
    expect(worked?.style.height).toBe('1%');
    expect(idle?.className).toBe('b idle');
    expect(idle?.style.height).toBe('');
  });

  test('the label is the shared chart label', () => {
    render(activityChart(levels([1], { barMinutes: 2 }), 'mini', { nowMs: NOW_MS }), host);
    expect(el('.achart').getAttribute('aria-label')).toBe(chartLabel('09:00', CHART_TEXT.open, 2));
  });

  test('a task chart draws no times: the row time tooltip holds them', () => {
    render(activityChart(levels([1, 0.5], { barMinutes: 2 }), 'task', { nowMs: NOW_MS }), host);
    expect(q('.achart.task .bars')).not.toBeNull();
    expect(q('.times')).toBeNull();
    render(activityChart(undefined, 'task', { nowMs: NOW_MS }), host);
    expect(q('.achart')).toBeNull();
  });

  test('the head-line chart draws the newest 24 bars, newest last', () => {
    const bars = Array.from({ length: 60 }, (_, i) => Math.round(((i + 1) / 60) * 100) / 100);
    const marks: BarMarks[] = bars.map((_, i) => ({ waiting: i === 59, agents: i === 36 ? 1 : 0 }));
    render(activityChart(levels(bars), 'mini', { nowMs: NOW_MS, marks }), host);
    expect(slots('.achart.mini')).toHaveLength(CHART.taskBars);
    expect(barsIn('.achart.mini').at(-1)?.style.height).toBe('100%');
    expect(barsIn('.achart.mini')[0]?.style.height).toBe('62%');
    expect(slots('.achart.mini').map((s) => s.querySelector('.ws') !== null)).toEqual(Array.from({ length: 24 }, (_, i) => i === 23));
    expect(slots('.achart.mini').map((s) => s.querySelectorAll('.ad').length)).toEqual(Array.from({ length: 24 }, (_, i) => (i === 0 ? 1 : 0)));
    expect(q('.achart.mini .times')).toBeNull();
  });

  test('the amber mark sits under a bar where the session waited; dots cap at 3 with a plus', () => {
    const marks: BarMarks[] = [{ waiting: false, agents: 5 }, { waiting: true, agents: 2 }, { waiting: false, agents: 0 }];
    render(activityChart(levels([1, 0, 0]), 'full', { nowMs: NOW_MS, marks }), host);
    const [first, second, third] = slots();
    expect(first?.querySelectorAll('.ad')).toHaveLength(3);
    expect(first?.querySelectorAll('.ad-more')).toHaveLength(1);
    expect(second?.querySelectorAll('.ad')).toHaveLength(2);
    expect(second?.querySelector('.ws')).not.toBeNull();
    expect(third?.querySelector('.ws')).toBeNull();
    expect(el('.achart').classList.contains('dots')).toBe(true);
    expect(first?.getAttribute('title')).toBe(`09:00${CHART_TEXT.range}09:01 · busy · 5 subagents`);
    expect(second?.getAttribute('title')).toBe(`09:01${CHART_TEXT.range}09:02 · waiting on you · 2 subagents`);
    expect(third?.getAttribute('title')).toBe(`09:02${CHART_TEXT.range}09:03 · idle`);
  });

  test('a session chart keeps its dot band even with no subagent, so its bar scale does not jump', () => {
    render(activityChart(levels([1, 0]), 'full', { nowMs: NOW_MS, marks: [{ waiting: false, agents: 0 }, { waiting: false, agents: 0 }] }), host);
    expect(el('.achart').classList.contains('dots')).toBe(true);
    expect(q('.ad')).toBeNull();
  });

  test('a chart without marks draws no dots and no amber mark', () => {
    render(activityChart(levels([1, 0]), 'full', { nowMs: NOW_MS }), host);
    expect(q('.ad')).toBeNull();
    expect(q('.ws')).toBeNull();
    expect(el('.achart').classList.contains('dots')).toBe(false);
  });

  test('no levels, no chart', () => {
    for (const variant of ['mini', 'full', 'task'] as const) {
      render(activityChart(undefined, variant, { nowMs: NOW_MS }), host);
      expect(q('.achart')).toBeNull();
    }
  });

});

describe('chart styles', () => {
  /** The body of the first rule whose selector is exactly `selector`. */
  const rule = (selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(CARD_STYLES)?.[1]?.trim() ?? '';
  };
  /** The chart rules: every rule whose selector names `.achart`. */
  const chartRules = (css: string): string[] => [...css.matchAll(/(^|\n)([^{}\n]*\.achart[^{}\n]*)\{([^}]*)\}/g)].map((m) => `${m[2] ?? ''}{${m[3] ?? ''}}`);
  const root = rule(':root');
  /** `var(--x)` replaced by the value `:root` gives `--x`. */
  const resolve = (body: string): string => body.replace(/var\(--([\w-]+)\)/g, (all, name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(root)?.[1]?.trim() ?? all);

  test('the bar width, gap, idle tick and least bar height come from the chart tokens', () => {
    expect(root).toContain(chartCssVars());
  });

  /** A px length, after `var()` is resolved; 0 for none. */
  const px = (body: string, prop: string): number => Number(new RegExp(`(?:^|[\\s;{])${prop}:\\s*([\\d.]+)px`).exec(resolve(body))?.[1] ?? 0);

  test.each(['mini', 'full', 'task'] as const)('on the %s chart a bar with any work is always taller than an idle bar', (variant) => {
    const worked = px(rule('.hcard .achart .bs > i.b'), 'min-height');
    const idle = px(rule('.hcard .achart .bs > i.b.idle'), 'height');
    expect(rule('.hcard .achart .bs > i.b.idle')).toMatch(/min-height:0;/);
    expect(worked).toBe(CHART.minBarPx);
    expect(idle).toBe(CHART.idlePx);
    expect(worked).toBeGreaterThan(idle);
    // The room a bar has: the chart height less the mark band under the bars and the dot band over them.
    const bars = rule(`.hcard .achart.${variant} .bars`);
    const padBottom = /padding-bottom:/.test(bars) ? px(bars, 'padding-bottom') : px(rule('.hcard .achart .bars'), 'padding-bottom');
    const padTop = variant === 'task' ? 0 : px(rule('.hcard .achart.dots .bars > .bs'), 'padding-top');
    expect(px(bars, 'height') - padBottom - padTop).toBeGreaterThanOrEqual(worked);
  });

  test('every bar is 3 px wide with a 1 px gap, and never stretches', () => {
    expect(resolve(rule('.hcard .achart .bars > .bs'))).toMatch(/^flex:0 0 3px; width:3px; min-width:3px; max-width:3px;/);
    expect(resolve(rule('.hcard .achart .bars'))).toMatch(/gap:1px;/);
    for (const r of chartRules(CARD_STYLES)) {
      expect(r).not.toMatch(/flex:\s*1\b/);
      expect(r).not.toMatch(/(^|[\s;{])width:\s*[\d.]+%/);
      expect(r).not.toMatch(/calc\(/);
    }
  });

  test('where space is short the oldest bars are cut: bars line up at the end and overflow is hidden', () => {
    const bars = rule('.hcard .achart .bars');
    expect(bars).toMatch(/justify-content:flex-end;/);
    expect(bars).toMatch(/overflow:hidden;/);
    expect(bars).toMatch(/max-width:100%;/);
  });

  test('chart CSS holds no literal colour and no literal bar size: both come from the tokens', () => {
    // The token block (`:root`) holds the only `3px`; a rule that wrote the size itself, even from `CHART.barPx`, would show it here.
    const rules = chartRules(CARD_STYLES);
    expect(rules.length).toBeGreaterThan(5);
    for (const r of rules) {
      expect(r).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(r).not.toMatch(/\b3px\b/);
    }
  });

  test('worked bars take the page accent (the run tone); idle bars are a low grey tick', () => {
    expect(rule('.hcard .achart .bs > i.b')).toMatch(/background:var\(--run\)/);
    expect(rule('.hcard .achart .bs > i.b.idle')).toMatch(/background:var\(--idle\)/);
  });
});

describe('barTitle', () => {
  /** A bar of Jan 2 2026, 12:04 local time; `now` is the same day. */
  const M = new Date(2026, 0, 2, 12, 4).getTime() / MIN;
  const NOW_MS = (M + 60) * MIN;
  // The range is written as on every chart label: `CHART_TEXT.range`.
  const range = `12:04${CHART_TEXT.range}12:06`;

  test('busy or idle, then waiting, then subagents', () => {
    expect(barTitle(M, 2, 0.5, undefined, NOW_MS)).toBe(`${range} · busy`);
    expect(barTitle(M, 2, 0, undefined, NOW_MS)).toBe(`${range} · idle`);
    expect(barTitle(M, 2, 0, { waiting: true, agents: 0 }, NOW_MS)).toBe(`${range} · waiting on you`);
    expect(barTitle(M, 2, 1, { waiting: true, agents: 1 }, NOW_MS)).toBe(`${range} · busy · waiting on you · 1 subagent`);
    expect(barTitle(M, 2, 1, { waiting: false, agents: 3 }, NOW_MS)).toBe(`${range} · busy · 3 subagents`);
  });

  test('a bar from another day than now shows its date', () => {
    expect(barTitle(M, 2, 0, undefined, NOW_MS + 24 * 60 * MIN)).toBe(`Jan 2, 12:04${CHART_TEXT.range}Jan 2, 12:06 · idle`);
  });
});

describe('kpiGrid', () => {
  test('labels in order, values formatted', () => {
    render(kpiGrid({ waitedMs: 20 * MIN, subagents: 1, tokens: 4_100_000, cost: 18.2, commits: 12, lastDoneAt: NOW - 26 * MIN }, NOW), host);
    expect(qa('.kpis .k').map((k) => k.textContent)).toEqual(['Waited on you', 'Tokens · cost', 'Commits', 'Last done']);
    expect(qa('.kpis .v').map((v) => v.textContent)).toEqual(['20m', '4.1 M · ≈ $18', '12', '26m ago']);
  });

  test('a missing value shows a dash; tokens without a price show tokens only', () => {
    render(kpiGrid({ waitedMs: 125 * MIN + 5_000, subagents: 0, lastDoneAt: NOW - 30_000 }, NOW), host);
    expect(qa('.kpis .v').map((v) => v.textContent)).toEqual(['2h 05m', '—', '—', '<1m ago']);
    render(kpiGrid({ waitedMs: 0, subagents: 0 }, NOW), host);
    expect(qa('.kpis .v').map((v) => v.textContent)).toEqual(['0m', '—', '—', '—']);
    render(kpiGrid({ waitedMs: 0, subagents: 0, tokens: 1500 }, NOW), host);
    expect(qa('.kpis .v')[1]?.textContent).toBe('1.5 k');
  });
});

describe('kpiGrid without subagents', () => {
  test('kpi grid has no Subagents cell', () => {
    render(kpiGrid({ waitedMs: 0, subagents: 3 }, NOW), host);
    expect(host.textContent).not.toContain('Subagents');
  });
});

describe('taskList picture', () => {
  const ui: TaskListUi = { openTaskId: undefined, doneOpen: false, onToggleTask: () => undefined, onToggleDone: () => undefined };
  const t = (id: string, subject: string, state: TaskState, over: Partial<SessionTask> = {}): SessionTask => ({ id, subject, state, since: NOW - MIN, startedAt: NOW - 9 * MIN, reviewRounds: 0, ...over });
  const sub = (id: string, over: Partial<Agent> = {}): Agent => session({ id: `s/${id}`, kind: 'subagent', name: 'Explore', description: `desc ${id}`, startedAt: NOW - 80_000, ...over });
  const list = [t('1', 'M5 · A', 'done'), t('2', 'M6 · B', 'done'), t('T6', 'M6 · Docs', 'running'), t('T7', 'M6 · Final review', 'pending')];
  const draw = (subs: readonly Agent[]): void => {
    const agent = session({ taskList: list });
    render(taskList(summary({ tasks: list.slice(2), groups: [{ name: 'M5', tasks: [], done: 1, total: 1 }, { name: 'M6', tasks: [], done: 1, total: 3 }], picture: taskPicture(agent, subs) }), NOW, ui, () => undefined, undefined, false), host);
  };

  test('the current milestone header shows its count', () => {
    draw([]);
    expect(text('.mhead')).toContain('M6');
    expect(text('.mhead')).toContain('1/3 done');
  });

  test('a working task lists its running agents; guessed ones carry the word and are dimmed', () => {
    draw([sub('a', { link: { taskId: 'T6', by: 'tag' } }), sub('b', { link: { taskId: 'T6', by: 'guess' } }), sub('c', { link: { taskId: 'T6', by: 'tag' }, endedAt: NOW })]);
    const rows = qa('.agent');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain(AGENT_KIND_BADGE.agent);
    expect(rows[0]?.textContent).toContain('desc a');
    expect(rows[0]?.textContent).not.toContain(GUESSED_WORD);
    expect(rows[1]?.textContent).toContain(GUESSED_WORD);
    expect(rows[1]?.classList.contains('guessed')).toBe(true);
    expect(rows[0]?.previousElementSibling?.getAttribute('data-task')).toBe('T6');
  });

  test('a done task with a running agent keeps its row and shows the agent; a done task with none stays folded', () => {
    const tasks = [t('1', 'M6 · A', 'done'), t('2', 'M6 · B', 'done'), t('T6', 'M6 · Docs', 'running')];
    const agent = session({ taskList: tasks });
    render(taskList(summary({ tasks, groups: [{ name: 'M6', tasks: [], done: 2, total: 3 }], picture: taskPicture(agent, [sub('a', { link: { taskId: '1', by: 'tag' } })]) }), NOW, ui, () => undefined, undefined, false), host);
    expect(qa('.trow').map((r) => r.getAttribute('data-task'))).toEqual(['T6', '1']);
    expect(q('.trow[data-task="1"]')?.nextElementSibling?.classList.contains('agent')).toBe(true);
    expect(text('.fold')).toBe(`${TASK_STATE_GLYPH.done} 1 done task`);
  });

  test('agents with no task show one line', () => {
    draw([sub('a')]);
    expect(text('.notask')).toBe('1 working with no task');
    expect(qa('.agent')).toHaveLength(0);
  });

  test('no line without unlinked running agents', () => {
    draw([]);
    expect(q('.notask')).toBeNull();
  });
});

describe('taskList', () => {
  let openId: string | undefined;
  let doneOpen: boolean;
  const ui = (): TaskListUi => ({
    openTaskId: openId,
    doneOpen,
    onToggleTask: (id) => { openId = openId === id ? undefined : id; draw(); },
    onToggleDone: () => { doneOpen = !doneOpen; draw(); },
  });
  let tasks: SessionTask[] = [];
  let sessionWaiting = false;
  /** A started task has a 2-bar chart (a worked bar, then an idle one); a task that never started has none. */
  const chartOf = (t: SessionTask): ActivityLevels | undefined => (t.startedAt === undefined ? undefined : { bars: [1, 0], barMinutes: 1, fromMs: t.startedAt, ...(t.endedAt === undefined ? {} : { toMs: t.endedAt }) });
  const draw = (): void => { render(taskList(summary({ tasks }), NOW, ui(), chartOf, undefined, sessionWaiting), host); };
  beforeEach(() => {
    openId = undefined;
    doneOpen = false;
    sessionWaiting = false;
  });

  test('open rows first, then the done fold; the fold toggles', () => {
    tasks = [task('6', 'review'), task('7', 'running', { since: NOW - 4 * MIN }), task('9', 'pending'), task('1', 'done'), task('2', 'done'), task('3', 'done')];
    draw();
    expect(qa('.trow').map((r) => r.getAttribute('data-task'))).toEqual(['6', '7', '9']);
    expect(qa('.trow .tt').map((t) => t.textContent)).toEqual(['in review · 9m', 'running · 4m', 'pending']);
    expect(text('.fold')).toBe(`${TASK_STATE_GLYPH.done} 3 done tasks`);
    el('.fold').click();
    expect(qa('.trow').map((r) => r.getAttribute('data-task'))).toEqual(['6', '7', '9', '1', '2', '3']);
    expect(text('.fold')).toBe('Hide done tasks');
    el('.fold').click();
    expect(qa('.trow')).toHaveLength(3);
  });

  test('a started row has its task chart right after the title; its start, end and duration are only in the time tooltip; a pending row has none', () => {
    tasks = [task('1', 'running', { startedAt: NOW - 30 * MIN }), task('2', 'pending'), task('3', 'review', { startedAt: NOW - 30 * MIN, endedAt: NOW - 10 * MIN })];
    draw();
    expect(qa('.trow .achart.task .bars')).toHaveLength(2);
    expect(qa('.trow[data-task="2"] .achart')).toHaveLength(0);
    expect(el('.trow .tn').nextElementSibling?.className).toBe('achart task');
    expect(qa('.trow[data-task="1"] .achart.task .bars > .bs > i.b').map((x) => x.className)).toEqual(['b', 'b idle']);
    // One accent colour, as on the page: a task bar takes no state colour.
    expect(q('.trow .achart [class*="b-st-"]')).toBeNull();
    expect(q('.trow .times')).toBeNull();
    const clock = (ms: number): string => `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`;
    expect(el('.trow[data-task="1"] .tt').getAttribute('title')).toBe(`${clock(NOW - 30 * MIN)} – now · 30m`);
    expect(el('.trow[data-task="3"] .tt').getAttribute('title')).toBe(`${clock(NOW - 30 * MIN)} – ${clock(NOW - 10 * MIN)} · 20m`);
    expect(el('.trow[data-task="2"] .tt').hasAttribute('title')).toBe(false);
  });

  test('a started task with no work yet has no chart and keeps its times in the time tooltip', () => {
    tasks = [task('1', 'running', { startedAt: NOW - 30 * MIN })];
    render(taskList(summary({ tasks }), NOW, ui(), () => undefined, undefined, false), host);
    expect(q('.trow .achart')).toBeNull();
    expect(el('.trow .tt').getAttribute('title')).toMatch(/ – now · 30m$/);
  });

  test('an open task in an ended session ends at the session end, not now', () => {
    tasks = [task('1', 'running', { startedAt: NOW - 30 * MIN })];
    render(taskList(summary({ tasks }), NOW, ui(), () => undefined, NOW - 5 * MIN, false), host);
    const clock = (ms: number): string => `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`;
    expect(el('.trow .tt').getAttribute('title')).toBe(`${clock(NOW - 30 * MIN)} – ${clock(NOW - 5 * MIN)} · 25m`);
  });

  test('a skipped task reads Skipped, with its own icon and bar segment', () => {
    tasks = [task('1', 'skipped', { startedAt: 0 }), task('2', 'running')];
    doneOpen = true;
    draw();
    expect(text('.trow[data-task="1"] .tt')).toMatch(/^skipped · /);
    expect(el('.trow[data-task="1"] .ic').classList.contains('s-skipped')).toBe(true);
    render(stateBar(counts({ skipped: 1, done: 1 }), 2), host);
    expect(qa('.sbar > i').map((i) => i.className)).toEqual(['st-done', 'st-skipped']);
    expect(el('.sbar').getAttribute('aria-label')).toBe('1 done, 1 skipped, of 2 tasks');
    expect(CARD_STYLES).toMatch(/\.st-skipped\s*\{\s*color:var\(--wait\)/);
  });

  test('a long title keeps its full text in the tooltip', () => {
    tasks = [task('1', 'running', { subject: 'A very long task title '.repeat(10) })];
    draw();
    expect(el('.trow .tn').getAttribute('title')).toBe('A very long task title '.repeat(10));
    expect(el('.trow').getAttribute('title')).toBe('A very long task title '.repeat(10));
  });

  test('at most 20 open rows, then + N more', () => {
    tasks = Array.from({ length: 25 }, (_, i) => task(String(i), 'pending'));
    draw();
    expect(qa('.trow')).toHaveLength(20);
    expect(text('.more')).toBe('+ 5 more');
  });

  test('a click opens one drill-down; a second click closes it', () => {
    tasks = [task('6', 'review', { reviewRounds: 1 }), task('7', 'running')];
    draw();
    el('.trow[data-task="6"]').click();
    expect(qa('.drill')).toHaveLength(1);
    expect(qa('.drill .flow > span')).toHaveLength(4);
    expect(text('.drill')).toContain('in review for 9m');
    expect(text('.drill')).toContain('Review rounds: 1');
    expect(text('.drill')).toContain('Commits: —');
    expect(text('.drill')).not.toContain('Blocked:');
    expect(el('.trow[data-task="6"]').getAttribute('aria-expanded')).toBe('true');
    el('.trow[data-task="7"]').click();
    expect(qa('.drill')).toHaveLength(1);
    expect(text('.drill')).toContain('running for 9m');
    el('.trow[data-task="7"]').click();
    expect(qa('.drill')).toHaveLength(0);
  });

  test('each task row shows its state icon from the tokens: glyph in the tone class, label as tooltip; screen readers hear the state once, from the row text', () => {
    tasks = TASK_STATE_ORDER.map((s, i) => task(String(i + 1), s));
    doneOpen = true;
    draw();
    for (const [i, s] of TASK_STATE_ORDER.entries()) {
      const row = el(`.trow[data-task="${String(i + 1)}"]`);
      const icon = el(`.trow[data-task="${String(i + 1)}"] .ic`);
      expect(icon.classList.contains(`s-${s}`)).toBe(true);
      expect(icon.getAttribute('title')).toBe(TASK_STATE_LABEL[s]);
      expect(icon.querySelector('.g')?.textContent).toBe(TASK_STATE_GLYPH[s]);
      // The whole icon is hidden from screen readers (its title too); the row's own text says the state.
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(row.querySelector('.ic-label, .ic-sr')).toBeNull();
      expect(row.querySelector('.tt')?.textContent).toMatch(new RegExp(`^${TASK_STATE_LABEL[s].toLowerCase()}`));
    }
    expect(q('.trow .dot')).toBeNull();
    // Each state's icon rule, read from the parsed stylesheet: the generator's formatting does not matter.
    for (const s of TASK_STATE_ORDER) expect(cardDecl(`.hcard .ic.s-${s}`, 'color'), s).toBe(`var(--${TASK_STATE_TONE[s]})`);
  });

  test('the drill shows the same state icon before its time in state', () => {
    tasks = [task('6', 'fixing')];
    draw();
    el('.trow').click();
    const icon = el('.drill .ic');
    expect(icon.classList.contains('s-fixing')).toBe(true);
    expect(icon.querySelector('.g')?.textContent).toBe(TASK_STATE_GLYPH.fixing);
    expect(icon.getAttribute('title')).toBe(TASK_STATE_LABEL.fixing);
    // The drill says the state in text: the icon adds nothing for screen readers.
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(text('.drill')).toContain('fixing for');
  });

  test('the icon is the bare glyph with the state-colour halo from the tokens: no ring, disc or tile', () => {
    expect(cardDecl('.hcard .ic > .g', 'filter')).toBe(STATE_ICON.glow);
    const icon = cssRules(CARD_STYLES).get('.hcard .ic');
    expect(icon).toBeDefined();
    for (const property of icon?.keys() ?? []) expect(property).not.toMatch(/border|background|box-shadow/);
  });

  test('while the session waits, only a blocked task wears the hand on its icon corner and says "waiting for you"', () => {
    tasks = [task('1', 'blocked'), task('2', 'running'), task('3', 'pending'), task('4', 'review'), task('5', 'fixing')];
    sessionWaiting = true;
    draw();
    const hand = (id: string): string | null => q(`.trow[data-task="${id}"] .ic .wm`)?.textContent ?? null;
    expect(['1', '2', '3', '4', '5'].map(hand)).toEqual([GLYPH.waitMark, null, null, null, null]);
    expect(q('.trow[data-task="2"] .ic-sr')).toBeNull();
    expect(text('.trow[data-task="1"] .ic-sr')).toBe('waiting for you');
    expect(q('.trow[data-task="3"] .ic-sr')).toBeNull();
    expect(el('.trow[data-task="1"] .ic').getAttribute('title')).toBe(`${TASK_STATE_LABEL.blocked} · waiting for you`);
    // The hand is inside the hidden icon and outside the glowing glyph; the screen-reader text is outside the icon.
    expect(q('.trow[data-task="1"] .ic .g .wm')).toBeNull();
    expect(q('.trow[data-task="1"] .ic .ic-sr')).toBeNull();
    expect(cardDecl('.hcard .ic > .wm', 'position')).toBe('absolute');
    expect(cardDecl('.hcard .ic > .wm', 'right')).toMatch(/^-\d+px$/);
    expect(cardDecl('.hcard .ic > .wm', 'top')).toMatch(/^-\d+px$/);
    el('.trow[data-task="1"]').click();
    expect(q('.drill .ic .wm')?.textContent).toBe(GLYPH.waitMark);
  });

  test('a session with nothing open marks no task: a blocked task waits for no one (Ruling 27)', () => {
    tasks = [task('1', 'blocked'), task('2', 'running'), task('3', 'review'), task('4', 'fixing')];
    draw();
    expect(qa('.wm, .ic-sr')).toHaveLength(0);
  });

  test('stateIcon draws a glyph of any length whole: the icon has no fixed width and does not clip', () => {
    render(stateIcon('review'), host);
    expect(el('.ic > .g').textContent).toBe(TASK_STATE_GLYPH.review);
    const icon = cssRules(CARD_STYLES).get('.hcard .ic');
    expect(icon?.has('min-width')).toBe(true);
    expect(icon?.has('width')).toBe(false);
    expect(icon?.get('overflow')).toBeUndefined();
  });

  test('blocked shows its reason', () => {
    tasks = [task('8', 'blocked', { blockedReason: 'lint gate red' })];
    draw();
    el('.trow').click();
    expect(text('.drill')).toContain('Blocked: lint gate red');
  });

  test('the flow strip fills up to the current step; fixing fills review in its own colour', () => {
    tasks = [task('6', 'fixing')];
    draw();
    el('.trow').click();
    expect(qa('.drill .flow > span').map((s) => s.className)).toEqual(['on st-pending', 'on st-running', 'on st-fixing', '']);
  });

  test('Enter and Space toggle; Escape closes and keeps focus on the row', () => {
    tasks = [task('6', 'review')];
    draw();
    const row = el('.trow');
    row.focus();
    const key = (k: string): KeyboardEvent => {
      const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      row.dispatchEvent(e);
      return e;
    };
    let reachedHost = 0;
    host.addEventListener('keydown', () => { reachedHost += 1; });
    key('Enter');
    expect(qa('.drill')).toHaveLength(1);
    expect(key(' ').defaultPrevented).toBe(true);
    expect(qa('.drill')).toHaveLength(0);
    key(' ');
    key('Escape');
    expect(qa('.drill')).toHaveLength(0);
    expect(document.activeElement).toBe(row);
    expect(reachedHost).toBe(0);
  });
});

describe('cssRules (test helper)', () => {
  test('reads a rule whatever its whitespace, inside an at-rule too, and drops comments', () => {
    const css = '/* x { color:red } */\n.a  .b{color:var(--ok);font-size : 10px}\n@container (max-width: 9px) {\n  .a .b { color: var(--run) }\n}';
    expect(cssRules(css).get('.a .b')).toEqual(new Map([['color', 'var(--run)'], ['font-size', '10px']]));
    expect(cssRules(css).has('x')).toBe(false);
  });
});

describe('CARD_STYLES', () => {
  /** The tone variables a rule's body declares, in token order. */
  const varsIn = (selector: string): Readonly<Record<string, string>> => {
    const body = new RegExp(`(?:^|\\n)${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(CARD_STYLES)?.[1] ?? '';
    return Object.fromEntries(TONES.flatMap((t) => {
      const v = new RegExp(`--${t}:\\s*(#[0-9a-f]{6})`).exec(body)?.[1];
      return v === undefined ? [] : [[t, v] as const];
    }));
  };

  test('the state colour variables are the dark palette, and the light one under body.vscode-light', () => {
    expect(varsIn(':root')).toEqual(PALETTE.dark);
    expect(varsIn('body.vscode-light')).toEqual(PALETTE.light);
  });

  test('no literal hex colour outside the palette variables; each state takes its tone', () => {
    const outside = CARD_STYLES.replace(/(^|\n)(:root|body\.vscode-light)\s*\{[^}]*\}/g, '');
    expect(outside).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    for (const [state, tone] of Object.entries(TASK_STATE_TONE)) {
      expect(CARD_STYLES).toMatch(new RegExp(`\\.hcard \\.st-${state}\\s*\\{\\s*color:var\\(--${tone}\\)`));
    }
  });

  /** WCAG relative luminance of `#rrggbb`. */
  const luminance = (hex: string): number => {
    const lin = (i: number): number => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
  };
  const contrast = (a: string, b: string): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
  };
  /** `pct`% of `top` over `bottom`, as `color-mix(in srgb, top pct%, transparent)` drawn on `bottom`. */
  const over = (top: string, pct: number, bottom: string): string => `#${[1, 3, 5].map((i) => {
    const v = Math.round((parseInt(top.slice(i, i + 2), 16) * pct + parseInt(bottom.slice(i, i + 2), 16) * (100 - pct)) / 100);
    return v.toString(16).padStart(2, '0');
  }).join('')}`;
  /** The VS Code default editor backgrounds, dark and light. */
  const EDITOR = { dark: '#1e1e1e', light: '#ffffff' } as const;

  test('the needs-you pill and badge read at 4.5:1 or more in dark and light themes', () => {
    const pill = /\.pill \{[^}]*color:var\(--review\); background:color-mix\(in srgb, var\(--review\) (\d+)%, transparent\)/.exec(STYLES);
    expect(pill).not.toBeNull();
    const pct = Number(pill?.[1]);
    expect(STYLES).toMatch(/\.st-needs-you \.g \{ background:var\(--review\); color:var\(--on-tone\);/);
    expect(CARD_STYLES).toContain(`--on-tone:${ON_TONE.dark};`);
    expect(CARD_STYLES).toContain(`--on-tone:${ON_TONE.light};`);
    for (const theme of ['dark', 'light'] as const) {
      const review = PALETTE[theme].review;
      expect(contrast(review, over(review, pct, EDITOR[theme])), `${theme} pill`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ON_TONE[theme], review), `${theme} badge`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('every badge tone reads at 4.5:1 or more in dark and light themes', () => {
    // A badge fill: its tone, darkened by `pct`% black where a theme needs it for contrast (`--bs-dark`, `--bf-dark`).
    const fill = (name: 'bs' | 'bf', theme: 'dark' | 'light', tone: string): string => {
      const scope = theme === 'light' ? /body\.vscode-light \{([^}]*)\}/.exec(CARD_STYLES)?.[1] ?? '' : /:root \{([^}]*)\}/.exec(CARD_STYLES)?.[1] ?? '';
      const pct = Number(new RegExp(`--${name}-dark:(\\d+)%`).exec(scope)?.[1] ?? '0');
      return over('#000000', pct, tone);
    };
    expect(STYLES).toMatch(/\.badge \.bs \{ background:color-mix\(in srgb, black var\(--bs-dark\), var\(--ok\)\); color:var\(--on-tone\); \}/);
    expect(STYLES).toMatch(/\.badge \.bf \{ background:color-mix\(in srgb, black var\(--bf-dark\), var\(--block\)\); color:var\(--on-tone\); \}/);
    for (const theme of ['dark', 'light'] as const) {
      expect(contrast(ON_TONE[theme], fill('bs', theme, PALETTE[theme].ok)), `${theme} shipped`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ON_TONE[theme], fill('bf', theme, PALETTE[theme].block)), `${theme} failed`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('the agents badge: shipped and failed take their state tones; the greys and the now-step colour are tokens', () => {
    expect(STYLES).toMatch(/\.badge \.bl \{ background:var\(--badge-label\); color:var\(--on-badge\); \}/);
    expect(CARD_STYLES).toContain(`--badge-label:${INK.badgeLabel};`);
    expect(CARD_STYLES).toContain(`--now-step:${INK.nowStep};`);
    for (const [state, tone] of [['needs-you', 'review'], ['failed', 'block'], ['shipped', 'ok']] as const) {
      expect(STYLES).toContain(`.s-${state} .inl { color:var(--${tone}); }`);
    }
  });

  test('each session state takes its tone on the ribbon edge and the state glyph', () => {
    for (const [state, tone] of Object.entries(AGENT_STATE_TONE)) {
      expect(STYLES).toMatch(new RegExp(`\\.rib\\.s-${state} \\{ border-left-color:var\\(--${tone}\\)`));
      expect(STYLES).toMatch(new RegExp(`\\.st-${state} \\{ color:var\\(--${tone}\\)`));
    }
  });

  test('state and activity tokens, segment motion off under reduced motion, narrow layout', () => {
    for (const token of ['--idle:var(--line)']) expect(CARD_STYLES.replace(/\s/g, '')).toContain(token);
    expect(CARD_STYLES).toMatch(/\.sbar\s*\{[^}]*flex:\s*1[^}]*min-width:\s*80px/);
    expect(CARD_STYLES).toMatch(/transition:\s*width\s*\.2s\s*ease-out/);
    expect(CARD_STYLES).toMatch(/prefers-reduced-motion[^{]*\{[^}]*\.sbar/);
    expect(CARD_STYLES).toMatch(/@container\s*\(max-width:\s*299px\)/);
  });
});
