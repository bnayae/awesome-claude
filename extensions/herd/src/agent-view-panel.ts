import { randomBytes } from 'node:crypto';
import type { SetupState } from '@herd/claude-cli';
import type { StateSettings } from '@herd/model';
import { parseArchived, parseViewMessage, type HostMessage, type KeyAction } from '@herd/webview-agent-view';
import { archive, restore, type Archived } from './archive-store.js';
import * as vscode from 'vscode';
import { openDocs } from './docs-open.js';
import { HostQueue } from './host-queue.js';
import { INTEGRATED_BROWSER_OPEN, integratedBrowserArgs, openMonitor } from './monitor-open.js';
import { openClaudePage } from './page-open.js';
import type { HerdCore } from './core.js';
import { installCommandLines, readSetup, runInstall, runLegacyRemove } from './setup.js';
import { legacyRemoveLines } from './setup-lines.js';
import { HerdConnection } from './service.js';
import type { UiStore } from './ui-store.js';

export const AGENT_VIEW_TYPE = 'herd.agents';
/** The sidebar view (activity bar container `herd`). Not `herd.agents`: that is the tab's type and the key commands' prefix. */
export const AGENT_SIDEBAR_VIEW = 'herd.agentsView';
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
/** Archived sessions, by session id: global, so every window and the tab and sidebar agree. */
const ARCHIVED_KEY = 'herd.archived';
const archivedChanged = new vscode.EventEmitter<void>();
/** Fires after an Archive or a Restore is written, so the status bar recounts at once. */
export const onDidChangeArchived = archivedChanged.event;
/** The archived sessions as stored, for whoever counts agents (the status bar). */
export function readArchived(global: vscode.Memento): Archived {
  return parseArchived(global.get<unknown>(ARCHIVED_KEY));
}

/** Writes the archive, then redraws every open agent view (the tab and the sidebar) and the status bar. */
async function writeArchived(global: vscode.Memento, next: Archived): Promise<void> {
  await global.update(ARCHIVED_KEY, next);
  for (const v of views) v.pushState();
  archivedChanged.fire();
}

/** Archive: the session leaves the list and the counts until it takes a new step. */
export function archiveSession(deps: Pick<PanelDeps, 'core' | 'global'>, sessionId: string): Promise<void> {
  const state = deps.core.viewState();
  const agents = state === undefined ? [] : [...Object.values(state.agents), ...state.history];
  return writeArchived(deps.global, archive(readArchived(deps.global), sessionId, agents, Date.now()));
}

export function restoreSession(deps: Pick<PanelDeps, 'global'>, sessionId: string): Promise<void> {
  return writeArchived(deps.global, restore(readArchived(deps.global), sessionId));
}
const READY_KEY = 'herd.setup.readyShown';
const SETUP_POLL_MS = 5_000;
const SETUP_POLL_LIMIT_MS = 120_000;

function answerFromView(): boolean {
  return vscode.workspace.getConfiguration('herd').get<boolean>('experimental.answerFromView', false);
}

/** Where an agent view is drawn: an editor tab or the sidebar view. Both carry the same webview. */
interface Surface {
  readonly kind: 'tab' | 'sidebar';
  readonly webview: vscode.Webview;
  readonly visible: boolean;
  readonly onDidChangeVisibility: vscode.Event<unknown>;
  readonly onDidDispose: vscode.Event<void>;
  reveal(): void;
  dispose(): void;
}

/** Every live agent view, tab and sidebar; the key commands go to the one shown last. */
const views: AgentView[] = [];

/**
 * One agent view (spec 5.4, 6) on a surface: the sidebar view by default, or an editor tab, which
 * VS Code's "Move into New Window" puts on another screen. With answering turned on, each view
 * keeps its own `view` connection so the service knows a view can answer permission prompts (spec 5.2).
 */
export class AgentView implements vscode.Disposable {
  /** The view the key commands and pins go to: the visible one shown last, else any. */
  static get active(): AgentView | undefined {
    return views.find((v) => v.surface.visible) ?? views[0];
  }

  private readonly disposables: vscode.Disposable[] = [];
  private answering: HerdConnection | undefined;
  private ready = false;
  private readonly queue = new HostQueue<HostMessage>();
  private timer: ReturnType<typeof setInterval> | undefined;
  /** A fresher setup than the service's, read right after an install (the service re-checks every minute). */
  private localSetup: SetupState | undefined;
  private setupPoll: ReturnType<typeof setInterval> | undefined;
  private disposed = false;

  constructor(
    private readonly surface: Surface,
    private readonly deps: PanelDeps,
  ) {
    const webviewRoot = vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview');
    surface.webview.options = { enableScripts: true, localResourceRoots: [webviewRoot] };
    surface.webview.html = this.html(webviewRoot);
    views.unshift(this);
    this.disposables.push(
      surface.onDidDispose(() => {
        this.dispose();
      }),
      surface.webview.onDidReceiveMessage((json: unknown) => {
        this.onViewMessage(json);
      }),
      surface.onDidChangeVisibility(() => {
        // The view just shown takes the key commands.
        if (surface.visible) views.unshift(...views.splice(views.indexOf(this), 1));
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

  get kind(): Surface['kind'] {
    return this.surface.kind;
  }

  reveal(): void {
    this.surface.reveal();
  }

  get visibleNow(): boolean {
    return this.surface.visible;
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

  pushState(): void {
    const state = this.deps.core.viewState();
    if (state === undefined) return;
    const badge = this.deps.core.badge() ?? null;
    const setup = this.localSetup ?? this.deps.status.setup;
    const chrome = this.deps.core.connection.chrome;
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
      archived: this.archived(),
      ...(chrome === undefined ? {} : { chrome }),
    });
  }

  private archived(): Archived {
    return readArchived(this.deps.global);
  }

  /** Elapsed times and quiet states move with the clock, so redraw every second while visible. */
  private syncTimer(): void {
    clearInterval(this.timer);
    this.timer = this.surface.visible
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

  /**
   * The page URL comes from this window's own service connection, never from the webview message, and
   * is checked again. A service that is down is started first, as the window does at activation.
   */
  private openMonitor(agentId: string, where: 'integrated' | undefined): void {
    const connection = this.deps.core.connection;
    const external = (url: string): void => { void vscode.env.openExternal(vscode.Uri.parse(url)); };
    // An older VS Code has no integrated browser: say so, and open the page in the external browser instead.
    const integrated = (url: string): void => {
      vscode.commands.executeCommand(INTEGRATED_BROWSER_OPEN, integratedBrowserArgs(url)).then(undefined, () => {
        void vscode.window.showWarningMessage('This VS Code has no integrated browser. The monitor opens in your browser.');
        external(url);
      });
    };
    void openMonitor(
      {
        connect: (ms) => connection.whenConnected(ms),
        state: () => this.deps.core.viewState(),
        pages: () => connection.pages,
        open: where === 'integrated' ? integrated : external,
        warn: (text) => { void vscode.window.showWarningMessage(text); },
      },
      agentId,
    );
  }

  /** The service opens the page in a Chrome profile; the session and the fallback URL come from this window's own state. */
  private openClaudePage(agentId: string, choice: { readonly profile?: string; readonly remember?: boolean }): void {
    const connection = this.deps.core.connection;
    void openClaudePage(
      {
        openPage: (sessionId, c, timeoutMs) => connection.openPage(sessionId, c, timeoutMs),
        state: () => this.deps.core.viewState(),
        open: (url) => { void vscode.env.openExternal(vscode.Uri.parse(url)); },
        warn: (text) => { void vscode.window.showWarningMessage(text); },
      },
      agentId,
      choice,
    );
  }

  /** Handles one message from the webview. Public so tests can send one. */
  onViewMessage(json: unknown): void {
    const message = parseViewMessage(json);
    if (message === null) return;
    switch (message.type) {
      case 'ready':
        this.ready = true;
        this.queue.ready((m) => {
          void this.surface.webview.postMessage(m);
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
        this.openMonitor(message.agentId, message.where);
        break;
      case 'open-docs':
        openDocs(message.section, (url) => { void vscode.env.openExternal(vscode.Uri.parse(url)); });
        break;
      case 'open-page':
        this.openClaudePage(message.agentId, {
          ...(message.profile === undefined ? {} : { profile: message.profile }),
          ...(message.remember === undefined ? {} : { remember: message.remember }),
        });
        break;
      case 'set-chrome-profile':
        // The service stores only a listed profile; the new default comes back in the next state.
        this.deps.core.connection.setChromeProfile(message.profile);
        break;
      case 'auto-hold':
        this.deps.core.connection.autoHold(message.sessionId, message.waitId);
        break;
      case 'auto-undo':
        this.deps.core.connection.autoUndo(message.sessionId, message.answerId, message.text);
        break;
      case 'auto-close':
        this.deps.core.connection.autoClose(message.sessionId, message.answerId);
        break;
      case 'auto-sensitivity':
        this.deps.core.connection.autoSensitivity(message.sessionId, message.itemId, message.sensitivity);
        break;
      case 'copy':
        void vscode.env.clipboard.writeText(message.text);
        break;
      case 'archive':
        void archiveSession(this.deps, message.sessionId);
        break;
      case 'restore':
        void restoreSession(this.deps, message.sessionId);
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
    const webview = this.surface.webview;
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
    if (this.disposed) return;
    this.disposed = true;
    const i = views.indexOf(this);
    if (i >= 0) views.splice(i, 1);
    clearInterval(this.timer);
    clearInterval(this.setupPoll);
    this.answering?.dispose();
    this.answering = undefined;
    for (const d of this.disposables.splice(0)) d.dispose();
    this.surface.dispose();
  }
}

/** The agent view in an editor tab: one per window, for "Move into New Window" (Herd: Open agents in a tab). */
export function showAgentTab(deps: PanelDeps): AgentView {
  const tab = views.find((v) => v.kind === 'tab');
  if (tab !== undefined) {
    tab.reveal();
    return tab;
  }
  const panel = vscode.window.createWebviewPanel(AGENT_VIEW_TYPE, 'Agents', vscode.ViewColumn.Active, { retainContextWhenHidden: true });
  panel.iconPath = new vscode.ThemeIcon('pulse');
  return new AgentView(
    {
      kind: 'tab',
      webview: panel.webview,
      get visible() {
        return panel.visible;
      },
      onDidChangeVisibility: panel.onDidChangeViewState,
      onDidDispose: panel.onDidDispose,
      reveal: () => {
        panel.reveal();
      },
      dispose: () => {
        panel.dispose();
      },
    },
    deps,
  );
}

/**
 * The agent view in the sidebar. VS Code resolves it lazily, when it is first shown, and again after
 * the user drags it to another container; each resolve gets a fresh AgentView. Work asked for before
 * the view exists (the setup card, a focused agent) waits for it.
 */
export class AgentSidebar implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: AgentView | undefined;
  private waiting: ((view: AgentView) => void)[] = [];

  constructor(private readonly deps: PanelDeps) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view?.dispose();
    const view = new AgentView(
      {
        kind: 'sidebar',
        webview: webviewView.webview,
        get visible() {
          return webviewView.visible;
        },
        onDidChangeVisibility: webviewView.onDidChangeVisibility,
        onDidDispose: webviewView.onDidDispose,
        reveal: () => {
          webviewView.show(true);
        },
        // VS Code owns the view itself; nothing to close.
        dispose: () => undefined,
      },
      this.deps,
    );
    this.view = view;
    webviewView.onDidDispose(() => {
      if (this.view === view) this.view = undefined;
    });
    for (const run of this.waiting.splice(0)) run(view);
  }

  /** Shows the sidebar view, then runs `then` on it once it exists. */
  show(then?: (view: AgentView) => void): void {
    void vscode.commands.executeCommand(`${AGENT_SIDEBAR_VIEW}.focus`);
    if (then === undefined) return;
    if (this.view !== undefined) then(this.view);
    else this.waiting.push(then);
  }

  dispose(): void {
    this.waiting = [];
    this.view?.dispose();
    this.view = undefined;
  }
}

/** Every agent view still open, for disposal at deactivation and for the test probe. */
export function openAgentViews(): readonly { readonly kind: 'tab' | 'sidebar'; readonly visible: boolean }[] {
  return views.map((v) => ({ kind: v.kind, visible: v.visibleNow }));
}

/** Closes every agent view: the tab, and the sidebar's connections (VS Code keeps the view itself). */
export function disposeAgentViews(): void {
  for (const v of [...views]) v.dispose();
}
