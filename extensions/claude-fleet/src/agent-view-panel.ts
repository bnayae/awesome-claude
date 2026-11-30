import { randomBytes } from 'node:crypto';
import type { StateSettings } from '@fleet/model';
import { parseViewMessage, type HostMessage, type KeyAction, type ViewMessage } from '@fleet/webview-agent-view';
import * as vscode from 'vscode';
import { openChat } from './openers.js';
import { FleetConnection } from './service.js';
import type { UiStore } from './ui-store.js';

export const AGENT_VIEW_TYPE = 'fleet.agentView';
const TICK_MS = 1_000;

export interface PanelDeps {
  readonly extensionUri: vscode.Uri;
  readonly serviceScript: string;
  /** The window's `status` connection: the source of state. */
  readonly status: FleetConnection;
  readonly ui: UiStore;
  readonly log: (line: string) => void;
  readonly settings: () => StateSettings;
  /** Extra handling for messages this file does not own (setup card, Task 5). */
  readonly onOther?: (message: ViewMessage) => void;
}

function answerFromView(): boolean {
  return vscode.workspace.getConfiguration('fleet').get<boolean>('experimental.answerFromView', false);
}

/**
 * The agent view in an editor tab (spec 5.4, 6). One per window. VS Code's "Move into New Window"
 * gives the "another screen" behaviour. With answering turned on, the tab keeps its own `view`
 * connection so the service knows a view can answer permission prompts (spec 5.2).
 */
export class AgentViewPanel implements vscode.Disposable {
  private static current: AgentViewPanel | undefined;

  static show(deps: PanelDeps): AgentViewPanel {
    if (AgentViewPanel.current !== undefined) {
      AgentViewPanel.current.panel.reveal();
      return AgentViewPanel.current;
    }
    AgentViewPanel.current = new AgentViewPanel(deps);
    return AgentViewPanel.current;
  }

  /** The open panel, if any. */
  static get open(): AgentViewPanel | undefined {
    return AgentViewPanel.current;
  }

  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private answering: FleetConnection | undefined;
  private ready = false;
  private timer: ReturnType<typeof setInterval> | undefined;

  private constructor(private readonly deps: PanelDeps) {
    const webviewRoot = vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview');
    this.panel = vscode.window.createWebviewPanel(AGENT_VIEW_TYPE, 'Agents', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [webviewRoot],
    });
    this.panel.iconPath = new vscode.ThemeIcon('pulse');
    this.panel.webview.html = this.html(webviewRoot);
    this.disposables.push(
      this.panel.onDidDispose(() => {
        this.dispose();
      }),
      this.panel.webview.onDidReceiveMessage((json: unknown) => {
        this.onViewMessage(json);
      }),
      this.panel.onDidChangeViewState(() => {
        this.syncTimer();
      }),
      deps.status.onDidChange(() => {
        this.pushState();
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('fleet.experimental.answerFromView')) this.syncAnswering();
      }),
    );
    this.syncAnswering();
    this.syncTimer();
  }

  /** Sends a key action (spec 6.8) from a VS Code command. */
  key(action: KeyAction): void {
    this.post({ type: 'key', action });
  }

  focusAgent(id: string): void {
    this.post({ type: 'focus-agent', id });
  }

  private post(message: HostMessage): void {
    if (this.ready) void this.panel.webview.postMessage(message);
  }

  private pushState(): void {
    const state = this.deps.status.state;
    if (state === undefined) return;
    this.post({ type: 'state', state, setup: this.deps.status.setup, connected: this.deps.status.connected, answerFromView: this.answering !== undefined, nowMs: Date.now() });
  }

  /** Elapsed times and quiet states move with the clock, so redraw every second while visible. */
  private syncTimer(): void {
    clearInterval(this.timer);
    this.timer = this.panel.visible
      ? setInterval(() => {
          this.pushState();
        }, TICK_MS)
      : undefined;
  }

  private syncAnswering(): void {
    if (answerFromView() && this.answering === undefined) {
      const connection = new FleetConnection(this.deps.serviceScript, this.deps.log, 'view');
      connection.onMessage((m) => {
        if (m.type === 'permission' || m.type === 'permission-cancel') this.post(m);
      });
      this.answering = connection;
      void connection.start();
    } else if (!answerFromView() && this.answering !== undefined) {
      this.answering.dispose();
      this.answering = undefined;
    }
    this.pushState();
  }

  private onViewMessage(json: unknown): void {
    const message = parseViewMessage(json);
    if (message === null) return;
    switch (message.type) {
      case 'ready':
        this.ready = true;
        this.post({ type: 'ui', ui: this.deps.ui.get() });
        this.pushState();
        break;
      case 'ui':
        void this.deps.ui.set(message.ui);
        break;
      case 'answer':
        this.answering?.answer(message.requestId, message.behavior);
        break;
      case 'open-chat': {
        const state = this.deps.status.state;
        const session = state?.agents[message.sessionId] ?? state?.history.find((a) => a.id === message.sessionId);
        if (session !== undefined) void openChat(session);
        break;
      }
      case 'stop':
        this.deps.status.stop(message.sessionId);
        break;
      case 'copy':
        void vscode.env.clipboard.writeText(message.text);
        break;
      case 'setup-install':
      case 'setup-hide':
        this.deps.onOther?.(message);
        break;
    }
  }

  private html(root: vscode.Uri): string {
    const webview = this.panel.webview;
    const nonce = randomBytes(16).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(root, 'agent-view.js'));
    // No inline styles or scripts: styles come from a constructable stylesheet inside the script.
    const csp = [`default-src 'none'`, `img-src ${webview.cspSource}`, `style-src ${webview.cspSource}`, `font-src ${webview.cspSource}`, `script-src 'nonce-${nonce}'`].join('; ');
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agents</title>
</head>
<body>
<script type="module" nonce="${nonce}" src="${script.toString()}"></script>
</body>
</html>`;
  }

  dispose(): void {
    if (AgentViewPanel.current === this) AgentViewPanel.current = undefined;
    clearInterval(this.timer);
    this.answering?.dispose();
    for (const d of this.disposables.splice(0)) d.dispose();
    this.panel.dispose();
  }
}
