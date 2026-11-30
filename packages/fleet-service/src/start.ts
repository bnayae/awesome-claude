import { spawn } from 'node:child_process';
import { PROTOCOL_VERSION, verifiedHealth } from './protocol.js';
import { readServiceInfo, type ServiceInfo } from './discovery.js';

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
    // Verified: only the real service can prove the answer key, so a port squatter is treated as dead.
    const health = info === null ? null : await verifiedHealth(info, 500);
    if (info !== null && health !== null) {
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
