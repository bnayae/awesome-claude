import { expect, test } from 'vitest';
import { cookieTicket, hostAllowed, originAllowed, pageHostFor, pageTicket, pageUrl, SESSION_ID, ticketValid } from './page-access.js';

const key = 'k'.repeat(32);

test('ticket is hex sha256 and bound to the session', () => {
  const ticket = pageTicket(key, 's1');
  expect(ticket).toMatch(/^[0-9a-f]{64}$/);
  expect(ticketValid(key, 's1', ticket)).toBe(true);
  expect(ticketValid(key, 's2', ticket)).toBe(false);
  expect(ticketValid('other', 's1', ticket)).toBe(false);
});

test('ticketValid is false without throwing on bad length or non-hex', () => {
  const ticket = pageTicket(key, 's1');
  expect(ticketValid(key, 's1', ticket.slice(0, 63))).toBe(false);
  expect(ticketValid(key, 's1', `${ticket}0`)).toBe(false);
  expect(ticketValid(key, 's1', 'z'.repeat(64))).toBe(false);
  expect(ticketValid(key, 's1', '')).toBe(false);
});

test('hostAllowed accepts only loopback with the exact port', () => {
  expect(hostAllowed('127.0.0.1:4000', 4000)).toBe(true);
  expect(hostAllowed('localhost:4000', 4000)).toBe(true);
  expect(hostAllowed('[::1]:4000', 4000)).toBe(true);
  expect(hostAllowed('[::1]:4001', 4000)).toBe(false);
  expect(hostAllowed('evil.test:4000', 4000)).toBe(false);
  expect(hostAllowed('127.0.0.1:4001', 4000)).toBe(false);
  expect(hostAllowed('127.0.0.1', 4000)).toBe(false);
  expect(hostAllowed(undefined, 4000)).toBe(false);
});

test('originAllowed accepts only http loopback with the exact port', () => {
  expect(originAllowed('http://127.0.0.1:4000', 4000)).toBe(true);
  expect(originAllowed('http://localhost:4000', 4000)).toBe(true);
  expect(originAllowed('http://[::1]:4000', 4000)).toBe(true);
  expect(originAllowed('null', 4000)).toBe(false);
  expect(originAllowed(undefined, 4000)).toBe(false);
  expect(originAllowed('https://127.0.0.1:4000', 4000)).toBe(false);
  expect(originAllowed('http://127.0.0.1:4000.evil.test', 4000)).toBe(false);
});

test('cookieTicket reads herd_page', () => {
  expect(cookieTicket('a=1; herd_page=abc')).toBe('abc');
  expect(cookieTicket('herd_page=abc; a=1')).toBe('abc');
  expect(cookieTicket('xherd_page=abc')).toBeNull();
  expect(cookieTicket('a=1')).toBeNull();
  expect(cookieTicket(undefined)).toBeNull();
});

test('pageUrl encodes the session id', () => {
  expect(pageUrl(4000, 's 1', 'tt', 'localhost')).toBe('http://localhost:4000/m/s%201?t=tt');
  expect(pageUrl(4000, 's1', 'tt', '127.0.0.1')).toBe('http://127.0.0.1:4000/m/s1?t=tt');
});

test('SESSION_ID guards path parts', () => {
  expect(SESSION_ID.test('abc-DEF_09')).toBe(true);
  expect(SESSION_ID.test('')).toBe(false);
  expect(SESSION_ID.test('../x')).toBe(false);
  expect(SESSION_ID.test('a'.repeat(129))).toBe(false);
});

test('pageHostFor: localhost only when ::1 is ours or cannot exist', () => {
  const err = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });
  expect(pageHostFor(null)).toBe('localhost');
  expect(pageHostFor(err('EADDRNOTAVAIL'))).toBe('localhost');
  expect(pageHostFor(err('EAFNOSUPPORT'))).toBe('localhost');
  expect(pageHostFor(err('EADDRINUSE'))).toBe('127.0.0.1');
  expect(pageHostFor(err('EACCES'))).toBe('127.0.0.1');
});
