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
