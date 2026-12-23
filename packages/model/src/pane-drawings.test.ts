import { expect, test } from 'vitest';
import { AGENT_STATE_GLYPH, AGENT_STATE_HINT, AGENT_STATE_LABEL, AGENT_STATE_TONE, GLYPH, PALETTE, RING } from './design-tokens.js';
import { stateIconSvg } from './pane-drawings.js';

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
