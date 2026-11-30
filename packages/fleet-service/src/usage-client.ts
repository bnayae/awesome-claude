import { isRecord, parseUsageDays, type UsageDays } from '@fleet/model';
import type { ServiceInfo } from './discovery.js';

/**
 * Reads `GET /usage` from a running service. Null on 404 (an older service), a bad body,
 * a timeout or any error: callers treat that as "no usage". Never throws.
 */
export async function fetchUsage(info: ServiceInfo, timeoutMs: number): Promise<UsageDays | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/usage`, {
      headers: { 'x-fleet-token': info.token },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (!isRecord(body) || !isRecord(body['days'])) return null;
    return parseUsageDays(body['days']);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
