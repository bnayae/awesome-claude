import { isAlive } from './alive.js';
import { readServiceInfo } from './discovery.js';
import { askHealth } from './protocol.js';
import type { TakeoverReason } from './service-log.js';

export interface TakeoverTimes {
  /** For one health check. */
  readonly checkMs: number;
  /** How long a service that gives no answer keeps its place while its process lives. */
  readonly waitMs: number;
}
export const TAKEOVER_TIMES: TakeoverTimes = { checkMs: 2_000, waitMs: 12_000 };
const PAUSE_MS = 200;

export type Place =
  | { readonly kind: 'taken'; readonly pid: number }
  | { readonly kind: 'free'; readonly reason: 'first' }
  | { readonly kind: 'free'; readonly reason: TakeoverReason; readonly from: number };

/**
 * Says whether a service that just started may write the service file. One that lives on a busy computer can be silent
 * for seconds. To replace it would drop its open waits and cards, so it gets `waitMs`. The wait has an end, because
 * another program may have got the pid of a service that crashed.
 */
export async function findPlace(home: string, { checkMs, waitMs }: TakeoverTimes): Promise<Place> {
  let silent: { readonly port: number; readonly since: number } | undefined;
  for (;;) {
    const info = readServiceInfo(home);
    if (info === null) return { kind: 'free', reason: 'first' };
    if (silent?.port !== info.port) silent = { port: info.port, since: performance.now() };
    const { kind } = await askHealth(info, checkMs);
    if (kind === 'ok') return { kind: 'taken', pid: info.pid };
    // The file may name another one by now.
    if (readServiceInfo(home)?.port !== info.port) continue;
    if (!isAlive(info.pid)) return { kind: 'free', reason: 'dead', from: info.pid };
    if (kind !== 'slow') return { kind: 'free', reason: kind, from: info.pid };
    if (performance.now() - silent.since >= waitMs) return { kind: 'free', reason: 'no-answer', from: info.pid };
    await new Promise((done) => setTimeout(done, PAUSE_MS));
  }
}
