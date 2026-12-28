/** The card and the list of the automatic answers of a session, shared by the page, the sidebar and the Herd pane. Pure functions. */
import type { Agent, AutoContinue, OldAutoContinue } from './agent.js';
import { drawableText } from './auto-rules-api.js';
import { isRecord, num, str } from './guards.js';
import { isTaskNotification } from './hook-event.js';
import { PROMPT_MAX } from './prompt-excerpt.js';

/** The service knows an undo by the prompt that the hook reports, so it must fit in there whole. */
export const UNDO_TEXT_MAX = PROMPT_MAX;
/** More cards would push the rest of the view away. */
export const ANSWER_CARDS_MAX = 3;
/** The longest question, and the longest answer, that the undo message repeats: both fit into `UNDO_TEXT_MAX`. */
const QUOTE_MAX = 1_800;

export const ANSWER_WORDS = {
  title: 'Answered for you',
  close: 'Close',
  closeHint: 'Close. The answer stays.',
  undo: 'Undo',
  send: 'Undo and ask me again',
  copy: 'Copy the message',
  keep: 'Keep the answer',
  label: 'This goes to Claude. Change it if you like.',
  copyLabel: "Copy this into Claude's chat. Change it if you like.",
  copied: "Copied. Paste it into Claude's chat.",
  noCommand: 'It must not start with /.',
  notSent: 'Could not send. Try again.',
  notCopied: 'Could not copy it.',
  undoing: 'Undoing',
  undone: 'Undone',
  recent: 'Recent answers',
} as const;

/** What the views read of an answer. */
type Given = Omit<AutoContinue, 'scope' | 'kind'>;
type Old = Omit<OldAutoContinue, 'scope'>;
interface Answers {
  readonly autoContinues?: readonly (Given | Old)[];
}

/**
 * Words of Claude inside a message that counts as the owner's. They cannot end their quote, hide a character, or name a
 * file: Claude Code reads the file of an `@path` in a prompt.
 */
function quote(text: string): string {
  const safe = text.trim().split(/\r?\n/).map(drawableText).join('\n').replace(/["\u201C-\u201F]/g, "'").replace(/@(?=\S)/g, '@ ');
  // The cut must not leave half a surrogate pair.
  return `"${safe.length > QUOTE_MAX ? `${safe.slice(0, QUOTE_MAX).replace(/[\uD800-\uDBFF]$/, '')}…` : safe}"`;
}

/** The message that an undo sends to Claude. The owner may change it first. */
export function undoText(question: string, answer: string): string {
  return `Stop. I do not agree with this answer: ${quote(answer)} (question: ${quote(question)}).\nUndo the work that used it. Tell me if something cannot be undone.\nThen ask me the question again.`;
}

/** True when the text can go to Claude as an undo. Claude Code takes one that starts with `/` for a command. */
export function isUndoText(text: string): boolean {
  const start = text.trimStart();
  return start !== '' && !start.startsWith('/') && !isTaskNotification(start) && text.length <= UNDO_TEXT_MAX;
}

/** Newest first. `cards` stay until the owner closes them. `recent`: all others. */
export function answeredItems({ autoContinues = [] }: Answers): { readonly cards: readonly Given[]; readonly recent: readonly (Given | Old)[] } {
  const newest = autoContinues.toReversed();
  const cards = newest.filter((item) => item.id !== undefined).filter((item) => item.closed !== true && item.undone !== true).slice(0, ANSWER_CARDS_MAX);
  return { cards, recent: newest.filter((item) => !cards.some(({ id }) => id === item.id)) };
}

/** `It is the recommended option. Your rule: take-recommended.` */
export function answerReason({ why, ruleId }: Pick<Given, 'why' | 'ruleId'>): string {
  const said = why.trim();
  const end = said === '' || /[.!?]$/.test(said) ? '' : '.';
  return `${said}${end} Your rule: ${ruleId}.`.trimStart();
}

/** What Claude does with the answer. Undefined when its turn failed. */
export function answerProgress(session: Answers & Pick<Agent, 'stoppedAt' | 'endedAt' | 'turnStartedAt' | 'failReason' | 'autoSincePrompt'>, item: Given): string | undefined {
  if (session.failReason !== undefined) return undefined;
  const { autoContinues = [], autoSincePrompt = 0 } = session;
  // The owner's own prompt starts the count again, so an answer from before it belongs to an older turn.
  const older = autoContinues.length - autoContinues.findIndex(({ id }) => id === item.id) > autoSincePrompt;
  const finished = older || session.stoppedAt !== undefined || session.endedAt !== undefined || (session.turnStartedAt ?? 0) > item.at;
  return finished ? 'Claude finished the work' : 'Claude goes on with it';
}

/** How a view undoes an answer: through the mod, or by a message that the owner copies. Undefined: it cannot be undone, or not again. */
export type UndoWay = 'send' | 'copy';
export function undoWay({ undoReady, closedAt }: Pick<Agent, 'undoReady' | 'closedAt'>, item: Given | Old): UndoWay | undefined {
  if (closedAt !== undefined || item.id === undefined || item.undoing === true || item.undone === true) return undefined;
  return undoReady === true ? 'send' : 'copy';
}

/** What Claude does while an answer is being undone. */
export function undoingText({ answer }: Pick<Given, 'answer'>): string {
  return `Claude is undoing the work that used "${answer}"`;
}

/** One automatic answer as every view shows it. */
export interface AnswerView {
  /** None for an answer of an older service. */
  readonly id?: string;
  readonly at: number;
  readonly question: string;
  readonly answer: string;
  readonly reason: string;
  readonly state: 'given' | 'undoing' | 'undone';
  /** What Claude does with it. May be empty. */
  readonly status: string;
  readonly undo?: UndoWay;
  /** The message to start from. Set with `undo`. */
  readonly undoText?: string;
}

type AnswerSource = Parameters<typeof answerProgress>[0] & Parameters<typeof undoWay>[0];

function answerView(session: AnswerSource, item: Given | Old): AnswerView {
  const { at, question } = item;
  if (item.id === undefined) return { at, question, answer: '', reason: answerReason({ why: '', ruleId: item.ruleId }), state: 'given', status: '' };
  const view = { id: item.id, at, question, answer: item.answer, reason: answerReason(item) };
  if (item.undone === true) return { ...view, state: 'undone', status: ANSWER_WORDS.undone };
  if (item.undoing === true) return { ...view, state: 'undoing', status: undoingText(item) };
  const undo = undoWay(session, item);
  return { ...view, state: 'given', status: answerProgress(session, item) ?? '', ...(undo === undefined ? {} : { undo, undoText: undoText(question, item.answer) }) };
}

export function answerViews(session: AnswerSource): { readonly cards: readonly AnswerView[]; readonly recent: readonly AnswerView[] } {
  const { cards, recent } = answeredItems(session);
  const view = (item: Given | Old): AnswerView => answerView(session, item);
  return { cards: cards.map(view), recent: recent.map(view) };
}

export type AnswerSession = AnswerSource & Pick<Agent, 'id' | 'sessionId' | 'name'>;

/** An answer with the session it was given in. */
export interface BoardAnswer extends Pick<Agent, 'sessionId' | 'name'> {
  /** Its own over all sessions. */
  readonly key: string;
  readonly view: AnswerView;
}

export interface AnswerBoard {
  readonly cards: readonly BoardAnswer[];
  /** The answers of a session that have no card. */
  readonly recentOf: (id: string) => readonly BoardAnswer[];
}

/** The answers of a view that shows many sessions: at most `ANSWER_CARDS_MAX` cards in all, newest first. */
export function answerBoard(sessions: readonly AnswerSession[]): AnswerBoard {
  const newest = (a: BoardAnswer, b: BoardAnswer): number => b.view.at - a.view.at;
  const all = sessions.map((session) => {
    const { cards, recent } = answerViews(session);
    const { id, sessionId, name } = session;
    const place = (view: AnswerView): BoardAnswer => ({ key: `${id} ${view.id ?? `at ${String(view.at)}`}`, sessionId, name, view });
    return { id, cards: cards.map(place), recent: recent.map(place) };
  });
  const cards = all.flatMap((of) => of.cards).sort(newest).slice(0, ANSWER_CARDS_MAX);
  return {
    cards,
    recentOf: (id) => all.filter((of) => of.id === id).flatMap((of) => [...of.cards.filter((answer) => !cards.includes(answer)), ...of.recent]).sort(newest),
  };
}

function parseItem(value: unknown): Given | Old | null {
  if (!isRecord(value)) return null;
  const at = num(value, 'at');
  const ruleId = str(value, 'ruleId');
  const question = str(value, 'question');
  if (at === undefined || ruleId === undefined || question === undefined) return null;
  const id = str(value, 'id');
  const answer = str(value, 'answer');
  const why = str(value, 'why');
  if (id === undefined || id === '' || answer === undefined || why === undefined) return { at, ruleId, question };
  return { at, ruleId, question, id, answer, why, ...(value['closed'] === true ? { closed: true } : {}), ...(value['undoing'] === true ? { undoing: true } : {}), ...(value['undone'] === true ? { undone: true } : {}) };
}

/** The answers of a session in a snapshot that nobody checked. Null when it is no session. */
export function parseAnswerSession(value: unknown): AnswerSession | null {
  if (!isRecord(value) || str(value, 'kind') !== 'session') return null;
  const id = str(value, 'id');
  const sessionId = str(value, 'sessionId');
  const name = str(value, 'name');
  if (id === undefined || sessionId === undefined || name === undefined) return null;
  const items: readonly unknown[] = Array.isArray(value['autoContinues']) ? value['autoContinues'] : [];
  const numbers = { stoppedAt: num(value, 'stoppedAt'), endedAt: num(value, 'endedAt'), closedAt: num(value, 'closedAt'), turnStartedAt: num(value, 'turnStartedAt'), autoSincePrompt: num(value, 'autoSincePrompt') };
  const failReason = str(value, 'failReason');
  return {
    id, sessionId, name,
    autoContinues: items.flatMap((item) => parseItem(item) ?? []),
    ...Object.fromEntries(Object.entries(numbers).filter(([, n]) => n !== undefined)),
    ...(failReason === undefined ? {} : { failReason }),
    ...(value['undoReady'] === true ? { undoReady: true } : {}),
  };
}
