import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

// `import script from 'session-page-bundle'` is the built session page (a dependency build, so it runs first),
// embedded as a string and served by the service at /m/<sid>/app.js.
const sessionPageBundle = {
  name: 'session-page-bundle',
  setup(build) {
    build.onResolve({ filter: /^session-page-bundle$/ }, () => ({
      path: fileURLToPath(new URL('../webview-session-page/dist/session-page.js', import.meta.url)),
    }));
    build.onLoad({ filter: /session-page\.js$/ }, (args) => ({ contents: readFileSync(args.path, 'utf8'), loader: 'text' }));
  },
};

// One file with every dependency inlined, so the VSIX and the Claude plugin can each ship a copy (spec 5.1).
await esbuild.build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/herd-service.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  minify: process.argv.includes('--production'),
  logLevel: 'warning',
  plugins: [sessionPageBundle],
  // Optional native speedups of `ws`; the pure JS fallback is used without them.
  external: ['bufferutil', 'utf-8-validate'],
});

// The Claude plugin ships its own copy, so its SessionStart hook can start the service (spec 5.1).
// Committed, so a git install of the plugin works; CI fails when it is stale.
mkdirSync('../../claude-plugins/herd/bin', { recursive: true });
copyFileSync('dist/herd-service.cjs', '../../claude-plugins/herd/bin/herd-service.cjs');
