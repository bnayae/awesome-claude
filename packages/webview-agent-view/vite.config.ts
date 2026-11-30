import { defineConfig } from 'vite';

// One ES module (styles are inside it); the extension copies it into its VSIX (dist/webview/).
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    lib: { entry: 'src/main.ts', formats: ['es'], fileName: () => 'agent-view.js' },
  },
});
