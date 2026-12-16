/**
 * Parts of the big-picture session card: state bar, activity chart, KPI grid and task list.
 * Plain data and callbacks in, Lit templates out, so the Herd page can use them too.
 * Widths and heights go through CSSOM, never a `style` attribute (the CSP forbids inline styles).
 */
import { barHeight, barTone, formatAge, formatElapsed, formatTokens, isFinished, isWaiting, taskBars, TASK_STATES, TOOL_KINDS, type Bar, type SessionSummary, type SessionTask, type TaskState } from '@herd/model';
import { html, nothing, type TemplateResult } from 'lit';
import type { DirectiveResult } from 'lit/directive.js';
import { ref, type RefOrCallback } from 'lit/directives/ref.js';

/**
 * Sets inline styles through CSSOM (`style.setProperty`). Lit's style-map directive writes a `style`
 * attribute on first render, which the webview CSP (no 'unsafe-inline') blocks. Keys are CSS names.
 */
export function cssom(styles: Readonly<Record<string, string>>): DirectiveResult {
  const apply: RefOrCallback = (el) => {
    if (!(el instanceof HTMLElement)) return;
    for (const [name, value] of Object.entries(styles)) el.style.setProperty(name, value);
  };
  return ref(apply);
}

const MIN = 60_000;
const MINI_BARS = 24;
const OPEN_ROWS = 20;
const DASH = '—';

/** How a state reads in counts and task rows. */
const STATE_LABEL: Readonly<Record<TaskState, string>> = {
  done: 'done',
  skipped: 'skipped',
  running: 'running',
  review: 'in review',
  fixing: 'fixing',
  blocked: 'blocked',
  failed: 'failed',
  pending: 'pending',
};
const DOT: Readonly<Record<TaskState, string>> = { done: '✓', skipped: '–', running: '●', review: '●', fixing: '●', blocked: '●', failed: '●', pending: '○' };

/** The drill-down flow: pending → running → review → done. */
const FLOW: readonly TaskState[] = ['pending', 'running', 'review', 'done'];
/** The flow step a state stands on. Blocked and failed stop while running. */
const FLOW_STEP: Readonly<Record<TaskState, number>> = { pending: 0, running: 1, blocked: 1, failed: 1, review: 2, fixing: 2, done: 3, skipped: 3 };

/** Whole minutes, short: `9m`, `3h 23m`. */
function minutesText(ms: number): string {
  const whole = Math.floor(Math.max(0, ms) / MIN) * MIN;
  return whole === 0 ? '0m' : formatAge(whole);
}

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

/** Whole minutes, long: `3 hours 23 minutes`. */
function minutesLong(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / MIN);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return plural(m, 'minute');
  return m === 0 ? plural(h, 'hour') : `${plural(h, 'hour')} ${plural(m, 'minute')}`;
}

function clock(minute: number): string {
  const d = new Date(minute * MIN);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Task states as one stacked bar. Nothing when there are no tasks. */
export function stateBar(counts: Readonly<Record<TaskState, number>>, total: number): TemplateResult | typeof nothing {
  if (total === 0) return nothing;
  const shown = TASK_STATES.filter((s) => counts[s] > 0);
  const label = `${shown.map((s) => `${String(counts[s])} ${STATE_LABEL[s]}`).join(', ')}, of ${String(total)} tasks`;
  return html`<div class="sbar" role="img" aria-label=${label}>${shown.map(
    (s) => html`<i class="st-${s}" title=${`${String(counts[s])} ${STATE_LABEL[s]}`} ${cssom({ width: `${String((counts[s] / total) * 100)}%`, 'min-width': '1px' })}></i>`,
  )}</div>`;
}

/** Most agent dots drawn above one bar. More show a `+`. */
const MAX_DOTS = 3;

/** `12:04–12:06 · In review · busy · editing 2 · commands 1 · 3 subagents`. Data stored before detail existed says only `busy`. */
export function barTitle(b: Bar, barMinutes: number): string {
  const range = `${clock(b.minute)}–${clock(b.minute + barMinutes)}`;
  const kinds = TOOL_KINDS.flatMap((kind) => {
    const n = b.kinds[kind];
    return n === undefined || n === 0 ? [] : [`${kind} ${String(n)}`];
  });
  const state = b.state === undefined ? [] : [STATE_LABEL[b.state].charAt(0).toUpperCase() + STATE_LABEL[b.state].slice(1)];
  const busy = barTone(b) === 'working' ? ['busy', ...(kinds.length > 0 ? kinds : b.detail ? ['thinking or writing'] : [])] : [];
  const waiting = isWaiting(b) ? ['waiting on you'] : [];
  const status = busy.length + waiting.length === 0 ? ['idle'] : [];
  const agents = b.agents > 0 ? [plural(b.agents, 'subagent')] : [];
  return [range, ...state, ...busy, ...waiting, ...status, ...agents].join(' · ');
}

/**
 * Options for `activityChart`: bars to draw instead of the session's, whether to mark running subagents,
 * and what the chart is of (`label`, for the aria-label `<label> activity: N% working`; default `Task` with `bars`).
 */
export interface ActivityChartOptions {
  readonly bars?: readonly Bar[];
  readonly dots?: boolean;
  readonly label?: string;
  /** Task variant: show `HH:MM` start and end (or `now` while open) under the chart. */
  readonly times?: ChartTimes;
}

/** When the charted work started and ended (ms). No `endedAt` means it is still open: the end reads `now`. */
export interface ChartTimes {
  readonly startedAt: number;
  readonly endedAt?: number;
}

/** `HH:MM`, local time. */
function clockOf(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** `b-working`, plus `b-st-<state>` on a busy task or group bar so it takes the status color. Idle bars stay grey. */
function barClass(b: Bar): string {
  const tone = barTone(b);
  return tone === 'working' && b.state !== undefined ? `b-${tone} b-st-${b.state}` : `b-${tone}`;
}

function barSlot(b: Bar, barMinutes: number, dots: boolean): TemplateResult {
  const shown = Math.min(b.agents, MAX_DOTS);
  return html`<span class="bs" title=${barTitle(b, barMinutes)}>
    ${dots && b.agents > 0 ? html`<span class="ads">${Array.from({ length: shown }, () => html`<i class="ad"></i>`)}${b.agents > MAX_DOTS ? html`<i class="ad-more">+</i>` : nothing}</span>` : nothing}
    <i class="${barClass(b)}" ${cssom({ height: `${String(Math.round(barHeight(b) * 100))}%` })}></i>
    ${isWaiting(b) ? html`<i class="ws"></i>` : nothing}
  </span>`;
}

/**
 * Activity bars. `mini`: the last 24, no axis. `full`: every bar, with an axis. `summary`: every bar, no axis; the range is its tooltip. `task`: a small chart for one task; nothing without bars.
 * `opts.bars` replaces the session's bars (task and group charts). `opts.dots` (default on) marks running subagents.
 */
export function activityChart(s: SessionSummary, variant: 'mini' | 'full' | 'summary' | 'task', opts: ActivityChartOptions = {}): TemplateResult | typeof nothing {
  const all = opts.bars ?? s.bars;
  if (variant === 'task' && all.length === 0) return nothing;
  const first = all[0];
  const second = all[1];
  /** Task and group bars have their own size; a lone bar is one minute (a span of up to 24 minutes uses 1-minute bars). */
  const barMinutes = opts.bars === undefined || first === undefined ? s.barMinutes : second === undefined ? 1 : second.minute - first.minute;
  const bars = variant === 'mini' ? all.slice(-MINI_BARS) : all;
  const dots = variant !== 'task' && (opts.dots ?? true);
  const working = all.length === 0 ? 0 : Math.round((all.reduce((sum, b) => sum + b.working, 0) / all.length) * 100);
  const label = opts.bars === undefined && opts.label === undefined
    ? `Activity over ${minutesLong(s.chartMs)}: ${String(working)}% working, ${minutesLong(s.kpis.waitedMs)} waiting for you${s.chartMs < s.durationMs ? ' (whole session)' : ''}`
    : `${opts.label ?? 'Task'} activity: ${String(working)}% working`;
  return html`<div class="achart ${variant}${dots ? ' dots' : ''}" role="img" aria-label=${label} title=${variant === 'summary' ? `${formatElapsed(s.chartMs)} ago – now · 1 bar = ${String(s.barMinutes)} min` : nothing}>
    <div class="bars">${bars.map((b) => barSlot(b, barMinutes, dots))}</div>
    ${variant === 'task' && opts.times !== undefined ? html`<div class="times"><span>${clockOf(opts.times.startedAt)}</span><span>${opts.times.endedAt === undefined ? 'now' : clockOf(opts.times.endedAt)}</span></div>` : nothing}
    ${variant === 'full' ? html`<div class="axis"><span>${formatElapsed(s.chartMs)} ago</span><span> · 1 bar = ${s.barMinutes} min · </span><span>now</span></div>` : nothing}
  </div>`;
}

function costText(cost: number): string {
  return cost >= 10 ? String(Math.round(cost)) : cost.toFixed(2);
}

/** Waited on you, subagents, tokens · cost, commits, last done. A missing value shows a dash. */
export function kpiGrid(kpis: SessionSummary['kpis'], nowMs: number): TemplateResult {
  const tokens = kpis.tokens === undefined ? DASH : `${formatTokens(kpis.tokens)}${kpis.cost === undefined ? '' : ` · ≈ $${costText(kpis.cost)}`}`;
  const cells: readonly (readonly [string, string])[] = [
    ['Waited on you', minutesText(kpis.waitedMs)],
    ['Subagents', String(kpis.subagents)],
    ['Tokens · cost', tokens],
    ['Commits', kpis.commits === undefined ? DASH : String(kpis.commits)],
    ['Last done', kpis.lastDoneAt === undefined ? DASH : `${minutesText(nowMs - kpis.lastDoneAt)} ago`],
  ];
  return html`<div class="kpis">${cells.map(([k, v]) => html`<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`)}</div>`;
}

/** Which drill-down and done fold are open (view state), and how to change them. */
export interface TaskListUi {
  readonly openTaskId: string | undefined;
  readonly doneOpen: boolean;
  readonly onToggleTask: (id: string) => void;
  readonly onToggleDone: () => void;
}

const titleOf = (t: SessionTask): string => t.subject ?? `Task ${t.id}`;

/** A task's drill-down: state flow, time in state, review rounds, blocked reason. */
export function taskDrill(t: SessionTask, nowMs: number): TemplateResult {
  const step = FLOW_STEP[t.state];
  return html`<div class="drill">
    <div class="flow">${FLOW.map((s, i) => html`<span class=${i > step ? '' : `on st-${i === step ? t.state : s}`} title=${s}></span>`)}</div>
    <div>${t.state} for ${minutesText(nowMs - t.since)}</div>
    <div>Review rounds: ${t.reviewRounds}</div>
    ${t.state === 'blocked' ? html`<div>Blocked: ${t.blockedReason ?? DASH}</div>` : nothing}
    <div>Commits: ${DASH}</div>
  </div>`;
}

function taskRow(t: SessionTask, s: SessionSummary, nowMs: number, ui: TaskListUi): TemplateResult {
  const open = ui.openTaskId === t.id;
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      ui.onToggleTask(t.id);
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation();
      ui.onToggleTask(t.id);
      if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
    }
  };
  const title = titleOf(t);
  const time = t.state === 'pending' ? STATE_LABEL.pending : `${STATE_LABEL[t.state]} · ${minutesText(nowMs - t.since)}`;
  return html`<div class="trow ${open ? 'sel' : ''}" data-task=${t.id} role="button" tabindex="0" aria-expanded=${open ? 'true' : 'false'} title=${title} @click=${() => { ui.onToggleTask(t.id); }} @keydown=${onKey}>
      <span class="dot st-${t.state}">${DOT[t.state]}</span><span class="tn" title=${title}>${title}</span>${activityChart(s, 'task', { bars: taskBars(t, s), dots: false })}<span class="tt">${time}</span>
    </div>
    ${open ? taskDrill(t, nowMs) : nothing}`;
}

/** Open tasks first (at most 20, then `+ N more`); done tasks fold into one line. */
export function taskList(s: SessionSummary, nowMs: number, ui: TaskListUi): TemplateResult {
  const open = s.tasks.filter((t) => !isFinished(t.state));
  const done = s.tasks.filter((t) => isFinished(t.state));
  const more = open.length - OPEN_ROWS;
  return html`<div class="tasks">
    ${open.slice(0, OPEN_ROWS).map((t) => taskRow(t, s, nowMs, ui))}
    ${more > 0 ? html`<div class="more">+ ${more} more</div>` : nothing}
    ${ui.doneOpen ? done.map((t) => taskRow(t, s, nowMs, ui)) : nothing}
    ${done.length === 0 ? nothing : html`<button class="fold" @click=${() => { ui.onToggleDone(); }}>${ui.doneOpen ? 'Hide done tasks' : `✓ ${plural(done.length, 'done task')}`}</button>`}
  </div>`;
}

/**
 * Styles for the parts above. Scoped under `.hcard` (the card root). The page that uses the parts
 * must give a full-width ancestor `container-type: inline-size` for the narrow layout.
 */
export const CARD_STYLES = `
:root { --review:#c586c0; --fixing:#ce9178; --pending: color-mix(in srgb, var(--dim) 60%, transparent); --act: var(--focus); --idle: var(--line); }
.hcard .st-done { color:var(--green); } .hcard .st-running { color:var(--run); } .hcard .st-review { color:var(--review); }
.hcard .st-fixing { color:var(--fixing); } .hcard .st-blocked, .hcard .st-failed { color:var(--red); } .hcard .st-pending { color:var(--pending); }
.hcard .st-skipped { color:#484f58; }
.hcard .ol { display:flex; align-items:center; gap:6px; min-width:0; margin-top:3px; }
.hcard .sbar { display:flex; flex:1; min-width:80px; height:8px; border-radius:4px; overflow:hidden; background:var(--pending); }
.hcard .sbar > i { display:block; height:100%; background:currentColor; }
.hcard .sbar > i.st-failed { box-shadow: inset 0 0 0 1px var(--hi); }
.hcard .sbar > i { transition: width .2s ease-out; }
.hcard .dt { font-size:11px; color:var(--hi); white-space:nowrap; font-variant-numeric:tabular-nums; }
.hcard .achart .bars { box-sizing:border-box; display:flex; align-items:stretch; gap:1px; padding-bottom:3px; }
.hcard .achart .bs { box-sizing:border-box; position:relative; display:flex; flex-direction:column; justify-content:flex-end; }
/* Dots sit in a band above the bars, never on a bar: bars take the slot height under the band. */
.hcard .achart.dots .bars > .bs { padding-top:4px; }
.hcard .achart .bs > i { display:block; border-radius:1px 1px 0 0; }
.hcard .achart .bs > i.ws { position:absolute; left:0; right:0; bottom:-3px; height:2px; border-radius:0; background:var(--amber); }
/* One row of dots in the band. A narrow slot shows the dots that fit; the rest wrap out of sight. */
.hcard .achart .ads { position:absolute; top:0; left:0; right:0; height:3px; overflow:hidden; display:flex; flex-wrap:wrap; justify-content:center; gap:0 1px; pointer-events:none; }
.hcard .achart .ad { display:block; flex:none; width:3px; height:3px; border-radius:50%; background:var(--dim); }
.hcard .achart .ad-more { flex:none; font-style:normal; font-size:7px; line-height:3px; color:var(--dim); }
.hcard .achart .b-working { background:var(--act); } .hcard .achart .b-idle { background:var(--idle); }
/* Task and group bars take the status color of the pills and the state bar. */
.hcard .achart .bs > i.b-st-running { background:var(--run); } .hcard .achart .bs > i.b-st-review { background:var(--review); }
.hcard .achart .bs > i.b-st-fixing { background:var(--fixing); } .hcard .achart .bs > i.b-st-blocked, .hcard .achart .bs > i.b-st-failed { background:var(--red); }
.hcard .achart .bs > i.b-st-done { background:var(--green); } .hcard .achart .bs > i.b-st-pending { background:var(--pending); }
.hcard .achart .bs > i.b-st-skipped { background:#484f58; }
.hcard .achart.mini { flex:none; width:70px; }
.hcard .achart.mini .bars { width:70px; height:14px; }
.hcard .achart.mini .bars > .bs { flex:0 0 calc((70px - 23px) / 24); }
.hcard .achart.full { margin:6px 0; }
.hcard .achart.full .bars { height:28px; }
.hcard .achart.full .bars > .bs { flex:1; min-width:1px; }
.hcard .achart.task { flex:none; width:48px; }
.hcard .achart.task .bars { width:48px; height:12px; gap:0; padding-bottom:0; }
.hcard .achart.task .bars > .bs { flex:1; min-width:0; }
.hcard .achart .times { display:flex; justify-content:space-between; font-size:9.5px; line-height:1.2; color:var(--dim); font-variant-numeric:tabular-nums; }
.hcard .achart .axis { display:flex; justify-content:space-between; white-space:pre; font-size:10.5px; color:var(--dim); margin-top:2px; }
.hcard .kpis { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:4px 8px; margin:6px 0; }
.hcard .kpis .k { font-size:11px; color:var(--dim); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.hcard .kpis .v { color:var(--hi); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-variant-numeric:tabular-nums; }
.hcard .tasks { margin:4px 0; }
.hcard .trow { display:flex; align-items:center; gap:6px; min-width:0; padding:1px 4px; border-radius:3px; cursor:pointer; outline:none; }
.hcard .trow:hover, .hcard .trow.sel { background:var(--hover); }
.hcard .trow:focus-visible { outline:1px solid var(--focus); }
.hcard .trow .dot { flex:none; width:12px; text-align:center; font-size:10px; }
.hcard .trow .tn { flex:1; min-width:0; color:var(--hi); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.hcard .trow .tt { flex:none; font-size:11px; color:var(--dim); white-space:nowrap; }
.hcard .more { font-size:11px; color:var(--dim); padding:1px 4px 1px 22px; }
.hcard .fold { background:none; border:none; font:inherit; font-size:11px; color:var(--dim); cursor:pointer; padding:1px 4px; }
.hcard .fold:hover { color:var(--hi); }
.hcard .drill { margin:2px 0 4px 22px; padding:4px 6px; border-left:1px solid var(--line); font-size:11px; color:var(--dim); }
.hcard .flow { display:flex; gap:2px; margin-bottom:3px; }
.hcard .flow > span { flex:1; height:4px; border-radius:2px; background:var(--idle); }
.hcard .flow > span.on { background:currentColor; }
@container (max-width: 299px) {
  .hcard .achart.mini { display:none; }
  .hcard .kpis { grid-template-columns:repeat(2, minmax(0, 1fr)); }
}
@media (prefers-reduced-motion: reduce) { .hcard .sbar > i { transition:none !important; } }
`;
