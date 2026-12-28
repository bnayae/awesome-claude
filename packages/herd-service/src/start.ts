import { spawn } from 'node:child_process';
import { compareVersions, HERD_PLUGIN_VERSION } from '@herd/claude-cli';
import { PROTOCOL_VERSION, verifiedHealth } from './protocol.js';
import { readServiceInfo, type ServiceInfo } from './discovery.js';

const inFlight = new Map<string, Promise<ServiceInfo>>();
const POLL_MS = 100;

/**
 * Returns a live service, starting one when needed (spec 5.1). The service runs detached so
 * it outlives its starter (spike S6). A running service with an older protocol, or an older
 * version than `ownVersion` (none counts as older), is asked to stop and replaced. A newer one stays.
 */
export function ensureService(home: string, serviceScript: string, env: NodeJS.ProcessEnv = process.env, timeoutMs = 5_000, ownVersion: string = HERD_PLUGIN_VERSION): Promise<ServiceInfo> {
  const running = inFlight.get(home);
  if (running !== undefined) return running;
  const promise = start(home, serviceScript, env, timeoutMs, ownVersion).finally(() => inFlight.delete(home));
  inFlight.set(home, promise);
  return promise;
}

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, POLL_MS));

async function start(home: string, serviceScript: string, env: NodeJS.ProcessEnv, timeoutMs: number, ownVersion: string): Promise<ServiceInfo> {
  const deadline = Date.now() + timeoutMs;
  let spawned = false;
  // The pid the service file named at the spawn. A slow health answer (over 500 ms, under load)
  // looks like a dead service, so that older service may still be running after the spawn.
  let passedOverPid: number | undefined;
  for (;;) {
    const info = readServiceInfo(home);
    // Verified: only the real service can prove the answer key, so a port squatter is treated as dead.
    const health = info === null ? null : await verifiedHealth(info, 500);
    if (info !== null && health !== null) {
      // The version rule is for a service found running. The one spawned here reports the version
      // it was built with, so after the spawn only the protocol counts (no endless replacing).
      const spawnedHere = spawned && info.pid !== passedOverPid;
      const current = spawnedHere || compareVersions(health.version ?? '0.0.0', ownVersion) >= 0;
      if (health.protocol >= PROTOCOL_VERSION && current) return info;
      await fetch(`http://127.0.0.1:${String(info.port)}/shutdown`, { method: 'POST', headers: { 'x-herd-token': info.token }, signal: AbortSignal.timeout(2_000) }).catch(() => undefined);
      // Wait until it stops answering, so the new service does not find it alive and leave.
      while (Date.now() <= deadline && (await verifiedHealth(info, 500)) !== null) await pause();
      // The service spawned before may have found this one alive and left: spawn again.
      spawned = false;
    }
    if (!spawned) {
      spawned = true;
      passedOverPid = info?.pid;
      spawn(process.execPath, [serviceScript], { detached: true, stdio: 'ignore', env: { ...env, HERD_HOME: home } }).unref();
    }
    if (Date.now() > deadline) throw new Error(`Herd service did not start within ${String(timeoutMs)} ms`);
    await pause();
  }
}
