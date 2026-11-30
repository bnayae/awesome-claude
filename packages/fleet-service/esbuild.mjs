import { copyFileSync, mkdirSync } from 'node:fs';
import * as esbuild from 'esbuild';

// One file with every dependency inlined, so the VSIX and the Claude plugin can each ship a copy (spec 5.1).
await esbuild.build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/fleet-service.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  minify: process.argv.includes('--production'),
  logLevel: 'warning',
  // Optional native speedups of `ws`; the pure JS fallback is used without them.
  external: ['bufferutil', 'utf-8-validate'],
});

// The Claude plugin ships its own copy, so its SessionStart hook can start the service (spec 5.1).
// Git-ignored until the first release; local builds and `pnpm dev` put it in place.
mkdirSync('../../claude-plugins/fleet/bin', { recursive: true });
copyFileSync('dist/fleet-service.cjs', '../../claude-plugins/fleet/bin/fleet-service.cjs');
