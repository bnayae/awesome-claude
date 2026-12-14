// Page entry: document styles, the <session-page> element, and the WebSocket bridge to herd-service.
import { SessionPage } from './page.js';
import { DOCUMENT_STYLES } from './styles.js';

const RETRY_MS = 1_000;
const LOST_AFTER_MS = 10_000;

// A constructable stylesheet needs no inline <style>, so the CSP can forbid inline styles.
const sheet = new CSSStyleSheet();
sheet.replaceSync(DOCUMENT_STYLES);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

const page = new SessionPage();
document.body.append(page);

let socket: WebSocket | null = null;
let downSince: number | null = null;

page.post = (message) => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};

function connect(): void {
  const ws = new WebSocket(`ws://${location.host}${location.pathname}/ws`);
  socket = ws;
  ws.addEventListener('open', () => {
    downSince = null;
    page.connection = 'live';
  });
  ws.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (typeof event.data !== 'string') return;
    try {
      page.receive(JSON.parse(event.data));
    } catch {
      // Not JSON: nothing to show.
    }
  });
  ws.addEventListener('close', () => {
    const now = Date.now();
    downSince ??= now;
    page.connection = now - downSince >= LOST_AFTER_MS ? 'lost' : 'retrying';
    setTimeout(connect, RETRY_MS);
  });
}
connect();
