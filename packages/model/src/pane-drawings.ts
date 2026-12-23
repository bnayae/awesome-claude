// Drawings for the Herd pane: pure functions that give SVG text. The pane cannot read the sidebar's CSS,
// so what the sidebar's `.ring`, `.rt` and `.rf` rules give is written into the SVG itself, from the same tokens.
import type { ActivityLevels, BarMarks } from './activity-chart.js';
import { AGENT_STATE_GLYPH, AGENT_STATE_TONE, agentStateTitle, CHART, chartEndText, chartLabel, formatClock, GLYPH, INK, type Palette, RING } from './design-tokens.js';
import type { AgentState } from './state.js';

/** An image for the pane: SVG text, its alt text and its size in pixels. */
export interface Drawing {
  readonly source: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
}

/** The states whose icon shows the share of tasks done as a ring. */
const RING_STATES: readonly AgentState[] = ['running', 'near', 'quiet'];

const GLYPH_SIZE = 11;
const MARK_SIZE = 8;

/** The state icon of a session: a ring for the share of tasks done, the state glyph inside, the wait mark when it waits. */
export function stateIconSvg(
  state: AgentState,
  tasks: { readonly done: number; readonly total: number } | undefined,
  palette: Palette,
  glyphInside: boolean,
): Drawing {
  const tone = palette[AGENT_STATE_TONE[state]];
  const center = String(RING.box / 2);
  const ring = tasks !== undefined && tasks.total > 0 && RING_STATES.includes(state) ? tasks : undefined;
  const parts: string[] = [];
  if (ring !== undefined) {
    const circle = `cx="${center}" cy="${center}" r="${String(RING.radius)}" fill="none" stroke-width="${String(RING.stroke)}"`;
    const dash = `${((ring.done / ring.total) * RING.length).toFixed(1)} ${String(RING.length)}`;
    parts.push(
      `<g transform="rotate(-90 ${center} ${center})">`,
      `<circle ${circle} stroke="${INK.line}"/>`,
      `<circle ${circle} stroke="${tone}" stroke-linecap="round" stroke-dasharray="${dash}"/>`,
      '</g>',
    );
  }
  if (glyphInside) {
    parts.push(
      `<text x="${center}" y="${center}" fill="${tone}" font-size="${String(GLYPH_SIZE)}" text-anchor="middle" dominant-baseline="central">${AGENT_STATE_GLYPH[state]}</text>`,
    );
    if (state === 'needs-you') {
      parts.push(
        `<text x="${String(RING.box)}" y="${String(MARK_SIZE)}" font-size="${String(MARK_SIZE)}" text-anchor="end">${GLYPH.waitMark}</text>`,
      );
    }
  }
  const size = String(RING.box);
  const alt = ring === undefined ? agentStateTitle(state) : `${agentStateTitle(state)}, ${String(ring.done)} of ${String(ring.total)} tasks done`;
  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${parts.join('')}</svg>`,
    alt,
    width: RING.box,
    height: RING.box,
  };
}

/** A pixel size for SVG text: at most 2 decimals. */
const px = (n: number): string => String(Math.round(n * 100) / 100);

/**
 * The activity chart of a session or task, drawn as the sidebar's `.achart` is: one bar per level, from the bottom, a
 * wait mark under a bar where the session waited for you, and up to `CHART.maxDots` agent dots over a bar. The height is the
 * sidebar's (border box): it holds the band under the bars, and with `marks` given the dot band above them, so the bars keep one scale.
 * `mini` keeps the newest `CHART.taskBars` bars and the marks of those bars. Null without bars.
 */
export function activityChartSvg(
  chart: ActivityLevels | undefined,
  variant: 'mini' | 'full',
  marks: readonly BarMarks[] | undefined,
  nowMs: number,
  palette: Palette,
): Drawing | null {
  if (chart === undefined || chart.bars.length === 0) return null;
  const skip = variant === 'mini' ? Math.max(0, chart.bars.length - CHART.taskBars) : 0;
  const levels = chart.bars.slice(skip);
  const shownMarks = marks?.slice(skip);
  const height = variant === 'mini' ? CHART.miniPx : CHART.fullPx;
  const width = levels.length * CHART.barPx + (levels.length - 1) * CHART.gapPx;
  const top = shownMarks === undefined ? 0 : CHART.dotBandPx;
  const floor = height - CHART.barPx;
  const room = floor - top;
  const parts: string[] = [];
  levels.forEach((level, i) => {
    const x = i * (CHART.barPx + CHART.gapPx);
    const barHeight = level > 0 ? Math.max(CHART.minBarPx, (room * Math.round(Math.min(1, level) * 100)) / 100) : CHART.idlePx;
    const fill = level > 0 ? palette.run : INK.line;
    parts.push(`<rect x="${px(x)}" y="${px(floor - barHeight)}" width="${String(CHART.barPx)}" height="${px(barHeight)}" fill="${fill}"/>`);
    const mark = shownMarks?.[i];
    if (mark === undefined) return;
    if (mark.waiting) {
      parts.push(
        `<rect x="${px(x)}" y="${px(floor + CHART.waitGapPx)}" width="${String(CHART.barPx)}" height="${String(CHART.waitMarkPx)}" fill="${palette.review}"/>`,
      );
    }
    const dots = Math.min(mark.agents, CHART.maxDots);
    const rowWidth = dots * CHART.barPx + (dots - 1) * CHART.gapPx;
    for (let d = 0; d < dots; d++) {
      const cx = x + CHART.barPx / 2 - rowWidth / 2 + d * (CHART.barPx + CHART.gapPx) + CHART.barPx / 2;
      parts.push(`<circle cx="${px(cx)}" cy="${px(CHART.barPx / 2)}" r="${px(CHART.barPx / 2)}" fill="${INK.dim}"/>`);
    }
  });
  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}" viewBox="0 0 ${String(width)} ${String(height)}">${parts.join('')}</svg>`,
    alt: chartLabel(formatClock(chart.fromMs, nowMs), chartEndText(chart.toMs, nowMs), chart.barMinutes),
    width,
    height,
  };
}
