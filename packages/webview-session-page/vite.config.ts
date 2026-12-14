import { defineConfig } from 'vite';

// One ES module (styles are inside it); herd-service serves it at /m/<sid>/app.js.
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    lib: { entry: 'src/main.ts', formats: ['es'], fileName: () => 'session-page.js' },
  },
});
