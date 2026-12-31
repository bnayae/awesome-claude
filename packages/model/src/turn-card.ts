/** The card of a turn end that waits for the owner, and the prompt that the owner's reply becomes. Pure functions. */
import { isUndoText, safeWords } from './auto-card.js';
import { HIDDEN_CHAR } from './auto-rules.js';
import { isRecord, str } from './guards.js';

/** The texts come from a model: nobody has checked what they say. */
export interface TurnAsk {
  readonly question: string;
  readonly options: readonly string[];
}

export type TurnCard =
  /** `more`: the message held more questions than the card can. */
  | { readonly kind: 'questions'; readonly asks: readonly TurnAsk[]; readonly more?: true }
  | { readonly kind: 'next'; readonly done: string; readonly suggestion?: string };

/** `picks`: one index per ask, null for none. */
export interface TurnReply {
  readonly picks: readonly (number | null)[];
  readonly text: string;
}

/** The limits of a card. */
export const ASKS_MAX = 4;
export const OPTIONS_MAX = 6;
export const QUESTION_MAX = 300;
export const OPTION_MAX = 80;
export const DONE_MAX = 300;
export const SUGGESTION_MAX = 500;

/** The rule of `validText`, with a length of its own: a suggestion is longer than a text of a rule. */
function isModelText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= max && !HIDDEN_CHAR.test(value);
}

const listOf = (value: unknown): readonly unknown[] | undefined => (Array.isArray(value) ? value : undefined);

function parseAsk(value: unknown): TurnAsk | null {
  if (!isRecord(value)) return null;
  const question = value['question'];
  const list = listOf(value['options']);
  if (!isModelText(question, QUESTION_MAX) || list === undefined || list.length > OPTIONS_MAX) return null;
  const options = list.filter((option) => isModelText(option, OPTION_MAX));
  // Two equal options are two buttons that the owner cannot tell apart.
  return options.length === list.length && new Set(options).size === options.length ? { question, options } : null;
}

export function parseTurnCard(json: unknown): TurnCard | null {
  if (!isRecord(json)) return null;
  const kind = str(json, 'kind');
  if (kind === 'questions') {
    const list = listOf(json['asks']);
    if (list === undefined || list.length === 0 || list.length > ASKS_MAX) return null;
    const asks = list.flatMap((item) => parseAsk(item) ?? []);
    return asks.length === list.length ? { kind, asks, ...(json['more'] === true ? { more: true } : {}) } : null;
  }
  if (kind !== 'next') return null;
  const done = json['done'];
  const suggestion = json['suggestion'];
  if (!isModelText(done, DONE_MAX)) return null;
  if (suggestion === undefined) return { kind, done };
  return isModelText(suggestion, SUGGESTION_MAX) ? { kind, done, suggestion } : null;
}

/** The card in one line. */
export function cardText(card: TurnCard): string {
  if (card.kind === 'next') return card.suggestion === undefined ? 'Stage done. What is next?' : `Next step: ${card.suggestion}`;
  const [first, ...more] = card.asks;
  const question = first?.question ?? '';
  return more.length === 0 ? question : `${question} (+${String(more.length)} more)`;
}

const oneLine = (text: string): string => safeWords(text).replace(/\s+/g, ' ').trim();

/**
 * The prompt that goes to Claude. Null when nothing is chosen, a pick is not on the card, or the text cannot be sent.
 * No picks at all is good for every card: the page may answer before the card reaches it.
 */
export function replyPrompt(card: TurnCard | undefined, { picks, text }: TurnReply): string | null {
  const asks = card?.kind === 'questions' ? card.asks : [];
  if (picks.length !== 0 && picks.length !== asks.length) return null;
  const lines: string[] = [];
  for (const [at, pick] of picks.entries()) {
    if (pick === null) continue;
    const ask = asks[at];
    // An index that is not a whole number in the list gives no option.
    const option = ask?.options[pick];
    if (ask === undefined || option === undefined) return null;
    lines.push(asks.length === 1 ? oneLine(option) : `${oneLine(ask.question)} ${oneLine(option)}`);
  }
  const prompt = [lines.join('\n'), text.trim()].filter((part) => part !== '').join('\n\n');
  return isUndoText(prompt) ? prompt : null;
}
