// Shared by the hook scripts. Node built-ins only: the plugin runs without an install step.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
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
