/**
 * The countdown line on the card of an open question that automation may answer, shared by the sidebar and the Herd pane.
 * Pure functions: a view keeps the line it drew last and gives it back.
 */
import type { Agent, AutoWait } from './agent.js';
import type { Ask } from './ask.js';
import { INK } from './design-tokens.js';
import { isRecord, num, str } from './guards.js';
import type { Drawing } from './pane-drawings.js';

export const AUTO_WAIT_WORDS = { line: 'Automation may answer', hold: "I'll answer" } as const;
/** The ring in a terminal, by the quarters that are left. */
export const AUTO_RING_GLYPHS = ['○', '◔', '◑', '◕', '●'] as const;

/** `autoWait` is not trusted: the check of a state message does not look into it. */
type WaitingAgent = Pick<Agent, 'question' | 'dialogQuestion' | 'turnQuestion' | 'ask'> & { readonly autoWait?: unknown };

function parseWait(value: unknown): AutoWait | undefined {
  if (!isRecord(value)) return undefined;
  const id = str(value, 'id');
  const openedAt = num(value, 'openedAt');
  const endsAt = num(value, 'endsAt');
  return id === undefined || openedAt === undefined || endsAt === undefined ? undefined : { id, openedAt, endsAt };
}

/** A wait does not name its question. The one of a page question starts at the very time the question opened. */
const isAskWait = (wait: AutoWait, ask: Ask | undefined): boolean => wait.openedAt === ask?.openedAt;

/**
 * The wait of the question that the session shows (`Agent.question`). None while that text is about something else: a
 * permission prompt over an open page question, or a chat question that the agent has not read yet.
 */
export function questionAutoWait(agent: WaitingAgent): AutoWait | undefined {
  const { question, dialogQuestion, turnQuestion, ask } = agent;
  const wait = parseWait(agent.autoWait);
  if (wait === undefined || question === undefined) return undefined;
  if (isAskWait(wait, ask)) return dialogQuestion !== true && question === ask?.spec.question ? wait : undefined;
  return dialogQuestion === true || question === turnQuestion?.text ? wait : undefined;
}

/** The wait of the session page's card: an open page question has the card, also while another question shows elsewhere. */
export function cardAutoWait(session: WaitingAgent | null, ask: Ask | null): AutoWait | undefined {
  if (session === null) return undefined;
  if (ask === null) return questionAutoWait(session);
  const wait = parseWait(session.autoWait);
  return wait !== undefined && isAskWait(wait, ask) ? wait : undefined;
}

export interface AutoLine {
  /** The card it belongs to. */
  readonly question: string;
  readonly waitId: string;
  /** The ring is full here and empty at `endsAt`. Not always when the question opened: see `nextAutoLine`. */
  readonly startsAt: number;
  readonly endsAt: number;
  /** The wait is over. The line shows nothing and keeps its height, so the card does not move. */
  readonly over: boolean;
}

/** The part of the ring that is left, from 1 to 0. */
export function autoLineLeft({ startsAt, endsAt }: Pick<AutoLine, 'startsAt' | 'endsAt'>, nowMs: number): number {
  return endsAt <= nowMs ? 0 : Math.min(1, (endsAt - nowMs) / (endsAt - startsAt));
}

/** `autoLineLeft` in four still steps: 4 is full, 0 is empty. */
export function autoLineStep(line: Pick<AutoLine, 'startsAt' | 'endsAt'>, nowMs: number): number {
  return Math.ceil(autoLineLeft(line, nowMs) * 4);
}

/**
 * The line of a card now, from the one drawn last. When the end moves, the ring goes on from where it is and is empty at
 * the new end, so it never jumps or fills again. The same object comes back while nothing changed.
 */
export function nextAutoLine(before: AutoLine | undefined, question: string | undefined, wait: AutoWait | undefined, nowMs: number): AutoLine | undefined {
  if (question === undefined) return undefined;
  const same = before?.question === question ? before : undefined;
  if (wait === undefined) return same === undefined || same.over ? same : { ...same, over: true };
  const { id: waitId, openedAt, endsAt } = wait;
  if (same?.waitId !== waitId) return { question, waitId, startsAt: openedAt, endsAt, over: false };
  // The same wait is back after a lost connection.
  const line = same.over ? { ...same, over: false } : same;
  if (line.endsAt === endsAt) return line;
  const left = autoLineLeft(line, nowMs);
  const startsAt = left > 0 && endsAt > nowMs ? endsAt - (endsAt - nowMs) / left : openedAt;
  return { ...line, startsAt, endsAt };
}

/** `40 s left`. Nothing once the time is over: the agent may still need a moment. */
export function waitTooltip(endsAt: number, nowMs: number): string | undefined {
  const seconds = Math.ceil((endsAt - nowMs) / 1000);
  return seconds > 0 ? `${String(seconds)} s left` : undefined;
}

const BOX = 14;
const RADIUS = 6;
const STROKE = 2;

/** The ring as an image, for a pane that cannot animate one: `step` quarters are left. */
export function waitRingSvg(step: number, alt: string): Drawing {
  const circle = `cx="7" cy="7" r="${String(RADIUS)}" fill="none" stroke="${INK.dim}" stroke-width="${String(STROKE)}"`;
  // The track is the same grey, only fainter: an image does not know whether the surface is light or dark.
  const arc = step > 0 ? `<circle ${circle} pathLength="100" stroke-dasharray="${String(step * 25)} 100" transform="rotate(-90 7 7)"/>` : '';
  const size = String(BOX);
  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle ${circle} stroke-opacity="0.3"/>${arc}</svg>`,
    alt,
    width: BOX,
    height: BOX,
  };
}
