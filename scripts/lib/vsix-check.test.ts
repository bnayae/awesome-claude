import { expect, test } from 'vitest';
import { checkVsixEntries } from './vsix-check.ts';

test('accepts a clean bundle', () => {
  expect(
    checkVsixEntries(['extension/package.json', 'extension/dist/extension.js', 'extension/README.md']),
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
      'extension/src/extension.ts',
      'extension/dist/extension.js.map',
    ]).problems,
  ).toHaveLength(2);
});
