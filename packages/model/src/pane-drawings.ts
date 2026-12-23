// Drawings for the Herd pane: pure functions that give SVG text. The pane cannot read the sidebar's CSS,
// so what the sidebar's `.ring`, `.rt` and `.rf` rules give is written into the SVG itself, from the same tokens.
import { AGENT_STATE_GLYPH, AGENT_STATE_TONE, agentStateTitle, GLYPH, INK, type Palette, RING } from './design-tokens.js';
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

const CENTER = RING.box / 2;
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
  const ring = tasks !== undefined && tasks.total > 0 && RING_STATES.includes(state) ? tasks : undefined;
  const parts: string[] = [];
  if (ring !== undefined) {
    const circle = `cx="${String(CENTER)}" cy="${String(CENTER)}" r="${String(RING.radius)}" fill="none" stroke-width="${String(RING.stroke)}"`;
    const dash = `${((ring.done / ring.total) * RING.length).toFixed(1)} ${String(RING.length)}`;
    parts.push(
      `<g transform="rotate(-90 ${String(CENTER)} ${String(CENTER)})">`,
      `<circle ${circle} stroke="${INK.line}"/>`,
      `<circle ${circle} stroke="${tone}" stroke-linecap="round" stroke-dasharray="${dash}"/>`,
      '</g>',
    );
  }
  if (glyphInside) {
    parts.push(
      `<text x="${String(CENTER)}" y="${String(CENTER)}" fill="${tone}" font-size="${String(GLYPH_SIZE)}" text-anchor="middle" dominant-baseline="central">${AGENT_STATE_GLYPH[state]}</text>`,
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
