// Page entry (classic script, loaded before the template's inline script): `window.claude.use("db")` fed by the Herd page socket.
import { parsePageServerMessage } from '@herd/model';
import { claudeApi, createDb } from './db.js';

const RETRY_MS = 1_000;
const LOST_AFTER_MS = 10_000;

let socket: WebSocket | null = null;
let downSince: number | null = null;

const herd = createDb({
  send(message) {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  },
});
window.claude = claudeApi(herd.db);

function onMessage(event: MessageEvent<unknown>): void {
  if (typeof event.data !== 'string') return;
  let json: unknown;
  try {
    json = JSON.parse(event.data);
  } catch {
    return; // Not JSON: nothing to show.
  }
  const message = parsePageServerMessage(json);
  if (message !== null) herd.receive(message);
}

function connect(): void {
  const ws = new WebSocket(`ws://${location.host}${location.pathname}/ws`);
  socket = ws;
  ws.addEventListener('open', () => { downSince = null; });
  ws.addEventListener('message', onMessage);
  ws.addEventListener('close', () => {
    const now = Date.now();
    downSince ??= now;
    if (now - downSince >= LOST_AFTER_MS) herd.offline();
    setTimeout(connect, RETRY_MS);
  });
}
connect();
