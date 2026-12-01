import { createServer, type Server } from 'node:http';
import { afterEach, expect, test } from 'vitest';
import type { ServiceInfo } from './discovery.js';
import { fetchUsage } from './usage-client.js';

let server: Server | undefined;
afterEach(async () => {
  const s = server;
  server = undefined;
  if (s === undefined) return;
  s.closeAllConnections();
  await new Promise<void>((done) => { s.close(() => { done(); }); });
});

async function serve(handler: Parameters<typeof createServer>[1]): Promise<ServiceInfo> {
  const s = createServer(handler);
  server = s;
  await new Promise<void>((done) => { s.listen(0, '127.0.0.1', done); });
  const address = s.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return { port, token: 't0', answerKey: 'k', pid: 1, protocol: 2 };
}

test('returns the days and sends the token', async () => {
  let token: string | string[] | undefined;
  const info = await serve((req, res) => {
    token = req.headers['x-fleet-token'];
    res.end(JSON.stringify({ protocol: 2, days: { '2026-11-29': { 'skill:x': 3, bad: 'y' } } }));
  });
  expect(await fetchUsage(info, 1_000)).toEqual({ '2026-11-29': { 'skill:x': 3 } });
  expect(token).toBe('t0');
});

test('null on 404', async () => {
  const info = await serve((_req, res) => { res.statusCode = 404; res.end(); });
  expect(await fetchUsage(info, 1_000)).toBeNull();
});

test('null on a bad body', async () => {
  const bad = await serve((_req, res) => { res.end('{ nope'); });
  expect(await fetchUsage(bad, 1_000)).toBeNull();
});

test('null on a body without days', async () => {
  const info = await serve((_req, res) => { res.end('{"protocol":2}'); });
  expect(await fetchUsage(info, 1_000)).toBeNull();
});

test('null on timeout', async () => {
  const info = await serve(() => undefined);
  expect(await fetchUsage(info, 50)).toBeNull();
});

test('null when nothing listens', async () => {
  const info = await serve((_req, res) => { res.end(); });
  await new Promise<void>((done) => { server?.close(() => { done(); }); });
  expect(await fetchUsage(info, 500)).toBeNull();
});
