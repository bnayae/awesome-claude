import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  AGENT_STATE_TONE,
  CHART,
  formatClock,
  formatSpan,
  GLYPH,
  PAGE_TOKEN_MARKERS,
  PALETTE,
  TASK_STATE_LABEL,
  TASK_STATE_TONE,
  TIME_FIXTURES,
} from './design-tokens.js';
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

  test('session states: tones', () => {
    expect(AGENT_STATE_TONE).toEqual({ running: 'run', near: 'ok', 'needs-you': 'review', quiet: 'wait', idle: 'wait', shipped: 'ok', failed: 'block' });
  });

  test('chart sizes and glyphs', () => {
    expect(CHART).toEqual({ barPx: 3, gapPx: 1, taskBars: 24, sessionBars: 60, sizeStepsMin: [1, 2, 5, 10, 15, 30] });
    expect(GLYPH).toEqual({ cell: '■', waitMark: '▾' });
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

  test.each(TIME_FIXTURES)('$kind $text', (f) => {
    expect(f.kind === 'clock' ? formatClock(f.ms, f.nowMs) : formatSpan(f.ms)).toBe(f.text);
  });
});

/** Every palette hex, lower case. */
const PALETTE_HEX: readonly string[] = [...Object.values(PALETTE.dark), ...Object.values(PALETTE.light)];

function filesUnder(dir: string, skip: readonly string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (skip.includes(full)) return [];
    if (entry.isDirectory()) return filesUnder(full, skip);
    return /\.(ts|tsx|mjs|js|css|html)$/.test(entry.name) ? [full] : [];
  });
}

function paletteHexIn(text: string): string[] {
  const lower = text.toLowerCase();
  return PALETTE_HEX.filter((hex) => new RegExp(`${hex}(?![0-9a-f])`).test(lower));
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

describe('no surface keeps its own copy of a palette colour', () => {
  test('sidebar and mod sources (outside the generated lib)', () => {
    const files = [
      ...filesUnder(path.join(ROOT, 'packages/webview-agent-view/src'), []),
      ...filesUnder(path.join(ROOT, 'claude-plugins/herd/hooks'), [path.join(ROOT, 'claude-plugins/herd/hooks/lib')]),
    ];
    expect(files.length).toBeGreaterThan(5);
    const found = files.flatMap((file) => paletteHexIn(readFileSync(file, 'utf8')).map((hex) => `${path.relative(ROOT, file)}: ${hex}`));
    expect(found).toEqual([]);
  });

  test('the page, outside its generated token blocks', () => {
    expect(paletteHexIn(pageOutsideTokens())).toEqual([]);
  });
});
