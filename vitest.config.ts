import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'scripts/**/*.test.ts', 'claude-plugins/herd-tests/src/**/*.test.ts', 'extensions/*/src/**/*.test.ts'],
  },
});
