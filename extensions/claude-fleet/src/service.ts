import { connect, ensureService, fleetHome, type FleetClient, type ServerMessage } from '@fleet/fleet-service';
import type { SetupState } from '@fleet/claude-cli';
import type { FleetState } from '@fleet/model';
import * as vscode from 'vscode';

const RECONNECT_MS = 2_000;

/**
 * Keeps one connection to the fleet service and the latest state. Starts the service when it
 * does not run, and reconnects when the connection drops (for example after a service restart).
 */
export class FleetConnection implements vscode.Disposable {
  private client: FleetClient | undefined;
  private disposed = false;
  private latest: { state: FleetState; setup: SetupState | null } | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    private readonly serviceScript: string,
    private readonly log: (line: string) => void,
  ) {}

  get state(): FleetState | undefined {
    return this.latest?.state;
  }

  get setup(): SetupState | null {
    return this.latest?.setup ?? null;
  }

  async start(): Promise<void> {
    if (this.disposed) return;
    const home = fleetHome(process.env);
    try {
      const info = await ensureService(home, this.serviceScript);
      this.log(`Fleet service on port ${String(info.port)} (pid ${String(info.pid)}).`);
      // `status`: this window watches but cannot answer permission prompts until the agent view exists (M2).
      const client = connect(info, 'status', (message) => {
        this.onMessage(message);
      });
      this.client = client;
      void client.closed.then(() => {
        if (this.disposed || this.client !== client) return;
        this.log('Fleet service connection closed. Reconnecting.');
        setTimeout(() => void this.start(), RECONNECT_MS);
      });
    } catch (error) {
      this.log(`Fleet service not available: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private onMessage(message: ServerMessage): void {
    if (message.type === 'snapshot') {
      this.latest = { state: message.state, setup: message.setup };
      this.log(`Fleet: ${String(Object.keys(message.state.agents).length)} agents running.`);
    } else if (message.type === 'state') {
      this.latest = { state: message.state, setup: this.latest?.setup ?? null };
    } else {
      return;
    }
    this.changed.fire();
  }

  dispose(): void {
    this.disposed = true;
    this.client?.close();
    this.changed.dispose();
  }
}
