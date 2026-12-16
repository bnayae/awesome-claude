import type { IncomingMessage, ServerResponse } from 'node:http';
import { parsePageClientMessage, type Agent, type ChromeInfo, type HerdState, type OpenPageResult, type PageServerMessage } from '@herd/model';
import type { WebSocket } from 'ws';
import { cookieTicket, hostAllowed, originAllowed, SESSION_ID, ticketValid } from './page-access.js';
import type { PageFonts } from './page-shell.js';
import type { OpenChoice } from './protocol.js';
import { rawText } from './ws-text.js';

/** What a `/m/<sessionId>...` path asks for. `font` is a file name under `fonts/`. */
type PagePath =
  | { readonly sessionId: string; readonly part: 'shell' | 'script' | 'fonts-css' | 'socket' }
  | { readonly sessionId: string; readonly part: 'font'; readonly font: string };

export interface PageAccess {
  readonly port: number;
  readonly pageKey: string;
  readonly pageAsset: () => string;
  /** The page HTML for a session. */
  readonly shell: (sessionId: string) => string;
  /** The content policy the page HTML is served under. */
  readonly shellPolicy: string;
  readonly fonts: PageFonts;
}

const PARTS: ReadonlyMap<string, 'shell' | 'script' | 'fonts-css' | 'socket'> = new Map([
  ['', 'shell'],
  ['/app.js', 'script'],
  ['/fonts.css', 'fonts-css'],
  ['/ws', 'socket'],
]);
const FONT_NAME = /^[a-z0-9-]+\.woff2$/;

/** Null for a bad session id, an unknown part or a bad font name. The id is checked raw, never decoded. */
function pagePath(route: string): PagePath | null {
  const match = /^\/m\/([^/]+)(\/fonts\/[^/]*|\/[^/]*)?$/.exec(route);
  const sessionId = match?.[1];
  const rest = match?.[2] ?? '';
  if (sessionId === undefined || !SESSION_ID.test(sessionId)) return null;
  if (rest.startsWith('/fonts/')) {
    const font = rest.slice('/fonts/'.length);
    return FONT_NAME.test(font) ? { sessionId, part: 'font', font } : null;
  }
  const part = PARTS.get(rest);
  return part === undefined ? null : { sessionId, part };
}

function cookieValid(req: IncomingMessage, access: PageAccess, sessionId: string): boolean {
  return ticketValid(access.pageKey, sessionId, cookieTicket(req.headers.cookie) ?? '');
}

const PRIVATE = { 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' } as const;

/**
 * Serves `/m/<sessionId>` (shell, or the ticket-to-cookie redirect), `/m/<sessionId>/app.js` and the fonts
 * (`fonts.css`, `fonts/<name>.woff2`).
 * Deny by default: a foreign Host (DNS rebinding) or a missing or wrong ticket or cookie is 403.
 */
export function servePage(req: IncomingMessage, res: ServerResponse, route: string, access: PageAccess): void {
  if (!hostAllowed(req.headers.host, access.port)) {
    res.writeHead(403).end();
    return;
  }
  const path = pagePath(route);
  if (path === null || path.part === 'socket' || req.method !== 'GET') {
    res.writeHead(404).end();
    return;
  }
  const { sessionId } = path;
  const ticket = path.part === 'shell' ? new URL(req.url ?? '/', 'http://x').searchParams.get('t') : null;
  if (ticket !== null) {
    if (!ticketValid(access.pageKey, sessionId, ticket)) {
      res.writeHead(403).end();
      return;
    }
    // The ticket leaves the URL: it lives on only in a cookie the page script cannot read.
    res.writeHead(302, { ...PRIVATE, location: `/m/${sessionId}`, 'set-cookie': `herd_page=${ticket}; Path=/m/${sessionId}; HttpOnly; SameSite=Strict` }).end();
    return;
  }
  if (!cookieValid(req, access, sessionId)) {
    res.writeHead(403).end();
    return;
  }
  if (path.part === 'shell') {
    res.writeHead(200, { ...PRIVATE, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': access.shellPolicy }).end(access.shell(sessionId));
    return;
  }
  if (path.part === 'fonts-css') {
    res.writeHead(200, { ...PRIVATE, 'content-type': 'text/css; charset=utf-8', 'x-content-type-options': 'nosniff' }).end(access.fonts.css);
    return;
  }
  if (path.part === 'font') {
    const bytes = Object.hasOwn(access.fonts.files, path.font) ? access.fonts.files[path.font] : undefined;
    if (bytes === undefined) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { ...PRIVATE, 'content-type': 'font/woff2', 'x-content-type-options': 'nosniff' }).end(bytes);
    return;
  }
  res.writeHead(200, { ...PRIVATE, 'content-type': 'text/javascript; charset=utf-8', 'x-content-type-options': 'nosniff' }).end(access.pageAsset());
}

/** The session a page socket upgrade may join, or null to refuse it. Needs our Host, our Origin and the cookie. */
export function pageSocketSession(req: IncomingMessage, route: string, access: PageAccess): string | null {
  const path = pagePath(route);
  if (path?.part !== 'socket') return null;
  if (!hostAllowed(req.headers.host, access.port) || !originAllowed(req.headers.origin, access.port)) return null;
  return cookieValid(req, access, path.sessionId) ? path.sessionId : null;
}

/** One session's view: the running agent or its newest history entry, its subagents and ask, and the Chrome profiles. */
export function pageMessage(state: HerdState, sessionId: string, nowMs: number, chrome?: ChromeInfo): PageServerMessage {
  const running = state.agents[sessionId];
  const session: Agent | null = running ?? state.history.find((h) => h.id === sessionId) ?? null;
  const subagents = Object.values(state.agents).filter((a) => a.kind === 'subagent' && a.sessionId === sessionId);
  return { type: 'page', session, subagents, ask: running?.ask ?? null, nowMs, live: state.pids[sessionId] !== undefined, ...(chrome === undefined ? {} : { chrome }) };
}

export interface PageHandlers {
  readonly message: (sessionId: string) => PageServerMessage;
  readonly askAnswer: (sessionId: string, askId: string, answer: unknown) => void;
  readonly pageRequest: (sessionId: string) => void;
  /** Opens the session's claude.ai page in Chrome; the result goes back to the asking page only. A rejection is answered with ok false. */
  readonly openPage: (sessionId: string, choice: OpenChoice) => Promise<OpenPageResult>;
  readonly setChromeProfile: (profile: string | null) => void;
}

/** Page sockets, each bound to one session. Kept apart from the service clients: no idle hold, no full state. */
export function createPageClients(handlers: PageHandlers) {
  const sockets = new Map<WebSocket, string>();
  const sendTo = (ws: WebSocket, sessionId: string): void => {
    ws.send(JSON.stringify(handlers.message(sessionId)));
  };
  return {
    add(ws: WebSocket, sessionId: string): void {
      sockets.set(ws, sessionId);
      ws.on('error', () => {
        ws.terminate();
      });
      ws.on('message', (data) => {
        // Only page messages, and only for the socket's own session: a page never says hello or stops a session.
        const message = parsePageClientMessage(parseText(rawText(data)));
        if (message?.type === 'ask-answer') handlers.askAnswer(sessionId, message.askId, message.answer);
        else if (message?.type === 'page-request') handlers.pageRequest(sessionId);
        else if (message?.type === 'open-page') {
          void handlers
            .openPage(sessionId, message)
            .catch((): OpenPageResult => ({ type: 'open-page-result', sessionId, ok: false, message: 'could not open Chrome' }))
            .then((result) => {
              ws.send(JSON.stringify(result));
            });
        } else if (message?.type === 'set-chrome-profile') handlers.setChromeProfile(message.profile);
      });
      ws.on('close', () => {
        sockets.delete(ws);
      });
      sendTo(ws, sessionId);
    },
    /** Sends each page its view; with a session id, only the pages of that session. */
    push(only?: string): void {
      for (const [ws, sessionId] of sockets) if (only === undefined || only === sessionId) sendTo(ws, sessionId);
    },
    closeAll(): void {
      for (const ws of sockets.keys()) ws.terminate();
    },
  };
}

function parseText(text: string): unknown {
  try {
    const json: unknown = JSON.parse(text);
    return json;
  } catch {
    return null;
  }
}
