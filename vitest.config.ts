import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'scripts/**/*.test.ts', 'claude-plugins/*/scripts/**/*.test.ts', 'extensions/*/src/**/*.test.ts'],
  },
});
