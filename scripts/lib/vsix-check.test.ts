import { expect, test } from 'vitest';
import { checkBundle, checkVsixEntries } from './vsix-check.ts';

test('accepts a clean bundle', () => {
  expect(
    checkVsixEntries(['extension/package.json', 'extension/dist/extension.js', 'extension/dist/fleet-service.cjs', 'extension/dist/webview/agent-view.js', 'extension/README.md']),
  ).toEqual({ ok: true, problems: [] });
});

test('rejects node_modules', () => {
  expect(
    checkVsixEntries([
      'extension/package.json',
      'extension/dist/extension.js',
      'extension/node_modules/@fleet/model/index.js',
    ]).ok,
  ).toBe(false);
});

test('rejects a missing bundle', () => {
  expect(checkVsixEntries(['extension/package.json']).problems).toContain('missing extension/dist/extension.js');
});

test('rejects sources and source maps', () => {
  expect(
    checkVsixEntries([
      'extension/package.json',
      'extension/dist/extension.js',
      'extension/dist/fleet-service.cjs', 'extension/dist/webview/agent-view.js',
      'extension/src/extension.ts',
      'extension/dist/extension.js.map',
    ]).problems,
  ).toHaveLength(2);
});

test('accepts a bundle with workspace packages inlined', () => {
  expect(checkBundle('var vscode = require("vscode");\nvar quietAfterMs = 25e3;')).toEqual([]);
});

test('rejects a bundle that requires a workspace package at runtime', () => {
  expect(checkBundle('var model = require("@fleet/model");')).toEqual([
    'bundle requires workspace package @fleet/model at runtime',
  ]);
});

test('extra required files come from the extension', () => {
  const base = ['extension/package.json', 'extension/dist/extension.js'];
  expect(checkVsixEntries(base).ok).toBe(true);
  expect(checkVsixEntries(base, ['extension/dist/fleet-service.cjs']).problems).toEqual(['missing extension/dist/fleet-service.cjs']);
});
