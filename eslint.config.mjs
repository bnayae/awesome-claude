import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['**/dist/**', 'claude-plugins/*/bin/**', 'claude-plugins/*/hooks/lib/**',
    // Mod sources are type-checked by `claude plugin validate` against the engine's own types.
    'claude-plugins/herd/hooks/**',
    'claude-plugins/herd/types/**', 'claude-plugins/herd/scripts/*.d.mts', '**/out/**', '.dev/**', '.superpowers/**', 'docs/**', '**/.vscode-test/**'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        // Root tool configs belong to no package tsconfig.
        projectService: { allowDefaultProject: ['vitest.config.ts', 'packages/webview-agent-view/vite.config.ts', 'packages/webview-context/vite.config.ts', 'packages/webview-session-page/vite.config.ts'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // `_`-prefixed names drop fields by destructuring (typed omit without casts).
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_', ignoreRestSiblings: false }],
    },
  },
  {
    // Plain JS config files are not part of any tsconfig project.
    files: ['**/*.mjs', '**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ['**/*.mjs', '**/*.js'],
    languageOptions: { globals: globals.node },
  },
);
