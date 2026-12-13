import { randomBytes } from 'node:crypto';
import type { SetupState } from '@herd/claude-cli';
import type { StateSettings } from '@herd/model';
import { parseViewMessage, type HostMessage, type KeyAction } from '@herd/webview-agent-view';
import * as vscode from 'vscode';
import { HostQueue } from './host-queue.js';
import { monitorUrlToOpen } from './monitor-open.js';
import type { HerdCore } from './core.js';
import { installCommandLines, readSetup, runInstall, runLegacyRemove } from './setup.js';
import { legacyRemoveLines } from './setup-lines.js';
import { HerdConnection } from './service.js';
import type { UiStore } from './ui-store.js';

export const AGENT_VIEW_TYPE = 'herd.agents';
const TICK_MS = 1_000;

export interface PanelDeps {
  readonly extensionUri: vscode.Uri;
  readonly serviceScript: string;
  /** The window's `status` connection: the source of state. */
  readonly status: HerdConnection;
  /** Service state plus add-on registries (spec 8). */
  readonly core: HerdCore;
  readonly ui: UiStore;
  /** Remembered across windows: where the setup chip was hidden, and whether "✓ ready" was seen. */
  readonly global: vscode.Memento;
  /** True when "✓ ready" was already shown in an earlier session (read once at activation). */
  readonly readyAcknowledged: boolean;
  readonly log: (line: string) => void;
  readonly settings: () => StateSettings;
}

const HIDDEN_KEY = 'herd.setup.hiddenAt';
const READY_KEY = 'herd.setup.readyShown';
const SETUP_POLL_MS = 5_000;
const SETUP_POLL_LIMIT_MS = 120_000;

function answerFromView(): boolean {
  return vscode.workspace.getConfiguration('herd').get<boolean>('experimental.answerFromView', false);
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
  private answering: HerdConnection | undefined;
  private ready = false;
  private readonly queue = new HostQueue<HostMessage>();
  private timer: ReturnType<typeof setInterval> | undefined;
  /** A fresher setup than the service's, read right after an install (the service re-checks every minute). */
  private localSetup: SetupState | undefined;
  private setupPoll: ReturnType<typeof setInterval> | undefined;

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
      deps.status.onMessage((m) => {
        // The service's own setup is now newer than what this panel read itself.
        if (m.type === 'setup') this.localSetup = undefined;
      }),
      deps.core.onDidChange(() => {
        this.pushState();
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('herd.experimental.answerFromView')) this.syncAnswering();
      }),
    );
    this.syncAnswering();
    this.syncTimer();
    // On a first start the service may not know the setup yet; read it here so the chip shows at once.
    if (deps.status.setup === null) {
      void readSetup().then(
        (setup) => {
          this.localSetup ??= setup;
          this.pushState();
        },
        () => undefined,
      );
    }
  }

  /** Sends a key action (spec 6.8) from a VS Code command. */
  key(action: KeyAction): void {
    this.post({ type: 'key', action });
  }

  /** The built-in `herd.pin` action: pins live in the view's stored UI state. */
  togglePin(id: string): void {
    this.post({ type: 'toggle-pin', id });
  }

  focusAgent(id: string): void {
    this.post({ type: 'focus-agent', id });
  }

  /** "Herd: Check setup" opens the card (spec 5.5 step 6). */
  openSetup(): void {
    void readSetup().then((setup) => {
      this.localSetup = setup;
      this.pushState();
      this.post({ type: 'open-setup' });
    });
  }

  /** Queues until the webview is ready, so a focus or open-setup sent at creation is not lost. */
  private post(message: HostMessage): void {
    // State is sent fresh on `ready`; old state messages need no queue.
    if (message.type === 'state' && !this.ready) return;
    this.queue.send(message);
  }

  private pushState(): void {
    const state = this.deps.core.viewState();
    if (state === undefined) return;
    const badge = this.deps.core.badge() ?? null;
    const setup = this.localSetup ?? this.deps.status.setup;
    if (setup !== null && setup.extension === 'ready' && setup.reporter === 'ready' && setup.mod === 'ready' && !setup.legacy) void this.deps.global.update(READY_KEY, true);
    this.post({
      type: 'state',
      state,
      setup,
      connected: this.deps.status.connected,
      answerFromView: this.answering !== undefined,
      nowMs: Date.now(),
      setupHiddenAt: this.deps.global.get<SetupState>(HIDDEN_KEY) ?? null,
      readyAcknowledged: this.deps.readyAcknowledged,
      setupCommands: installCommandLines(setup?.reporter ?? 'missing', setup?.legacy === true),
      legacyCommands: legacyRemoveLines(),
      quietAfterMs: this.deps.settings().quietAfterMs,
      badge,
      extras: this.deps.core.extras(state, badge ?? { shipped: 0, successPercent: null, streak: 0, agentMs: 0 }),
    });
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
      const connection = new HerdConnection(this.deps.serviceScript, this.deps.log, 'view');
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

  /** The link comes from this window's own state, never from the webview message, and is checked again. */
  private openMonitor(agentId: string): void {
    const url = monitorUrlToOpen(this.deps.core.viewState(), agentId);
    if (url !== null) void vscode.env.openExternal(vscode.Uri.parse(url));
  }

  private onViewMessage(json: unknown): void {
    const message = parseViewMessage(json);
    if (message === null) return;
    switch (message.type) {
      case 'ready':
        this.ready = true;
        this.queue.ready((m) => {
          void this.panel.webview.postMessage(m);
        });
        this.post({ type: 'ui', ui: this.deps.ui.get() });
        this.pushState();
        break;
      case 'ui':
        void this.deps.ui.set(message.ui);
        break;
      case 'answer':
        this.answering?.answer(message.requestId, message.behavior);
        break;
      case 'open-chat':
        void this.deps.core.openChat(message.sessionId);
        break;
      case 'stop':
        void this.deps.core.runAction(message.sessionId, 'herd.stop');
        break;
      case 'action':
        void this.deps.core.runAction(message.agentId, message.actionId);
        break;
      case 'open-with':
        void this.deps.core.openWith(message.agentId, message.openerId);
        break;
      case 'open-monitor':
        this.openMonitor(message.agentId);
        break;
      case 'copy':
        void vscode.env.clipboard.writeText(message.text);
        break;
      case 'setup-install': {
        // The click in the card is the consent (spec 5.5 step 7).
        const current = this.localSetup ?? this.deps.status.setup;
        runInstall(current?.reporter ?? 'missing', current?.legacy === true, this.deps.log);
        this.watchSetup();
        break;
      }
      case 'setup-remove-legacy':
        // The click in the card is the consent, as for Install.
        runLegacyRemove(this.deps.log);
        this.watchSetup();
        break;
      case 'setup-hide': {
        const setup = this.localSetup ?? this.deps.status.setup;
        if (setup !== null) void this.deps.global.update(HIDDEN_KEY, setup);
        break;
      }
    }
  }

  /** After an install, re-read the plugin state for two minutes so the card updates on its own. */
  private watchSetup(): void {
    clearInterval(this.setupPoll);
    const until = Date.now() + SETUP_POLL_LIMIT_MS;
    this.setupPoll = setInterval(() => {
      if (Date.now() > until) clearInterval(this.setupPoll);
      void readSetup().then((setup) => {
        this.localSetup = setup;
        this.pushState();
      });
    }, SETUP_POLL_MS);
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
    clearInterval(this.setupPoll);
    this.answering?.dispose();
    for (const d of this.disposables.splice(0)) d.dispose();
    this.panel.dispose();
  }
}
