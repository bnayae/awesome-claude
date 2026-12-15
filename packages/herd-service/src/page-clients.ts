import type { IncomingMessage, ServerResponse } from 'node:http';
import { parsePageClientMessage, type Agent, type ChromeInfo, type HerdState, type OpenPageResult, type PageServerMessage } from '@herd/model';
import type { WebSocket } from 'ws';
import { cookieTicket, hostAllowed, originAllowed, SESSION_ID, ticketValid } from './page-access.js';
import type { OpenChoice } from './protocol.js';
import { rawText } from './ws-text.js';

/** What a `/m/<sessionId>...` path asks for. */
interface PagePath {
  readonly sessionId: string;
  readonly part: 'shell' | 'script' | 'socket';
}

export interface PageAccess {
  readonly port: number;
  readonly pageKey: string;
  readonly pageAsset: () => string;
}

const PARTS: ReadonlyMap<string, PagePath['part']> = new Map([['', 'shell'], ['/app.js', 'script'], ['/ws', 'socket']]);

/** Null for a bad session id or an unknown part. The id is checked raw, never decoded. */
function pagePath(route: string): PagePath | null {
  const match = /^\/m\/([^/]+)(\/[^/]*)?$/.exec(route);
  const sessionId = match?.[1];
  const part = PARTS.get(match?.[2] ?? '');
  if (sessionId === undefined || part === undefined || !SESSION_ID.test(sessionId)) return null;
  return { sessionId, part };
}

function cookieValid(req: IncomingMessage, access: PageAccess, sessionId: string): boolean {
  return ticketValid(access.pageKey, sessionId, cookieTicket(req.headers.cookie) ?? '');
}

function shell(sessionId: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Herd monitor</title>
</head>
<body>
<script type="module" src="/m/${sessionId}/app.js"></script>
</body>
</html>
`;
}

function contentPolicy(port: number): string {
  const p = String(port);
  return `default-src 'none'; script-src 'self'; style-src 'self'; connect-src ws://127.0.0.1:${p} ws://localhost:${p} ws://[::1]:${p}; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
}

const PRIVATE = { 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' } as const;

/**
 * Serves `/m/<sessionId>` (shell, or the ticket-to-cookie redirect) and `/m/<sessionId>/app.js`.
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
    res.writeHead(200, { ...PRIVATE, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': contentPolicy(access.port) }).end(shell(sessionId));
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
