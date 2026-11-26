import { spawn } from 'node:child_process';
import { PROTOCOL_VERSION } from './protocol.js';
import { readServiceInfo, type ServiceInfo } from './discovery.js';

async function healthy(info: ServiceInfo): Promise<{ protocol: number; pid: number } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/health`, { headers: { 'x-fleet-token': info.token }, signal: AbortSignal.timeout(500) });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (typeof body !== 'object' || body === null || !('protocol' in body) || !('pid' in body)) return null;
    const { protocol, pid } = body;
    return typeof protocol === 'number' && typeof pid === 'number' ? { protocol, pid } : null;
  } catch {
    return null;
  }
}

const inFlight = new Map<string, Promise<ServiceInfo>>();

/**
 * Returns a live service, starting one when needed (spec 5.1). The service runs detached so
 * it outlives its starter (spike S6). A running service with an older protocol is asked to stop.
 */
export function ensureService(home: string, serviceScript: string, env: NodeJS.ProcessEnv = process.env, timeoutMs = 5_000): Promise<ServiceInfo> {
  const running = inFlight.get(home);
  if (running !== undefined) return running;
  const promise = start(home, serviceScript, env, timeoutMs).finally(() => inFlight.delete(home));
  inFlight.set(home, promise);
  return promise;
}

async function start(home: string, serviceScript: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<ServiceInfo> {
  const deadline = Date.now() + timeoutMs;
  let spawned = false;
  for (;;) {
    const info = readServiceInfo(home);
    const health = info === null ? null : await healthy(info);
    if (info !== null && health !== null && health.pid === info.pid) {
      if (health.protocol >= PROTOCOL_VERSION) return info;
      await fetch(`http://127.0.0.1:${String(info.port)}/shutdown`, { method: 'POST', headers: { 'x-fleet-token': info.token } }).catch(() => undefined);
    }
    if (!spawned) {
      spawned = true;
      spawn(process.execPath, [serviceScript], { detached: true, stdio: 'ignore', env: { ...env, FLEET_HOME: home } }).unref();
    }
    if (Date.now() > deadline) throw new Error(`Fleet service did not start within ${String(timeoutMs)} ms`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
