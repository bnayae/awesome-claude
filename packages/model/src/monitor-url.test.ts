import { expect, test } from 'vitest';
import { isMonitorUrl } from './monitor-url.js';

test.each([
  'https://claude.ai/artifact/0b6c2a1e-1234-4abc-9def-001122334455',
  'https://claude.ai/artifact/ADfpzntVe7mUCZCB8fPN17',
  'https://claude.ai/public/artifacts/abc_DEF-123/',
])('accepts %s', (u) => {
  expect(isMonitorUrl(u)).toBe(true);
});

test.each([
  'http://claude.ai/artifact/abc',
  'https://claude.ai.evil.com/artifact/abc',
  'https://user@claude.ai/artifact/abc',
  'https://user:pw@claude.ai/artifact/abc',
  'https://claude.ai:8443/artifact/abc',
  'https://claude.ai/settings',
  'https://claude.ai/artifact/abc/extra',
  'javascript:alert(1)',
  'not a url',
  '',
  `https://claude.ai/artifact/${'a'.repeat(600)}`,
])('refuses %s', (u) => {
  expect(isMonitorUrl(u)).toBe(false);
});
