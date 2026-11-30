import { createHmac } from 'node:crypto';
import { expect, test } from 'vitest';
import { hmacSha256, proof } from '../../fleet/hooks/hmac.ts';

test.each([['k', 'm'], ['a'.repeat(64), 'challenge:abc'], ['b'.repeat(100), 'x'.repeat(500)]])('matches Node HMAC-SHA256 (key %#)', async (key, message) => {
  expect(await hmacSha256(key, message)).toBe(createHmac('sha256', key).update(message).digest('hex'));
});

test('proof matches the service signAnswer-style challenge', async () => {
  expect(await proof('key', 'c1')).toBe(createHmac('sha256', 'key').update('challenge:c1').digest('hex'));
});
