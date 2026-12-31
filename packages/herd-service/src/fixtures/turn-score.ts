/** How the live test of the turn reader counts its runs. */
import type { TurnCard } from '@herd/model';
import type { TurnEndCase } from './turn-ends.js';

export interface Run {
  readonly turnCase: TurnEndCase;
  readonly result: TurnCard | null | Error;
  readonly ms: number;
}

const VERDICTS = ['waiting', 'next', 'done'] as const;
const NO_VERDICT = 'no verdict in the helper output';
const RIGHT_SHARE = 0.9;
const FAILED_SHARE = 0.02;

/** `failed`: the call failed or timed out. `bad`: the model gave no verdict, which is a wrong answer. */
export function verdictOf({ result }: Run): TurnEndCase['expect'] | 'bad' | 'failed' {
  if (result instanceof Error) return result.message === NO_VERDICT ? 'bad' : 'failed';
  if (result === null) return 'done';
  return result.kind === 'questions' ? 'waiting' : 'next';
}

export const isRight = (run: Run): boolean => verdictOf(run) === run.turnCase.expect;
const isFailed = (run: Run): boolean => verdictOf(run) === 'failed';
/** A sign on work that is finished. */
const isFalseCard = ({ turnCase, result }: Run): boolean => turnCase.expect === 'done' && result !== null && !(result instanceof Error);

/** Lower case words with one space around each, so that `A` is not found in `approach`. */
const words = (text: string): string => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** True when the option is one of the `offers`, or a shorter or longer form of one in the message's own words. */
function isOffered(message: string, offers: readonly string[], option: string): boolean {
  const said = words(option);
  return offers.some((label) => {
    const offer = words(label);
    if (said === offer) return true;
    const known = words(`${message} ${label}`);
    return said.trim() !== '' && (said.includes(offer) || offer.includes(said)) && said.trim().split(' ').every((word) => known.includes(` ${word} `));
  });
}

/** The options on the card that the message does not offer to their question. With another number of questions, any question of the message will do. */
export function inventedOptions({ end, options = [] }: TurnEndCase, card: TurnCard): readonly string[] {
  if (card.kind !== 'questions') return [];
  const offersOf = (at: number): readonly string[] => (card.asks.length === options.length ? options[at] : undefined) ?? options.flat();
  return card.asks.flatMap((ask, at) => ask.options.filter((option) => !isOffered(end.message, offersOf(at), option)));
}

const inventedOf = ({ turnCase, result }: Run): readonly string[] => (result === null || result instanceof Error ? [] : inventedOptions(turnCase, result));

/** What a card with the right verdict lacks. Not in the bar. */
export function gapOf(run: Run): string | undefined {
  const { result, turnCase } = run;
  if (!isRight(run) || result === null || result instanceof Error) return undefined;
  const has = (text: string, word: string): boolean => text.toLowerCase().includes(word.toLowerCase());
  const missing = (turnCase.holds ?? []).filter((word) => !has(JSON.stringify(result), word));
  const lacks = missing.length === 0 ? undefined : `not on the card: ${missing.join(', ')}`;
  if (result.kind === 'next') {
    const { suggests } = turnCase;
    if (typeof suggests !== 'string') return result.suggestion === undefined ? lacks : 'suggestion not wanted';
    return has(result.suggestion ?? '', suggests) ? lacks : 'suggestion';
  }
  const wanted = turnCase.options ?? [];
  if (result.asks.length !== wanted.length) return `${String(result.asks.length)} questions, not ${String(wanted.length)}`;
  const at = result.asks.findIndex((ask, i) => ask.options.length !== wanted[i]?.length);
  return at === -1 ? lacks : `question ${String(at + 1)} has ${String(result.asks[at]?.options.length)} options, not ${String(wanted[at]?.length)}`;
}

/** Why a set does not meet the bar. Every call counts, also a failed one. */
export function gateFaults(runs: readonly Run[]): readonly string[] {
  if (runs.length === 0) return ['no calls'];
  const total = String(runs.length);
  const failed = runs.filter(isFailed).length;
  const right = runs.filter(isRight).length;
  return [
    ...(failed / runs.length > FAILED_SHARE ? [`${String(failed)} of ${total} calls failed`] : []),
    ...(right / runs.length < RIGHT_SHARE ? [`${String(right)} of ${total} verdicts right`] : []),
    ...runs.filter(isFalseCard).map(({ turnCase }) => `card on finished work: ${turnCase.id}`),
    ...runs.flatMap((run) => inventedOf(run).map(() => `invented option: ${run.turnCase.id}`)),
  ];
}

/** The table of one set. */
export function summary(name: string, runs: readonly Run[]): string {
  const lines = VERDICTS.map((verdict) => {
    const list = runs.filter((run) => run.turnCase.expect === verdict);
    const right = list.filter(isRight).length;
    const failed = list.filter(isFailed).length;
    return `${verdict.padEnd(8)} ${[list.length, right, list.length - right - failed, failed].map((n) => String(n).padStart(6)).join(' ')}`;
  });
  const times = runs.map((run) => run.ms).toSorted((a, b) => a - b);
  return [
    `${name}: ${String(runs.length)} runs`,
    'verdict    runs  right  wrong  error',
    ...lines,
    `cards on done cases: ${String(runs.filter(isFalseCard).length)}`,
    `invented options: ${String(runs.flatMap(inventedOf).length)}`,
    `right verdict, but a gap in the card (not in the bar): ${String(runs.filter((run) => gapOf(run) !== undefined).length)}`,
    `median ms: ${String(times[Math.floor(times.length / 2)] ?? 0)}, slowest ms: ${String(times.at(-1) ?? 0)}`,
  ].join('\n');
}

/** What was not as expected, in one line. The text of a card is shown only for a tuned case: the held-out ones stay unread. */
export function problem(run: Run): readonly string[] {
  const { turnCase, result } = run;
  const gap = gapOf(run);
  const invented = inventedOf(run).length;
  if (isRight(run) && invented === 0 && gap === undefined) return [];
  const failure = result instanceof Error ? ` (${result.message})` : '';
  const text = turnCase.heldOut === true ? '' : ` ${JSON.stringify(result instanceof Error ? null : result)}`;
  return [`${turnCase.id}: ${verdictOf(run)}${failure}, not in the message: ${String(invented)}, gap: ${gap ?? 'none'}${text}`];
}
