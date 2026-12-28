// A real-browser check of the task page charts: every bar is CHART.barPx wide with a CHART.gapPx gap, a worked bar is at least
// CHART.minBarPx tall (above the CHART.idlePx idle tick),
// at any window width and device scale, and the meter keeps room beside the session chart.
// Headless Chrome clamps a window narrower than about 500px, so the window is always WINDOW px wide and each run
// sets the page width with a harness-only `html { width }` rule: the layout sees that width whatever the window is.
// Each run records the viewport and device pixel ratio Chrome really used, and fails when they differ from the request.
// A squeeze run makes the meter row so narrow that the session chart must cut its oldest bars.
// Task rows: each Activity column chart keeps at most CHART.rowBars bars and shows no times under it. At 600px or less the
// Note column hides (its screen-reader copy shows); at every width (360px included) nothing on the page reaches past its
// right edge and no table scrolls sideways.
// State icons (page and sidebar): the bare glyph with the STATE_ICON halo in its state tone, no ring or disc, and the wait
// mark on the top-right corner of a waiting task's icon. Theme runs draw the page in the light and the dark palette: each
// icon takes its palette tone, which reads at 3:1 or more on the table surface.
// The sidebar's needs-you strip keeps its buttons inside it at every sidebar width, and a waiting session's row icon wears the wait mark.
// The root element carries the page background, so the whole canvas (the page edge, under a short page) is that colour.
// Node built-ins only. It never starts, stops or contacts a Herd service: the page gets a fixed fake db.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHART, GLYPH, PALETTE, TASK_STATE_TONE, WAIT_LABEL } from '../packages/model/src/design-tokens.ts';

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
/** Theme runs: these page widths (wide pill and narrow icon), each in both palettes. */
const THEME_WIDTHS = [980, 360];
/** Least contrast of a state tone on the table surface (WCAG 1.4.11, non-text). */
const MIN_CONTRAST = 3;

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

// Every task has times; a row shows none (they are in the chart tooltip). Two 24-bar charts are cut by the Activity column
// to their newest CHART.rowBars bars. The blocked task (5) waits for you. Task 2's title and note hold long unbroken words (an env
// name, a class name): they must wrap, not push the page sideways. Its row has keyboard focus, so on a narrow page its note card shows.
const tasks = [
  { id: '1', title: 'Install deps', group: 'Setup', status: 'done', note: '', order: 0, updatedAt: '2026-12-16T09:00:00.000Z', activity: chart(1), startedAt: local(0, 5), endedAt: local(0, 9) },
  { id: '2', title: 'Bump HERD_PLUGIN_VERSION', group: 'Build', status: 'running', note: 'Waiting on AbstractSingletonProxyFactoryBeanImplementationHelper', order: 1, updatedAt: '2026-12-16T09:10:00.000Z', activity: chart(3), startedAt: local(0, 10) },
  { id: '3', title: 'Long title '.repeat(19).slice(0, 200), group: 'Review', status: 'review', note: '', order: 2, updatedAt: '2026-12-16T09:20:00.000Z', activity: chart(24), startedAt: local(23, 10, 1) },
  { id: '4', title: 'Ship it', group: 'Release', status: 'fixing', note: 'Long note '.repeat(30).slice(0, 300), order: 3, updatedAt: '2026-12-16T09:30:00.000Z', activity: chart(24), startedAt: local(0, 20), endedAt: local(0, 40) },
  // The other states, with no chart, so every state icon is measured.
  // Only a blocked task waits for you (`taskWaits`), so the blocked one carries the wait mark.
  ...['blocked', 'failed', 'pending', 'skipped'].map((status, i) => ({ id: String(5 + i), title: `A ${status} task`, group: 'Release', status, note: '', order: 4 + i, updatedAt: '2026-12-16T09:40:00.000Z', ...(status === 'blocked' ? { waiting: true } : {}) })),
];
const meta = {
  title: 'Chart bars', project: 'repo · main', subtitle: 'Running',
  activity: chart(60),
  groups: [
    { name: 'Setup', activity: chart(2), startedAt: local(0, 5), endedAt: local(0, 9) },
    { name: 'Build', activity: chart(24), startedAt: local(0, 10) },
    { name: 'Review', startedAt: local(23, 10, 1) },
  ],
};

// "Collapse done tasks" is on by default: the check turns it off, so every task row (and its state icon) shows.
const fakeDb = `<script>
localStorage.setItem('task-monitor:collapse-done', '0');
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
  // The first row with a note gets keyboard focus: on a narrow page its note card shows, and is measured with the rest.
  const noted = document.querySelector('#groups tr[data-note]');
  if (noted) noted.focus();
  const charts = [...document.querySelectorAll('.act')].map((c) => [...c.querySelectorAll('i')].map((i) => i.getBoundingClientRect()));
  const widths = charts.flat().map((r) => r.width);
  const heights = [...document.querySelectorAll('.act i')].map((i) => ({ idle: i.classList.contains('idle'), h: i.getBoundingClientRect().height }));
  const gaps = charts.flatMap((rs) => rs.slice(1).map((r, k) => r.left - rs[k].right));
  const meter = document.getElementById('meter');
  const taskTimes = document.querySelectorAll('#groups .act-times, #groups .act-box').length;
  const noteSr = [...document.querySelectorAll('#groups .note-sr')].map((e) => getComputedStyle(e).display);
  // Each task's state icon: its glyph colour and filter, any ring or disc, and where its wait mark sits.
  const icons = [...document.querySelectorAll('#groups tbody .st')].map((m) => {
    const icon = m.querySelector('.st-icon');
    const g = icon.querySelector('.g');
    const wm = icon.querySelector('.wm');
    const cs = getComputedStyle(icon);
    const ir = icon.getBoundingClientRect();
    const hr = wm ? wm.getBoundingClientRect() : null;
    return {
      state: [...m.classList].find((c) => c.startsWith('s-')).slice(2),
      color: getComputedStyle(g).color, filter: getComputedStyle(g).filter,
      ring: cs.borderTopWidth !== '0px' || cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.boxShadow !== 'none',
      hand: hr ? { text: wm.textContent, dx: (hr.left + hr.width / 2) - (ir.left + ir.width / 2), dy: (hr.top + hr.height / 2) - (ir.top + ir.height / 2), filter: getComputedStyle(wm).filter } : null,
    };
  });
  const surface = getComputedStyle(document.querySelector('.tablewrap')).backgroundColor;
  // The page background: the root's own colour paints the whole canvas (size containment on the root stops the body's
  // colour from reaching it).
  const rootBg = getComputedStyle(document.documentElement).backgroundColor;
  const bodyBg = getComputedStyle(document.body).backgroundColor;
  const legend = [...document.querySelectorAll('#legend > span')].map((e) => e.textContent);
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
    charts: charts.length, bars: charts.map((c) => c.length), widths, gaps, heights, meterWidth: meter ? meter.getBoundingClientRect().width : 0, taskTimes, groupTimes,
    noteSr, icons, surface, legend, rootBg, bodyBg,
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

const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const channels = (css) => (/rgba?\(([^)]*)\)/.exec(css)?.[1] ?? '').split(',').slice(0, 3).map(Number);
function luminance([r, g, b]) {
  const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
/**
 * The halo of a computed `filter`: one 1.2px drop-shadow, its colour as 0-255 channels and its alpha. Chrome writes the
 * resolved `color-mix` as `color(srgb r g b / a)` with 0-1 channels, or as `rgba(r, g, b, a)`. Null for any other filter.
 */
function halo(filter) {
  const srgb = /^drop-shadow\(color\(srgb ([\d.]+) ([\d.]+) ([\d.]+) \/ ([\d.]+)\) 0px 0px 1\.2px\)$/.exec(filter);
  if (srgb !== null) return { rgb: srgb.slice(1, 4).map((c) => Math.round(Number(c) * 255)), alpha: Number(srgb[4]) };
  const rgba = /^drop-shadow\(rgba\((\d+), (\d+), (\d+), ([\d.]+)\) 0px 0px 1\.2px\)$/.exec(filter);
  if (rgba !== null) return { rgb: rgba.slice(1, 4).map(Number), alpha: Number(rgba[4]) };
  return null;
}
/** The filter is the STATE_ICON halo in `color`: 1.2px, the same channels, 85% alpha. */
function haloIn(filter, color) {
  const h = halo(filter);
  const want = channels(color);
  return h !== null && Math.abs(h.alpha - 0.85) < 0.01 && h.rgb.every((c, i) => Math.abs(c - want[i]) <= 1);
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The state icons of a run: each glyph in its state tone (of `theme`, when the run sets one) with the 1.2px halo in that
 * tone, no ring or disc, and the wait mark on the top-right corner of the waiting task's icon only. The legend names it.
 */
function checkIcons(result, where, theme) {
  if (result.icons.length !== tasks.length) problems.push(`${where}: ${String(result.icons.length)} state icons, expected ${String(tasks.length)}`);
  result.icons.forEach((icon, i) => {
    if (!haloIn(icon.filter, icon.color)) problems.push(`${where}: the ${icon.state} icon's filter is ${icon.filter}; expected a 1.2px drop-shadow in its own colour ${icon.color}`);
    if (icon.ring) problems.push(`${where}: the ${icon.state} icon has a ring or disc`);
    if (theme !== undefined) {
      const want = rgb(PALETTE[theme][TASK_STATE_TONE[icon.state]]);
      if (icon.color !== want) problems.push(`${where}: the ${icon.state} icon is ${icon.color}, expected the ${theme} tone ${want}`);
      const ratio = contrast(channels(icon.color), channels(result.surface));
      if (ratio < MIN_CONTRAST) problems.push(`${where}: the ${icon.state} icon reads at ${ratio.toFixed(2)}:1 on ${result.surface}, less than ${String(MIN_CONTRAST)}:1`);
    }
    const waits = tasks[i].waiting === true;
    if (waits !== (icon.hand !== null)) problems.push(`${where}: task ${tasks[i].id} ${waits ? 'waits but has no' : 'does not wait but has a'} wait mark`);
    if (icon.hand !== null) {
      if (icon.hand.text !== GLYPH.waitMark) problems.push(`${where}: the wait mark reads ${icon.hand.text}`);
      if (!(icon.hand.dx > 0 && icon.hand.dy < 0)) problems.push(`${where}: the wait mark is not on the icon's top-right corner (dx ${String(icon.hand.dx)}, dy ${String(icon.hand.dy)})`);
      if (/1\.2px/.test(icon.hand.filter)) problems.push(`${where}: the wait mark has the state halo`);
    }
  });
  if (!result.legend.some((t) => t.startsWith(`${GLYPH.waitMark}${WAIT_LABEL} `))) problems.push(`${where}: the legend has no "${WAIT_LABEL}" entry`);
}

/** The checks every run makes. `theme`: the palette the run sets, if any. */
function checkRun(result, width, scale, where, theme) {
  if (result.viewport !== WINDOW) problems.push(`${where}: Chrome rendered a ${String(result.viewport)}px viewport, not ${String(WINDOW)}px`);
  if (Math.abs(result.pageWidth - width) > EPS) problems.push(`${where}: the page is ${String(result.pageWidth)}px wide, not ${String(width)}px`);
  if (result.ratio !== scale) problems.push(`${where}: Chrome rendered at device pixel ratio ${String(result.ratio)}, not ${String(scale)}`);
  if (result.charts !== 7) problems.push(`${where}: ${String(result.charts)} charts, expected 7`);
  const wantRows = tasks.filter((t) => t.activity !== undefined).map((t) => Math.min(ROW_BARS, t.activity.bars.length));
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
  if (result.rootBg !== result.bodyBg || result.rootBg === 'rgba(0, 0, 0, 0)') {
    problems.push(`${where}: the root background is ${result.rootBg}, not the page background ${result.bodyBg}: the canvas shows a frame around the page`);
  }
  if (result.taskTimes !== 0) problems.push(`${where}: ${String(result.taskTimes)} task rows show times; a row's times are in its chart tooltip only`);
  if (result.noteSr.length !== 2) problems.push(`${where}: ${String(result.noteSr.length)} note copies for screen readers, expected 2`);
  if (result.noteSr.some((d) => (d === 'none') === narrow)) problems.push(`${where}: the note copy for screen readers is display ${result.noteSr.join(', ')}; narrow pages keep it (visually hidden), wide pages read the Note cell`);
  checkIcons(result, where, theme);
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
    // An open question: the blocked task waits for you, so its icon wears the wait mark (a running task would not).
    question: 'Which font?',
    taskList: [
      { id: '1', subject: 'Write the parser', state: 'blocked', since: now - 40 * MIN, reviewRounds: 0, startedAt: now - 40 * MIN },
      { id: '2', subject: 'Install deps', state: 'done', since: now - 45 * MIN, reviewRounds: 0, startedAt: (m0 + 1) * MIN, endedAt: now - 45 * MIN, doneAt: now - 45 * MIN },
    ],
    timeline: { working: [[m0, m0 + 49]], waiting: [], detail },
  };
  const state = { agents: { s1: session }, history: [], today: { day: '', shipped: 0, failed: 0, agentMs: 0 }, sources: { s1: 'hook' }, pids: {}, turnEnded: {}, kinds: {} };
  const messages = [
    { type: 'state', state, setup: null, connected: true, answerFromView: true, nowMs: now, setupHiddenAt: null, readyAcknowledged: false, setupCommands: [], legacyCommands: [], quietAfterMs: 25_000, badge: null, extras: { actions: {}, openers: {}, avatars: {}, stats: [] }, archived: {} },
    { type: 'ui', ui: { grouping: 'repo', order: 'needs', filter: '', pinned: [], expanded: ['s1'], collapsedRepos: [] } },
    // A permission request with answering from the view on: the strip row holds its four buttons (Allow, Deny, Monitor, Open chat).
    { type: 'permission', requestId: 'p1', sessionId: 's1', question: 'Which font?', detail: '{"command":"rm -rf dist"}' },
  ];
  return (width, theme) => `<!DOCTYPE html>
<meta charset="utf-8">
<style>html { width: ${String(width)}px; } body { margin: 0; }</style>
<pre id="result"></pre>
<script>window.acquireVsCodeApi = () => ({ postMessage() {} });${theme === 'light' ? ' document.body.classList.add("vscode-light");' : ''}</script>
<script type="module">${bundle}</script>
<script type="module">
for (const m of ${JSON.stringify(messages)}) window.postMessage(m, '*');
setTimeout(() => {
  try {
    const charts = [...document.querySelectorAll('.achart .bars')].map((b) => ({ variant: b.parentElement.className, slots: [...b.querySelectorAll(':scope > .bs')].map((s) => s.getBoundingClientRect()) }));
    const heights = [...document.querySelectorAll('.achart .bs > i.b')].map((i) => ({ idle: i.classList.contains('idle'), h: i.getBoundingClientRect().height }));
    const icons = [...document.querySelectorAll('.trow')].map((row) => {
      const icon = row.querySelector('.ic');
      const g = icon.querySelector('.g');
      const wm = icon.querySelector('.wm');
      const ir = icon.getBoundingClientRect();
      const hr = wm ? wm.getBoundingClientRect() : null;
      return { task: row.dataset.task, state: [...icon.classList].find((c) => c.startsWith('s-')).slice(2), color: getComputedStyle(g).color, filter: getComputedStyle(g).filter,
        hand: hr ? { text: wm.textContent, dx: (hr.left + hr.width / 2) - (ir.left + ir.width / 2), dy: (hr.top + hr.height / 2) - (ir.top + ir.height / 2) } : null };
    });
    const strip = document.querySelector('.strip');
    const stripButtons = strip ? [...strip.querySelectorAll('button')] : [];
    const rowIcon = document.querySelector('.rib > .l1 .ico');
    const rowMark = rowIcon ? rowIcon.querySelector('.wm') : null;
    const rr = rowIcon ? rowIcon.getBoundingClientRect() : null;
    const mr = rowMark ? rowMark.getBoundingClientRect() : null;
    document.getElementById('result').textContent = JSON.stringify({
      icons,
      strip: strip ? { buttons: stripButtons.map((b) => b.dataset.act), over: Math.max(...stripButtons.map((b) => b.getBoundingClientRect().right)) - strip.getBoundingClientRect().right } : null,
      rowHand: mr ? { text: rowMark.textContent, dx: (mr.left + mr.width / 2) - (rr.left + rr.width / 2), dy: (mr.top + mr.height / 2) - (rr.top + rr.height / 2) } : null,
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

/** The checks of every sidebar run. `theme`: the VS Code theme kind the run sets (dark when none). */
function checkSidebar(result, width, scale, where, theme = 'dark') {
  // The open card shows the blocked task (it waits: the session has a question); the done task folds away.
  if (result.icons.length !== 1) problems.push(`${where}: ${String(result.icons.length)} sidebar task rows, expected 1`);
  for (const icon of result.icons) {
    const want = rgb(PALETTE[theme][TASK_STATE_TONE[icon.state]]);
    if (icon.color !== want) problems.push(`${where}: the sidebar ${icon.state} icon is ${icon.color}, expected the ${theme} tone ${want}`);
    if (!haloIn(icon.filter, icon.color)) problems.push(`${where}: the sidebar ${icon.state} icon's filter is ${icon.filter}; expected a 1.2px drop-shadow in its own colour`);
    if (icon.hand === null || icon.hand.text !== GLYPH.waitMark) problems.push(`${where}: the waiting sidebar task ${icon.task} has no wait mark`);
    else if (!(icon.hand.dx > 0 && icon.hand.dy < 0)) problems.push(`${where}: the sidebar wait mark is not on the icon's top-right corner (dx ${String(icon.hand.dx)}, dy ${String(icon.hand.dy)})`);
  }
  // The needs-you strip: its four buttons stay inside it at the sidebar's width (they wrap; nothing is cut off).
  const wantButtons = ['allow', 'deny', 'open-monitor', 'open-chat'];
  if (result.strip === null) problems.push(`${where}: no needs-you strip in the sidebar`);
  else {
    if (result.strip.buttons.join(' ') !== wantButtons.join(' ')) problems.push(`${where}: the needs-you strip has the buttons ${result.strip.buttons.join(' ')}, expected ${wantButtons.join(' ')}`);
    if (result.strip.over > EPS) problems.push(`${where}: the needs-you strip's buttons pass its right edge by ${String(result.strip.over)}px`);
  }
  // The waiting session's row icon wears the wait mark on its top-right corner too.
  if (result.rowHand === null || result.rowHand.text !== GLYPH.waitMark) problems.push(`${where}: the waiting session's row icon has no wait mark`);
  else if (!(result.rowHand.dx > 0 && result.rowHand.dy < 0)) problems.push(`${where}: the session row's wait mark is not on the icon's top-right corner (dx ${String(result.rowHand.dx)}, dy ${String(result.rowHand.dy)})`);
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
  page = replaceEvery(page, '__PROJECT__', 'repo · main');
  page = replaceEvery(page, '__SUBTITLE__', 'Running');
  page = replaceOnce(page, '<script>', `${fakeDb}<script>`) + measure;
  /** The harness at a page width, with an extra harness-only rule and a palette (`data-theme`). The served page has neither. */
  const harness = (name, width, extra = '', theme = undefined) => {
    const file = path.join(work, `${name}.html`);
    const setTheme = theme === undefined ? '' : `\n<script>document.documentElement.dataset.theme = ${JSON.stringify(theme)};</script>`;
    writeFileSync(file, afterHeadStyle(page, `\n<style>html { width: ${String(width)}px; } ${extra}</style>${setTheme}`));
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
  for (const theme of ['light', 'dark']) {
    for (const width of THEME_WIDTHS) {
      runs += 1;
      const where = `${theme} palette width ${String(width)}`;
      const { result, problem } = measureIn(harness(`${theme}-${String(width)}`, width, '', theme), 1, where);
      if (problem !== undefined) problems.push(problem);
      else checkRun(result, width, 1, where, theme);
    }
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
  {
    runs += 1;
    const width = SIDEBAR_WIDTHS[0];
    const file = path.join(work, 'sidebar-light.html');
    writeFileSync(file, sidebar(width, 'light'));
    const where = `sidebar light theme width ${String(width)}`;
    const { result, problem } = measureIn(file, 1, where);
    if (problem !== undefined) problems.push(problem);
    else checkSidebar(result, width, 1, where, 'light');
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (problems.length > 0) {
  for (const p of problems) console.log(p);
  process.exit(1);
}
console.log(`check:bars passed: ${String(runs)} runs (page widths ${WIDTHS.join(', ')} in a ${String(WINDOW)}px window, a ${String(SQUEEZE_ROW)}px meter row squeeze, and the VS Code sidebar at ${SIDEBAR_WIDTHS.join(', ')}px; scales ${SCALES.join(', ')}; viewport and pixel ratio confirmed), session chart at most ${String(MAX_CHART_SHARE * 100)}% of its row, every bar ${String(BAR)}px, every gap ${String(GAP)}px, every idle bar ${String(IDLE)}px and every worked bar at least ${String(MIN_BAR)}px tall, meter at least ${String(MIN_METER)}px, Activity charts at most ${String(ROW_BARS)} bars with no times rows, Note column hidden at ${String(NARROW)}px or less with its screen-reader copy kept, no sideways scroll at any width; state icons with the 1.2px state-colour halo and no ring, the wait mark on the waiting task's icon corner (page and sidebar), each icon in its tone at ${String(MIN_CONTRAST)}:1 or more in the light and dark palettes (widths ${THEME_WIDTHS.join(', ')})`);
