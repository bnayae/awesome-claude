// @vitest-environment happy-dom
import { AGENT_STATE_TONE, INK, ON_TONE, PALETTE, TASK_STATE_ORDER, TASK_STATE_TONE, TONES, type Bar, type SessionSummary, type SessionTask, type TaskState } from '@herd/model';
import { render } from 'lit';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { activityChart, barTitle, CARD_STYLES, kpiGrid, stateBar, taskList, type TaskListUi } from './card.js';
import { STYLES } from './styles.js';

const MIN = 60_000;
const NOW = 1_000 * MIN;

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
const mkBar = (minute: number, working: number, waiting: number): Bar => ({ minute, working, waiting, kinds: {}, agents: 0, detail: false });
const idle: Bar = mkBar(0, 0, 0);
function summary(over: Partial<SessionSummary> = {}): SessionSummary {
  return { counts: counts({}), total: 0, done: 0, pct: 0, tasks: [], groups: [], bars: [idle], barMinutes: 1, endMinute: 0, durationMs: MIN, chartMs: MIN, kpis: { waitedMs: 0, subagents: 0 }, ...over };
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
  // 20 bars of 5 minutes: 17 fully working, 3 idle; 20 minutes waited over 3h 23m.
  const bars: Bar[] = Array.from({ length: 20 }, (_, i) => mkBar(i * 5, i < 17 ? 1 : 0, 0));
  const s = summary({ bars, barMinutes: 5, durationMs: (3 * 60 + 23) * MIN, chartMs: (3 * 60 + 23) * MIN, kpis: { waitedMs: 20 * MIN, subagents: 0 } });

  test('says what the chart shows', () => {
    render(activityChart(s, 'full'), host);
    const chart = el('.achart');
    expect(chart.getAttribute('role')).toBe('img');
    expect(chart.getAttribute('aria-label')).toBe('Activity over 3 hours 23 minutes: 85% working, 20 minutes waiting for you');
  });

  test('a session longer than the chart names the charted time, not the session', () => {
    const long = summary({ bars, barMinutes: 5, durationMs: 14 * 60 * MIN, chartMs: 4 * 60 * MIN, kpis: { waitedMs: 20 * MIN, subagents: 0 } });
    render(activityChart(long, 'full'), host);
    expect(el('.achart').getAttribute('aria-label')).toBe('Activity over 4 hours: 85% working, 20 minutes waiting for you (whole session)');
    expect(text('.achart .axis')).toBe('4h 00m ago · 1 bar = 5 min · now');
    render(activityChart(long, 'summary'), host);
    expect(el('.achart.summary').getAttribute('title')).toBe('4h 00m ago – now · 1 bar = 5 min');
  });

  test('full chart: every bar and the axis', () => {
    render(activityChart(s, 'full'), host);
    expect(qa('.achart.full .bars > .bs')).toHaveLength(20);
    expect(text('.achart .axis')).toBe('3h 23m ago · 1 bar = 5 min · now');
  });

  test('sidebar card keeps its chart and axis', () => {
    render(activityChart(s, 'full'), host);
    expect(q('.achart.full .axis')).not.toBeNull();
    expect(q('.achart.full')?.getAttribute('title')).toBeNull();
    expect(CARD_STYLES).toMatch(/\.achart \.bars\s*\{[^}]*gap:1px/);
    expect(CARD_STYLES).toMatch(/\.achart\.task \.bars\s*\{ width:48px; height:12px; gap:0/);
    expect(CARD_STYLES).toMatch(/\.achart \.bs > i\s*\{ display:block; border-radius:1px 1px 0 0/);
    expect(CARD_STYLES).not.toContain('color-mix(in srgb, var(--run) 55%');
  });

  test('summary chart: every bar, no axis, the range in its title', () => {
    render(activityChart(s, 'summary'), host);
    expect(qa('.achart.summary .bars > .bs')).toHaveLength(20);
    expect(q('.achart .axis')).toBeNull();
    expect(el('.achart.summary').getAttribute('title')).toBe('3h 23m ago – now · 1 bar = 5 min');
  });

  test('mini chart: the last 24 bars, no axis', () => {
    const many = Array.from({ length: 41 }, (_, i): Bar => mkBar(i * 5, 0.5, 0));
    render(activityChart(summary({ bars: many, barMinutes: 5 }), 'mini'), host);
    expect(qa('.achart.mini .bars > .bs')).toHaveLength(24);
    expect(q('.achart .axis')).toBeNull();
  });

  test('bar colour and height follow the tone; waiting adds a strip but no height', () => {
    const three: Bar[] = [mkBar(0, 0.8, 0), mkBar(5, 0, 0.6), mkBar(10, 0, 0)];
    render(activityChart(summary({ bars: three, barMinutes: 5 }), 'full'), host);
    const slots = qa('.achart .bars > .bs');
    const bar = (i: number): HTMLElement => {
      const found = slots[i]?.querySelector('i[class^="b-"]');
      if (!(found instanceof HTMLElement)) throw new Error('no bar');
      return found;
    };
    expect([bar(0).className, bar(1).className, bar(2).className]).toEqual(['b-working', 'b-idle', 'b-idle']);
    expect(bar(0).style.height).toBe('80%');
    expect(bar(1).style.height).toBe('12%');
    expect(slots.map((x) => x.querySelector('.ws') !== null)).toEqual([false, true, false]);
    expect(slots[0]?.getAttribute('title')).toMatch(/^\d\d:\d\d–\d\d:\d\d · busy$/);
    expect(slots[1]?.getAttribute('title')).toMatch(/^\d\d:\d\d–\d\d:\d\d · waiting on you$/);
  });

  test('dots cap at 3 with a plus', () => {
    const many: Bar = { ...mkBar(0, 1, 0), agents: 5, detail: true };
    const two: Bar = { ...mkBar(5, 1, 0), agents: 2, detail: true };
    render(activityChart(summary({ bars: [many, two], barMinutes: 5 }), 'full'), host);
    const [first, second] = qa('.achart .bars > .bs');
    expect(first?.querySelectorAll('.ad')).toHaveLength(3);
    expect(first?.querySelectorAll('.ad-more')).toHaveLength(1);
    expect(second?.querySelectorAll('.ad')).toHaveLength(2);
    expect(second?.querySelectorAll('.ad-more')).toHaveLength(0);
  });

  test('dots can be switched off, and the task variant never draws them', () => {
    const b: Bar = { ...mkBar(0, 1, 0), agents: 2, detail: true };
    render(activityChart(summary({ bars: [b] }), 'full', { dots: false }), host);
    expect(q('.ad')).toBeNull();
    render(activityChart(summary({ bars: [b] }), 'task'), host);
    expect(q('.ad')).toBeNull();
    expect(q('.achart.task .axis')).toBeNull();
  });

  test('a bar both working and waiting keeps its working height and also has the strip', () => {
    render(activityChart(summary({ bars: [mkBar(0, 0.8, 0.5)], barMinutes: 5 }), 'full'), host);
    expect(el('.achart .bs > i.b-working').style.height).toBe('80%');
    expect(q('.achart .bs > .ws')).not.toBeNull();
  });

  test('a busy bar with a state takes its status color class; idle stays grey; waiting strip stays', () => {
    const busy: Bar = { ...mkBar(0, 1, 0.5), state: 'review' };
    const quiet: Bar = { ...mkBar(1, 0, 0), state: 'review' };
    render(activityChart(summary(), 'task', { bars: [busy, quiet, mkBar(2, 1, 0)] }), host);
    const bars = qa('.achart .bs > i:not(.ws)');
    expect(bars.map((b) => b.className)).toEqual(['b-working b-st-review', 'b-idle', 'b-working']);
    expect(q('.achart .bs > .ws')).not.toBeNull();
  });

  test('every state has a bar color matching its pill color', () => {
    for (const state of ['running', 'review', 'fixing', 'blocked', 'failed', 'done', 'skipped'] as const) {
      const color = new RegExp(`\\.st-[a-z, .st-]*${state}[^{]*\\{ color:([^;]+);`).exec(CARD_STYLES)?.[1];
      expect(CARD_STYLES).toContain(`i.b-st-${state}`);
      expect(color).toBeDefined();
      expect(CARD_STYLES).toMatch(new RegExp(`i\\.b-st-${state}[^{]*\\{ background:${(color ?? '').replace(/[()]/g, '\\$&')};`));
    }
  });

  test('opts.label names the chart in its aria-label', () => {
    render(activityChart(summary({ bars: [idle] }), 'task', { bars: [mkBar(0, 1, 0), idle], label: 'Design' }), host);
    expect(el('.achart').getAttribute('aria-label')).toBe('Design activity: 50% working');
    render(activityChart(summary({ bars: [idle] }), 'task', { bars: [mkBar(0, 1, 0)] }), host);
    expect(el('.achart').getAttribute('aria-label')).toBe('Task activity: 100% working');
  });

  test('a chart that draws dots reserves a top band for them; task charts do not', () => {
    render(activityChart(summary({ bars: [idle] }), 'full'), host);
    expect(el('.achart').classList.contains('dots')).toBe(true);
    render(activityChart(summary({ bars: [idle] }), 'full', { dots: false }), host);
    expect(el('.achart').classList.contains('dots')).toBe(false);
    render(activityChart(summary({ bars: [idle] }), 'task'), host);
    expect(el('.achart').classList.contains('dots')).toBe(false);
    expect(CARD_STYLES).toMatch(/\.achart\.dots \.bars > \.bs\s*\{[^}]*padding-top:/);
    expect(CARD_STYLES).toMatch(/\.achart \.bars\s*\{[^}]*box-sizing:\s*border-box/);
  });

  test('opts.times adds a start and end line under the task chart; open work ends at now; no opts.times, no line', () => {
    const at = (h: number, m: number): number => new Date(2026, 0, 2, h, m).getTime();
    const nowMs = at(15, 0);
    render(activityChart(summary(), 'task', { bars: [mkBar(0, 1, 0)], times: { startedAt: at(9, 5), endedAt: at(14, 30) }, nowMs }), host);
    expect(qa('.achart.task .times span').map((e) => e.textContent)).toEqual(['09:05', '14:30']);
    render(activityChart(summary(), 'task', { bars: [mkBar(0, 1, 0)], times: { startedAt: at(9, 5) }, nowMs }), host);
    expect(qa('.achart.task .times span').map((e) => e.textContent)).toEqual(['09:05', 'now']);
    // A time from another day than now shows its date, as on the page.
    render(activityChart(summary(), 'task', { bars: [mkBar(0, 1, 0)], times: { startedAt: new Date(2026, 0, 1, 23, 10).getTime() }, nowMs }), host);
    expect(qa('.achart.task .times span').map((e) => e.textContent)).toEqual(['Jan 1, 23:10', 'now']);
    render(activityChart(summary(), 'task', { bars: [mkBar(0, 1, 0)] }), host);
    expect(host.querySelector('.times')).toBeNull();
    expect(CARD_STYLES).toMatch(/\.achart \.times\s*\{[^}]*font-size:9\.5px/);
  });

  test('opts.bars replaces the session bars', () => {
    render(activityChart(summary({ bars: [idle, idle, idle] }), 'task', { bars: [mkBar(0, 1, 0)] }), host);
    expect(qa('.achart.task .bars > .bs')).toHaveLength(1);
  });
});

describe('barTitle', () => {
  /** Bars of Jan 2 2026, 12:04 local time; `now` is the same day. */
  const M = new Date(2026, 0, 2, 12, 4).getTime() / MIN;
  const NOW_MS = (M + 60) * MIN;
  const range = '12:04–12:06';
  const bar = (over: Partial<Bar>): Bar => ({ minute: M, working: 0, waiting: 0, kinds: {}, agents: 0, detail: false, ...over });

  test('kinds in tool order, zero kinds left out, and subagents', () => {
    expect(barTitle(bar({ working: 1, kinds: { commands: 1, editing: 2, web: 0 }, agents: 3, detail: true }), 2, NOW_MS)).toBe(`${range} · busy · editing 2 · commands 1 · 3 subagents`);
    expect(barTitle(bar({ working: 1, kinds: { reading: 4 }, agents: 1, detail: true }), 2, NOW_MS)).toBe(`${range} · busy · reading 4 · 1 subagent`);
  });
  test('busy with detail but no tools', () => {
    expect(barTitle(bar({ working: 0.5, detail: true }), 2, NOW_MS)).toBe(`${range} · busy · thinking or writing`);
  });
  test('state label leads the activity, capitalised', () => {
    expect(barTitle(bar({ working: 1, kinds: { editing: 2 }, detail: true, state: 'review' }), 2, NOW_MS)).toBe(`${range} · In review · busy · editing 2`);
    expect(barTitle(bar({ state: 'done' }), 2, NOW_MS)).toBe(`${range} · Done · idle`);
  });
  test('busy without detail (old data)', () => {
    expect(barTitle(bar({ working: 0.5 }), 2, NOW_MS)).toBe(`${range} · busy`);
  });
  test('a bar from another day than now shows its date', () => {
    expect(barTitle(bar({}), 2, NOW_MS + 24 * 60 * MIN)).toBe('Jan 2, 12:04–Jan 2, 12:06 · idle');
  });
  test('waiting only, idle, and busy then waiting', () => {
    expect(barTitle(bar({ waiting: 1 }), 2, NOW_MS)).toBe(`${range} · waiting on you`);
    expect(barTitle(bar({}), 2, NOW_MS)).toBe(`${range} · idle`);
    expect(barTitle(bar({ working: 1, waiting: 0.5, kinds: { editing: 1 }, detail: true }), 2, NOW_MS)).toBe(`${range} · busy · editing 1 · waiting on you`);
  });
});

describe('kpiGrid', () => {
  test('labels in order, values formatted', () => {
    render(kpiGrid({ waitedMs: 20 * MIN, subagents: 1, tokens: 4_100_000, cost: 18.2, commits: 12, lastDoneAt: NOW - 26 * MIN }, NOW), host);
    expect(qa('.kpis .k').map((k) => k.textContent)).toEqual(['Waited on you', 'Subagents', 'Tokens · cost', 'Commits', 'Last done']);
    expect(qa('.kpis .v').map((v) => v.textContent)).toEqual(['20m', '1', '4.1 M · ≈ $18', '12', '26m ago']);
  });

  test('a missing value shows a dash; tokens without a price show tokens only', () => {
    render(kpiGrid({ waitedMs: 125 * MIN + 5_000, subagents: 0, lastDoneAt: NOW - 30_000 }, NOW), host);
    expect(qa('.kpis .v').map((v) => v.textContent)).toEqual(['2h 05m', '0', '—', '—', '0m ago']);
    render(kpiGrid({ waitedMs: 0, subagents: 0 }, NOW), host);
    expect(qa('.kpis .v').map((v) => v.textContent)).toEqual(['0m', '0', '—', '—', '—']);
    render(kpiGrid({ waitedMs: 0, subagents: 0, tokens: 1500 }, NOW), host);
    expect(qa('.kpis .v')[2]?.textContent).toBe('1.5 k');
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
  const draw = (): void => { render(taskList(summary({ tasks, bars: [mkBar(0, 1, 0), mkBar(1, 0, 0)], endMinute: 1 }), NOW, ui()), host); };
  beforeEach(() => {
    openId = undefined;
    doneOpen = false;
  });

  test('open rows first, then the done fold; the fold toggles', () => {
    tasks = [task('6', 'review'), task('7', 'running', { since: NOW - 4 * MIN }), task('9', 'pending'), task('1', 'done'), task('2', 'done'), task('3', 'done')];
    draw();
    expect(qa('.trow').map((r) => r.getAttribute('data-task'))).toEqual(['6', '7', '9']);
    expect(qa('.trow .tt').map((t) => t.textContent)).toEqual(['in review · 9m', 'running · 4m', 'pending']);
    expect(text('.fold')).toBe('✓ 3 done tasks');
    el('.fold').click();
    expect(qa('.trow').map((r) => r.getAttribute('data-task'))).toEqual(['6', '7', '9', '1', '2', '3']);
    expect(text('.fold')).toBe('Hide done tasks');
    el('.fold').click();
    expect(qa('.trow')).toHaveLength(3);
  });

  test('a started row has a chart right after the title; a pending row has none', () => {
    tasks = [task('1', 'running', { startedAt: 0, work: [[0, 0]] }), task('2', 'pending')];
    draw();
    expect(qa('.trow .achart.task')).toHaveLength(1);
    expect(qa('.trow[data-task="2"] .achart')).toHaveLength(0);
    expect(el('.trow .tn').nextElementSibling?.className).toBe('achart task');
    expect(qa('.trow[data-task="1"] .achart.task .bars > .bs i[class^="b-"]').map((x) => x.className)).toEqual(['b-working b-st-running', 'b-idle']);
  });

  test('a skipped task reads Skipped, with its own dot and bar segment', () => {
    tasks = [task('1', 'skipped', { startedAt: 0 }), task('2', 'running')];
    doneOpen = true;
    draw();
    expect(text('.trow[data-task="1"] .tt')).toMatch(/^skipped · /);
    expect(el('.trow[data-task="1"] .dot').classList.contains('st-skipped')).toBe(true);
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
      expect(CARD_STYLES).toMatch(new RegExp(`i\\.b-st-${state}\\s*\\{\\s*background:var\\(--${tone}\\)`));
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

  test('the agents badge: shipped and failed take their state tones; the greys and the now-step colour are tokens', () => {
    expect(STYLES).toMatch(/\.badge \.bs \{ background:var\(--ok\); color:var\(--on-tone\); \}/);
    expect(STYLES).toMatch(/\.badge \.bf \{ background:var\(--block\); color:var\(--on-tone\); \}/);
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
    for (const token of ['--act:var(--focus)', '--idle:var(--line)']) expect(CARD_STYLES.replace(/\s/g, '')).toContain(token);
    expect(CARD_STYLES).toMatch(/\.sbar\s*\{[^}]*flex:\s*1[^}]*min-width:\s*80px/);
    expect(CARD_STYLES).toMatch(/transition:\s*width\s*\.2s\s*ease-out/);
    expect(CARD_STYLES).toMatch(/prefers-reduced-motion[^{]*\{[^}]*\.sbar/);
    expect(CARD_STYLES).toMatch(/@container\s*\(max-width:\s*299px\)/);
  });
});
