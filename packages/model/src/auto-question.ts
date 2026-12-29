import type { AskSpec } from './ask.js';
import { isRecord, str, type JsonRecord } from './guards.js';

export interface AutoOption {
  readonly label: string;
  readonly description?: string;
  /** Shown next to the options, such as a sketch or a piece of code. */
  readonly preview?: string;
}

/** One question of a dialog. */
export interface AutoItem {
  readonly question: string;
  /** The short title above the question. */
  readonly header?: string;
  readonly options: readonly AutoOption[];
  readonly multiSelect: boolean;
}

/** What Claude wrote in the same turn before `lastMessage`: blocks of text, oldest first. */
interface EarlierText {
  readonly earlier?: readonly string[];
  /** Text before `earlier` was left out. */
  readonly earlierCut?: true;
  /** The last block of `earlier` is the start of the reply that ends with the question. */
  readonly splitReply?: true;
}

/** A question that Claude asks the owner. `lastMessage` of the other kinds: what Claude wrote before it. */
export type AutoQuestion = EarlierText & (
  | { readonly kind: 'chat'; readonly lastMessage: string }
  | { readonly kind: 'dialog'; readonly items: readonly AutoItem[]; readonly lastMessage?: string }
  | { readonly kind: 'plan'; readonly plan: string; readonly lastMessage?: string }
  | { readonly kind: 'page'; readonly spec: AskSpec; readonly lastMessage?: string }
);

/** Why a question stayed with the owner. It never holds the answer that the agent planned. `word`: the risky word that stopped the answer of this rule. */
export type AutoStopReason =
  | { readonly by: 'word'; readonly word: string; readonly ruleId: string }
  | { readonly by: 'agent'; readonly why: string };

export type AutoDecision =
  | {
      readonly kind: 'answer';
      readonly ruleId: string;
      /** The chosen labels, one entry per item. Empty for a chat, a plan and a page approval. */
      readonly answers: readonly (readonly string[])[];
      /** The answer to a chat question. An `approve` rule gives none. */
      readonly text?: string;
      readonly why: string;
      readonly question: string;
    }
  | { readonly kind: 'owner'; readonly question: string; readonly stop?: AutoStopReason }
  /** Chat only: the message asks nothing. */
  | { readonly kind: 'done' };

export type AnswerDecision = Extract<AutoDecision, { readonly kind: 'answer' }>;

const OPTION_FIELDS: ReadonlySet<string> = new Set(['label', 'description', 'preview']);
const ITEM_FIELDS: ReadonlySet<string> = new Set(['question', 'header', 'options', 'multiSelect']);

/** False when the person may see text that the safety check does not know about. */
function hasOnly(record: JsonRecord, fields: ReadonlySet<string>): boolean {
  return Object.keys(record).every((key) => fields.has(key));
}

function isOptionalText(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function parseOption(value: unknown): AutoOption | null {
  if (!isRecord(value) || !hasOnly(value, OPTION_FIELDS)) return null;
  const label = str(value, 'label');
  if (label === undefined || label.trim() === '') return null;
  const { description, preview } = value;
  if (!isOptionalText(description) || !isOptionalText(preview)) return null;
  return { label, ...(description === undefined ? {} : { description }), ...(preview === undefined ? {} : { preview }) };
}

function parseItem(value: unknown): AutoItem | null {
  if (!isRecord(value) || !hasOnly(value, ITEM_FIELDS)) return null;
  const question = str(value, 'question');
  if (question === undefined || question.trim() === '') return null;
  // The tool's own default is a single choice.
  const { header, options: raw, multiSelect = false } = value;
  if (!isOptionalText(header) || typeof multiSelect !== 'boolean' || !Array.isArray(raw)) return null;
  const options = parseAll(raw, parseOption);
  return options === null ? null : { question, ...(header === undefined ? {} : { header }), options, multiSelect };
}

/** Every value parsed, or null when there is none or one is bad. */
function parseAll<T>(values: readonly unknown[], parse: (value: unknown) => T | null): readonly T[] | null {
  const parsed = values.map(parse).filter((value) => value !== null);
  return parsed.length > 0 && parsed.length === values.length ? parsed : null;
}

/** The questions in the input of an `AskUserQuestion` call. Null when there is none, or when one is broken or holds an unknown field: a dialog is answered whole or not at all. */
export function parseDialogItems(toolInput: unknown): readonly AutoItem[] | null {
  if (!isRecord(toolInput) || !Array.isArray(toolInput['questions'])) return null;
  return parseAll(toolInput['questions'], parseItem);
}
