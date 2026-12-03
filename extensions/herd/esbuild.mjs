import { copyFileSync, mkdirSync } from 'node:fs';
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  // Only `vscode` is external: workspace packages are inlined so `vsce --no-dependencies` works with pnpm.
  external: ['vscode', 'bufferutil', 'utf-8-validate'],
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}

// The VSIX ships its own copy of the bundled herd service (spec 5.1). Build @herd/herd-service first.
mkdirSync('dist', { recursive: true });
copyFileSync('../../packages/herd-service/dist/herd-service.cjs', 'dist/herd-service.cjs');
// The Agents webview bundle (Vite, packages/webview-agent-view).
mkdirSync('dist/webview', { recursive: true });
copyFileSync('../../packages/webview-agent-view/dist/agent-view.js', 'dist/webview/agent-view.js');
// The Context webview bundle (Vite, packages/webview-context).
copyFileSync('../../packages/webview-context/dist/context.js', 'dist/webview/context.js');
