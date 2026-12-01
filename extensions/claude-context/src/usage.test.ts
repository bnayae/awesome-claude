import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dayKey } from '@fleet/model';
import { CatalogStore, type Memento } from './store.js';
import { importTranscripts, readUsage } from './usage.js';

const DAY = 86_400_000;
const NOW = new Date(2026, 10, 30, 12).getTime();

function memento(): Memento {
  const data = new Map<string, unknown>();
  return {
    get: (key) => data.get(key),
    update: (key, value) => {
      data.set(key, JSON.parse(JSON.stringify(value)));
      return Promise.resolve();
    },
  };
}

const dirs: string[] = [];
let server: Server | undefined;
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ctx-usage-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  const s = server;
  server = undefined;
  if (s === undefined) return;
  s.closeAllConnections();
  await new Promise<void>((done) => { s.close(() => { done(); }); });
});

/** A fake Fleet: answers /health with a valid proof, and /usage with `usage` (404 when undefined). */
async function fakeFleet(usage: unknown): Promise<NodeJS.ProcessEnv> {
  const answerKey = 'key';
  const s = createServer((req, res) => {
    if (req.url === '/health') {
      const challenge = String(req.headers['x-fleet-challenge']);
      const proof = createHmac('sha256', answerKey).update(`challenge:${challenge}`).digest('hex');
      res.end(JSON.stringify({ protocol: 2, pid: 7, proof }));
    } else if (req.url === '/usage' && usage !== undefined) {
      res.end(JSON.stringify({ protocol: 2, days: usage }));
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  server = s;
  await new Promise<void>((done) => { s.listen(0, '127.0.0.1', done); });
  const address = s.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  const home = temp();
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'service.json'), JSON.stringify({ port, token: 't', answerKey, pid: 7, protocol: 2 }));
  return { FLEET_HOME: home };
}

describe('readUsage', () => {
  it('no service file gives null', async () => {
    expect(await readUsage({ FLEET_HOME: temp() }, new CatalogStore(memento()), NOW)).toBeNull();
  });

  it('service without /usage (404) gives null', async () => {
    expect(await readUsage(await fakeFleet(undefined), new CatalogStore(memento()), NOW)).toBeNull();
  });

  it('sums the last 30 days, today as day 1, and is not partial', async () => {
    const env = await fakeFleet({
      [dayKey(NOW)]: { 'skill:a': 2 },
      [dayKey(NOW - 29 * DAY)]: { 'skill:a': 1, 'mcp:x': 4 },
      [dayKey(NOW - 30 * DAY)]: { 'skill:a': 100 },
    });
    expect(await readUsage(env, new CatalogStore(memento()), NOW)).toEqual({ counts: { 'skill:a': 3, 'mcp:x': 4 }, partial: false });
  });

  it('without Fleet, uses the stored import, partial', async () => {
    const store = new CatalogStore(memento());
    store.setUsageImport({ counts: { 'skill:b': 5 }, importedAt: NOW });
    expect(await readUsage({ FLEET_HOME: temp() }, store, NOW)).toEqual({ counts: { 'skill:b': 5 }, partial: true });
  });

  it('Fleet wins over a stored import', async () => {
    const store = new CatalogStore(memento());
    store.setUsageImport({ counts: { 'skill:b': 5 }, importedAt: NOW });
    const env = await fakeFleet({ [dayKey(NOW)]: { 'skill:a': 1 } });
    expect(await readUsage(env, store, NOW)).toEqual({ counts: { 'skill:a': 1 }, partial: false });
  });
});

describe('importTranscripts', () => {
  const use = (name: string, input: Record<string, unknown>, timestamp?: string): string =>
    JSON.stringify({ ...(timestamp === undefined ? {} : { timestamp }), message: { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', name, input }] } });

  it('counts Skill, Agent and mcp tool uses and skips bad lines, old lines and deep files', async () => {
    const root = temp();
    mkdirSync(join(root, 'proj-a', 'deeper'), { recursive: true });
    mkdirSync(join(root, 'proj-b'));
    const recent = new Date(NOW - DAY).toISOString();
    const old = new Date(NOW - 60 * DAY).toISOString();
    writeFileSync(join(root, 'proj-a', 's1.jsonl'), [
      use('Skill', { skill: 'pr' }, recent),
      '{ not json',
      use('mcp__github__create_issue', { title: 'x', nested: { a: 1 } }, recent),
      use('Skill', { skill: 'pr' }, old),
      'null',
      JSON.stringify({ message: { content: 'plain string' } }),
      use('Read', { file_path: '/x' }),
    ].join('\n'));
    writeFileSync(join(root, 'proj-b', 's2.jsonl'), [use('Agent', { subagent_type: 'reviewer' }), use('Skill', { skill: 'pr' })].join('\n'));
    writeFileSync(join(root, 'proj-a', 'deeper', 's3.jsonl'), use('Skill', { skill: 'deep' }));
    writeFileSync(join(root, 'top.jsonl'), use('Skill', { skill: 'top' }));
    expect(await importTranscripts(root, NOW - 30 * DAY)).toEqual({ 'skill:pr': 2, 'mcp:github': 1, 'agent:reviewer': 1 });
  });

  it('a missing folder gives no counts', async () => {
    expect(await importTranscripts(join(temp(), 'nope'), 0)).toEqual({});
  });
});
