import { createHmac, timingSafeEqual } from 'node:crypto';

/** Guards every `<sessionId>` path part. */
export const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

const HEX_SHA256 = /^[0-9a-f]{64}$/;
const COOKIE = 'herd_page';

export function pageTicket(pageKey: string, sessionId: string): string {
  return createHmac('sha256', pageKey).update(`page:${sessionId}`).digest('hex');
}

export function ticketValid(pageKey: string, sessionId: string, given: string): boolean {
  if (!HEX_SHA256.test(given)) return false;
  return timingSafeEqual(Buffer.from(pageTicket(pageKey, sessionId), 'hex'), Buffer.from(given, 'hex'));
}

/** Blocks DNS rebinding: only the loopback names on our own port. */
export function hostAllowed(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${String(port)}` || host === `localhost:${String(port)}` || host === `[::1]:${String(port)}`;
}

/** Blocks other sites from posting to the page socket. A missing or `null` origin is refused. */
export function originAllowed(origin: string | undefined, port: number): boolean {
  return origin === `http://127.0.0.1:${String(port)}` || origin === `http://localhost:${String(port)}` || origin === `http://[::1]:${String(port)}`;
}

export function cookieTicket(cookieHeader: string | undefined): string | null {
  if (cookieHeader === undefined) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === COOKIE) return part.slice(eq + 1).trim();
  }
  return null;
}

export type PageHost = 'localhost' | '127.0.0.1';

/**
 * The host for page URLs, from the outcome of binding `::1` on the service port. `localhost` may
 * resolve to `::1`, so it is safe only when we hold `::1` too, or when this machine has no IPv6
 * (nobody can listen there). Any other bind error: someone may hold it, so use the numeric address.
 */
export function pageHostFor(bindError: NodeJS.ErrnoException | null): PageHost {
  if (bindError === null) return 'localhost';
  return bindError.code === 'EADDRNOTAVAIL' || bindError.code === 'EAFNOSUPPORT' ? 'localhost' : '127.0.0.1';
}

export function pageUrl(port: number, sessionId: string, ticket: string, host: PageHost): string {
  return `http://${host}:${String(port)}/m/${encodeURIComponent(sessionId)}?t=${ticket}`;
}
