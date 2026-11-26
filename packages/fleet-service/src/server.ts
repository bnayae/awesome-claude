import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { computeSetup, listAgents, listPlugins, type Exec, type SetupState } from '@fleet/claude-cli';
import { resolvePlace, type GitRun } from '@fleet/git';
import { applyAgentsPoll, applyHookEvent, EMPTY_FLEET, isRecord, parseHookEvent, pruneStale, summarizeTool, type FleetState, type HookEvent, type Place } from '@fleet/model';
import { WebSocketServer, type WebSocket } from 'ws';
import { removeServiceInfo, writeServiceInfo } from './discovery.js';
import { rawText } from './ws-text.js';
import { parseClientMessage, PROTOCOL_VERSION, signAnswer, type Behavior, type ClientRole, type ServerMessage } from './protocol.js';

export interface ServerOptions {
  readonly home: string;
  readonly exec: Exec;
  readonly gitRun: GitRun;
  readonly pollMs: number;
  readonly idleStopMs: number;
  readonly permissionWaitMs: number;
  /** Plugin version the setup check expects. */
  readonly pluginVersion?: string;
  readonly now?: () => number;
  readonly log?: (line: string) => void;
  /** Called after an idle stop. `main` exits the process here. */
  readonly onIdleStop?: () => void;
  /** Extra event source, for example the fake source. Returns a stop function. */
  readonly source?: (emit: (event: HookEvent) => void) => () => void;
}

export interface RunningServer {
  readonly port: number;
  readonly stop: () => Promise<void>;
  /** Applies an event as if a hook had posted it. */
  readonly emit: (event: HookEvent) => void;
}

const SETUP_EVERY_POLLS = 20;
const MAX_BODY = 1024 * 1024;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
      if (body.length > MAX_BODY) req.destroy(new Error('body too large'));
    });
    req.on('end', () => {
      resolve(body);
    });
    req.on('error', reject);
  });
}

function parseJson(text: string): unknown {
  try {
    const json: unknown = JSON.parse(text);
    return json;
  } catch {
    return null;
  }
}

function send(res: ServerResponse, status: number, body?: object): void {
  if (body === undefined) {
    res.writeHead(status).end();
    return;
  }
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

/** Starts the fleet service: HTTP for hooks, WebSocket for clients (spec 5.1). */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => undefined);
  const token = randomBytes(32).toString('hex');
  const tokenBytes = Buffer.from(token);
  const answerKey = randomBytes(32).toString('hex');
  const places = new Map<string, Place>();
  const resolve = (cwd: string): Place => {
    const known = places.get(cwd);
    if (known !== undefined) return known;
    const place = resolvePlace(cwd, options.gitRun);
    places.set(cwd, place);
    return place;
  };

  let state: FleetState = EMPTY_FLEET;
  let setup: SetupState | null = null;
  const clients = new Map<WebSocket, ClientRole>();
  const pending = new Map<string, (behavior: Behavior | undefined) => void>();
  let lastBusyAt = now();
  let polls = 0;
  let lastPollError = '';

  const broadcast = (message: ServerMessage): void => {
    const text = JSON.stringify(message);
    for (const ws of clients.keys()) ws.send(text);
  };
  const update = (next: FleetState): void => {
    if (next === state) return;
    state = next;
    broadcast({ type: 'state', state });
  };
  const emit = (event: HookEvent): void => {
    update(applyHookEvent(state, event, now(), resolve));
  };

  const authorized = (req: IncomingMessage): boolean => {
    const header = req.headers['x-fleet-token'];
    const given = Buffer.from(typeof header === 'string' ? header : new URL(req.url ?? '/', 'http://x').searchParams.get('token') ?? '');
    return given.length === tokenBytes.length && timingSafeEqual(given, tokenBytes);
  };

  const viewConnected = (): boolean => [...clients.values()].includes('view');

  const waitForAnswer = (event: HookEvent & { event: 'PermissionRequest' }, detail: string): Promise<Behavior | undefined> => {
    if (!viewConnected()) return Promise.resolve(undefined);
    const requestId = randomBytes(8).toString('hex');
    return new Promise((done) => {
      const timer = setTimeout(() => {
        finish(undefined);
      }, options.permissionWaitMs);
      const finish = (behavior: Behavior | undefined): void => {
        clearTimeout(timer);
        pending.delete(requestId);
        done(behavior);
      };
      pending.set(requestId, finish);
      broadcast({ type: 'permission', requestId, sessionId: event.sessionId, question: `Allow ${summarizeTool(event.toolName, event.toolInput)}?`, detail });
    });
  };

  const http = createServer((req, res) => {
    void (async () => {
      if (!authorized(req)) {
        send(res, 401);
        return;
      }
      const route = new URL(req.url ?? '/', 'http://x').pathname;
      if (req.method === 'GET' && route === '/health') {
        send(res, 200, { protocol: PROTOCOL_VERSION, pid: process.pid });
        return;
      }
      if (req.method !== 'POST') {
        send(res, 404);
        return;
      }
      const body = await readBody(req).catch(() => '');
      if (route === '/hook') {
        const event = parseHookEvent(parseJson(body));
        if (event !== null) emit(event);
        send(res, 204);
        return;
      }
      if (route === '/permission') {
        const raw = parseJson(body);
        const event = parseHookEvent(raw);
        const nonce = req.headers['x-fleet-nonce'];
        if (event?.event !== 'PermissionRequest' || typeof nonce !== 'string' || nonce === '') {
          send(res, 200, {});
          return;
        }
        emit(event);
        const detail = JSON.stringify(isRecord(raw) ? (raw['tool_input'] ?? {}) : {});
        const behavior = await waitForAnswer(event, detail);
        send(res, 200, behavior === undefined ? {} : { behavior, sig: signAnswer(answerKey, nonce, behavior) });
        return;
      }
      if (route === '/shutdown') {
        send(res, 204);
        void stop();
        return;
      }
      send(res, 404);
    })().catch((error: unknown) => {
      log(`request failed: ${String(error)}`);
      if (!res.headersSent) send(res, 500);
    });
  });

  const wss = new WebSocketServer({ noServer: true });
  http.on('upgrade', (req, socket, head) => {
    if (!authorized(req)) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (data) => {
        const message = parseClientMessage(parseJson(rawText(data)));
        if (message?.type === 'hello') {
          clients.set(ws, message.role);
          ws.send(JSON.stringify({ type: 'snapshot', protocol: PROTOCOL_VERSION, state, setup } satisfies ServerMessage));
        } else if (message?.type === 'answer') {
          // Only the first answer counts; later ones find no pending request.
          pending.get(message.requestId)?.(message.behavior);
        }
      });
      ws.on('close', () => {
        clients.delete(ws);
      });
    });
  });

  const refreshSetup = async (): Promise<void> => {
    setup = computeSetup(await listPlugins(options.exec), options.pluginVersion ?? '0.0.1');
  };
  const poll = async (): Promise<void> => {
    polls += 1;
    const polled = await listAgents(options.exec);
    if (polled instanceof Error) {
      if (polled.message !== lastPollError) log(`claude agents failed: ${polled.message}`);
      lastPollError = polled.message;
    } else {
      lastPollError = '';
      update(applyAgentsPoll(state, polled, now(), resolve));
    }
    update(pruneStale(state, now(), isAlive));
    if (polls % SETUP_EVERY_POLLS === 0) await refreshSetup();
  };

  await refreshSetup();
  await new Promise<void>((done, fail) => {
    http.once('error', fail);
    http.listen(0, '127.0.0.1', () => {
      done();
    });
  });
  const address = http.address();
  if (address === null || typeof address === 'string') throw new Error('no TCP address');
  const port = address.port;
  writeServiceInfo(options.home, { port, token, answerKey, pid: process.pid, protocol: PROTOCOL_VERSION });

  let polling = false;
  const pollTimer = setInterval(() => {
    if (polling) return;
    polling = true;
    void poll().finally(() => {
      polling = false;
    });
  }, options.pollMs);
  const idleTimer = setInterval(() => {
    if (clients.size > 0 || Object.keys(state.agents).length > 0) lastBusyAt = now();
    else if (now() - lastBusyAt >= options.idleStopMs) {
      log('idle, stopping');
      void stop().then(() => options.onIdleStop?.());
    }
  }, Math.max(10, Math.min(options.idleStopMs / 2, 5_000)));
  const stopSource = options.source?.(emit);

  let stopped: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    stopped ??= (async () => {
      clearInterval(pollTimer);
      clearInterval(idleTimer);
      stopSource?.();
      for (const finish of pending.values()) finish(undefined);
      for (const ws of clients.keys()) ws.terminate();
      removeServiceInfo(options.home, process.pid);
      wss.close();
      await new Promise<void>((done) => {
        http.close(() => {
          done();
        });
        http.closeAllConnections();
      });
    })();
    return stopped;
  };

  return { port, stop, emit };
}
