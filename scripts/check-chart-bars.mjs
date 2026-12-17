// A real-browser check of the task page charts: every bar is CHART.barPx wide with a CHART.gapPx gap, a worked bar is at least
// CHART.minBarPx tall (above the CHART.idlePx idle tick),
// at any window width and device scale, and the meter keeps room beside the session chart.
// Headless Chrome clamps a window narrower than about 500px, so the window is always WINDOW px wide and each run
// sets the page width with a harness-only `html { width }` rule: the layout sees that width whatever the window is.
// Each run records the viewport and device pixel ratio Chrome really used, and fails when they differ from the request.
// A squeeze run makes the meter row so narrow that the session chart must cut its oldest bars.
// Task rows: each Activity column chart keeps at most CHART.rowBars bars. At 600px or less the Note column hides; at every
// width (360px included) nothing on the page reaches past its right edge and no table scrolls sideways.
// Node built-ins only. It never starts, stops or contacts a Herd service: the page gets a fixed fake db.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHART } from '../packages/model/src/design-tokens.ts';

/** Fails the check with one line. */
function fail(message) {
  console.log(`check:bars failed: ${message}`);
  process.exit(1);
}

function runnable(file) {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** A set CHROME_PATH must work; without it, the first Chrome found, or none. */
function findChrome() {
  const chosen = process.env.CHROME_PATH;
  if (chosen !== undefined && chosen !== '') {
    if (!existsSync(chosen) || !runnable(chosen)) fail(`CHROME_PATH is set but not runnable: ${chosen}`);
    return chosen;
  }
  return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].find((p) => existsSync(p) && runnable(p));
}

/** `text` with the one `search` replaced; fails when `search` is not there. A function replacer keeps `$` in `value` literal. */
function replaceOnce(text, search, value) {
  const found = typeof search === 'string' ? text.includes(search) : search.test(text);
  if (!found) fail(`the template has no ${String(search)}; the harness cannot be built`);
  return text.replace(search, () => value);
}

/** `text` with `extra` right after the end of the template's one head `<style>` block; fails unless there is exactly one. */
function afterHeadStyle(text, extra) {
  const open = text.indexOf('<style>');
  if (open === -1 || text.indexOf('<style>', open + 1) !== -1) fail('the template needs exactly one <style> block; the harness cannot be built');
  const close = text.indexOf('</style>', open);
  if (close === -1) fail('the template <style> block has no end; the harness cannot be built');
  const end = close + '</style>'.length;
  return `${text.slice(0, end)}${extra}${text.slice(end)}`;
}

/** Every occurrence of `search` replaced; fails when there is none. */
function replaceEvery(text, search, value) {
  if (!text.includes(search)) fail(`the template has no ${search}; the harness cannot be built`);
  return text.replaceAll(search, () => value);
}

const CHROME = findChrome();

const WIDTHS = [1400, 980, 700, 480, 360];
const SCALES = [1, 2];
/**
 * Squeeze runs: the meter row is this narrow, so the 60-bar session chart (239px) cannot fit and must cut its oldest bars.
 * The row itself is narrowed, so the squeeze does not depend on the page width.
 */
const SQUEEZE_ROW = 200;
const SQUEEZE_WIDTH = 700;
/** The headless window width of every run. */
const WINDOW = 1400;
/** The session chart takes at most this share of its row. */
const MAX_CHART_SHARE = 0.6;
/** Sizes from the design tokens, so the check follows a token change. */
const BAR = CHART.barPx;
const GAP = CHART.gapPx;
const IDLE = CHART.idlePx;
const MIN_BAR = CHART.minBarPx;
const MIN_METER = 40;
const ROW_BARS = CHART.rowBars;
/** At this page width or less the Note column hides (the template's container query). */
const NARROW = 600;
const EPS = 0.01;

const template = readFileSync(new URL('../claude-plugins/herd/skills/monitor/assets/monitor.html', import.meta.url), 'utf8');

/** `n` levels from 0 to 1, with 0 and 0.01 in them. */
function levels(n) {
  if (n === 1) return [0.01];
  return Array.from({ length: n }, (_, i) => (i === 0 ? 0 : i === 1 ? 0.01 : Math.round((i / (n - 1)) * 100) / 100));
}
const chart = (n) => ({ bars: levels(n), barMinutes: 2, from: '2026-12-16T09:00:00.000Z' });

/** ISO of a local time today (Chrome and Node share the machine's time zone), or `daysAgo` days before. */
function local(h, m, daysAgo = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
}

// Every task has times, so each one draws a chart with its times row under it. The dated time sits under a 24-bar chart,
// which the Activity column cuts to its newest CHART.rowBars bars.
const tasks = [
  { id: '1', title: 'Install deps', group: 'Setup', status: 'done', note: '', order: 0, updatedAt: '2026-12-16T09:00:00.000Z', activity: chart(1), startedAt: local(0, 5), endedAt: local(0, 9) },
  { id: '2', title: 'Write the parser', group: 'Build', status: 'running', note: 'Parsing input', order: 1, updatedAt: '2026-12-16T09:10:00.000Z', activity: chart(3), startedAt: local(0, 10) },
  { id: '3', title: 'Long title '.repeat(19).slice(0, 200), group: 'Review', status: 'review', note: '', order: 2, updatedAt: '2026-12-16T09:20:00.000Z', activity: chart(24), startedAt: local(23, 10, 1) },
  { id: '4', title: 'Ship it', group: 'Release', status: 'fixing', note: 'Long note '.repeat(30).slice(0, 300), order: 3, updatedAt: '2026-12-16T09:30:00.000Z', activity: chart(24), startedAt: local(0, 20), endedAt: local(0, 40) },
];
const meta = {
  title: 'Chart bars', subtitle: 'repo · main · Running',
  activity: chart(60),
  groups: [
    { name: 'Setup', activity: chart(2), startedAt: local(0, 5), endedAt: local(0, 9) },
    { name: 'Build', activity: chart(24), startedAt: local(0, 10) },
    { name: 'Review', startedAt: local(23, 10, 1) },
  ],
};
/** A times row may be at most this much wider than its chart. */
const TIMES_SLACK = 40;

const fakeDb = `<script>
window.claude = { use: () => Promise.resolve({
  doc: (p) => ({
    onSnapshot: (next) => { next({ exists: p === 'meta/page', data: () => (p === 'meta/page' ? ${JSON.stringify(meta)} : {}) }); return () => {}; },
    update: () => Promise.resolve(),
  }),
  collection: () => ({ orderBy: () => ({ onSnapshot: (next) => { const rows = ${JSON.stringify(tasks)}; next({ docs: rows.map((r) => ({ data: () => r })) }); return () => {}; } }) }),
}) };
</script>
`;

const measure = `<pre id="result"></pre>
<script>
// The page draws from promise callbacks; a timer runs after them. A failure is written out, never swallowed.
setTimeout(() => {
  try {
  const charts = [...document.querySelectorAll('.act')].map((c) => [...c.querySelectorAll('i')].map((i) => i.getBoundingClientRect()));
  const widths = charts.flat().map((r) => r.width);
  const heights = [...document.querySelectorAll('.act i')].map((i) => ({ idle: i.classList.contains('idle'), h: i.getBoundingClientRect().height }));
  const gaps = charts.flatMap((rs) => rs.slice(1).map((r, k) => r.left - rs[k].right));
  const meter = document.getElementById('meter');
  const boxes = [...document.querySelectorAll('.act-box')].map((b) => ({
    chart: b.querySelector('.act') ? b.querySelector('.act').getBoundingClientRect().width : 0,
    times: b.querySelector('.act-times') ? b.querySelector('.act-times').getBoundingClientRect().width : -1,
  }));
  const groupTimes = document.querySelectorAll('section h2 .gtime').length;
  const rowBars = [...document.querySelectorAll('td.activity .act')].map((c) => c.querySelectorAll('i').length);
  const noteHead = document.querySelector('th.note');
  const noteShown = noteHead !== null && getComputedStyle(noteHead).display !== 'none';
  const labelShown = [...document.querySelectorAll('td .st-label')].some((l) => l.getBoundingClientRect().width > 1);
  // Sideways scroll: any element whose box reaches past the page's right edge (bars cut inside a chart and the result
  // line are left out), and any table wrap whose content is wider than the wrap.
  const pageRight = document.documentElement.getBoundingClientRect().right;
  const past = [...document.body.querySelectorAll('*')]
    .filter((e) => !e.closest('#result') && !e.closest('.act'))
    .filter((e) => e.getBoundingClientRect().right > pageRight + 0.5)
    .map((e) => e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ').join('.') : ''));
  const wideTables = [...document.querySelectorAll('.tablewrap')].filter((w) => w.scrollWidth > w.clientWidth + 0.5).length;
  const row = meter ? meter.parentElement : null;
  const session = row ? row.querySelector('.act') : null;
  document.getElementById('result').textContent = JSON.stringify({
    viewport: window.innerWidth, ratio: window.devicePixelRatio,
    charts: charts.length, bars: charts.map((c) => c.length), widths, gaps, heights, meterWidth: meter ? meter.getBoundingClientRect().width : 0, boxes, groupTimes,
    rowWidth: row ? row.getBoundingClientRect().width : 0,
    pageWidth: document.documentElement.getBoundingClientRect().width,
    rowBars, noteShown, labelShown, past: past.slice(0, 5), pastCount: past.length, wideTables,
    // Cut: the oldest bar starts left of the chart's box (overflow toward the start is clipped, and scrollWidth does not count it).
    session: session ? { width: session.getBoundingClientRect().width, cut: session.querySelector('i') !== null && session.querySelector('i').getBoundingClientRect().left < session.getBoundingClientRect().left - 0.5 } : null,
  });
  } catch (e) {
    document.getElementById('result').textContent = JSON.stringify({ error: String(e) });
  }
}, 300);
</script>
`;

/** One Chrome run of `file`: the measurement, or a problem line. */
function measureIn(file, scale, where) {
  const profile = mkdtempSync(path.join(work, 'profile-'));
  const run = spawnSync(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    `--user-data-dir=${profile}`, `--window-size=${String(WINDOW)},900`, `--force-device-scale-factor=${String(scale)}`,
    '--virtual-time-budget=3000', '--dump-dom', pathToFileURL(file).href,
  ], { encoding: 'utf8', timeout: 60_000 });
  rmSync(profile, { recursive: true, force: true });
  if (run.error !== undefined) return { problem: `${where}: Chrome did not run: ${run.error.message}` };
  const match = /<pre id="result">([^<]*)<\/pre>/.exec(run.stdout ?? '');
  if (match === null || match[1] === '') return { problem: `${where}: no measurement (chrome exit ${String(run.status)})` };
  const text = match[1].replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  let result;
  try {
    result = JSON.parse(text);
  } catch (e) {
    return { problem: `${where}: the measurement is not JSON (${e instanceof Error ? e.message : String(e)}): ${text.slice(0, 120)}` };
  }
  if (typeof result.error === 'string') return { problem: `${where}: the measuring script failed: ${result.error}` };
  return { result };
}

/** The checks every run makes. */
function checkRun(result, width, scale, where) {
  if (result.viewport !== WINDOW) problems.push(`${where}: Chrome rendered a ${String(result.viewport)}px viewport, not ${String(WINDOW)}px`);
  if (Math.abs(result.pageWidth - width) > EPS) problems.push(`${where}: the page is ${String(result.pageWidth)}px wide, not ${String(width)}px`);
  if (result.ratio !== scale) problems.push(`${where}: Chrome rendered at device pixel ratio ${String(result.ratio)}, not ${String(scale)}`);
  if (result.charts !== 7) problems.push(`${where}: ${String(result.charts)} charts, expected 7`);
  const wantRows = tasks.map((t) => Math.min(ROW_BARS, t.activity.bars.length));
  if (JSON.stringify(result.rowBars) !== JSON.stringify(wantRows)) problems.push(`${where}: Activity charts draw ${JSON.stringify(result.rowBars)} bars, expected ${JSON.stringify(wantRows)} (at most ${String(ROW_BARS)})`);
  const narrow = width <= NARROW;
  if (result.noteShown === narrow) problems.push(`${where}: the Note column is ${result.noteShown ? 'shown' : 'hidden'} at ${String(width)}px; it hides at ${String(NARROW)}px or less`);
  if (result.labelShown === narrow) problems.push(`${where}: the state labels are ${result.labelShown ? 'shown' : 'hidden'} at ${String(width)}px; narrow pages show the icon only`);
  if (result.pastCount > 0) problems.push(`${where}: ${String(result.pastCount)} elements reach past the page's right edge (sideways scroll), e.g. ${result.past.join(', ')}`);
  if (result.wideTables > 0) problems.push(`${where}: ${String(result.wideTables)} task tables scroll sideways`);
  result.widths.forEach((w, i) => { if (Math.abs(w - BAR) > EPS) problems.push(`${where}: bar ${String(i)} is ${String(w)}px wide, expected ${String(BAR)}`); });
  result.heights.forEach((b, i) => {
    if (b.idle && Math.abs(b.h - IDLE) > EPS) problems.push(`${where}: idle bar ${String(i)} is ${String(b.h)}px tall, expected ${String(IDLE)}`);
    if (!b.idle && b.h < MIN_BAR - EPS) problems.push(`${where}: worked bar ${String(i)} is ${String(b.h)}px tall, less than ${String(MIN_BAR)}`);
  });
  if (!result.heights.some((b) => b.idle) || !result.heights.some((b) => !b.idle)) problems.push(`${where}: the charts need idle and worked bars`);
  result.gaps.forEach((g, i) => { if (Math.abs(g - GAP) > EPS) problems.push(`${where}: gap ${String(i)} is ${String(g)}px, expected ${String(GAP)}`); });
  if (result.boxes.length !== 4) problems.push(`${where}: ${String(result.boxes.length)} task times rows, expected 4`);
  result.boxes.forEach((b, i) => {
    if (b.times < 0) problems.push(`${where}: task ${String(i)} has no times row`);
    else if (b.times > b.chart + TIMES_SLACK + EPS) problems.push(`${where}: task ${String(i)} times row is ${String(b.times)}px, its chart ${String(b.chart)}px`);
  });
  if (result.groupTimes !== 3) problems.push(`${where}: ${String(result.groupTimes)} group times, expected 3`);
  if (result.meterWidth < MIN_METER) problems.push(`${where}: meter is ${String(result.meterWidth)}px wide, expected at least ${String(MIN_METER)}`);
  if (result.session === null) problems.push(`${where}: no session chart in the meter row`);
  else if (result.session.width > result.rowWidth * MAX_CHART_SHARE + EPS) {
    problems.push(`${where}: the session chart is ${String(result.session.width)}px of a ${String(result.rowWidth)}px row, more than ${String(MAX_CHART_SHARE * 100)}%`);
  }
}

/**
 * The VS Code sidebar: the built webview bundle (`pnpm build` writes it) in a page with a fake VS Code host, fed one
 * session with tasks and tool calls, its card open. Its head-line, open-card and task charts must keep the same bar
 * rules as the page, at the sidebar's own width.
 */
const SIDEBAR_BUNDLE = new URL('../packages/webview-agent-view/dist/agent-view.js', import.meta.url);
const SIDEBAR_WIDTHS = [300, 220];

function sidebarHarness() {
  if (!existsSync(SIDEBAR_BUNDLE)) fail('no packages/webview-agent-view/dist/agent-view.js: run pnpm build first');
  const bundle = readFileSync(SIDEBAR_BUNDLE, 'utf8');
  if (bundle.includes('</script')) fail('the sidebar bundle holds </script; it cannot be inlined');
  const MIN = 60_000;
  const now = Math.floor(Date.now() / MIN) * MIN;
  const m0 = now / MIN - 50;
  // Every third minute idle; worked minutes from 1 to 40 calls, so the least worked bar is tiny next to the most.
  const detail = Array.from({ length: 50 }, (_, i) => i).filter((i) => i % 3 !== 2).map((i) => ({ minute: m0 + i, kinds: { editing: i === 0 ? 40 : 1 + (i % 4) }, agents: 0 }));
  const session = {
    id: 's1', kind: 'session', sessionId: 's1', name: 'Chart bars', repo: { name: 'repo', root: '/r' }, place: { kind: 'branch', name: 'main', path: '/r' },
    startedAt: m0 * MIN, lastStepAt: now - 5_000, toolCalls: 3, errors: 0, recentSteps: ['Edit: a.ts'], activity: [], currentStep: 'Edit: a.ts',
    taskList: [
      { id: '1', subject: 'Write the parser', state: 'running', since: now - 40 * MIN, reviewRounds: 0, startedAt: now - 40 * MIN },
      { id: '2', subject: 'Install deps', state: 'done', since: now - 45 * MIN, reviewRounds: 0, startedAt: (m0 + 1) * MIN, endedAt: now - 45 * MIN, doneAt: now - 45 * MIN },
    ],
    timeline: { working: [[m0, m0 + 49]], waiting: [], detail },
  };
  const state = { agents: { s1: session }, history: [], today: { day: '', shipped: 0, failed: 0, agentMs: 0 }, sources: { s1: 'hook' }, pids: {}, turnEnded: {}, kinds: {} };
  const messages = [
    { type: 'state', state, setup: null, connected: true, answerFromView: false, nowMs: now, setupHiddenAt: null, readyAcknowledged: false, setupCommands: [], legacyCommands: [], quietAfterMs: 25_000, badge: null, extras: { actions: {}, openers: {}, avatars: {}, stats: [] }, archived: {} },
    { type: 'ui', ui: { grouping: 'repo', order: 'needs', filter: '', pinned: [], expanded: ['s1'], collapsedRepos: [] } },
  ];
  return (width) => `<!DOCTYPE html>
<meta charset="utf-8">
<style>html { width: ${String(width)}px; } body { margin: 0; }</style>
<pre id="result"></pre>
<script>window.acquireVsCodeApi = () => ({ postMessage() {} });</script>
<script type="module">${bundle}</script>
<script type="module">
for (const m of ${JSON.stringify(messages)}) window.postMessage(m, '*');
setTimeout(() => {
  try {
    const charts = [...document.querySelectorAll('.achart .bars')].map((b) => ({ variant: b.parentElement.className, slots: [...b.querySelectorAll(':scope > .bs')].map((s) => s.getBoundingClientRect()) }));
    const heights = [...document.querySelectorAll('.achart .bs > i.b')].map((i) => ({ idle: i.classList.contains('idle'), h: i.getBoundingClientRect().height }));
    document.getElementById('result').textContent = JSON.stringify({
      viewport: window.innerWidth, ratio: window.devicePixelRatio, pageWidth: document.documentElement.getBoundingClientRect().width,
      variants: charts.map((c) => c.variant), bars: charts.map((c) => c.slots.length),
      widths: charts.flatMap((c) => c.slots.map((r) => r.width)),
      gaps: charts.flatMap((c) => c.slots.slice(1).map((r, k) => r.left - c.slots[k].right)),
      heights,
    });
  } catch (e) {
    document.getElementById('result').textContent = JSON.stringify({ error: String(e) });
  }
}, 300);
</script>
`;
}

/** The checks of every sidebar run. */
function checkSidebar(result, width, scale, where) {
  if (result.viewport !== WINDOW) problems.push(`${where}: Chrome rendered a ${String(result.viewport)}px viewport, not ${String(WINDOW)}px`);
  if (Math.abs(result.pageWidth - width) > EPS) problems.push(`${where}: the sidebar is ${String(result.pageWidth)}px wide, not ${String(width)}px`);
  if (result.ratio !== scale) problems.push(`${where}: Chrome rendered at device pixel ratio ${String(result.ratio)}, not ${String(scale)}`);
  for (const variant of ['mini', 'full', 'task']) {
    if (!result.variants.some((v) => v.split(' ').includes(variant))) problems.push(`${where}: no ${variant} chart in the sidebar`);
  }
  result.widths.forEach((w, i) => { if (Math.abs(w - BAR) > EPS) problems.push(`${where}: sidebar bar ${String(i)} is ${String(w)}px wide, expected ${String(BAR)}`); });
  result.gaps.forEach((g, i) => { if (Math.abs(g - GAP) > EPS) problems.push(`${where}: sidebar gap ${String(i)} is ${String(g)}px, expected ${String(GAP)}`); });
  result.heights.forEach((b, i) => {
    if (b.idle && Math.abs(b.h - IDLE) > EPS) problems.push(`${where}: sidebar idle bar ${String(i)} is ${String(b.h)}px tall, expected ${String(IDLE)}`);
    if (!b.idle && b.h < MIN_BAR - EPS) problems.push(`${where}: sidebar worked bar ${String(i)} is ${String(b.h)}px tall, less than ${String(MIN_BAR)}`);
  });
  if (!result.heights.some((b) => b.idle) || !result.heights.some((b) => !b.idle)) problems.push(`${where}: the sidebar charts need idle and worked bars`);
}

if (CHROME === undefined) {
  console.log('check:bars skipped: no Chrome');
  process.exit(0);
}

const work = mkdtempSync(path.join(tmpdir(), 'herd-check-bars-'));
const problems = [];
let runs = 0;
try {
  // No outside fonts: the check makes no network request.
  let page = replaceOnce(template, /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>\n?/, '');
  page = replaceEvery(page, '__TITLE__', 'Chart bars');
  page = replaceEvery(page, '__SUBTITLE__', 'repo · main');
  page = replaceOnce(page, '<script>', `${fakeDb}<script>`) + measure;
  /** The harness at a page width, with an extra harness-only rule. The served page has neither. */
  const harness = (name, width, extra = '') => {
    const file = path.join(work, `${name}.html`);
    writeFileSync(file, afterHeadStyle(page, `\n<style>html { width: ${String(width)}px; } ${extra}</style>`));
    return file;
  };
  const squeezeFile = harness('squeeze', SQUEEZE_WIDTH, `.meter-row { width: ${String(SQUEEZE_ROW)}px; }`);

  for (const width of WIDTHS) {
    for (const scale of SCALES) {
      runs += 1;
      const where = `width ${String(width)} scale ${String(scale)}`;
      const { result, problem } = measureIn(harness(`width-${String(width)}`, width), scale, where);
      if (problem !== undefined) problems.push(problem);
      else checkRun(result, width, scale, where);
    }
  }
  for (const scale of SCALES) {
    runs += 1;
    const where = `squeeze (meter row ${String(SQUEEZE_ROW)}px) scale ${String(scale)}`;
    const { result, problem } = measureIn(squeezeFile, scale, where);
    if (problem !== undefined) {
      problems.push(problem);
      continue;
    }
    checkRun(result, SQUEEZE_WIDTH, scale, where);
    // The squeeze rule really narrowed the meter row: otherwise the cut check below proves nothing.
    if (Math.abs(result.rowWidth - SQUEEZE_ROW) > EPS) problems.push(`${where}: the meter row is ${String(result.rowWidth)}px wide, not ${String(SQUEEZE_ROW)}px`);
    if (result.session !== null && !result.session.cut) problems.push(`${where}: the session chart was not cut, so the squeeze did not happen`);
  }
  const sidebar = sidebarHarness();
  for (const width of SIDEBAR_WIDTHS) {
    const file = path.join(work, `sidebar-${String(width)}.html`);
    writeFileSync(file, sidebar(width));
    for (const scale of SCALES) {
      runs += 1;
      const where = `sidebar width ${String(width)} scale ${String(scale)}`;
      const { result, problem } = measureIn(file, scale, where);
      if (problem !== undefined) problems.push(problem);
      else checkSidebar(result, width, scale, where);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (problems.length > 0) {
  for (const p of problems) console.log(p);
  process.exit(1);
}
console.log(`check:bars passed: ${String(runs)} runs (page widths ${WIDTHS.join(', ')} in a ${String(WINDOW)}px window, a ${String(SQUEEZE_ROW)}px meter row squeeze, and the VS Code sidebar at ${SIDEBAR_WIDTHS.join(', ')}px; scales ${SCALES.join(', ')}; viewport and pixel ratio confirmed), session chart at most ${String(MAX_CHART_SHARE * 100)}% of its row, every bar ${String(BAR)}px, every gap ${String(GAP)}px, every idle bar ${String(IDLE)}px and every worked bar at least ${String(MIN_BAR)}px tall, meter at least ${String(MIN_METER)}px, every times row within ${String(TIMES_SLACK)}px of its chart, Activity charts at most ${String(ROW_BARS)} bars, Note column hidden at ${String(NARROW)}px or less, no sideways scroll at any width`);
