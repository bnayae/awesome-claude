// Shared by the hook scripts. Node built-ins only: the plugin runs without an install step.
import { spawn } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';

export function herdHome() {
  const fromEnv = process.env.HERD_HOME;
  return fromEnv ? fromEnv : path.join(homedir(), '.claude-herd');
}

/** @returns {{ port: number, token: string, answerKey: string } | null} */
export function readServiceInfo() {
  try {
    const info = JSON.parse(readFileSync(path.join(herdHome(), 'service.json'), 'utf8'));
    return typeof info.port === 'number' && typeof info.token === 'string' && typeof info.answerKey === 'string' ? info : null;
  } catch {
    return null;
  }
}

export async function readStdin() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

/** POSTs to the service. Resolves with the response, or null on any failure or timeout. */
export async function post(route, body, timeoutMs, extraHeaders = {}) {
  const info = readServiceInfo();
  if (info === null) return null;
  try {
    return await fetch(`http://127.0.0.1:${info.port}${route}`, {
      method: 'POST',
      headers: { 'x-herd-token': info.token, 'content-type': 'application/json', ...extraHeaders },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return null;
  }
}

/** How long a question may wait for a rule: the longest wait of a rule (600 s) and some time to spare. The hook's own limit is 630 s. */
export const RULE_WAIT_MS = 620_000;
/** How soon the service must send its headers. It sends them at once, also when the answer takes minutes. */
const HEADERS_WAIT_MS = 5_000;
/** The longest time a timer takes: a longer one would run at once. */
const MAX_TIMER_MS = 2_147_483_647;

/** A wait in ms from the environment, for tests. A bad value gives the default: it must not skip the request. */
export function waitFrom(name, defaultMs) {
  const asked = Number(process.env[name] ?? defaultMs);
  return Number.isFinite(asked) && asked > 0 && asked <= MAX_TIMER_MS ? asked : defaultMs;
}

/**
 * As `post`, for an answer that may take minutes: `fetch` gives up when no headers came for 300 s.
 * `headersWaitMs`: gives up when no headers came by then. A service that hangs must not hold the session.
 * Resolves with the status and the whole body as text, or null on any failure or timeout.
 * @returns {Promise<{ status: number, text: string } | null>}
 */
export function postAndWait(route, body, timeoutMs, extraHeaders = {}, headersWaitMs = HEADERS_WAIT_MS) {
  const info = readServiceInfo();
  if (info === null) return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: info.port,
        path: route,
        method: 'POST',
        headers: { 'x-herd-token': info.token, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...extraHeaders },
        signal: AbortSignal.timeout(timeoutMs),
      },
      (res) => {
        clearTimeout(noHeaders);
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { text += chunk; });
        res.on('error', () => { resolve(null); });
        res.on('close', () => { resolve(res.complete ? { status: res.statusCode ?? 0, text } : null); });
      },
    );
    const noHeaders = setTimeout(() => { req.destroy(new Error('no headers')); }, Math.min(headersWaitMs, timeoutMs));
    req.on('error', () => { resolve(null); });
    req.end(body);
  });
}

/** A new nonce for one request: a signed answer counts for that request only. */
export function newNonce() {
  return randomBytes(16).toString('hex');
}

/**
 * True when `sig` signs `text` for this nonce with the answer key from the 0600 service file.
 * The request token goes over the wire, so it must not be the signing key (see signAnswer).
 */
export function isSigned(nonce, text, sig) {
  const info = readServiceInfo();
  if (info === null || typeof sig !== 'string') return false;
  const expected = Buffer.from(createHmac('sha256', info.answerKey).update(`${nonce}:${text}`).digest('hex'));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Prints one JSON value. Resolves once it is written: the rest of a long one would be lost at the exit. */
export function print(value) {
  return new Promise((resolve) => { process.stdout.write(JSON.stringify(value), () => { resolve(); }); });
}

/** Tells Claude, on this hook event, that a rule answered. Prints nothing for a reply without a signed note. */
export async function printNote(event, nonce, reply) {
  const note = reply?.note;
  if (typeof note !== 'string' || !isSigned(nonce, `note:${note}`, reply.sig)) return;
  await print({ hookSpecificOutput: { hookEventName: event, additionalContext: note } });
}

/** This plugin's version from `.claude-plugin/plugin.json`. `'0.0.0'` on any error. */
export function ownVersion() {
  try {
    const manifest = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', '.claude-plugin', 'plugin.json'), 'utf8'));
    return typeof manifest?.version === 'string' ? manifest.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Compares dotted 3-part versions. Non-numeric parts count as 0. */
function compareVersions(a, b) {
  const pa = a.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const pb = b.split('.').map((p) => Number.parseInt(p, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

/**
 * Asks the service in `info` for its health. Resolves with the reported version (`'0.0.0'` when
 * it sends none), `'slow'` when no answer came within `timeoutMs`, or null when it does not
 * answer or the answer is not Herd's: a Herd health answer is a JSON object with a numeric
 * `protocol`. Another program on a dead service's port is never asked to shut down.
 */
async function healthVersion(info, timeoutMs) {
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/health`, { headers: { 'x-herd-token': info.token }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    if (typeof body !== 'object' || body === null || typeof body.protocol !== 'number') return null;
    return typeof body.version === 'string' ? body.version : '0.0.0';
  } catch (error) {
    return error instanceof Error && error.name === 'TimeoutError' ? 'slow' : null;
  }
}

const CHECK_WAIT_MS = 1000;
const STOP_WAIT_MS = 1000;

/**
 * Starts the bundled service detached when it is not running (spike S6). A running service with an
 * older version than this plugin, or none, is asked to stop first; a newer one stays. Asks again
 * for up to 1 s while the health check times out, then waits up to 1 s for an old service to stop,
 * never for the new one to start.
 */
export async function startServiceIfDown() {
  const script = path.join(import.meta.dirname, '..', 'bin', 'herd-service.cjs');
  if (!existsSync(script)) return;
  // `/shutdown` only ever goes to the port and token in service.json.
  const info = readServiceInfo();
  if (info !== null) {
    // A slow answer on a loaded machine is not a dead service: counted as dead, the old service
    // keeps running and the new one finds it alive and leaves.
    const checkDeadline = Date.now() + CHECK_WAIT_MS;
    let version = await healthVersion(info, 300);
    while (version === 'slow' && Date.now() < checkDeadline) version = await healthVersion(info, 300);
    if (version === 'slow') version = null;
    if (version !== null) {
      if (compareVersions(version, ownVersion()) >= 0) return;
      try {
        await fetch(`http://127.0.0.1:${info.port}/shutdown`, { method: 'POST', headers: { 'x-herd-token': info.token }, signal: AbortSignal.timeout(300) });
      } catch {
        // It may already be gone: the wait below finds out.
      }
      const deadline = Date.now() + STOP_WAIT_MS;
      while (Date.now() < deadline && (await healthVersion(info, 200)) !== null) await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  spawn(process.execPath, [script], { detached: true, stdio: 'ignore' }).unref();
}
