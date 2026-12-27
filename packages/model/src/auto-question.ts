import type { AskSpec } from './ask.js';
import { isRecord, str } from './guards.js';

export interface AutoOption {
  readonly label: string;
  readonly description?: string;
}

/** One question of a dialog. */
export interface AutoItem {
  readonly question: string;
  readonly options: readonly AutoOption[];
  readonly multiSelect: boolean;
}

/** A question that Claude asks the owner. `lastMessage` of a dialog and a plan: what Claude wrote before it. */
export type AutoQuestion =
  | { readonly kind: 'chat'; readonly lastMessage: string }
  | { readonly kind: 'dialog'; readonly items: readonly AutoItem[]; readonly lastMessage?: string }
  | { readonly kind: 'plan'; readonly plan: string; readonly lastMessage?: string }
  | { readonly kind: 'page'; readonly spec: AskSpec };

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
  | { readonly kind: 'owner'; readonly question: string }
  /** Chat only: the message asks nothing. */
  | { readonly kind: 'done' };

function parseOption(value: unknown): AutoOption | null {
  if (!isRecord(value)) return null;
  const label = str(value, 'label');
  if (label === undefined || label.trim() === '') return null;
  if (value['description'] === undefined) return { label };
  const description = str(value, 'description');
  return description === undefined ? null : { label, description };
}

function parseItem(value: unknown): AutoItem | null {
  if (!isRecord(value)) return null;
  const question = str(value, 'question');
  if (question === undefined || question.trim() === '') return null;
  // The tool's own default is a single choice.
  const { options: raw, multiSelect = false } = value;
  if (typeof multiSelect !== 'boolean' || !Array.isArray(raw)) return null;
  const options = parseAll(raw, parseOption);
  return options === null ? null : { question, options, multiSelect };
}

/** Every value parsed, or null when there is none or one is bad. */
function parseAll<T>(values: readonly unknown[], parse: (value: unknown) => T | null): readonly T[] | null {
  const parsed = values.map(parse).filter((value) => value !== null);
  return parsed.length > 0 && parsed.length === values.length ? parsed : null;
}

/** The questions in the input of an `AskUserQuestion` call. Null when there is none, or when one is broken: a dialog is answered whole or not at all. */
export function parseDialogItems(toolInput: unknown): readonly AutoItem[] | null {
  if (!isRecord(toolInput) || !Array.isArray(toolInput['questions'])) return null;
  return parseAll(toolInput['questions'], parseItem);
}
