import type { Unit } from './unit.js';

/** A plugin's own page, or for a part the page of its plugin in the same marketplace. Own units have none. */
export function webFor(unit: Unit, units: readonly Unit[]): string | undefined {
  if (unit.kind === 'plugin') return unit.web;
  if (unit.plugin === undefined) return undefined;
  return units.find((u) => u.kind === 'plugin' && u.name === unit.plugin && u.marketplace === unit.marketplace)?.web;
}
