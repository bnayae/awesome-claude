import * as esbuild from 'esbuild';

// A mod imports only the plugin's own files, so the shared view rules are bundled into the plugin.
// The output is committed (a git install of the plugin needs it); CI fails when it is stale.
await esbuild.build({
  entryPoints: ['../../packages/model/src/mod-entry.ts'],
  outfile: 'hooks/lib/herd-view.js',
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  minify: false,
  legalComments: 'none',
  banner: { js: '// Generated from packages/model by claude-plugins/herd/esbuild.mjs. Do not edit.' },
  logLevel: 'warning',
});
