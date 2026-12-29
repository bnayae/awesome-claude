import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PartState, SetupState } from '@herd/claude-cli';
import { isHerdState, isRecord, num, parseAnswerId, parseChromeInfo, parseDays, parseOpenChoice, parseOpenPageResult, parseProfileSetting, parseSessionSensitivity, parseUndoRequest, str, type ChromeInfo, type DayKey, type DayStats, type HerdState, type OpenPageResult, type SensitivityRequest, type UndoRequest } from '@herd/model';
import type { Outgoing } from './auto-undo.js';

/** Raised on any breaking change to the messages or HTTP routes below. */
export const PROTOCOL_VERSION = 5;

/** `view` can answer permission prompts; `mod` and `status` only watch (spec 5.2: the hook waits only for a view). */
export type ClientRole = 'view' | 'mod' | 'status';
export type Behavior = 'allow' | 'deny';

/** Local monitor page URL per session id. */
export type Pages = Readonly<Record<string, string>>;

/** What an open message may choose. With no profile the service uses the default, or the only profile. */
export interface OpenChoice {
  readonly profile?: string;
  /** Store `profile` as the default. */
  readonly remember?: boolean;
}

export type ServerMessage =
  // `chrome` is left out by an older service.
  | { readonly type: 'snapshot'; readonly protocol: number; readonly state: HerdState; readonly setup: SetupState | null; readonly days: Readonly<Record<DayKey, DayStats>>; readonly pages?: Pages; readonly chrome?: ChromeInfo }
  | { readonly type: 'stats'; readonly days: Readonly<Record<DayKey, DayStats>> }
  | { readonly type: 'state'; readonly state: HerdState; readonly pages?: Pages; readonly chrome?: ChromeInfo }
  /** Sent only to the client that asked. */
  | OpenPageResult
  | {
      readonly type: 'permission';
      readonly requestId: string;
      readonly sessionId: string;
      readonly question: string;
      /** The full tool input as JSON. A view must show it before it offers Allow: the question is a cut summary. */
      readonly detail: string;
    }
  | { readonly type: 'permission-cancel'; readonly requestId: string }
  | { readonly type: 'setup'; readonly setup: SetupState }
  | { readonly type: 'stopped'; readonly sessionId: string; readonly ok: boolean; readonly message?: string };

export type ClientMessage =
  | { readonly type: 'hello'; readonly protocol: number; readonly role: ClientRole }
  | { readonly type: 'answer'; readonly requestId: string; readonly behavior: Behavior }
  | { readonly type: 'stop'; readonly sessionId: string }
  /** Open the session's claude.ai page in Chrome. No URL: the service uses the one it stored. The reply is `open-page-result`. */
  | ({ readonly type: 'open-page'; readonly sessionId: string } & OpenChoice)
  /** Store (or with `null`, clear) the default Chrome profile. No reply; the next state carries it. */
  | { readonly type: 'set-chrome-profile'; readonly profile: string | null }
  /** "I'll answer": no rule answers the question of this wait. No reply; the next state has no wait. An old wait changes nothing. */
  | { readonly type: 'auto-hold'; readonly sessionId: string; readonly waitId: string }
  /** Undoes an automatic answer. No reply; the next state shows it. */
  | ({ readonly type: 'auto-undo'; readonly sessionId: string } & UndoRequest)
  | { readonly type: 'auto-close'; readonly sessionId: string; readonly answerId: string }
  /** Changes the level of the rule behind an answer or a stop. No reply; the next state shows the level, or why it did not change. */
  | ({ readonly type: 'auto-sensitivity'; readonly sessionId: string } & SensitivityRequest);

/** The body of `POST /auto-hold` and of the `auto-hold` message. */
export function parseAutoHold(json: unknown): { readonly sessionId: string; readonly waitId: string } | null {
  if (!isRecord(json)) return null;
  const sessionId = str(json, 'sessionId') ?? '';
  const waitId = str(json, 'waitId') ?? '';
  return sessionId === '' || waitId === '' ? null : { sessionId, waitId };
}

/** The body of `POST /auto-undo` and of the `auto-undo` message. */
export function parseAutoUndo(json: unknown): ({ readonly sessionId: string } & UndoRequest) | null {
  const sessionId = isRecord(json) ? (str(json, 'sessionId') ?? '') : '';
  const undo = parseUndoRequest(json);
  return sessionId === '' || undo === null ? null : { sessionId, ...undo };
}

/** The body of `POST /auto-close` and of the `auto-close` message. */
export function parseAutoClose(json: unknown): { readonly sessionId: string; readonly answerId: string } | null {
  const sessionId = isRecord(json) ? (str(json, 'sessionId') ?? '') : '';
  const answerId = parseAnswerId(json);
  return sessionId === '' || answerId === null ? null : { sessionId, answerId };
}

export function parseClientMessage(json: unknown): ClientMessage | null {
  if (!isRecord(json)) return null;
  const type = str(json, 'type');
  if (type === 'hello') {
    const protocol = num(json, 'protocol');
    const role = str(json, 'role');
    if (protocol === undefined || (role !== 'view' && role !== 'mod' && role !== 'status')) return null;
    return { type, protocol, role };
  }
  if (type === 'stop') {
    const sessionId = str(json, 'sessionId');
    return sessionId === undefined ? null : { type, sessionId };
  }
  if (type === 'open-page') {
    const sessionId = str(json, 'sessionId');
    const choice = parseOpenChoice(json);
    return sessionId === undefined || choice === null ? null : { ...choice, sessionId };
  }
  if (type === 'set-chrome-profile') {
    const profile = parseProfileSetting(json);
    return profile === undefined ? null : { type, profile };
  }
  if (type === 'auto-hold') {
    const hold = parseAutoHold(json);
    return hold === null ? null : { type, ...hold };
  }
  if (type === 'auto-undo') {
    const undo = parseAutoUndo(json);
    return undo === null ? null : { type, ...undo };
  }
  if (type === 'auto-close') {
    const close = parseAutoClose(json);
    return close === null ? null : { type, ...close };
  }
  if (type === 'auto-sensitivity') {
    const change = parseSessionSensitivity(json);
    return change === null ? null : { type, ...change };
  }
  if (type === 'answer') {
    const requestId = str(json, 'requestId');
    const behavior = str(json, 'behavior');
    if (requestId === undefined || (behavior !== 'allow' && behavior !== 'deny')) return null;
    return { type, requestId, behavior };
  }
  return null;
}

const PART_STATES: ReadonlySet<string> = new Set(['missing', 'disabled', 'outdated', 'ready', 'unknown']);
/** A message from an older service has no `legacy`: that reads as false. */
function parseSetupState(value: unknown): SetupState | null {
  if (!isRecord(value) || !['extension', 'reporter', 'mod'].every((k) => PART_STATES.has(str(value, k) ?? ''))) return null;
  return { extension: value['extension'] as PartState, reporter: value['reporter'] as PartState, mod: value['mod'] as PartState, legacy: value['legacy'] === true };
}

function parsePages(value: unknown): Pages | undefined {
  if (!isRecord(value)) return undefined;
  const pages: Record<string, string> = {};
  for (const [id, url] of Object.entries(value)) {
    if (typeof url !== 'string') return undefined;
    pages[id] = url;
  }
  return pages;
}

/**
 * Parses a message from the service. The service is our own code, so the herd state gets a
 * shape check of its top level only; its agents are trusted as `Agent` values.
 */
export function parseServerMessage(json: unknown): ServerMessage | null {
  if (!isRecord(json)) return null;
  const type = str(json, 'type');
  const state = json['state'];
  if (type === 'snapshot' && isHerdState(state)) {
    const protocol = num(json, 'protocol');
    const setup = json['setup'];
    if (protocol === undefined) return null;
    const pages = parsePages(json['pages']);
    const chrome = parseChromeInfo(json['chrome']);
    return { type, protocol, state, setup: parseSetupState(setup), days: parseDays(json['days']), ...(pages === undefined ? {} : { pages }), ...(chrome === undefined ? {} : { chrome }) };
  }
  if (type === 'state' && isHerdState(state)) {
    const pages = parsePages(json['pages']);
    const chrome = parseChromeInfo(json['chrome']);
    return { type, state, ...(pages === undefined ? {} : { pages }), ...(chrome === undefined ? {} : { chrome }) };
  }
  if (type === 'open-page-result') return parseOpenPageResult(json);
  if (type === 'stats') return { type, days: parseDays(json['days']) };
  if (type === 'permission') {
    const requestId = str(json, 'requestId');
    const sessionId = str(json, 'sessionId');
    const question = str(json, 'question');
    const detail = str(json, 'detail');
    if (requestId === undefined || sessionId === undefined || question === undefined || detail === undefined) return null;
    return { type, requestId, sessionId, question, detail };
  }
  if (type === 'setup') {
    const setup = json['setup'];
    const parsed = parseSetupState(setup);
    return parsed === null ? null : { type, setup: parsed };
  }
  if (type === 'permission-cancel') {
    const requestId = str(json, 'requestId');
    return requestId === undefined ? null : { type, requestId };
  }
  if (type === 'stopped') {
    const sessionId = str(json, 'sessionId');
    const ok = json['ok'];
    const message = str(json, 'message');
    if (sessionId === undefined || typeof ok !== 'boolean') return null;
    return message === undefined ? { type, sessionId, ok } : { type, sessionId, ok, message };
  }
  return null;
}

/**
 * Signature of a permission answer: HMAC-SHA256 over `<nonce>:<behavior>` with the answer key.
 * The answer key never goes over the network (the request token does), so a process that took
 * over a dead service's port sees the token but still cannot sign an "allow".
 */
export function signAnswer(answerKey: string, nonce: string, behavior: Behavior): string {
  return createHmac('sha256', answerKey).update(`${nonce}:${behavior}`).digest('hex');
}

/** Signs an auto-continue for `auto.mjs`: HMAC over `<nonce>:continue:<reason>`, hex. */
export function signContinue(answerKey: string, nonce: string, reason: string): string {
  return createHmac('sha256', answerKey).update(`${nonce}:continue:${reason}`).digest('hex');
}

/** Signs the answer to a question dialog for `permission.mjs`: HMAC over `<nonce>:answer:<answers as JSON>`, hex. */
export function signDialogAnswer(answerKey: string, nonce: string, answers: Readonly<Record<string, string>>): string {
  return createHmac('sha256', answerKey).update(`${nonce}:answer:${JSON.stringify(answers)}`).digest('hex');
}

/**
 * Signs a plan approval for `permission.mjs`: HMAC over `<nonce>:approve-plan:<SHA-256 of the plan as hex>`, hex. The hook
 * takes the hash from the plan file, so the approval counts only for the text that was judged.
 */
export function signPlanApproval(answerKey: string, nonce: string, plan: string): string {
  const hash = createHash('sha256').update(plan).digest('hex');
  return createHmac('sha256', answerKey).update(`${nonce}:approve-plan:${hash}`).digest('hex');
}

/** Signs the note that a hook gives to Claude: HMAC over `<nonce>:note:<note>`, hex. */
export function signNote(answerKey: string, nonce: string, note: string): string {
  return createHmac('sha256', answerKey).update(`${nonce}:note:${note}`).digest('hex');
}

/**
 * Signs a prompt that the mod submits: HMAC over `<nonce>:<kind>:<[sessionId, answerId, text] as JSON>`, hex. The mod
 * stops a turn and speaks to Claude only for a text of the real service.
 */
export function signPrompt(answerKey: string, nonce: string, sessionId: string, { kind, answerId, text }: Outgoing): string {
  return createHmac('sha256', answerKey).update(`${nonce}:${kind}:${JSON.stringify([sessionId, answerId, text])}`).digest('hex');
}

/** Proof that a service knows the answer key: HMAC over `challenge:<challenge>`. */
export function proveChallenge(answerKey: string, challenge: string): string {
  return createHmac('sha256', answerKey).update(`challenge:${challenge}`).digest('hex');
}

export interface Health {
  readonly protocol: number;
  readonly pid: number;
  readonly version?: string;
}
/** `slow`: no answer in time. `refused`: nobody listens. `stranger`: it cannot prove that it is the service. */
export type HealthAnswer = { readonly kind: 'ok'; readonly health: Health } | { readonly kind: 'slow' | 'refused' | 'stranger' };

/**
 * Asks the service in `info` for its health with a fresh challenge, and accepts it only when it
 * proves the answer key from the 0600 file. A process that took over a dead service's port cannot.
 */
export async function askHealth(info: { port: number; token: string; answerKey: string; pid: number }, timeoutMs: number): Promise<HealthAnswer> {
  const challenge = randomBytes(16).toString('hex');
  try {
    const res = await fetch(`http://127.0.0.1:${String(info.port)}/health`, {
      headers: { 'x-herd-token': info.token, 'x-herd-challenge': challenge },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = res.ok ? await res.text() : '';
    const body = parseJson(text);
    if (!isRecord(body)) return { kind: 'stranger' };
    const protocol = num(body, 'protocol');
    const pid = num(body, 'pid');
    const proof = Buffer.from(str(body, 'proof') ?? '');
    const expected = Buffer.from(proveChallenge(info.answerKey, challenge));
    if (protocol === undefined || pid !== info.pid || proof.length !== expected.length || !timingSafeEqual(proof, expected)) return { kind: 'stranger' };
    // An older service sends no version.
    const version = str(body, 'version');
    return { kind: 'ok', health: version === undefined ? { protocol, pid } : { protocol, pid, version } };
  } catch (error) {
    return { kind: error instanceof Error && error.name === 'TimeoutError' ? 'slow' : 'refused' };
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** As `askHealth`: the health, or null when the service gave no good answer in time. */
export async function verifiedHealth(info: Parameters<typeof askHealth>[0], timeoutMs: number): Promise<Health | null> {
  const answer = await askHealth(info, timeoutMs);
  return answer.kind === 'ok' ? answer.health : null;
}
