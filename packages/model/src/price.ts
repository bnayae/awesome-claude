/**
 * Rough $ per token, one blended rate per model version group. An estimate, not a bill.
 * Source: the claude-api skill model table (cached 2026-11-03), $ per 1M tokens (input / output).
 * Blend: 3 input : 1 output, so rate = (3 * input + output) / 4. Cache prices are not modelled.
 * More specific ids come first; the first substring match wins.
 */
const blend = (inputPerM: number, outputPerM: number): number => (3 * inputPerM + outputPerM) / 4 / 1_000_000;

const RATES: readonly (readonly [match: string, dollarsPerToken: number])[] = [
  ['opus-5-5', blend(4, 20)],
  ['opus', blend(5, 25)], // Opus 5 and 4.x
  ['sonnet-4', blend(3, 15)],
  ['sonnet', blend(2, 10)], // Sonnet 5 and 5.5
  ['haiku-4', blend(1, 5)],
  ['haiku', blend(0.1, 0.5)], // Haiku 5.5
];

export function estimateCost(model: string | undefined, tokens: number | undefined): number | undefined {
  if (model === undefined || tokens === undefined) return undefined;
  const name = model.toLowerCase();
  const rate = RATES.find(([match]) => name.includes(match));
  return rate === undefined ? undefined : tokens * rate[1];
}
