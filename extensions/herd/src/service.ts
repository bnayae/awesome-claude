import { connect, ensureService, herdHome, reconnectDelay, type Behavior, type ClientRole, type HerdClient, type OpenChoice, type ServerMessage } from '@herd/herd-service';
import type { SetupState } from '@herd/claude-cli';
import type { AutoSensitivity, ChromeInfo, DayKey, DayStats, HerdState } from '@herd/model';
import * as vscode from 'vscode';
import { NOT_CONNECTED, SERVICE_TOO_OLD } from './page-open.js';

/**
 * Keeps one connection to the herd service and the latest state. Starts the service when it
 * does not run, and reconnects when the connection drops (for example after a service restart).
 */
export class HerdConnection implements vscode.Disposable {
  private client: HerdClient | undefined;
  private disposed = false;
  private attempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private latest: { state: HerdState; setup: SetupState | null } | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly messages = new vscode.EventEmitter<ServerMessage>();
  /** Every message from the service (permission prompts, cancels, stop replies, state). */
  readonly onMessage = this.messages.event;
  private pagesNow: Readonly<Record<string, string>> = {};
  private connectedNow = false;
  private starting = false;
  private daysNow: Readonly<Record<DayKey, DayStats>> = {};
  private chromeNow: ChromeInfo | undefined;

  /**
   * @param role `status` watches only. `view` may answer permission prompts (spec 5.2), so only an
   *   open agent view with answering turned on uses it.
   */
  constructor(
    private readonly serviceScript: string,
    private readonly log: (line: string) => void,
    private readonly role: ClientRole = 'status',
  ) {}

  /** Earlier days' numbers from the service's stats file (for the streak). */
  get days(): Readonly<Record<DayKey, DayStats>> {
    return this.daysNow;
  }

  /** True while a connection to the service is open. */
  get connected(): boolean {
    return this.connectedNow;
  }

  answer(requestId: string, behavior: Behavior): void {
    this.client?.answer(requestId, behavior);
  }

  stop(sessionId: string): void {
    this.client?.stop(sessionId);
  }

  /**
   * Asks the service to open the session's claude.ai page in Chrome and resolves with its answer.
   * Not connected, an older service (it sends no `chrome`), or no answer within `timeoutMs`: ok false,
   * so the caller opens the link the normal way. Keep `timeoutMs` above 5 s: a cold Chrome start
   * answers only after the service's 5 s limit, and a shorter wait would open the page twice.
   */
  openPage(sessionId: string, choice: OpenChoice, timeoutMs: number): Promise<{ readonly ok: boolean; readonly message?: string }> {
    const client = this.client;
    if (client === undefined || !this.connectedNow) return Promise.resolve({ ok: false, message: NOT_CONNECTED });
    if (this.chromeNow === undefined) return Promise.resolve({ ok: false, message: SERVICE_TOO_OLD });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        sub.dispose();
        resolve({ ok: false, message: 'no answer from the Herd service' });
      }, timeoutMs);
      const sub = this.messages.event((m) => {
        if (m.type !== 'open-page-result' || m.sessionId !== sessionId) return;
        clearTimeout(timer);
        sub.dispose();
        resolve(m.message === undefined ? { ok: m.ok } : { ok: m.ok, message: m.message });
      });
      client.openPage(sessionId, choice);
    });
  }

  /** Stores the default Chrome profile; `null` clears it. Dropped while not connected. */
  setChromeProfile(profile: string | null): void {
    this.client?.setChromeProfile(profile);
  }

  /** `I'll answer`: ends the wait before automation answers. Dropped while not connected; an old wait does nothing. */
  autoHold(sessionId: string, waitId: string): void {
    this.client?.autoHold(sessionId, waitId);
  }

  /** Undoes an automatic answer. Dropped while not connected: the view then still offers it. */
  autoUndo(sessionId: string, answerId: string, text: string): void {
    this.client?.autoUndo(sessionId, answerId, text);
  }

  /** Closes the card of an automatic answer in every view. */
  autoClose(sessionId: string, answerId: string): void {
    this.client?.autoClose(sessionId, answerId);
  }

  /** Changes the level of the rule behind an answer or a stop. Dropped while not connected; an older service does nothing. */
  autoSensitivity(sessionId: string, itemId: string, sensitivity: AutoSensitivity): void {
    this.client?.autoSensitivity(sessionId, itemId, sensitivity);
  }

  /** Chrome profiles and the default, as the service last sent them. Undefined from an older service. */
  get chrome(): ChromeInfo | undefined {
    return this.chromeNow;
  }

  /** Session id to its local live page URL, as the service last sent it. */
  get pages(): Readonly<Record<string, string>> {
    return this.pagesNow;
  }

  get state(): HerdState | undefined {
    return this.latest?.state;
  }

  get setup(): SetupState | null {
    return this.latest?.setup ?? null;
  }

  /**
   * Connects now when not connected (a pending retry does not wait its turn), and resolves true once
   * connected, or with the current answer after `timeoutMs`.
   */
  whenConnected(timeoutMs: number): Promise<boolean> {
    if (this.connectedNow) return Promise.resolve(true);
    if (this.disposed) return Promise.resolve(false);
    if (this.client === undefined) {
      clearTimeout(this.retryTimer);
      void this.start();
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        sub.dispose();
        resolve(this.connectedNow);
      }, timeoutMs);
      const sub = this.changed.event(() => {
        if (!this.connectedNow) return;
        clearTimeout(timer);
        sub.dispose();
        resolve(true);
      });
    });
  }

  async start(): Promise<void> {
    // One start at a time: a retry and a "connect now" must not open two connections.
    if (this.disposed || this.starting || this.client !== undefined) return;
    this.starting = true;
    try {
      await this.connectOnce();
    } finally {
      this.starting = false;
    }
  }

  private async connectOnce(): Promise<void> {
    const home = herdHome(process.env);
    try {
      const info = await ensureService(home, this.serviceScript);
      // dispose() may have run while the service started (a method call, so TS does not keep the earlier narrowing).
      if (this.isDisposed()) return;
      this.log(`Herd service on port ${String(info.port)} (pid ${String(info.pid)}).`);
      const client = connect(info, this.role, (message) => {
        this.attempts = 0;
        this.handle(message);
      });
      this.client = client;
      void client.closed.then(() => {
        if (this.client !== client) return;
        this.client = undefined;
        this.connectedNow = false;
        this.changed.fire();
        this.retry('Herd service connection closed.');
      });
    } catch (error) {
      this.retry(`Herd service not available: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private isDisposed(): boolean {
    return this.disposed;
  }

  /** Tries again later, with a growing wait, until disposed. */
  private retry(reason: string): void {
    if (this.disposed) return;
    const delay = reconnectDelay(this.attempts);
    this.attempts += 1;
    this.log(`${reason} Retrying in ${String(delay / 1000)} s.`);
    this.retryTimer = setTimeout(() => void this.start(), delay);
  }

  private handle(message: ServerMessage): void {
    this.messages.fire(message);
    if (message.type === 'stats') {
      this.daysNow = message.days;
      this.changed.fire();
      return;
    }
    if (message.type === 'snapshot') {
      this.connectedNow = true;
      this.daysNow = message.days;
      this.latest = { state: message.state, setup: message.setup };
      this.pagesNow = message.pages ?? {};
      this.chromeNow = message.chrome;
      this.log(`Herd: ${String(Object.keys(message.state.agents).length)} agents running.`);
    } else if (message.type === 'state') {
      this.latest = { state: message.state, setup: this.latest?.setup ?? null };
      if (message.pages !== undefined) this.pagesNow = message.pages;
      if (message.chrome !== undefined) this.chromeNow = message.chrome;
    } else if (message.type === 'setup') {
      if (this.latest !== undefined) this.latest = { state: this.latest.state, setup: message.setup };
    } else {
      return;
    }
    this.changed.fire();
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.retryTimer);
    this.client?.close();
    this.changed.dispose();
    this.messages.dispose();
  }
}
