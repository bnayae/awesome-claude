import { expect, test } from 'vitest';
import type { ActivityLevels, BarMarks } from './activity-chart.js';
import { AGENT_STATE_GLYPH, AGENT_STATE_HINT, AGENT_STATE_LABEL, AGENT_STATE_TONE, CHART, CHART_TEXT, chartLabel, formatClock, GLYPH, PALETTE, RING } from './design-tokens.js';
import { activityChartSvg, stateIconSvg } from './pane-drawings.js';

test('a running session with tasks has a ring for the share done', () => {
  const d = stateIconSvg('running', { done: 3, total: 10 }, PALETTE.dark, true);
  expect(d.width).toBe(RING.box);
  expect(d.source).toContain(`stroke-dasharray="${(0.3 * RING.length).toFixed(1)} ${String(RING.length)}"`);
  expect(d.source).toContain(PALETTE.dark[AGENT_STATE_TONE.running]);
  expect(d.source).toContain(AGENT_STATE_GLYPH.running);
  expect(d.alt).toBe('Running, 3 of 10 tasks done');
});
test.each(['needs-you', 'idle', 'shipped', 'failed'] as const)('%s has no ring', (state) => {
  expect(stateIconSvg(state, { done: 3, total: 10 }, PALETTE.dark, true).source).not.toContain('stroke-dasharray');
});
test('no tasks: no ring', () => {
  expect(stateIconSvg('running', undefined, PALETTE.dark, true).source).not.toContain('stroke-dasharray');
  expect(stateIconSvg('running', { done: 0, total: 0 }, PALETTE.dark, true).source).not.toContain('stroke-dasharray');
});
test('needs-you carries the wait mark', () => {
  expect(stateIconSvg('needs-you', undefined, PALETTE.dark, true).source).toContain(GLYPH.waitMark);
});
test('glyphInside false: the drawing holds no text', () => {
  expect(stateIconSvg('running', { done: 3, total: 10 }, PALETTE.dark, false).source).not.toContain('<text');
});
test('the alt text of a state with a hint is "Label: hint"', () => {
  expect(stateIconSvg('idle', undefined, PALETTE.dark, true).alt).toBe(`${AGENT_STATE_LABEL.idle}: ${AGENT_STATE_HINT.idle}`);
});
test.each(['running', 'near', 'quiet'] as const)('%s with tasks shows the ring', (state) => {
  expect(stateIconSvg(state, { done: 3, total: 10 }, PALETTE.dark, true).source).toContain('stroke-dasharray');
});

const chart = (bars: number[]): ActivityLevels => ({ bars, barMinutes: 2, fromMs: 0 });
test('no chart or no bars: null', () => {
  expect(activityChartSvg(undefined, 'mini', undefined, 0, PALETTE.dark)).toBeNull();
  expect(activityChartSvg(chart([]), 'mini', undefined, 0, PALETTE.dark)).toBeNull();
});
test('mini keeps the newest CHART.taskBars bars; full keeps all', () => {
  const bars = Array.from({ length: 40 }, () => 1);
  const width = (n: number): number => n * CHART.barPx + (n - 1) * CHART.gapPx;
  expect(activityChartSvg(chart(bars), 'mini', undefined, 0, PALETTE.dark)?.width).toBe(width(CHART.taskBars));
  expect(activityChartSvg(chart(bars), 'full', undefined, 0, PALETTE.dark)?.width).toBe(width(40));
});
test('an idle bar is CHART.idlePx tall; a worked bar is at least CHART.minBarPx', () => {
  const d = activityChartSvg(chart([0, 0.01]), 'mini', undefined, 0, PALETTE.dark);
  expect(d?.source).toContain(`height="${String(CHART.idlePx)}"`);
  expect(d?.source).toContain(`height="${String(CHART.minBarPx)}"`);
});
test('a waiting bar carries the review tone; a bar with subagents carries one dot', () => {
  const marks: BarMarks[] = [{ waiting: true, agents: 0 }, { waiting: false, agents: 5 }];
  const d = activityChartSvg(chart([1, 1]), 'mini', marks, 0, PALETTE.dark);
  expect(d?.source).toContain(PALETTE.dark.review);
  expect(d?.source.match(/<circle/g)?.length).toBe(1);
});
test('a bar with no subagents has no dot', () => {
  const marks: BarMarks[] = [{ waiting: false, agents: 0 }];
  expect(activityChartSvg(chart([1]), 'mini', marks, 0, PALETTE.dark)?.source).not.toContain('<circle');
});
test('mini cuts the marks like the bars, so each mark stays on its bar', () => {
  const bars = Array.from({ length: CHART.taskBars + 1 }, () => 1);
  const marks: BarMarks[] = bars.map((_, i) => ({ waiting: i === 0, agents: 0 }));
  expect(activityChartSvg(chart(bars), 'mini', marks, 0, PALETTE.dark)?.source).not.toContain(PALETTE.dark.review);
});
test('a kept wait mark stays on its own bar', () => {
  const bars = Array.from({ length: CHART.taskBars + 3 }, () => 1);
  const marks: BarMarks[] = bars.map((_, i) => ({ waiting: i === bars.length - 1, agents: 0 }));
  const source = activityChartSvg(chart(bars), 'mini', marks, 0, PALETTE.dark)?.source ?? '';
  const markX = new RegExp(`<rect x="([\\d.]+)" y="[\\d.]+" width="\\d+" height="${String(CHART.waitMarkPx)}" fill="${PALETTE.dark.review}"/>`).exec(source)?.[1];
  expect(markX).toBe(String((CHART.taskBars - 1) * (CHART.barPx + CHART.gapPx)));
});
test('the alt text is the sidebar chart label', () => {
  const c = chart([1, 1]);
  expect(activityChartSvg(c, 'full', undefined, 600_000, PALETTE.dark)?.alt).toBe(chartLabel(formatClock(0, 600_000), CHART_TEXT.open, 2));
});
test('a full session chart stays under the Svg limit', () => {
  const bars = Array.from({ length: CHART.sessionBars }, () => 1);
  const marks = bars.map(() => ({ waiting: true, agents: 9 }));
  expect(activityChartSvg(chart(bars), 'full', marks, 0, PALETTE.dark)?.source.length).toBeLessThan(131072);
});
