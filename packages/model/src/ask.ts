import { isRecord, str, type JsonRecord } from './guards.js';

/** What Claude asks the user on the monitor page. */
export type AskSpec =
  | { readonly kind: 'choice'; readonly question: string; readonly detail?: string; readonly options: readonly string[] }
  | { readonly kind: 'approval'; readonly question: string; readonly detail?: string; readonly link?: string }
  | { readonly kind: 'text'; readonly question: string; readonly detail?: string };

export type AskAnswer =
  | { readonly kind: 'choice'; readonly choice: string }
  /** The user wrote their own answer in place of an option. */
  | { readonly kind: 'choice'; readonly other: string }
  | { readonly kind: 'approval'; readonly decision: 'approve' }
  | { readonly kind: 'approval'; readonly decision: 'reject'; readonly reason: string }
  | { readonly kind: 'text'; readonly text: string };

/** An open ask on a session. Lives in memory only. */
export interface Ask {
  readonly id: string;
  readonly spec: AskSpec;
  /** Epoch milliseconds. */
  readonly openedAt: number;
}

const QUESTION_MAX = 500;
const DETAIL_MAX = 2000;
const OPTIONS_MIN = 2;
const OPTIONS_MAX = 6;
const OPTION_MAX = 80;
const LINK_MAX = 512;
/** Longest typed answer or reject reason the service takes. */
export const ANSWER_MAX = 4000;

function within(value: string, min: number, max: number): boolean {
  return value.length >= min && value.length <= max;
}

/** A missing key is fine (`undefined`); a present key must be a string of at most `max` characters. */
function optionalText(record: JsonRecord, key: string, max: number): string | undefined | null {
  if (record[key] === undefined) return undefined;
  const value = str(record, key);
  return value !== undefined && value.length <= max ? value : null;
}

function parseOptions(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length < OPTIONS_MIN || value.length > OPTIONS_MAX) return null;
  const labels: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !within(item, 1, OPTION_MAX)) return null;
    labels.push(item);
  }
  return labels;
}

/** Parses the body of an ask request, or null when it breaks the shape or a limit. */
export function parseAskSpec(json: unknown): AskSpec | null {
  if (!isRecord(json)) return null;
  const question = str(json, 'question');
  if (question === undefined || !within(question, 1, QUESTION_MAX)) return null;
  const detail = optionalText(json, 'detail', DETAIL_MAX);
  if (detail === null) return null;
  const base = detail === undefined ? { question } : { question, detail };
  switch (str(json, 'kind')) {
    case 'choice': {
      const options = parseOptions(json['options']);
      return options === null ? null : { kind: 'choice', ...base, options };
    }
    case 'approval': {
      const link = optionalText(json, 'link', LINK_MAX);
      if (link === null) return null;
      return { kind: 'approval', ...base, ...(link === undefined ? {} : { link }) };
    }
    case 'text':
      return { kind: 'text', ...base };
    default:
      return null;
  }
}

/** Parses the user's answer to an ask. The answer must fit the spec it answers. */
export function parseAskAnswer(json: unknown, spec: AskSpec): AskAnswer | null {
  if (!isRecord(json) || str(json, 'kind') !== spec.kind) return null;
  switch (spec.kind) {
    case 'choice': {
      if ('choice' in json) {
        const choice = str(json, 'choice');
        return choice !== undefined && spec.options.includes(choice) ? { kind: 'choice', choice } : null;
      }
      const other = str(json, 'other');
      return other !== undefined && within(other, 1, ANSWER_MAX) ? { kind: 'choice', other } : null;
    }
    case 'approval': {
      const decision = str(json, 'decision');
      if (decision === 'approve') return { kind: 'approval', decision };
      const reason = str(json, 'reason');
      return decision === 'reject' && reason !== undefined && reason.length <= ANSWER_MAX ? { kind: 'approval', decision, reason } : null;
    }
    case 'text': {
      const text = str(json, 'text');
      return text !== undefined && within(text, 1, ANSWER_MAX) ? { kind: 'text', text } : null;
    }
  }
}
