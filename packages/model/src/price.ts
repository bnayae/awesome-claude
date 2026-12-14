/**
 * Rough $ per token, one rate per model family. An estimate, not a bill.
 * Source: the claude-api skill model table (cached 2026-11-03), input price per 1M tokens
 * of the current models: Opus 5.5 $4, Sonnet 5.5 $2, Haiku 5.5 $0.10. Output and cache
 * prices are not split out, so real cost is higher.
 */
const FAMILY_RATES: readonly (readonly [family: string, dollarsPerToken: number])[] = [
  ['opus', 4 / 1_000_000],
  ['sonnet', 2 / 1_000_000],
  ['haiku', 0.1 / 1_000_000],
];

export function estimateCost(model: string | undefined, tokens: number | undefined): number | undefined {
  if (model === undefined || tokens === undefined) return undefined;
  const name = model.toLowerCase();
  const rate = FAMILY_RATES.find(([family]) => name.includes(family));
  return rate === undefined ? undefined : tokens * rate[1];
}
