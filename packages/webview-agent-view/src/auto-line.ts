/** The countdown line under a question that automation may answer: a calm ring, the words, and `I'll answer`. */
import { AUTO_WAIT_WORDS, waitTooltip, type AutoLine } from '@herd/model';
import { html, nothing, type TemplateResult } from 'lit';
import { guard } from 'lit/directives/guard.js';
import { keyed } from 'lit/directives/keyed.js';
import { repeat } from 'lit/directives/repeat.js';
import { cssom } from './card.js';

/** How long the button waits for the wait to end before it works again: no answer to the press comes back to the view. */
export const HOLD_AGAIN_MS = 5_000;

export interface AutoLineView {
  readonly line: AutoLine;
  readonly nowMs: number;
  /** Counts the jumps of the clock (a sleep): the ring is drawn again at its new place. */
  readonly clockJumps: number;
  readonly pressed: boolean;
  readonly onHold: () => void;
}

/**
 * CSS moves the ring. Its place is set once for each span, from the clock of the message that is drawn, so the redraw of
 * every second does not touch it. A new span needs a new element: a running animation would not start again.
 */
function ring({ line: { waitId, startsAt, endsAt }, nowMs, clockJumps }: AutoLineView): unknown {
  const key = [waitId, startsAt, endsAt, clockJumps].join(' ');
  return keyed(key, guard([key], () => html`<span class="auto-spin" ${cssom({ '--ring-ms': `${String(endsAt - startsAt)}ms`, '--ring-at': `${String(startsAt - nowMs)}ms` })}><svg class="auto-ring" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="6"/><circle class="arc" cx="7" cy="7" r="6" pathLength="100"/></svg></span>`));
}

export function autoLineRow(view: AutoLineView): TemplateResult {
  const { line, nowMs, pressed, onHold } = view;
  // Not `disabled` after a press: that would drop the keyboard focus.
  return html`<div class="auto-wait ${line.over ? 'gone' : ''}">
    <span class="auto-say" title=${(line.over ? undefined : waitTooltip(line.endsAt, nowMs)) ?? nothing}>${ring(view)}<span class="auto-text">${AUTO_WAIT_WORDS.line}</span></span>
    <button class="auto-hold" type="button" data-act="auto-hold" aria-disabled=${pressed ? 'true' : nothing} @click=${onHold}>${AUTO_WAIT_WORDS.hold}</button>
  </div>`;
}

/**
 * What a screen reader hears: the words once for each wait. A reader announces only what is added to a region that is
 * already there, so the view draws this one always, also with no waits. The visible words are in rows that come and go.
 */
export function autoLineStatus(waitIds: readonly string[]): TemplateResult {
  return html`<div class="said" role="status" aria-atomic="false">${repeat(waitIds, (id) => id, () => html`<div>${AUTO_WAIT_WORDS.line}</div>`)}</div>`;
}
