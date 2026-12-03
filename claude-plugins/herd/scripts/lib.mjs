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

/** Starts the bundled service detached when it is not running (spike S6). Does not wait for it. */
export async function startServiceIfDown() {
  const script = path.join(import.meta.dirname, '..', 'bin', 'herd-service.cjs');
  if (!existsSync(script)) return;
  const info = readServiceInfo();
  if (info !== null) {
    try {
      const res = await fetch(`http://127.0.0.1:${info.port}/health`, { headers: { 'x-herd-token': info.token }, signal: AbortSignal.timeout(300) });
      if (res.ok) return;
    } catch {
      // Not running: start it below.
    }
  }
  spawn(process.execPath, [script], { detached: true, stdio: 'ignore' }).unref();
}
