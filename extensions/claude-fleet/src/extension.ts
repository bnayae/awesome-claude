import { DEFAULT_STATE_SETTINGS, deriveState, type StateSettings } from '@fleet/model';
import type { KeyAction } from '@fleet/webview-agent-view';
import * as vscode from 'vscode';
import { AgentViewPanel, type PanelDeps } from './agent-view-panel.js';
import { openChat } from './openers.js';
import { FleetConnection } from './service.js';
import { FleetStatusBar } from './status-bar.js';
import { UiStore } from './ui-store.js';

const KEY_COMMANDS: readonly (readonly [string, KeyAction])[] = [
  ['fleet.view.next', 'next'],
  ['fleet.view.prev', 'prev'],
  ['fleet.view.expand', 'expand'],
  ['fleet.view.pin', 'pin'],
  ['fleet.view.allow', 'allow'],
  ['fleet.view.deny', 'deny'],
  ['fleet.view.order', 'order'],
  ['fleet.view.mode', 'mode'],
  ['fleet.view.grouping', 'grouping'],
  ['fleet.view.filter', 'filter'],
  ['fleet.view.escape', 'escape'],
];

function stateSettings(): StateSettings {
  const seconds = vscode.workspace.getConfiguration('fleet').get<number>('quietAfterSeconds', DEFAULT_STATE_SETTINGS.quietAfterMs / 1000);
  return { ...DEFAULT_STATE_SETTINGS, quietAfterMs: Math.max(5, seconds) * 1000 };
}

/** Internal probe for the extension tests. The public, versioned API arrives in M3 (spec 8). */
export interface FleetTestProbe {
  readonly statusBarTexts: () => readonly string[];
  readonly connected: () => boolean;
}

export function activate(context: vscode.ExtensionContext): FleetTestProbe {
  const output = vscode.window.createOutputChannel('Fleet');
  const log = (line: string): void => {
    output.appendLine(line);
  };
  const serviceScript = context.asAbsolutePath('dist/fleet-service.cjs');
  const connection = new FleetConnection(serviceScript, log);
  const statusBar = new FleetStatusBar(connection, stateSettings);
  const deps: PanelDeps = {
    extensionUri: context.extensionUri,
    serviceScript,
    status: connection,
    ui: new UiStore(context.workspaceState),
    global: context.globalState,
    readyAcknowledged: context.globalState.get<boolean>('fleet.setup.readyShown') === true,
    log,
    settings: stateSettings,
  };
  const openView = (): AgentViewPanel => AgentViewPanel.show(deps);
  // Counts change with the clock too (quiet after 25 s), not only with events.
  const refresh = setInterval(() => {
    statusBar.update();
  }, 5_000);

  context.subscriptions.push(
    output,
    connection,
    statusBar,
    { dispose: () => { clearInterval(refresh); } },
    vscode.commands.registerCommand('fleet.showState', () => {
      showState(connection, output);
    }),
    vscode.commands.registerCommand('fleet.checkSetup', () => {
      openView().openSetup();
    }),
    vscode.commands.registerCommand('fleet.openAgentView', () => {
      openView();
    }),
    vscode.commands.registerCommand('fleet.openFirstWaiting', () => {
      const panel = openView();
      const waiting = Object.values(connection.state?.agents ?? {}).find((a) => deriveState(a, Date.now(), stateSettings()) === 'needs-you');
      if (waiting !== undefined) panel.focusAgent(waiting.id);
    }),
    vscode.commands.registerCommand('fleet.openChat', async (sessionId: unknown) => {
      const state = connection.state;
      const session = typeof sessionId === 'string' ? (state?.agents[sessionId] ?? state?.history.find((a) => a.id === sessionId)) : undefined;
      if (session === undefined) {
        void vscode.window.showWarningMessage('Fleet: that session is not known any more.');
        return;
      }
      await openChat(session);
    }),
    ...KEY_COMMANDS.map(([command, action]) =>
      vscode.commands.registerCommand(command, () => {
        AgentViewPanel.open?.key(action);
      }),
    ),
    // vscode://fleet-placeholder.claude-fleet/agents opens the view (spec 5.3, spike S5).
    vscode.window.registerUriHandler({
      handleUri: (uri) => {
        if (uri.path === '/agents') openView();
      },
    }),
    { dispose: () => { AgentViewPanel.open?.dispose(); } },
  );
  void connection.start();
  return { statusBarTexts: () => statusBar.texts(), connected: () => connection.connected };
}

/** Writes the running agents to the output channel. A plain view until the agent view (M2). */
function showState(connection: FleetConnection, output: vscode.OutputChannel): void {
  const state = connection.state;
  output.show(true);
  if (state === undefined) {
    output.appendLine('Fleet service: no data yet.');
    return;
  }
  const now = Date.now();
  const agents = Object.values(state.agents);
  output.appendLine(`Fleet: ${String(agents.length)} running, today ${String(state.today.shipped)} shipped, ${String(state.today.failed)} failed.`);
  for (const a of agents) {
    const where = a.place.name === '' ? a.repo.name : `${a.repo.name} · ${a.place.kind} ${a.place.name}`;
    output.appendLine(`  ${deriveState(a, now).padEnd(9)} ${a.kind === 'subagent' ? '  ↳ ' : ''}${a.name}  [${where}]  source=${state.sources[a.id] ?? 'hook'}${a.currentStep === undefined ? '' : `  now: ${a.currentStep}`}`);
  }
}

export function deactivate(): void {
  // The service keeps running for other windows and the mod; it stops itself when idle.
}
