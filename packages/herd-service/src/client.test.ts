import { expect, test } from 'vitest';
import { reconnectDelay } from './client.js';

test('reconnect delay doubles from 1 s and stops growing at 30 s', () => {
  expect([0, 1, 2, 3, 4, 5, 6, 10].map(reconnectDelay)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
});
