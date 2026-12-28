import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  AGENTS_HEADING,
  AGENT_STATE_GLYPH,
  AGENT_STATE_HINT,
  AGENT_STATE_LABEL,
  AGENT_STATE_TONE,
  barSizeText,
  CHART,
  CHART_TEXT,
  CHIP_GLYPH,
  chartCssVars,
  chartEndText,
  chartLabel,
  DONE_WORD,
  formatClock,
  formatAgo,
  formatSince,
  formatSpan,
  GLYPH,
  INK,
  needsYouLine,
  projectLine,
  NOTE_MARK,
  ON_TONE,
  PAGE_TOKEN_MARKERS,
  pageTokenCss,
  pageTokenScript,
  pctDoneText,
  EXIT_WORD,
  FINISHED_AGENTS_WORDS,
  PALETTE,
  ROW_WORDS,
  STATE_ICON,
  TASK_STATE_GLYPH,
  TASK_STATE_LABEL,
  TASK_STATE_ORDER,
  FINISHED_STATES,
  TASK_STATE_TONE,
  TIME_FIXTURES,
  WAIT_LABEL,
} from './design-tokens.js';
import { isFinished, TASK_STATES } from './task-list.js';
import { barMinutesFor } from './timeline.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

describe('design tokens hold the spec section 10 values', () => {
  test('palettes', () => {
    expect(PALETTE).toEqual({
      dark: { ok: '#4cc283', run: '#6ea2ff', review: '#e0b453', fix: '#f08a62', block: '#ff7a70', wait: '#8b97a6' },
      light: { ok: '#1f8a4c', run: '#2f6fd6', review: '#8a5a00', fix: '#b4451f', block: '#b3261e', wait: '#7a8594' },
    });
  });

  test('task states: tones and labels', () => {
    expect(TASK_STATE_TONE).toEqual({ done: 'ok', running: 'run', review: 'review', fixing: 'fix', blocked: 'block', failed: 'block', pending: 'wait', skipped: 'wait' });
    expect(TASK_STATE_LABEL).toEqual({ done: 'Done', running: 'Running', review: 'In review', fixing: 'Fixing', blocked: 'Blocked', failed: 'Failed', pending: 'Pending', skipped: 'Skipped' });
  });

  test('session states: labels and the explanations the sidebar tooltip adds', () => {
    expect(AGENT_STATE_LABEL).toEqual({ running: 'Running', near: 'Near done', 'needs-you': 'Needs you', quiet: 'Quiet', idle: 'Idle', shipped: 'Shipped', failed: 'Failed' });
    expect(AGENT_STATE_HINT).toEqual({
      near: '75%+ of its tasks', 'needs-you': 'Claude waits for your answer', quiet: 'no step for a while',
      idle: 'turn ended, waiting for your prompt', shipped: 'finished successfully', failed: 'error, or stopped by you',
    });
  });

  test('finished task states: done and skipped, the one rule every surface counts by', () => {
    expect(FINISHED_STATES).toEqual(['done', 'skipped']);
    expect(TASK_STATES.filter(isFinished)).toEqual([...FINISHED_STATES]);
    expect(pageTokenScript()).toContain(`const FINISHED = ${JSON.stringify(FINISHED_STATES)};`);
  });

  test('session states: tones', () => {
    expect(AGENT_STATE_TONE).toEqual({ running: 'run', near: 'ok', 'needs-you': 'review', quiet: 'wait', idle: 'wait', shipped: 'ok', failed: 'block' });
  });

  test('session state glyphs, task state order, ink', () => {
    expect(AGENT_STATE_GLYPH).toEqual({ running: '✻', near: '✻', 'needs-you': '?', quiet: '⏸', idle: '⏸', shipped: '✓', failed: '✕' });
    expect(TASK_STATE_ORDER).toEqual(['done', 'review', 'fixing', 'running', 'blocked', 'failed', 'pending', 'skipped']);
    expect(ON_TONE).toEqual({ dark: '#11161d', light: '#ffffff' });
    expect(INK).toEqual({ nowStep: '#7aa7c7', nowLine: '#9cdcfe', badgeLabel: '#555555', badgeCount: '#3a3a3a', onBadge: '#ffffff', line: '#333', dim: '#8a8a8a' });
  });

  test('the page row of the main session: the Agents heading and the session state marks reach the page script block', () => {
    expect(AGENTS_HEADING).toBe('Agents');
    expect(pageTokenScript()).toContain(`const AGENTS_HEADING = ${JSON.stringify(AGENTS_HEADING)};`);
    expect(pageTokenScript()).toContain(`const SESSION_LABEL = ${JSON.stringify(AGENT_STATE_LABEL)};`);
    expect(pageTokenScript()).toContain(`const SESSION_ICON = ${JSON.stringify(AGENT_STATE_GLYPH)};`);
    const vars = { running: '--run', near: '--ok', 'needs-you': '--review', quiet: '--wait', idle: '--wait', shipped: '--ok', failed: '--block' };
    expect(pageTokenScript()).toContain(`const SESSION_VAR = ${JSON.stringify(vars)};`);
  });

  test('chart sizes and glyphs', () => {
    expect(CHART).toEqual({ barPx: 3, gapPx: 1, idlePx: 2, minBarPx: 3, taskBars: 24, rowBars: 12, sessionBars: 60, miniPx: 14, fullPx: 28, dotBandPx: 4, waitMarkPx: 2, waitGapPx: 1, maxDots: 3, sizeStepsMin: [1, 2, 5, 10, 15, 30] });
    expect(GLYPH).toEqual({ cell: '■', waitMark: '✋' });
  });

  test('task state icons (spec section 11), the note mark and the wait mark reach the page script block', () => {
    expect(TASK_STATE_GLYPH).toEqual({ done: '✓', running: '▶', review: '👓', fixing: '🐞', blocked: '⛔', failed: '✕', pending: '○', skipped: '⤳' });
    expect(NOTE_MARK).toBe('ⓘ');
    expect(WAIT_LABEL).toBe('Waiting for you');
    expect(pageTokenScript()).toContain(`const ICON = ${JSON.stringify(TASK_STATE_GLYPH)};`);
    expect(pageTokenScript()).toContain(`const NOTE_MARK = ${JSON.stringify(NOTE_MARK)};`);
    expect(pageTokenScript()).toContain(`const WAIT_MARK = ${JSON.stringify(GLYPH.waitMark)};`);
    expect(pageTokenScript()).toContain(`const WAIT_LABEL = ${JSON.stringify(WAIT_LABEL)};`);
    expect(pageTokenScript()).toContain(`const FINISHED_AGENTS_WORDS = ${JSON.stringify(FINISHED_AGENTS_WORDS)};`);
    expect(pageTokenScript()).toContain(`const EXIT_WORD = ${JSON.stringify(EXIT_WORD)};`);
    expect(pageTokenScript()).toContain(`const CHART = ${JSON.stringify({ taskBars: 24, rowBars: 12, sessionBars: 60 })};`);
  });

  test('the state icon halo: 1.2 px in the state tone (currentColor) at 85%, in the page style block', () => {
    expect(STATE_ICON).toEqual({ glow: 'drop-shadow(0 0 1.2px color-mix(in srgb, currentColor 85%, transparent))' });
    expect(pageTokenCss()).toContain(`:root { --state-glow: ${STATE_ICON.glow}; }`);
  });

  test('a bar with any work is always taller than the idle tick', () => {
    expect(CHART.minBarPx).toBeGreaterThan(CHART.idlePx);
  });

  test('chart size variables and texts, for the page and the sidebar', () => {
    expect(chartCssVars()).toBe('--bar: 3px; --gap: 1px; --bar-idle: 2px; --bar-min: 3px;');
    expect(CHART_TEXT).toEqual({ open: 'now', range: ' – ', join: ' · ', barSize: '1 bar = {n} min' });
    expect(barSizeText(15)).toBe('1 bar = 15 min');
    expect(chartLabel('11:00', CHART_TEXT.open, 2)).toBe('11:00 – now · 1 bar = 2 min');
    expect(pageTokenCss()).toContain(`:root { ${chartCssVars()} --session-chart: 240px; }`);
    expect(pageTokenScript()).toContain(`const CHART_TEXT = ${JSON.stringify(CHART_TEXT)};`);
  });

  test('the bar size steps come from the tokens', () => {
    const minutes = (n: number): number => n * 60_000;
    expect(barMinutesFor(minutes(60), CHART.sessionBars)).toBe(1);
    expect(barMinutesFor(minutes(61), CHART.sessionBars)).toBe(2);
    expect(barMinutesFor(minutes(30 * 60 * 3), CHART.sessionBars)).toBe(30);
  });
});

describe('time formats', () => {
  test('the fixture table covers same-day and other-day clocks, minutes-only and hours-and-minutes durations', () => {
    const texts = TIME_FIXTURES.map((f) => f.text);
    expect(texts).toEqual(expect.arrayContaining(['11:27', 'Dec 15, 23:10', '13m', '2h 05m']));
  });

  test('an age on a head line is whole minutes, and under a minute reads <1m', () => {
    expect([0, 35_000, 59_999, 60_000, 65_000, 125 * 60_000 + 5_000].map(formatSince)).toEqual(['<1m', '<1m', '<1m', '1m', '1m', '2h 05m']);
    expect(formatSince(-5_000)).toBe('<1m');
    expect([30_000, 125 * 60_000].map(formatAgo)).toEqual(['<1m ago', '2h 05m ago']);
  });

  test.each(TIME_FIXTURES)('$kind $text', (f) => {
    expect(f.kind === 'clock' ? formatClock(f.ms, f.nowMs) : formatSpan(f.ms)).toBe(f.text);
  });
});

test('the words of a row', () => {
  expect(ROW_WORDS).toEqual({ needsYou: 'needs you', waiting: 'Claude is waiting for you', monitor: 'Monitor ↗', taskPage: 'Task page on claude.ai ↗', nothing: 'Nothing reported yet.' });
  expect(CHIP_GLYPH).toEqual({ worktree: '⎇', branch: '⑂', errors: '⚠', tokens: '◔' });
  expect(pctDoneText(40)).toBe(`40% ${DONE_WORD}`);
});
test('projectLine: repo and branch; a worktree says so; empty parts leave no separator', () => {
  const line = (repo: string, kind: 'branch' | 'worktree', name: string): string => projectLine({ repo: { name: repo }, place: { kind, name } });
  expect(line('api', 'branch', 'main')).toBe('api · main');
  expect(line('api', 'worktree', 'feat/login')).toBe('api · feat/login (worktree)');
  // A worktree on a detached HEAD has no branch name.
  expect(line('api', 'worktree', '')).toBe('api · worktree');
  // A folder outside git, as many Claude Desktop sessions have.
  expect(line('notes', 'branch', '')).toBe('notes');
  expect(line('', 'branch', '')).toBe('');
});

test('needsYouLine: name, repo and the question; the waiting words without one', () => {
  expect(needsYouLine({ name: 'fix', repo: { name: 'api' }, question: 'Which scope?' })).toBe('fix · api: Which scope?');
  expect(needsYouLine({ name: 'fix', repo: { name: 'api' } })).toBe(`fix · api: ${ROW_WORDS.waiting}`);
});
test('chartEndText: now while open, the clock text of a closed span end', () => {
  const nowMs = Date.UTC(2026, 0, 15, 12, 0);
  expect(chartEndText(undefined, nowMs)).toBe(CHART_TEXT.open);
  expect(chartEndText(nowMs - 60_000, nowMs)).toBe(formatClock(nowMs - 60_000, nowMs));
});

/** Every state colour, lower case. */
const TOKEN_HEX: ReadonlySet<string> = new Set([...Object.values(PALETTE.dark), ...Object.values(PALETTE.light)]);

function filesUnder(dir: string, skip: readonly string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (skip.includes(full)) return [];
    if (entry.isDirectory()) return filesUnder(full, skip);
    return /\.(ts|tsx|mjs|js|css|html)$/.test(entry.name) ? [full] : [];
  });
}

/** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` as its three channels. */
function channels(hex: string): readonly number[] {
  const digits = hex.slice(1);
  const full = digits.length <= 4 ? digits.replace(/./g, '$&$&') : digits;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

/** A grey (or blue-grey): its channels differ by little. Neutral text, surface and border colours may stay. */
const isNeutral = (hex: string): boolean => {
  const c = channels(hex);
  return Math.max(...c) - Math.min(...c) <= 28;
};

/**
 * Hex colours a surface may not hold: any state colour, and any colour that is not neutral (tokens hold those). A VS Code theme
 * fallback (`var(--vscode-…, #hex)`) is the theme's colour, not ours, and is skipped.
 */
function forbiddenHexIn(text: string): string[] {
  const lower = text.toLowerCase().replace(/var\(--vscode-[\w-]+,\s*#[0-9a-f]{3,8}\)/g, '');
  return [...lower.matchAll(/#[0-9a-f]{3,8}\b/g)]
    .map((m) => m[0])
    .filter((hex) => [4, 5, 7, 9].includes(hex.length))
    .filter((hex) => TOKEN_HEX.has(hex) || !isNeutral(hex));
}

/** The page template without its generated token blocks. */
function pageOutsideTokens(): string {
  let page = readFileSync(path.join(ROOT, 'claude-plugins/herd/skills/monitor/assets/monitor.html'), 'utf8');
  for (const { start, end } of Object.values(PAGE_TOKEN_MARKERS)) {
    const from = page.indexOf(start);
    const to = page.indexOf(end);
    expect(from, start).toBeGreaterThanOrEqual(0);
    expect(to, end).toBeGreaterThan(from);
    page = page.slice(0, from) + page.slice(to + end.length);
  }
  return page;
}

describe('no surface keeps its own copy of a state colour', () => {
  test('the scan catches a token colour and any colour that is not neutral, and skips VS Code fallbacks', () => {
    expect(forbiddenHexIn('a { color:#8b97a6; b:#d97757; c:#555; d:#11161d; e: var(--vscode-x, #0e639c); f:#7aa7c7; }')).toEqual(['#8b97a6', '#d97757', '#7aa7c7']);
  });

  test('sidebar and mod sources (outside the generated lib)', () => {
    const files = [
      ...filesUnder(path.join(ROOT, 'packages/webview-agent-view/src'), []),
      ...filesUnder(path.join(ROOT, 'claude-plugins/herd/hooks'), [path.join(ROOT, 'claude-plugins/herd/hooks/lib')]),
    ];
    expect(files.length).toBeGreaterThan(5);
    const found = files.flatMap((file) => forbiddenHexIn(readFileSync(file, 'utf8')).map((hex) => `${path.relative(ROOT, file)}: ${hex}`));
    expect(found).toEqual([]);
  });

  test('the page, outside its generated token blocks', () => {
    expect(forbiddenHexIn(pageOutsideTokens())).toEqual([]);
  });
});
