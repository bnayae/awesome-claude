import { DEFAULT_STATE_SETTINGS, deriveState, EMPTY_HERD, type Agent, type StateSettings } from '@herd/model';
import type { KeyAction } from '@herd/webview-agent-view';
import * as vscode from 'vscode';
import { AGENT_SIDEBAR_VIEW, AgentSidebar, AgentView, archiveSession, disposeAgentViews, onDidChangeArchived, openAgentViews, readArchived, restoreSession, showAgentTab, type PanelDeps } from './agent-view-panel.js';
import type { HerdApi } from '@herd/api';
import { CatalogPanel, type DataMessage } from './context/panel.js';
import type { FromWebview } from '@herd/webview-context';
import { registerBuiltins } from './builtins.js';
import { registerContext } from './context/register.js';
import { HerdCore } from './core.js';
import { copyLegacySettingsOnce } from './migrate-settings.js';
import { HerdConnection } from './service.js';
import { HerdStatusBar } from './status-bar.js';
import { UiStore } from './ui-store.js';

const KEY_COMMANDS: readonly (readonly [string, KeyAction])[] = [
  ['herd.agents.next', 'next'],
  ['herd.agents.prev', 'prev'],
  ['herd.agents.expand', 'expand'],
  ['herd.agents.pin', 'pin'],
  ['herd.agents.allow', 'allow'],
  ['herd.agents.deny', 'deny'],
  ['herd.agents.order', 'order'],
  ['herd.agents.grouping', 'grouping'],
  ['herd.agents.filter', 'filter'],
  ['herd.agents.escape', 'escape'],
];

function stateSettings(): StateSettings {
  const seconds = vscode.workspace.getConfiguration('herd').get<number>('quietAfterSeconds', DEFAULT_STATE_SETTINGS.quietAfterMs / 1000);
  return { ...DEFAULT_STATE_SETTINGS, quietAfterMs: Math.max(5, seconds) * 1000 };
}

/** Internal probe for the extension tests, under `_test` on the API object. Not part of the public API. */
export interface HerdTestProbe {
  readonly statusBarTexts: () => readonly string[];
  readonly connected: () => boolean;
  readonly extrasFor: (agentId: string) => { actions: readonly { id: string }[]; avatar: string | undefined };
  readonly addAgent: (id: string) => void;
  readonly contextData: () => DataMessage | undefined;
  /** Sends a message to the open Context panel as the webview would. Resolves when the host is done with it. */
  readonly contextSend: (message: FromWebview) => Promise<void>;
  readonly agentViews: typeof openAgentViews;
  /** Sends a message to the agent view, as its webview does. */
  readonly agentSend: (json: unknown) => void;
  /** Where the agent view sends what it asks of the service. */
  readonly connection: HerdConnection;
  /** Archive or restore a session as the row's buttons do. */
  readonly archive: (sessionId: string) => Promise<void>;
  readonly restore: (sessionId: string) => Promise<void>;
}

export function activate(context: vscode.ExtensionContext): HerdApi & { readonly _test: HerdTestProbe | undefined } {
  const output = vscode.window.createOutputChannel('Herd');
  const log = (line: string): void => {
    output.appendLine(line);
  };
  // Copy the user's old fleet.* values first, once, so herd.* reads below see them. Not awaited.
  void copyLegacySettingsOnce(
    context.globalState,
    (key) => ({
      legacy: vscode.workspace.getConfiguration('fleet').inspect(key)?.globalValue,
      current: vscode.workspace.getConfiguration('herd').inspect(key)?.globalValue,
    }),
    (key, value) => Promise.resolve(vscode.workspace.getConfiguration('herd').update(key, value, vscode.ConfigurationTarget.Global)),
  ).then(
    (copied) => {
      if (copied > 0) log(`Copied ${String(copied)} setting(s) from the old extension.`);
    },
    (error: unknown) => {
      log(`Could not copy the old settings: ${error instanceof Error ? error.message : String(error)}`);
    },
  );
  const serviceScript = context.asAbsolutePath('dist/herd-service.cjs');
  const connection = new HerdConnection(serviceScript, log);
  const core = new HerdCore(connection, log);
  const statusBar = new HerdStatusBar(core, stateSettings, () => readArchived(context.globalState), onDidChangeArchived);
  const deps: PanelDeps = {
    extensionUri: context.extensionUri,
    serviceScript,
    status: connection,
    core,
    ui: new UiStore(context.workspaceState),
    global: context.globalState,
    readyAcknowledged: context.globalState.get<boolean>('herd.setup.readyShown') === true,
    log,
    settings: stateSettings,
  };
  const ctx = registerContext(context);
  const sidebar = new AgentSidebar(deps);
  /** The sidebar is the agent view's home; a tab is only opened on request. */
  const openView = (then?: (view: AgentView) => void): void => {
    sidebar.show(then);
  };
  // Counts change with the clock too (quiet after 25 s), not only with events.
  const refresh = setInterval(() => {
    statusBar.update();
  }, 5_000);

  context.subscriptions.push(
    output,
    connection,
    statusBar,
    { dispose: () => { clearInterval(refresh); } },
    vscode.commands.registerCommand('herd.showState', () => {
      showState(connection, output);
    }),
    sidebar,
    vscode.window.registerWebviewViewProvider(AGENT_SIDEBAR_VIEW, sidebar, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand('herd.checkSetup', () => {
      openView((view) => {
        view.openSetup();
      });
    }),
    vscode.commands.registerCommand('herd.openAgents', () => {
      openView();
    }),
    vscode.commands.registerCommand('herd.openAgentsInTab', () => {
      showAgentTab(deps);
    }),
    vscode.commands.registerCommand('herd.openFirstWaiting', () => {
      const waiting = Object.values(core.viewState()?.agents ?? {}).find((a) => deriveState(a, Date.now(), stateSettings()) === 'needs-you');
      openView((view) => {
        if (waiting !== undefined) view.focusAgent(waiting.id);
      });
    }),
    vscode.commands.registerCommand('herd.openChat', async (sessionId: unknown) => {
      const opened = typeof sessionId === 'string' && (await core.openChat(sessionId));
      if (!opened) void vscode.window.showWarningMessage('Herd: that session is not known any more.');
    }),
    ...KEY_COMMANDS.map(([command, action]) =>
      vscode.commands.registerCommand(command, () => {
        AgentView.active?.key(action);
      }),
    ),
    // vscode://BnayaEshet.herd/agents opens Agents, /context opens Context (spec 5.3, spike S5).
    vscode.window.registerUriHandler({
      handleUri: (uri) => {
        if (uri.path === '/agents') openView();
        else if (uri.path === '/context') ctx.openContext();
      },
    }),
    ...ctx.disposables,
    { dispose: disposeAgentViews },
  );
  context.subscriptions.push(core, ...registerBuiltins(core, (id) => AgentView.active?.togglePin(id)));
  void connection.start();

  // Test probe: a fake agent source, and the extras the view would get for one of its agents.
  const testAgents: Agent[] = [];
  const probe: HerdTestProbe = {
    statusBarTexts: () => statusBar.texts(),
    contextData: ctx.data,
    contextSend: async (message) => {
      await CatalogPanel.open?.handle(message);
    },
    agentViews: openAgentViews,
    agentSend: (json) => { AgentView.active?.onViewMessage(json); },
    connection,
    archive: (sessionId) => archiveSession(deps, sessionId),
    restore: (sessionId) => restoreSession(deps, sessionId),
    connected: () => connection.connected,
    extrasFor: (agentId) => {
      const state = core.viewState() ?? { ...EMPTY_HERD };
      const withTest = { ...state, agents: { ...state.agents, ...Object.fromEntries(testAgents.map((a) => [`herd.test:${a.id}`, { ...a, id: `herd.test:${a.id}` }])) } };
      const extras = core.extras(withTest, core.badge() ?? { shipped: 0, successPercent: null, streak: 0, agentMs: 0 });
      const id = `herd.test:${agentId}`;
      return { actions: extras.actions[id] ?? [], avatar: extras.avatars[id] };
    },
    addAgent: (id) => {
      const now = Date.now();
      testAgents.push({ id, kind: 'subagent', sessionId: id, name: 'Explore', agentType: 'Explore', repo: { name: 'test', root: '/tmp' }, place: { kind: 'branch', name: '', path: '/tmp' }, startedAt: now, lastStepAt: now, toolCalls: 0, errors: 0, recentSteps: [], activity: [] });
    },
  };
  // The probe exists only in extension tests: add-ons must not reach it.
  return context.extensionMode === vscode.ExtensionMode.Test ? { ...core.api(log), _test: probe } : { ...core.api(log), _test: undefined };
}

/** Writes the running agents to the output channel. A plain view until the agent view (M2). */
function showState(connection: HerdConnection, output: vscode.OutputChannel): void {
  const state = connection.state;
  output.show(true);
  if (state === undefined) {
    output.appendLine('Herd service: no data yet.');
    return;
  }
  const now = Date.now();
  const agents = Object.values(state.agents);
  output.appendLine(`Herd: ${String(agents.length)} running, today ${String(state.today.shipped)} shipped, ${String(state.today.failed)} failed.`);
  for (const a of agents) {
    const where = a.place.name === '' ? a.repo.name : `${a.repo.name} · ${a.place.kind} ${a.place.name}`;
    output.appendLine(`  ${deriveState(a, now).padEnd(9)} ${a.kind === 'subagent' ? '  ↳ ' : ''}${a.name}  [${where}]  source=${state.sources[a.id] ?? 'hook'}${a.currentStep === undefined ? '' : `  now: ${a.currentStep}`}`);
  }
}

export function deactivate(): void {
  // The service keeps running for other windows and the mod; it stops itself when idle.
}
