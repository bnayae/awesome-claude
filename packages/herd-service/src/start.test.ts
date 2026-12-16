import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { readServiceInfo } from './discovery.js';
import { ensureService } from './start.js';

let home: string;
let script: string;

// The page script, template and fonts come from esbuild.mjs; these tests do not serve them.
// The stub template still has the two inline blocks the service hashes at start.
const PAGE_STUBS: Readonly<Record<string, esbuild.OnLoadResult>> = {
  'session-page-bundle': { contents: '', loader: 'text' },
  'monitor-template': { contents: '<style></style><script></script>', loader: 'text' },
  'page-fonts': { contents: 'export default { css: "", files: {} };', loader: 'js' },
};
const pageStub: esbuild.Plugin = {
  name: 'page-stubs',
  setup(build) {
    build.onResolve({ filter: /^(session-page-bundle|monitor-template|page-fonts)$/ }, (args) => ({ path: args.path, namespace: 'page-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'page-stub' }, (args) => PAGE_STUBS[args.path] ?? null);
  },
};

beforeAll(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'herd-start-'));
  script = path.join(home, 'herd-service.cjs');
  await esbuild.build({ entryPoints: [path.join(import.meta.dirname, 'main.ts')], outfile: script, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent', external: ['bufferutil', 'utf-8-validate'], plugins: [pageStub] });
}, 30_000);

afterAll(async () => {
  const info = readServiceInfo(home);
  if (info !== null) await fetch(`http://127.0.0.1:${String(info.port)}/shutdown`, { method: 'POST', headers: { 'x-herd-token': info.token } }).catch(() => undefined);
  rmSync(home, { recursive: true, force: true });
});

test('two parallel starts end with one service that both callers use', async () => {
  const env = { ...process.env, HERD_HOME: home, HERD_CLAUDE: 'false' };
  const [a, b] = await Promise.all([ensureService(home, script, env), ensureService(home, script, env)]);
  expect(a.port).toBe(b.port);
  expect(a.pid).not.toBe(process.pid);
  await new Promise((r) => setTimeout(r, 600));
  const info = readServiceInfo(home);
  expect(info?.pid).toBe(a.pid);
  const health = await fetch(`http://127.0.0.1:${String(a.port)}/health`, { headers: { 'x-herd-token': a.token } });
  expect(health.status).toBe(200);
}, 20_000);
