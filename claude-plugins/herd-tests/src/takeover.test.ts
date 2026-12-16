import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const script = path.join(import.meta.dirname, '..', '..', 'herd', 'scripts', 'session-note.mjs');
const TOKEN = 'a'.repeat(64);
const INPUT = JSON.stringify({ session_id: 's1', cwd: '/r/api', hook_event_name: 'SessionStart' });

let home: string;
let fake: Server | undefined;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-takeover-'));
});

/** The service file's port, token and pid, or null. */
function serviceFile(): { port: number; token: string; pid: number } | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path.join(home, 'service.json'), 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const port = 'port' in parsed ? parsed.port : undefined;
    const token = 'token' in parsed ? parsed.token : undefined;
    const pid = 'pid' in parsed ? parsed.pid : undefined;
    return typeof port === 'number' && typeof token === 'string' && typeof pid === 'number' ? { port, token, pid } : null;
  } catch {
    return null;
  }
}

afterEach(async () => {
  // A fake that still listens was never asked to stop, so the script started nothing.
  const replaced = fake !== undefined && !fake.listening;
  fake?.closeAllConnections();
  fake?.close();
  fake = undefined;
  // Stop the real service the script started in this temp home, if any. Never one it did not start.
  const deadline = Date.now() + (replaced ? 3_000 : 0);
  let info = serviceFile();
  while ((info === null || info.pid === process.pid) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    info = serviceFile();
  }
  if (info !== null && info.pid !== process.pid) {
    await fetch(`http://127.0.0.1:${String(info.port)}/shutdown`, { method: 'POST', headers: { 'x-herd-token': info.token } }).catch(() => undefined);
  }
  rmSync(home, { recursive: true, force: true });
}, 10_000);

/** A fake service at `version`. It records each request and stops answering after `/shutdown`. */
async function fakeService(version: string): Promise<string[]> {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.method ?? ''} ${req.url ?? ''}`);
    if (req.method === 'POST' && req.url === '/shutdown') {
      res.writeHead(204).end();
      server.closeAllConnections();
      server.close();
      return;
    }
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ protocol: 3, pid: process.pid, version }));
      return;
    }
    res.writeHead(404).end();
  });
  fake = server;
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  writeFileSync(path.join(home, 'service.json'), JSON.stringify({ port: address.port, token: TOKEN, answerKey: 'b'.repeat(64), pid: process.pid, protocol: 3 }));
  return seen;
}

function run(): Promise<number | null> {
  return new Promise((resolve) => {
    // The real bundled service may start here: keep it short-lived and away from Claude.
    const env = { ...process.env, HERD_HOME: home, HERD_CLAUDE: 'false', HERD_SUMMARY: 'off', HERD_IDLE_STOP_MS: '5000' };
    const child = spawn(process.execPath, [script], { env, stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('close', (code) => { resolve(code); });
    child.stdin.end(INPUT);
  });
}

describe('session-note.mjs version takeover', () => {
  test('an older service is asked to shut down', async () => {
    const seen = await fakeService('0.0.1');
    expect(await run()).toBe(0);
    expect(seen).toContain('POST /shutdown');
  }, 15_000);

  test('a newer service is left alone', async () => {
    const seen = await fakeService('99.0.0');
    expect(await run()).toBe(0);
    expect(seen).not.toContain('POST /shutdown');
  }, 15_000);
});
