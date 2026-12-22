/**
 * Parts of the big-picture session card: state bar, activity chart, KPI grid and task list.
 * Plain data and callbacks in, Lit templates out, so the Herd page can use them too.
 * Widths and heights go through CSSOM, never a `style` attribute (the CSP forbids inline styles).
 */
import { AGENT_KIND_BADGE, AGENT_STATE_TONE, barSizeText, CHART, CHART_TEXT, chartCssVars, chartLabel, formatAgo, formatClock, formatSpan, formatTokens, DONE_WORD, GLYPH, GUESSED_WORD, INK, isFinished, NO_TASK_LINE_WORD, ON_TONE, PALETTE, PICTURE_AGENT_STATE, STATE_ICON, TASK_STATE_GLYPH, TASK_STATE_LABEL, TASK_STATE_ORDER, TASK_STATE_TONE, taskEnd, taskWaits, TONES, WAIT_LABEL, type ActivityLevels, type BarMarks, type Palette, type PictureAgent, type SessionSummary, type SessionTask, type TaskState } from '@herd/model';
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
const OPEN_ROWS = 20;
const DASH = '—';

/** How a state reads in counts and task rows: the token label, lower case. */
const stateLabel = (s: TaskState): string => TASK_STATE_LABEL[s].toLowerCase();

/** What a waiting task's icon says to screen readers. */
const WAIT_TEXT = WAIT_LABEL.toLowerCase();

/**
 * A task state's icon: the token glyph in the state's tone with its halo (`STATE_ICON`), the label as tooltip. A task that
 * waits for you (`taskWaits`) carries `GLYPH.waitMark` on the icon's top-right corner, and screen readers hear "waiting for
 * you". The icon itself is hidden from screen readers: every place that shows it also shows the state as text.
 * Every task state icon in the sidebar comes from here and is styled by `.ic.s-<state>` alone, so a new glyph or
 * icon style changes one place. A glyph may be any text (an emoji too): the icon does not assume one narrow character.
 */
export function stateIcon(s: TaskState, waiting = false): TemplateResult {
  return html`<span class="ic s-${s}" aria-hidden="true" title=${waiting ? `${TASK_STATE_LABEL[s]} · ${WAIT_TEXT}` : TASK_STATE_LABEL[s]}><i class="g">${TASK_STATE_GLYPH[s]}</i>${waiting ? html`<i class="wm">${GLYPH.waitMark}</i>` : nothing}</span>${waiting ? html`<span class="ic-sr">${WAIT_TEXT}</span>` : nothing}`;
}

/** The drill-down flow: pending → running → review → done. */
const FLOW: readonly TaskState[] = ['pending', 'running', 'review', 'done'];
/** The flow step a state stands on. Blocked and failed stop while running. */
const FLOW_STEP: Readonly<Record<TaskState, number>> = { pending: 0, running: 1, blocked: 1, failed: 1, review: 2, fixing: 2, done: 3, skipped: 3 };

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

/** Task states as one stacked bar. Nothing when there are no tasks. */
export function stateBar(counts: Readonly<Record<TaskState, number>>, total: number): TemplateResult | typeof nothing {
  if (total === 0) return nothing;
  const shown = TASK_STATE_ORDER.filter((s) => counts[s] > 0);
  const label = `${shown.map((s) => `${String(counts[s])} ${stateLabel(s)}`).join(', ')}, of ${String(total)} tasks`;
  return html`<div class="sbar" role="img" aria-label=${label}>${shown.map(
    (s) => html`<i class="st-${s}" title=${`${String(counts[s])} ${stateLabel(s)}`} ${cssom({ width: `${String((counts[s] / total) * 100)}%`, 'min-width': '1px' })}></i>`,
  )}</div>`;
}

/** Most agent dots drawn above one bar. More show a `+`. */
const MAX_DOTS = 3;

/** `12:04 – 12:06 · busy · waiting on you · 3 subagents`: the bar's time, whether it worked, and its marks (`CHART_TEXT` range and join). */
export function barTitle(minute: number, barMinutes: number, level: number, mark: BarMarks | undefined, nowMs: number): string {
  const range = `${formatClock(minute * MIN, nowMs)}${CHART_TEXT.range}${formatClock((minute + barMinutes) * MIN, nowMs)}`;
  const busy = level > 0 ? ['busy'] : [];
  const waiting = mark?.waiting === true ? ['waiting on you'] : [];
  const status = busy.length + waiting.length === 0 ? ['idle'] : [];
  const agents = mark !== undefined && mark.agents > 0 ? [plural(mark.agents, 'subagent')] : [];
  return [range, ...busy, ...waiting, ...status, ...agents].join(CHART_TEXT.join);
}

/** Options for `activityChart`. */
export interface ChartOptions {
  /** Now, for clock times: a time from another day shows its date. */
  readonly nowMs: number;
  /** Session charts: one mark per bar (`sessionMarks`), for the amber mark and the subagent dots. */
  readonly marks?: readonly BarMarks[];
}

/** When a task's work started and ended (ms). No `endedAt` means it is still open: the end reads `now`. */
export interface TaskTimes {
  readonly startedAt: number;
  readonly endedAt?: number;
}

function barSlot(minute: number, barMinutes: number, level: number, mark: BarMarks | undefined, nowMs: number): TemplateResult {
  const shown = Math.min(mark?.agents ?? 0, MAX_DOTS);
  return html`<span class="bs" title=${barTitle(minute, barMinutes, level, mark, nowMs)}>
    ${shown > 0 ? html`<span class="ads">${Array.from({ length: shown }, () => html`<i class="ad"></i>`)}${(mark?.agents ?? 0) > MAX_DOTS ? html`<i class="ad-more">+</i>` : nothing}</span>` : nothing}
    ${level > 0 ? html`<i class="b" ${cssom({ height: `${String(Math.round(Math.min(1, level) * 100))}%` })}></i>` : html`<i class="b idle"></i>`}
    ${mark?.waiting === true ? html`<i class="ws"></i>` : nothing}
  </span>`;
}

/**
 * An activity chart: one thin bar per level (`taskActivity`, `sessionActivity`), as on the task page. Every bar has the
 * same width; a chart never stretches its bars, and where space is short the oldest bars are cut off.
 * `mini`: the newest 24 bars, for the head line. `full`: every bar, with the start, the bar size and the end under it.
 * `task`: a task's chart, bars only: the row's time tooltip holds the task's start and end, as on a narrow page. Nothing without levels.
 */
export function activityChart(chart: ActivityLevels | undefined, variant: 'mini' | 'full' | 'task', opts: ChartOptions): TemplateResult | typeof nothing {
  const { nowMs, marks } = opts;
  if (chart === undefined || chart.bars.length === 0) return nothing;
  const keep = variant === 'mini' ? Math.min(chart.bars.length, CHART.taskBars) : chart.bars.length;
  const skip = chart.bars.length - keep;
  const startMin = Math.floor(chart.fromMs / MIN) + skip * chart.barMinutes;
  const levels = chart.bars.slice(skip);
  const shownMarks = marks?.slice(skip);
  // A session chart always keeps the dot band, so its bars keep one scale when the first subagent starts.
  const dots = shownMarks !== undefined;
  const start = formatClock(chart.fromMs, nowMs);
  const end = chart.toMs === undefined ? CHART_TEXT.open : formatClock(chart.toMs, nowMs);
  const label = chartLabel(start, end, chart.barMinutes);
  const times = variant === 'full' ? html`<div class="times"><span>${start}</span><span>${barSizeText(chart.barMinutes)}</span><span>${end}</span></div>` : nothing;
  return html`<div class="achart ${variant}${dots ? ' dots' : ''}" role="img" aria-label=${label} title=${label}>
    <div class="bars">${levels.map((level, i) => barSlot(startMin + i * chart.barMinutes, chart.barMinutes, level, shownMarks?.[i], nowMs))}</div>
    ${times}
  </div>`;
}

function costText(cost: number): string {
  return cost >= 10 ? String(Math.round(cost)) : cost.toFixed(2);
}

/** Waited on you, tokens · cost, commits, last done. A missing value shows a dash. */
export function kpiGrid(kpis: SessionSummary['kpis'], nowMs: number): TemplateResult {
  const tokens = kpis.tokens === undefined ? DASH : `${formatTokens(kpis.tokens)}${kpis.cost === undefined ? '' : ` · ≈ $${costText(kpis.cost)}`}`;
  const cells: readonly (readonly [string, string])[] = [
    ['Waited on you', formatSpan(kpis.waitedMs)],
    ['Tokens · cost', tokens],
    ['Commits', kpis.commits === undefined ? DASH : String(kpis.commits)],
    ['Last done', kpis.lastDoneAt === undefined ? DASH : formatAgo(nowMs - kpis.lastDoneAt)],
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

/** A task's drill-down: state flow, time in state, review rounds, blocked reason. `waiting`: the task waits for you. */
export function taskDrill(t: SessionTask, nowMs: number, waiting = false): TemplateResult {
  const step = FLOW_STEP[t.state];
  return html`<div class="drill">
    <div class="flow">${FLOW.map((s, i) => html`<span class=${i > step ? '' : `on st-${i === step ? t.state : s}`} title=${s}></span>`)}</div>
    <div>${stateIcon(t.state, waiting)} ${stateLabel(t.state)} for ${formatSpan(nowMs - t.since)}</div>
    <div>Review rounds: ${t.reviewRounds}</div>
    ${t.state === 'blocked' ? html`<div>Blocked: ${t.blockedReason ?? DASH}</div>` : nothing}
    <div>Commits: ${DASH}</div>
  </div>`;
}

/** A task's chart levels (`taskActivity`), or undefined for a task without one. */
export type TaskChartOf = (t: SessionTask) => ActivityLevels | undefined;

/** The task's start and end (or the session's end while it is open in an ended session). None for a task that never started. */
function timesOf(t: SessionTask, sessionEndedAt: number | undefined): TaskTimes | undefined {
  if (t.startedAt === undefined) return undefined;
  const end = taskEnd(t, sessionEndedAt);
  return { startedAt: t.startedAt, ...(end === undefined ? {} : { endedAt: end }) };
}

/** `09:05 – 14:30 · 5h 25m`, or `09:05 – now · 30m` while open: the page's span text, for the row's time tooltip. */
function spanText(times: TaskTimes, nowMs: number): string {
  const end = times.endedAt === undefined ? CHART_TEXT.open : formatClock(times.endedAt, nowMs);
  return `${formatClock(times.startedAt, nowMs)}${CHART_TEXT.range}${end}${CHART_TEXT.join}${formatSpan((times.endedAt ?? nowMs) - times.startedAt)}`;
}

function taskRow(t: SessionTask, chartOf: TaskChartOf, nowMs: number, ui: TaskListUi, sessionEndedAt: number | undefined, sessionWaiting: boolean): TemplateResult {
  const times = timesOf(t, sessionEndedAt);
  const waiting = taskWaits(t.state, sessionWaiting);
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
  const time = t.state === 'pending' ? stateLabel('pending') : `${stateLabel(t.state)} · ${formatSpan(nowMs - t.since)}`;
  return html`<div class="trow ${open ? 'sel' : ''}" data-task=${t.id} role="button" tabindex="0" aria-expanded=${open ? 'true' : 'false'} title=${title} @click=${() => { ui.onToggleTask(t.id); }} @keydown=${onKey}>
      ${stateIcon(t.state, waiting)}<span class="tn" title=${title}>${title}</span>${activityChart(chartOf(t), 'task', { nowMs })}<span class="tt" title=${times === undefined ? nothing : spanText(times, nowMs)}>${time}</span>
    </div>
    ${open ? taskDrill(t, nowMs, waiting) : nothing}`;
}

/** One running agent under its task: state icon, kind badge, label, `guessed` after a guessed link (the row is dimmed), duration. */
function agentRow(a: PictureAgent, nowMs: number): TemplateResult {
  const state = PICTURE_AGENT_STATE[a.state];
  return html`<div class="agent${a.guessed ? ' guessed' : ''}" data-agent=${a.id}>${stateIcon(state)}<span class="ic-sr">${TASK_STATE_LABEL[state]},</span><span class="kind">${AGENT_KIND_BADGE[a.kind]}</span><span class="al" title=${a.label}>${a.label}</span>${a.guessed ? html`<span class="gw">${GUESSED_WORD}</span>` : nothing}<span class="ad">${formatSpan((a.endedAt ?? nowMs) - a.startedAt)}</span></div>`;
}

/**
 * A milestone header on top (only when the session has named milestones), then open tasks (at most 20, then `+ N more`); done tasks fold into one line. `sessionEndedAt`: an open task of an ended
 * session ends there. `sessionWaiting`: the session has an open question or ask (`sessionWaits`), so its tasks may wait for you.
 * Under each open task: the agents running on it (`s.picture`). After the tasks: `N working with no task`.
 */
export function taskList(s: SessionSummary, nowMs: number, ui: TaskListUi, chartOf: TaskChartOf, sessionEndedAt: number | undefined, sessionWaiting: boolean): TemplateResult {
  const { picture } = s;
  const agentsOf = new Map(picture.milestones.flatMap((m) => m.tasks.map((row) => [row.task.id, row.running] as const)));
  // A finished task with an agent still running on it is not folded: it shows its row and the agent.
  const shown = (t: SessionTask): boolean => !isFinished(t.state) || (agentsOf.get(t.id)?.length ?? 0) > 0;
  const open = [...s.tasks.filter((t) => !isFinished(t.state)), ...s.tasks.filter((t) => isFinished(t.state) && shown(t))];
  const done = s.tasks.filter((t) => !shown(t));
  const more = open.length - OPEN_ROWS;
  const current = s.groups.some((g) => g.name !== undefined) ? picture.milestones.find((m) => m.name === picture.current) : undefined;
  const lone = picture.unlinked.running.length;
  return html`<div class="tasks">
    ${current === undefined ? nothing : html`<div class="mhead"><span class="mn">${current.name}</span><span class="mc">${current.done}/${current.total} ${DONE_WORD}</span></div>`}
    ${open.slice(0, OPEN_ROWS).map((t) => html`${taskRow(t, chartOf, nowMs, ui, sessionEndedAt, sessionWaiting)}${(agentsOf.get(t.id) ?? []).map((a) => agentRow(a, nowMs))}`)}
    ${more > 0 ? html`<div class="more">+ ${more} more</div>` : nothing}
    ${lone === 0 ? nothing : html`<div class="notask">${lone} ${NO_TASK_LINE_WORD}</div>`}
    ${ui.doneOpen ? done.map((t) => taskRow(t, chartOf, nowMs, ui, sessionEndedAt, sessionWaiting)) : nothing}
    ${done.length === 0 ? nothing : html`<button class="fold" @click=${() => { ui.onToggleDone(); }}>${ui.doneOpen ? 'Hide done tasks' : `${TASK_STATE_GLYPH.done} ${plural(done.length, 'done task')}`}</button>`}
  </div>`;
}

/** The six tone variables of one palette. */
function toneVars(p: Palette): string {
  return TONES.map((t) => `--${t}:${p[t]};`).join(' ');
}

/** Session state colours (ribbon edge and state glyph), one rule each, from the tokens. */
export const AGENT_STATE_STYLES = Object.entries(AGENT_STATE_TONE)
  .map(([state, tone]) => `.rib.s-${state} { border-left-color:var(--${tone}); }\n.st-${state} { color:var(--${tone}); }`)
  .join('\n');

/**
 * Styles for the parts above. Scoped under `.hcard` (the card root). The page that uses the parts
 * must give a full-width ancestor `container-type: inline-size` for the narrow layout.
 */
export const CARD_STYLES = `
:root { ${toneVars(PALETTE.dark)} --on-tone:${ON_TONE.dark}; --idle: var(--line); ${chartCssVars()}
  --now-step:${INK.nowStep}; --now-line:${INK.nowLine}; --badge-label:${INK.badgeLabel}; --badge-count:${INK.badgeCount}; --on-badge:${INK.onBadge}; --bs-dark:0%; --bf-dark:0%; }
body.vscode-light { ${toneVars(PALETTE.light)} --on-tone:${ON_TONE.light}; --bs-dark:10%; --bf-dark:0%; }
${TASK_STATE_ORDER.map((s) => `.hcard .st-${s} { color:var(--${TASK_STATE_TONE[s]}); }`).join('\n')}
/* A task state icon (stateIcon): sized by its glyph, never clipped; the bare glyph (no ring or disc) with a halo in its
   state tone. A waiting task's hand sits on the icon's top-right corner, without the halo; "waiting for you" is for screen readers only. */
.hcard .ic { position:relative; flex:none; display:inline-flex; align-items:center; justify-content:center; min-width:12px; font-size:10px; line-height:1; }
.hcard .ic > i { font-style:normal; }
.hcard .ic > .g { filter:${STATE_ICON.glow}; }
.hcard .ic > .wm { position:absolute; right:-6px; top:-5px; font-size:7px; line-height:1; filter:drop-shadow(0 0 1px var(--rib)) drop-shadow(0 0 1px var(--rib)); }
.hcard .ic-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
${TASK_STATE_ORDER.map((s) => `.hcard .ic.s-${s} { color:var(--${TASK_STATE_TONE[s]}); }`).join('\n')}
.hcard .ol { display:flex; align-items:center; gap:6px; min-width:0; margin-top:3px; }
.hcard .sbar { display:flex; flex:1; min-width:80px; height:8px; border-radius:4px; overflow:hidden; background:color-mix(in srgb, var(--dim) 60%, transparent); }
.hcard .sbar > i { display:block; height:100%; background:currentColor; }
.hcard .sbar > i.st-failed { box-shadow: inset 0 0 0 1px var(--hi); }
.hcard .sbar > i { transition: width .2s ease-out; }
.hcard .dt { font-size:11px; color:var(--hi); white-space:nowrap; font-variant-numeric:tabular-nums; }
/* Activity charts, as on the task page: every bar is --bar wide with a --gap gap (the chart tokens). A chart is as wide
   as its bars; where space is short the oldest bars are cut off (overflow and flex-end), never made thinner. */
.hcard .achart { display:flex; flex-direction:column; align-items:flex-start; width:max-content; min-width:0; max-width:100%; }
.hcard .achart .bars { box-sizing:border-box; display:flex; flex-wrap:nowrap; align-items:stretch; justify-content:flex-end; gap:var(--gap); overflow:hidden; max-width:100%; padding-bottom:var(--bar); }
.hcard .achart .bars > .bs { flex:0 0 var(--bar); width:var(--bar); min-width:var(--bar); max-width:var(--bar); box-sizing:border-box; position:relative; display:flex; flex-direction:column; justify-content:flex-end; }
/* Dots sit in a band above the bars, never on a bar: bars take the slot height under the band. */
.hcard .achart.dots .bars > .bs { padding-top:4px; }
.hcard .achart .bs > i.b { display:block; min-height:var(--bar-min); background:var(--run); border-radius:1px 1px 0 0; }
.hcard .achart .bs > i.b.idle { height:var(--bar-idle); min-height:0; background:var(--idle); border-radius:0; }
/* The amber mark: under a bar where the session waited for you, in the band the bars leave free. */
.hcard .achart .bs > i.ws { position:absolute; left:0; right:0; top:100%; margin-top:1px; height:2px; background:var(--review); }
/* One row of dots in the band. A narrow slot shows the dots that fit; the rest wrap out of sight. */
.hcard .achart .ads { position:absolute; top:0; left:0; right:0; height:var(--bar); overflow:hidden; display:flex; flex-wrap:wrap; justify-content:center; gap:0 var(--gap); pointer-events:none; }
.hcard .achart .ad { display:block; flex:none; width:var(--bar); height:var(--bar); border-radius:50%; background:var(--dim); }
.hcard .achart .ad-more { flex:none; font-style:normal; font-size:7px; line-height:var(--bar); color:var(--dim); }
.hcard .achart.mini { flex:0 1 auto; }
.hcard .achart.mini .bars { height:14px; }
.hcard .achart.full { margin:6px 0; }
.hcard .achart.full .bars { height:28px; }
.hcard .achart.task { flex:0 1 auto; }
.hcard .achart.task .bars { height:12px; padding-bottom:0; }
/* Under a chart: the start at the left, the end (or now) at the right. The row takes the chart's width and wraps when it is too narrow. */
.hcard .achart .times { display:flex; flex-wrap:wrap; justify-content:space-between; column-gap:6px; width:min-content; min-width:100%; font-size:9.5px; line-height:1.2; color:var(--dim); font-variant-numeric:tabular-nums; white-space:nowrap; }
.hcard .achart .times span:last-child { margin-left:auto; }
.hcard .kpis { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:4px 8px; margin:6px 0; }
.hcard .kpis .k { font-size:11px; color:var(--dim); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.hcard .kpis .v { color:var(--hi); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-variant-numeric:tabular-nums; }
.hcard .tasks { margin:4px 0; }
.hcard .trow { display:flex; align-items:center; gap:6px; min-width:0; padding:1px 4px; border-radius:3px; cursor:pointer; outline:none; }
.hcard .trow:hover, .hcard .trow.sel { background:var(--hover); }
.hcard .trow:focus-visible { outline:1px solid var(--focus); }
.hcard .trow .tn { flex:1; min-width:0; color:var(--hi); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.hcard .trow .tt { flex:none; font-size:11px; color:var(--dim); white-space:nowrap; }
.hcard .mhead { display:flex; justify-content:space-between; gap:6px; padding:1px 4px; font-size:11px; color:var(--dim); }
.hcard .mhead .mn { color:var(--hi); font-weight:600; }
.hcard .agent { display:flex; align-items:center; gap:6px; min-width:0; padding:1px 4px 1px 22px; font-size:11px; color:var(--dim); }
.hcard .agent.guessed { opacity:0.6; }
.hcard .agent .al { flex:1; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.hcard .agent .ad { flex:none; white-space:nowrap; font-variant-numeric:tabular-nums; }
.hcard .notask { font-size:11px; color:var(--dim); padding:1px 4px 1px 22px; }
.hcard .more { font-size:11px; color:var(--dim); padding:1px 4px 1px 22px; }
.hcard .fold { background:none; border:none; font:inherit; font-size:11px; color:var(--dim); cursor:pointer; padding:1px 4px; }
.hcard .fold:hover { color:var(--hi); }
.hcard .drill { margin:2px 0 4px 22px; padding:4px 6px; border-left:1px solid var(--line); font-size:11px; color:var(--dim); }
.hcard .flow { display:flex; gap:2px; margin-bottom:3px; }
.hcard .flow > span { flex:1; height:4px; border-radius:2px; background:var(--idle); }
.hcard .flow > span.on { background:currentColor; }
@container (max-width: 299px) {
  .hcard .kpis { grid-template-columns:repeat(2, minmax(0, 1fr)); }
}
@media (prefers-reduced-motion: reduce) { .hcard .sbar > i { transition:none !important; } }
`;
