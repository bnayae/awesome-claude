import type { AutoSensitivity } from '@herd/model';
import { WebSocket } from 'ws';
import type { ServiceInfo } from './discovery.js';
import { rawText } from './ws-text.js';
import { parseServerMessage, PROTOCOL_VERSION, type Behavior, type ClientMessage, type ClientRole, type OpenChoice, type ServerMessage } from './protocol.js';

export interface HerdClient {
  readonly answer: (requestId: string, behavior: Behavior) => void;
  /** Asks the service to stop a background session (`claude stop`). The reply is a `stopped` message. */
  readonly stop: (sessionId: string) => void;
  /** Asks the service to open the session's claude.ai page in Chrome. The reply is an `open-page-result` message; an older service sends none. */
  readonly openPage: (sessionId: string, choice: OpenChoice) => void;
  /** Stores the default Chrome profile; `null` clears it. No reply; the next state carries it. */
  readonly setChromeProfile: (profile: string | null) => void;
  /** "I'll answer": stops the rule that waits for this question. No reply; an old wait changes nothing. */
  readonly autoHold: (sessionId: string, waitId: string) => void;
  /** Undoes an automatic answer: `text` goes to Claude as a prompt. No reply; the next state shows it. */
  readonly autoUndo: (sessionId: string, answerId: string, text: string) => void;
  /** Closes the card of an automatic answer, or of a question left for the owner, in every view. No reply. */
  readonly autoClose: (sessionId: string, answerId: string) => void;
  /** Changes the level of the rule behind an answer or a stop. No reply; the next state shows the level, or why it did not change. */
  readonly autoSensitivity: (sessionId: string, itemId: string, sensitivity: AutoSensitivity) => void;
  readonly close: () => void;
  /** Resolves when the connection closes, for any reason. */
  readonly closed: Promise<void>;
}

/** Connects to the service, says hello, and passes each valid message to `onMessage`. */
export function connect(info: ServiceInfo, role: ClientRole, onMessage: (message: ServerMessage) => void): HerdClient {
  const ws = new WebSocket(`ws://127.0.0.1:${String(info.port)}/`, { headers: { 'x-herd-token': info.token } });
  const sendMessage = (message: ClientMessage): void => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  };
  ws.on('open', () => {
    sendMessage({ type: 'hello', protocol: PROTOCOL_VERSION, role });
  });
  ws.on('message', (data) => {
    let json: unknown;
    try {
      json = JSON.parse(rawText(data));
    } catch {
      return;
    }
    const message = parseServerMessage(json);
    if (message !== null) onMessage(message);
  });
  const closed = new Promise<void>((done) => {
    ws.on('close', () => {
      done();
    });
    ws.on('error', () => {
      done();
    });
  });
  return {
    answer: (requestId, behavior) => {
      sendMessage({ type: 'answer', requestId, behavior });
    },
    stop: (sessionId) => {
      sendMessage({ type: 'stop', sessionId });
    },
    openPage: (sessionId, choice) => {
      sendMessage({ type: 'open-page', sessionId, ...choice });
    },
    setChromeProfile: (profile) => {
      sendMessage({ type: 'set-chrome-profile', profile });
    },
    autoHold: (sessionId, waitId) => {
      sendMessage({ type: 'auto-hold', sessionId, waitId });
    },
    autoUndo: (sessionId, answerId, text) => {
      sendMessage({ type: 'auto-undo', sessionId, answerId, text });
    },
    autoClose: (sessionId, answerId) => {
      sendMessage({ type: 'auto-close', sessionId, answerId });
    },
    autoSensitivity: (sessionId, itemId, sensitivity) => {
      sendMessage({ type: 'auto-sensitivity', sessionId, itemId, sensitivity });
    },
    close: () => {
      ws.close();
    },
    closed,
  };
}

/** Wait before reconnect attempt `attempt` (0-based): 1 s, doubling, at most 30 s. */
export function reconnectDelay(attempt: number): number {
  return Math.min(1_000 * 2 ** attempt, 30_000);
}
