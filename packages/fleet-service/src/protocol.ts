import type { SetupState } from '@fleet/claude-cli';
import { isRecord, num, str, type FleetState } from '@fleet/model';

/** Raised on any breaking change to the messages or HTTP routes below. */
export const PROTOCOL_VERSION = 1;

export type ClientRole = 'view' | 'mod';
export type Behavior = 'allow' | 'deny';

export type ServerMessage =
  | { readonly type: 'snapshot'; readonly protocol: number; readonly state: FleetState; readonly setup: SetupState | null }
  | { readonly type: 'state'; readonly state: FleetState }
  | { readonly type: 'permission'; readonly requestId: string; readonly sessionId: string; readonly question: string };

export type ClientMessage =
  | { readonly type: 'hello'; readonly protocol: number; readonly role: ClientRole }
  | { readonly type: 'answer'; readonly requestId: string; readonly behavior: Behavior };

export function parseClientMessage(json: unknown): ClientMessage | null {
  if (!isRecord(json)) return null;
  const type = str(json, 'type');
  if (type === 'hello') {
    const protocol = num(json, 'protocol');
    const role = str(json, 'role');
    if (protocol === undefined || (role !== 'view' && role !== 'mod')) return null;
    return { type, protocol, role };
  }
  if (type === 'answer') {
    const requestId = str(json, 'requestId');
    const behavior = str(json, 'behavior');
    if (requestId === undefined || (behavior !== 'allow' && behavior !== 'deny')) return null;
    return { type, requestId, behavior };
  }
  return null;
}

function isFleetState(value: unknown): value is FleetState {
  return (
    isRecord(value) &&
    isRecord(value['agents']) &&
    Array.isArray(value['history']) &&
    isRecord(value['today']) &&
    isRecord(value['sources']) &&
    isRecord(value['pids'])
  );
}

const PART_STATES: ReadonlySet<string> = new Set(['missing', 'disabled', 'outdated', 'ready', 'unknown']);
function isSetupState(value: unknown): value is SetupState {
  return isRecord(value) && ['extension', 'reporter', 'mod'].every((k) => PART_STATES.has(str(value, k) ?? ''));
}

/**
 * Parses a message from the service. The service is our own code, so the fleet state gets a
 * shape check of its top level only; its agents are trusted as `Agent` values.
 */
export function parseServerMessage(json: unknown): ServerMessage | null {
  if (!isRecord(json)) return null;
  const type = str(json, 'type');
  const state = json['state'];
  if (type === 'snapshot' && isFleetState(state)) {
    const protocol = num(json, 'protocol');
    const setup = json['setup'];
    if (protocol === undefined) return null;
    return { type, protocol, state, setup: isSetupState(setup) ? setup : null };
  }
  if (type === 'state' && isFleetState(state)) return { type, state };
  if (type === 'permission') {
    const requestId = str(json, 'requestId');
    const sessionId = str(json, 'sessionId');
    const question = str(json, 'question');
    if (requestId === undefined || sessionId === undefined || question === undefined) return null;
    return { type, requestId, sessionId, question };
  }
  return null;
}
