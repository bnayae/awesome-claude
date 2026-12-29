import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { scriptEnv } from './script-env.js';

const script = path.join(import.meta.dirname, '..', '..', 'herd', 'scripts', 'tasks.mjs');
const LOST = 'Herd lost the task list (it restarted). Send every task again with id, title, group and status.\n';
const UNREADABLE = 'Herd could not read the task list. Send a JSON array like [{"id":"1","title":"...","group":"...","status":"running"}].\n';
const TASKS = [{ id: '1', title: 'Write it', group: 'Plan', status: 'running' }];
const LIST = JSON.stringify(TASKS);
const TOKEN = 'a'.repeat(64);

let home: string;
let fake: Server | undefined;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-tasks-'));
});
afterEach(() => {
  fake?.close();
  fake = undefined;
  rmSync(home, { recursive: true, force: true });
});

interface Seen { readonly url: string | undefined; readonly token: string | string[] | undefined; readonly body: string }

/** A fake service that answers every request with `status` (or never answers when `hang`). */
async function fakeService(status: number, hang = false): Promise<Seen[]> {
  const seen: Seen[] = [];
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => { body += d.toString('utf8'); });
    req.on('end', () => {
      seen.push({ url: req.url, token: req.headers['x-herd-token'], body });
      if (!hang) res.writeHead(status).end();
    });
  });
  const server = fake;
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  writeFileSync(path.join(home, 'service.json'), JSON.stringify({ port: address.port, token: TOKEN, answerKey: 'b'.repeat(64), pid: process.pid, protocol: 5 }));
  return seen;
}

function run(...args: string[]): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { env: scriptEnv(home) });
    let stdout = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
    child.on('close', (code) => { resolve({ code, stdout }); });
  });
}

describe('tasks.mjs', () => {
  test('posts the list with the token and prints nothing on 204', async () => {
    const seen = await fakeService(204);
    expect(await run('s1', LIST)).toEqual({ code: 0, stdout: '' });
    expect(seen).toEqual([{ url: '/tasks', token: TOKEN, body: JSON.stringify({ sessionId: 's1', tasks: TASKS }) }]);
  });

  test('409 prints the resend line', async () => {
    await fakeService(409);
    expect(await run('s1', LIST)).toEqual({ code: 0, stdout: LOST });
  });

  test('bad JSON prints the read line and sends nothing', async () => {
    const seen = await fakeService(204);
    expect(await run('s1', 'not json')).toEqual({ code: 0, stdout: UNREADABLE });
    expect(seen).toEqual([]);
  });

  test('400 prints the read line', async () => {
    await fakeService(400);
    expect(await run('s1', '[]')).toEqual({ code: 0, stdout: UNREADABLE });
  });

  test('404 is silent', async () => {
    await fakeService(404);
    expect(await run('s1', LIST)).toEqual({ code: 0, stdout: '' });
  });

  test('a timeout is silent', async () => {
    await fakeService(204, true);
    expect(await run('s1', LIST)).toEqual({ code: 0, stdout: '' });
  });

  test('no service is silent', async () => {
    expect(await run('s1', LIST)).toEqual({ code: 0, stdout: '' });
  });

  test('a missing argument is silent', async () => {
    const seen = await fakeService(204);
    expect(await run('s1')).toEqual({ code: 0, stdout: '' });
    expect(await run()).toEqual({ code: 0, stdout: '' });
    expect(seen).toEqual([]);
  });
});
