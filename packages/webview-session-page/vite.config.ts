import { defineConfig } from 'vite';

// One classic script (IIFE, no import or export): herd-service serves it at /m/<sid>/app.js, before the template's inline script.
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    lib: { entry: 'src/main.ts', formats: ['iife'], name: 'herdPage', fileName: () => 'session-page.js' },
  },
});
