import { isFleetState } from './fleet.js';
import { isRecord, num } from './guards.js';
import { badgeStats, parseDays, type BadgeStats } from './stats.js';
import { buildView, type Counts, type Order, type RibbonModel } from './view.js';

/** The mod's choices, kept by the mod in `$.state`. */
export interface ModUi {
  readonly order: Order;
  readonly expanded: readonly string[];
}

/** What the mod pane draws (spec 6.9): the strip, compact ribbons, and the badge line. */
export interface ModViewModel {
  readonly needsYou: readonly RibbonModel[];
  readonly ribbons: readonly RibbonModel[];
  readonly counts: Counts;
  readonly badge: BadgeStats;
  /** `agents | N running | N shipped | N ✕`, the ✕ part only above zero (spec 6.5). */
  readonly badgeLine: string;
}

const MIN_PROTOCOL = 2;

/** Parses a `GET /snapshot` answer and builds the mod's view. Bad or older answers give an error to show. */
export function modView(snapshot: unknown, ui: ModUi, nowMs: number): ModViewModel | { readonly error: string } {
  if (!isRecord(snapshot)) return { error: 'the Fleet service sent no data' };
  const protocol = num(snapshot, 'protocol') ?? 0;
  if (protocol < MIN_PROTOCOL) return { error: 'the running Fleet service is too old' };
  const state = snapshot['state'];
  if (!isFleetState(state)) return { error: 'the Fleet service sent data this mod cannot read' };
  const view = buildView(state, { mode: 'sessions', grouping: 'flat', order: ui.order, filter: '', pinned: new Set() }, nowMs);
  const badge = badgeStats(state, parseDays(snapshot['days']), nowMs, 'calendar');
  const c = view.counts;
  const badgeLine = `agents | ${String(c.running)} running | ${String(c.shipped)} shipped${c.failed > 0 ? ` | ${String(c.failed)} ✕` : ''}`;
  return { needsYou: view.needsYou, ribbons: view.groups.flatMap((g) => g.ribbons), counts: c, badge, badgeLine };
}
