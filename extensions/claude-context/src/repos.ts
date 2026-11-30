import { fleetHome, readServiceInfo, verifiedHealth } from '@fleet/fleet-service';
import { isFleetState, isRecord, type FleetState } from '@fleet/model';

/** Repository roots of running and ended agents, first seen first. */
export function repoRoots(state: Pick<FleetState, 'agents' | 'history'>): string[] {
  const roots = new Set<string>();
  for (const agent of [...Object.values(state.agents), ...state.history]) roots.add(agent.repo.root);
  roots.delete('');
  return [...roots];
}

/**
 * Repository roots from a running Fleet service. Reads the service file and checks the service
 * with `verifiedHealth` first; never starts Fleet. Any problem gives an empty list.
 */
export async function fleetRepos(env: NodeJS.ProcessEnv): Promise<string[]> {
  const info = readServiceInfo(fleetHome(env));
  if (info === null || (await verifiedHealth(info, 1_000)) === null) return [];
  try {
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/snapshot`, { headers: { 'x-fleet-token': info.token }, signal: AbortSignal.timeout(2_000) });
    const body: unknown = res.ok ? await res.json() : null;
    const state = isRecord(body) ? body['state'] : undefined;
    return isFleetState(state) ? repoRoots(state) : [];
  } catch {
    return [];
  }
}
