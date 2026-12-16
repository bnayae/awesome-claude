// A real-browser check of the task page charts: every bar is 3px wide with a 1px gap,
// at any window width and device scale, and the meter keeps room beside the session chart.
// Node built-ins only. It never starts, stops or contacts a Herd service: the page gets a fixed fake db.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME = process.env.CHROME_PATH ?? [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find((p) => existsSync(p));

const WIDTHS = [1400, 980, 700, 480, 360];
const SCALES = [1, 2];
const BAR = 3;
const GAP = 1;
const MIN_METER = 40;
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

// Every task has times, so each one draws a chart with its times row under it. The dated time sits under a 24-bar chart.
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
  const gaps = charts.flatMap((rs) => rs.slice(1).map((r, k) => r.left - rs[k].right));
  const meter = document.getElementById('meter');
  const boxes = [...document.querySelectorAll('.act-box')].map((b) => ({
    chart: b.querySelector('.act') ? b.querySelector('.act').getBoundingClientRect().width : 0,
    times: b.querySelector('.act-times') ? b.querySelector('.act-times').getBoundingClientRect().width : -1,
  }));
  const groupTimes = document.querySelectorAll('section h2 .gtime').length;
  document.getElementById('result').textContent = JSON.stringify({ charts: charts.length, bars: charts.map((c) => c.length), widths, gaps, meterWidth: meter ? meter.getBoundingClientRect().width : 0, boxes, groupTimes });
  } catch (e) {
    document.getElementById('result').textContent = JSON.stringify({ error: String(e) });
  }
}, 300);
</script>
`;

if (CHROME === undefined) {
  console.log('check:bars skipped: no Chrome');
  process.exit(0);
}

const work = mkdtempSync(path.join(tmpdir(), 'herd-check-bars-'));
const problems = [];
let runs = 0;
try {
  // No outside fonts: the check makes no network request.
  const page = template
    .replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>\n?/, '')
    .replaceAll('__TITLE__', 'Chart bars')
    .replaceAll('__SUBTITLE__', 'repo · main')
    .replace('<script>', `${fakeDb}<script>`)
    + measure;
  const file = path.join(work, 'harness.html');
  writeFileSync(file, page);
  const url = pathToFileURL(file).href;

  for (const width of WIDTHS) {
    for (const scale of SCALES) {
      runs += 1;
      const where = `width ${String(width)} scale ${String(scale)}`;
      const profile = mkdtempSync(path.join(work, 'profile-'));
      const run = spawnSync(CHROME, [
        '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
        `--user-data-dir=${profile}`, `--window-size=${String(width)},900`, `--force-device-scale-factor=${String(scale)}`,
        '--virtual-time-budget=3000', '--dump-dom', url,
      ], { encoding: 'utf8', timeout: 60_000 });
      rmSync(profile, { recursive: true, force: true });
      const match = /<pre id="result">([^<]*)<\/pre>/.exec(run.stdout ?? '');
      if (match === null || match[1] === '') {
        problems.push(`${where}: no measurement (chrome exit ${String(run.status)})`);
        continue;
      }
      const result = JSON.parse(match[1].replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>'));
      if (typeof result.error === 'string') {
        problems.push(`${where}: the measuring script failed: ${result.error}`);
        continue;
      }
      if (result.charts !== 7) problems.push(`${where}: ${String(result.charts)} charts, expected 7`);
      result.widths.forEach((w, i) => { if (Math.abs(w - BAR) > EPS) problems.push(`${where}: bar ${String(i)} is ${String(w)}px wide, expected ${String(BAR)}`); });
      result.gaps.forEach((g, i) => { if (Math.abs(g - GAP) > EPS) problems.push(`${where}: gap ${String(i)} is ${String(g)}px, expected ${String(GAP)}`); });
      if (result.boxes.length !== 4) problems.push(`${where}: ${String(result.boxes.length)} task times rows, expected 4`);
      result.boxes.forEach((b, i) => {
        if (b.times < 0) problems.push(`${where}: task ${String(i)} has no times row`);
        else if (b.times > b.chart + TIMES_SLACK + EPS) problems.push(`${where}: task ${String(i)} times row is ${String(b.times)}px, its chart ${String(b.chart)}px`);
      });
      if (result.groupTimes !== 3) problems.push(`${where}: ${String(result.groupTimes)} group times, expected 3`);
      if (result.meterWidth < MIN_METER) problems.push(`${where}: meter is ${String(result.meterWidth)}px wide, expected at least ${String(MIN_METER)}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (problems.length > 0) {
  for (const p of problems) console.log(p);
  process.exit(1);
}
console.log(`check:bars passed: ${String(runs)} runs (widths ${WIDTHS.join(', ')}; scales ${SCALES.join(', ')}), every bar ${String(BAR)}px, every gap ${String(GAP)}px, meter at least ${String(MIN_METER)}px, every times row within ${String(TIMES_SLACK)}px of its chart`);
