// One design system for every Herd surface: the page, the sidebar, the band and the pane (spec section 10).
// No surface keeps its own copy of a state colour, a state label, a chart size, a glyph or a time format.
// This file has no runtime imports: `scripts/gen-page-tokens.mjs` loads it with Node's type stripping.
import type { Agent } from './agent.js';
import type { AgentState } from './state.js';
import type { TaskState } from './task-list.js';
import type { PictureAgent } from './task-picture.js';

/** The six tones every state maps to. */
export type Tone = 'ok' | 'run' | 'review' | 'fix' | 'block' | 'wait';
export type Palette = Readonly<Record<Tone, string>>;

/** The tones in one fixed order, for generated CSS. */
export const TONES = ['ok', 'run', 'review', 'fix', 'block', 'wait'] as const satisfies readonly Tone[];

/** The page palette (the claude.ai look). The terminal has no theme signal, so the band and pane use `dark`. */
export const PALETTE = {
  dark: { ok: '#4cc283', run: '#6ea2ff', review: '#e0b453', fix: '#f08a62', block: '#ff7a70', wait: '#8b97a6' },
  light: { ok: '#1f8a4c', run: '#2f6fd6', review: '#8a5a00', fix: '#b4451f', block: '#b3261e', wait: '#7a8594' },
} as const satisfies { readonly dark: Palette; readonly light: Palette };

export const TASK_STATE_TONE = {
  done: 'ok',
  running: 'run',
  review: 'review',
  fixing: 'fix',
  blocked: 'block',
  failed: 'block',
  pending: 'wait',
  skipped: 'wait',
} as const satisfies Readonly<Record<TaskState, Tone>>;

/** The order task states show in on every surface: stacked bars, legends and counts. */
export const TASK_STATE_ORDER = ['done', 'review', 'fixing', 'running', 'blocked', 'failed', 'pending', 'skipped'] as const satisfies readonly TaskState[];

export const TASK_STATE_LABEL = {
  done: 'Done',
  running: 'Running',
  review: 'In review',
  fixing: 'Fixing',
  blocked: 'Blocked',
  failed: 'Failed',
  pending: 'Pending',
  skipped: 'Skipped',
} as const satisfies Readonly<Record<TaskState, string>>;

/**
 * One icon per task state (spec section 11). Text glyphs (✓ ▶ ✕ ○ ⤳) are drawn in the state's tone; emoji keep their own
 * colours. The label goes with it as tooltip or text. Owner's set, 2026-12-17.
 */
export const TASK_STATE_GLYPH = {
  done: '✓',
  running: '▶',
  review: '👓',
  fixing: '🐞',
  blocked: '⛔',
  failed: '✕',
  pending: '○',
  skipped: '⤳',
} as const satisfies Readonly<Record<TaskState, string>>;

/** `done` and `skipped` end a task for good: every surface counts them as finished (`N of M done`). */
export const FINISHED_STATES = ['done', 'skipped'] as const satisfies readonly TaskState[];

/** Review (amber) always means "needs you or under review". */
export const AGENT_STATE_TONE = {
  running: 'run',
  near: 'ok',
  'needs-you': 'review',
  quiet: 'wait',
  idle: 'wait',
  shipped: 'ok',
  failed: 'block',
} as const satisfies Readonly<Record<AgentState, Tone>>;

/** How a session state reads: the page subtitle and the head of the sidebar tooltip. */
export const AGENT_STATE_LABEL = {
  running: 'Running',
  near: 'Near done',
  'needs-you': 'Needs you',
  quiet: 'Quiet',
  idle: 'Idle',
  shipped: 'Shipped',
  failed: 'Failed',
} as const satisfies Readonly<Record<AgentState, string>>;

/** What a session state means, after its label in the sidebar tooltip (`Idle: turn ended, ...`). Running needs none. */
export const AGENT_STATE_HINT = {
  near: '75%+ of its tasks',
  'needs-you': 'Claude waits for your answer',
  quiet: 'no step for a while',
  idle: 'turn ended, waiting for your prompt',
  shipped: 'finished successfully',
  failed: 'error, or stopped by you',
} as const satisfies Readonly<Partial<Record<AgentState, string>>>;

/** The state icon's tooltip and alt text: the label, then what it means (`Idle: turn ended, waiting for your prompt`). */
export function agentStateTitle(state: AgentState): string {
  const hint: string | undefined = state === 'running' ? undefined : AGENT_STATE_HINT[state];
  return hint === undefined ? AGENT_STATE_LABEL[state] : `${AGENT_STATE_LABEL[state]}: ${hint}`;
}

/** What the task page subtitle adds after a state label (`Idle · waiting for your prompt`). */
export const AGENT_STATE_PAGE_NOTE = {
  idle: 'waiting for your prompt',
} as const satisfies Readonly<Partial<Record<AgentState, string>>>;

/** The glyph that marks a session state. */
export const AGENT_STATE_GLYPH = {
  running: '✻',
  near: '✻',
  'needs-you': '?',
  quiet: '⏸',
  idle: '⏸',
  shipped: '✓',
  failed: '✕',
} as const satisfies Readonly<Record<AgentState, string>>;

/** Text drawn on a solid tone fill (a state badge), per theme. */
export const ON_TONE = { dark: '#11161d', light: '#ffffff' } as const satisfies { readonly dark: string; readonly light: string };

/**
 * Colours shared by more than one surface that are not state colours: the "what it does now" text and the
 * greys of the agents badge. The terminal has no theme signal, so these hold one value.
 */
export const INK = {
  nowStep: '#7aa7c7',
  /** The current step in the sidebar's step list. */
  nowLine: '#9cdcfe',
  badgeLabel: '#555555',
  badgeCount: '#3a3a3a',
  onBadge: '#ffffff',
  /** The fallback of the sidebar's `--line` colour. It draws the state ring's track and an idle chart bar. */
  line: '#333',
  /** The fallback of the sidebar's `--dim` colour. It draws the agent dots over a chart bar. */
  dim: '#8a8a8a',
} as const;

/** The state icon's progress ring: a 20px box, the circle's radius, its stroke width and its length (2 * pi * radius). */
export const RING = { box: 20, radius: 8, stroke: 2, length: 50.3 } as const;

/** Chart sizes on every surface. A bar never stretches: a chart with more bars is wider. */
export const CHART = {
  barPx: 3,
  gapPx: 1,
  /** A bar with no work is a low tick this tall. */
  idlePx: 2,
  /** A bar with any work is at least this tall, on every chart height: always taller than the idle tick. */
  minBarPx: 3,
  /** Task and group charts keep at most this many bars, the newest. */
  taskBars: 24,
  /** A task row's chart (the page's Activity column) has at most this many bars: up to 6 hours of the task fit (bars grow to 30 minutes); a longer task keeps its newest bars. */
  rowBars: 12,
  /** A session chart has at most this many bars. */
  sessionBars: 60,
  /** The sidebar's mini chart is this tall (border box): the bars, the dot band and the band under the bars. */
  miniPx: 14,
  /** The sidebar's full chart is this tall (border box). */
  fullPx: 28,
  /** A chart with marks keeps this band above its bars for the agent dots. */
  dotBandPx: 4,
  /** The wait mark under a bar is this tall. */
  waitMarkPx: 2,
  /** The wait mark sits this far under its bar. */
  waitGapPx: 1,
  /** The most agent dots over one bar. */
  maxDots: 3,
  /** Bar sizes in minutes. The smallest that fits the span is used. */
  sizeStepsMin: [1, 2, 5, 10, 15, 30],
} as const;

/** Minutes one bar covers. */
export type BarMinutes = (typeof CHART.sizeStepsMin)[number];

/** The chart size variables, the same on the page and the sidebar: bar width, gap, idle tick, least height of a worked bar. */
export function chartCssVars(): string {
  return `--bar: ${String(CHART.barPx)}px; --gap: ${String(CHART.gapPx)}px; --bar-idle: ${String(CHART.idlePx)}px; --bar-min: ${String(CHART.minBarPx)}px;`;
}

/** Chart texts: the label `11:00 – now · 1 bar = 2 min`, and `now` for a span that is still open. `{n}` is the bar size in minutes. */
export const CHART_TEXT = { open: 'now', range: ' – ', join: ' · ', barSize: '1 bar = {n} min' } as const;

/** `1 bar = 5 min`. */
export function barSizeText(barMinutes: number): string {
  return CHART_TEXT.barSize.replace('{n}', String(barMinutes));
}

/** The end of a chart's span: `now` while the span is open, else the clock time. */
export function chartEndText(toMs: number | undefined, nowMs: number): string {
  return toMs === undefined ? CHART_TEXT.open : formatClock(toMs, nowMs);
}

/** A chart's label from its clock texts: `11:00 – now · 1 bar = 2 min`. */
export function chartLabel(from: string, to: string, barMinutes: number): string {
  return `${from}${CHART_TEXT.range}${to}${CHART_TEXT.join}${barSizeText(barMinutes)}`;
}

/**
 * The terminal (band and pane) has one text size, so a chart bar is one block glyph, one column wide: a terminal limit.
 * A bar with no work is the lowest block in the idle tone; a bar with any work stands above it in the work tone (the page's accent).
 */
export const TERMINAL_CHART = { blocks: '▁▂▃▄▅▆▇█', work: 'run', idle: 'wait' } as const satisfies { readonly blocks: string; readonly work: Tone; readonly idle: Tone };

/** On a narrow page the Note column hides: this mark after a task's title says the row has a note to show. */
export const NOTE_MARK = 'ⓘ';

/**
 * `waitMark` sits over each task that waits for you, at the surface's caption size where it has one. In the sidebar it also
 * sits on the state icon of a session row in the `needs-you` state.
 */
export const GLYPH = { cell: '■', waitMark: '✋' } as const;

/** The badge before a row of the task picture: the main session, a subagent, a background shell job. */
export const AGENT_KIND_BADGE = { main: 'main', agent: 'agent', shell: 'shell' } as const satisfies Readonly<Record<'main' | PictureAgent['kind'], string>>;

/** The word after an agent whose link to its task is a guess, not a tag. */
export const GUESSED_WORD = 'guessed';

/** `1 commit`, `3 commits`: the count, then the word, with an `s` unless the count is 1. */
export function plural(n: number, word: string): string {
  return `${String(n)} ${word}${n === 1 ? '' : 's'}`;
}

/** Words of an agent row that the sidebar and the pane both show. */
export const ROW_WORDS = {
  needsYou: 'needs you',
  waiting: 'Claude is waiting for you',
  monitor: 'Monitor ↗',
  taskPage: 'Task page on claude.ai ↗',
  nothing: 'Nothing reported yet.',
} as const;

/** The glyph before each chip of the expanded card. */
export const CHIP_GLYPH = { worktree: '⎇', branch: '⑂', errors: '⚠', tokens: '◔' } as const;

/** The word after a done count (`4/7 done`) in the page's group count, its done fold line and the sidebar's milestone header. */
export const DONE_WORD = 'done';

/** `40% done`: the end of the line under the head line. */
export function pctDoneText(pct: number): string {
  return `${String(pct)}% ${DONE_WORD}`;
}

/**
 * Where a session belongs, the line under the page title: `api · main`, or `api · feat/login (worktree)`. Outside git it
 * is the folder name alone. Empty when nothing is known.
 */
export function projectLine(a: { readonly repo: Pick<Agent['repo'], 'name'>; readonly place: Pick<Agent['place'], 'kind' | 'name'> }): string {
  const worktree = a.place.name === '' ? 'worktree' : `${a.place.name} (worktree)`;
  return [a.repo.name, a.place.kind === 'worktree' ? worktree : a.place.name].filter((part) => part !== '').join(' · ');
}

/** `name · repo: question`: a needs-you strip row. Without a question: `ROW_WORDS.waiting`. */
export function needsYouLine(a: Pick<Agent, 'name' | 'question'> & { readonly repo: Pick<Agent['repo'], 'name'> }): string {
  return `${a.name} · ${a.repo.name}: ${a.question ?? ROW_WORDS.waiting}`;
}

/** The words after the count on the page's line over a task's finished agents: `+ 1 finished agent`, `+ 3 finished agents`. */
export const FINISHED_AGENTS_WORDS = { one: 'finished agent', many: 'finished agents' } as const;

/** The word before a shell job's exit code on the page's agent row: `exit 2`. */
export const EXIT_WORD = 'exit';

/** The words after the number of agents that run with no task (`1 working with no task`) in the sidebar. */
export const NO_TASK_LINE_WORD = 'working with no task';

/** The page's heading over the agents that run with no task. */
export const NO_TASK_HEADING = 'With no task';

/** The page's heading over the main session and its agents, when the session has no task list. */
export const AGENTS_HEADING = 'Agents';

/** The words of the band's line above the prompt: `M6 4/7 · T6 running · ⛔ T5 waits on you · 2 working`. */
export const BAND_WORDS = { waits: 'waits on you', working: 'working', idle: 'nothing running', join: ' · ' } as const;

/** The task state whose glyph and tone an agent row of the task picture takes. */
export const PICTURE_AGENT_STATE = { running: 'running', done: 'done', failed: 'failed', stopped: 'skipped' } as const satisfies Readonly<Record<PictureAgent['state'], TaskState>>;

/** What `GLYPH.waitMark` means: the page legend entry, and the screen-reader text of a waiting task's icon (lower case there). */
export const WAIT_LABEL = 'Waiting for you';

/**
 * How a task state icon looks on the page and the sidebar (owner, 2026-12-17: "Glow, state colour"): the bare glyph, with
 * no ring, disc or tile, and a 1.2 px halo in the state's tone. `currentColor` is that tone: the icon's state class sets it.
 * A waiting task's icon carries `GLYPH.waitMark` on its top-right corner.
 */
export const STATE_ICON = { glow: 'drop-shadow(0 0 1.2px color-mix(in srgb, currentColor 85%, transparent))' } as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const pad2 = (n: number): string => String(n).padStart(2, '0');

/** `HH:MM` in local time, or `Dec 15, 23:10` when `ms` is not on the same local day as `nowMs`. */
export function formatClock(ms: number, nowMs: number): string {
  const d = new Date(ms);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (d.toDateString() === new Date(nowMs).toDateString()) return time;
  return `${MONTHS[d.getMonth()] ?? ''} ${String(d.getDate())}, ${time}`;
}

/** A duration in whole minutes: `13m`, `2h 05m`. */
export function formatSpan(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return m < 60 ? `${String(m)}m` : `${String(Math.floor(m / 60))}h ${pad2(m % 60)}m`;
}

/** An age on a head line, in whole minutes (`formatSpan`); under a minute it reads `<1m`. A head line never shows seconds. */
export function formatSince(ms: number): string {
  return ms < 60_000 ? '<1m' : formatSpan(ms);
}

/** An age with `ago`, in whole minutes: `<1m ago`, `2h 05m ago`. */
export function formatAgo(ms: number): string {
  return `${formatSince(ms)} ago`;
}

/**
 * The page's clock and duration formatters, as browser JavaScript. The template cannot import, so `pageTokenScript`
 * writes these lines into its token block. They give the texts of `formatClock` and `formatSpan`: `TIME_FIXTURES`
 * run against both, so a change to one that the other lacks fails a test. `clock(d, withDate)` takes a Date and
 * writes the date when asked; `duration(ms)` is `formatSpan`.
 */
const PAGE_TIME_SCRIPT: readonly string[] = [
  `const MONTHS = ${JSON.stringify(MONTHS)};`,
  'const pad2 = n => String(n).padStart(2, "0");',
  'const clock = (d, withDate) => (withDate ? `${MONTHS[d.getMonth()]} ${d.getDate()}, ` : "") + `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;',
  'function duration(ms) { const m = Math.max(0, Math.floor(ms / 60000)); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${pad2(m % 60)}m`; }',
];

export type TimeFixture =
  | { readonly kind: 'clock'; readonly ms: number; readonly nowMs: number; readonly text: string }
  | { readonly kind: 'span'; readonly ms: number; readonly text: string };

/** Local times, so the texts hold in any time zone. Run against the model and the page formatter alike. */
const at = (day: number, h: number, m: number): number => new Date(2026, 11, day, h, m).getTime();

export const TIME_FIXTURES: readonly TimeFixture[] = [
  { kind: 'clock', ms: at(16, 11, 27), nowMs: at(16, 12, 32), text: '11:27' },
  { kind: 'clock', ms: at(16, 0, 5), nowMs: at(16, 23, 59), text: '00:05' },
  { kind: 'clock', ms: at(15, 23, 10), nowMs: at(16, 12, 32), text: 'Dec 15, 23:10' },
  { kind: 'clock', ms: at(2, 9, 4), nowMs: at(16, 12, 32), text: 'Dec 2, 09:04' },
  { kind: 'span', ms: 13 * 60_000, text: '13m' },
  { kind: 'span', ms: 59 * 60_000 + 59_000, text: '59m' },
  { kind: 'span', ms: 125 * 60_000, text: '2h 05m' },
  { kind: 'span', ms: 65 * 60_000, text: '1h 05m' },
];

const cssVars = (p: Palette): string => TONES.map((t) => `--${t}: ${p[t]};`).join(' ');

/**
 * The page's generated style block: the palette as `:root` variables (light, then dark by system setting or
 * `data-theme`), then the chart size variables and the state icon halo. `scripts/gen-page-tokens.mjs` writes it between the css marker comments.
 */
export function pageTokenCss(): string {
  const dark = cssVars(PALETTE.dark);
  return [
    `:root { ${cssVars(PALETTE.light)} }`,
    `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${dark} } }`,
    `:root[data-theme="dark"] { ${dark} }`,
    // The session chart has room for its 60 bars.
    `:root { ${chartCssVars()} --session-chart: ${String(CHART.sessionBars * (CHART.barPx + CHART.gapPx))}px; }`,
    // The task state icon's halo (STATE_ICON).
    `:root { --state-glow: ${STATE_ICON.glow}; }`,
    '',
  ].join('\n');
}

/**
 * The page's generated script block: state order, finished states, labels, state icons, the note mark, the wait mark and
 * its label, the agent kind badges, the guessed word, the done word, the finished agents words, the exit word, the no-task heading,
 * the agents heading, the task state of each agent state, the session state labels, icons and colour variables (the row of
 * the main session), colour variables, chart sizes, chart texts and the time formatters.
 */
export function pageTokenScript(): string {
  const vars = Object.fromEntries(Object.entries(TASK_STATE_TONE).map(([state, tone]) => [state, `--${tone}`]));
  const sessionVars = Object.fromEntries(Object.entries(AGENT_STATE_TONE).map(([state, tone]) => [state, `--${tone}`]));
  return [
    `const ORDER = ${JSON.stringify(TASK_STATE_ORDER)};`,
    `const FINISHED = ${JSON.stringify(FINISHED_STATES)};`,
    `const LABEL = ${JSON.stringify(TASK_STATE_LABEL)};`,
    `const ICON = ${JSON.stringify(TASK_STATE_GLYPH)};`,
    `const NOTE_MARK = ${JSON.stringify(NOTE_MARK)};`,
    `const WAIT_MARK = ${JSON.stringify(GLYPH.waitMark)};`,
    `const WAIT_LABEL = ${JSON.stringify(WAIT_LABEL)};`,
    `const KIND_BADGE = ${JSON.stringify(AGENT_KIND_BADGE)};`,
    `const GUESSED_WORD = ${JSON.stringify(GUESSED_WORD)};`,
    `const DONE_WORD = ${JSON.stringify(DONE_WORD)};`,
    `const FINISHED_AGENTS_WORDS = ${JSON.stringify(FINISHED_AGENTS_WORDS)};`,
    `const EXIT_WORD = ${JSON.stringify(EXIT_WORD)};`,
    `const NO_TASK_HEADING = ${JSON.stringify(NO_TASK_HEADING)};`,
    `const AGENTS_HEADING = ${JSON.stringify(AGENTS_HEADING)};`,
    `const AGENT_STATE = ${JSON.stringify(PICTURE_AGENT_STATE)};`,
    `const SESSION_LABEL = ${JSON.stringify(AGENT_STATE_LABEL)};`,
    `const SESSION_ICON = ${JSON.stringify(AGENT_STATE_GLYPH)};`,
    `const SESSION_VAR = ${JSON.stringify(sessionVars)};`,
    `const VAR = ${JSON.stringify(vars)};`,
    `const CHART = ${JSON.stringify({ taskBars: CHART.taskBars, rowBars: CHART.rowBars, sessionBars: CHART.sessionBars })};`,
    `const CHART_TEXT = ${JSON.stringify(CHART_TEXT)};`,
    ...PAGE_TIME_SCRIPT,
    '',
  ].join('\n');
}

/** The marker comments around each generated block in `monitor.html`. */
export const PAGE_TOKEN_MARKERS = {
  css: { start: '/* herd-tokens:css:start */\n', end: '/* herd-tokens:css:end */' },
  script: { start: '/* herd-tokens:script:start */\n', end: '/* herd-tokens:script:end */' },
} as const;
