import { expect, test } from 'vitest';
import { findCodeCli } from './find-code.ts';

test('finds code on PATH', () => {
  expect(findCodeCli('/x:/usr/local/bin', (p) => p === '/usr/local/bin/code')).toBe('/usr/local/bin/code');
});

test('returns null when missing', () => {
  expect(findCodeCli('/x', () => false)).toBeNull();
});

test('returns null for undefined PATH', () => {
  expect(findCodeCli(undefined, () => true)).toBeNull();
});
