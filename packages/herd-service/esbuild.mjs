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

// `import template from 'monitor-template'` is the claude.ai task page template, embedded as a string.
// The service fills it in and serves it at /m/<sid>; the content policy holds the hashes of its inline blocks.
const monitorTemplate = {
  name: 'monitor-template',
  setup(build) {
    build.onResolve({ filter: /^monitor-template$/ }, () => ({
      path: fileURLToPath(new URL('../../claude-plugins/herd/skills/monitor/assets/monitor.html', import.meta.url)),
    }));
    build.onLoad({ filter: /monitor\.html$/ }, (args) => ({ contents: readFileSync(args.path, 'utf8'), loader: 'text' }));
  },
};

// The weights the template uses: IBM Plex Sans 400, 500, 600 and Mono 400, 500. Latin subset, normal style.
const FONTS = [
  { pkg: 'ibm-plex-sans', family: 'IBM Plex Sans', weights: [400, 500, 600] },
  { pkg: 'ibm-plex-mono', family: 'IBM Plex Mono', weights: [400, 500] },
];

// `import fonts from 'page-fonts'` is `{ css, files }`: one @font-face per file, and the woff2 bytes by file name,
// served at /m/<sid>/fonts.css and /m/<sid>/fonts/<name>.woff2. No request to Google, works offline.
const pageFonts = {
  name: 'page-fonts',
  setup(build) {
    build.onResolve({ filter: /^page-fonts$/ }, () => ({ path: 'page-fonts', namespace: 'page-fonts' }));
    build.onLoad({ filter: /.*/, namespace: 'page-fonts' }, () => {
      const faces = [];
      const files = {};
      for (const { pkg, family, weights } of FONTS) {
        for (const weight of weights) {
          const name = `${pkg}-latin-${String(weight)}-normal.woff2`;
          files[name] = readFileSync(fileURLToPath(new URL(`node_modules/@fontsource/${pkg}/files/${name}`, import.meta.url))).toString('base64');
          faces.push(`@font-face { font-family: "${family}"; font-style: normal; font-weight: ${String(weight)}; font-display: swap; src: url("fonts/${name}") format("woff2"); }`);
        }
      }
      const contents = `const files = ${JSON.stringify(files)};
export default {
  css: ${JSON.stringify(`${faces.join('\n')}\n`)},
  files: Object.fromEntries(Object.entries(files).map(([name, base64]) => [name, new Uint8Array(Buffer.from(base64, 'base64'))])),
};
`;
      return { contents, loader: 'js' };
    });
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
  plugins: [sessionPageBundle, monitorTemplate, pageFonts],
  // Optional native speedups of `ws`; the pure JS fallback is used without them.
  external: ['bufferutil', 'utf-8-validate'],
});

// The Claude plugin ships its own copy, so its SessionStart hook can start the service (spec 5.1).
// Committed, so a git install of the plugin works; CI fails when it is stale.
mkdirSync('../../claude-plugins/herd/bin', { recursive: true });
copyFileSync('dist/herd-service.cjs', '../../claude-plugins/herd/bin/herd-service.cjs');
