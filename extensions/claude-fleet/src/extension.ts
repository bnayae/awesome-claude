import { DEFAULT_STATE_SETTINGS, deriveState, EMPTY_FLEET, type Agent, type StateSettings } from '@fleet/model';
import type { KeyAction } from '@fleet/webview-agent-view';
import * as vscode from 'vscode';
import { AgentViewPanel, type PanelDeps } from './agent-view-panel.js';
import type { FleetApi } from '@fleet/api';
import { registerBuiltins } from './builtins.js';
import { FleetCore } from './core.js';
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

/** Internal probe for the extension tests, under `_test` on the API object. Not part of the public API. */
export interface FleetTestProbe {
  readonly statusBarTexts: () => readonly string[];
  readonly connected: () => boolean;
  readonly extrasFor: (agentId: string) => { actions: readonly { id: string }[]; avatar: string | undefined };
  readonly addAgent: (id: string) => void;
}

export function activate(context: vscode.ExtensionContext): FleetApi & { readonly _test: FleetTestProbe | undefined } {
  const output = vscode.window.createOutputChannel('Fleet');
  const log = (line: string): void => {
    output.appendLine(line);
  };
  const serviceScript = context.asAbsolutePath('dist/fleet-service.cjs');
  const connection = new FleetConnection(serviceScript, log);
  const core = new FleetCore(connection, log);
  const statusBar = new FleetStatusBar(core, stateSettings);
  const deps: PanelDeps = {
    extensionUri: context.extensionUri,
    serviceScript,
    status: connection,
    core,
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
      const waiting = Object.values(core.viewState()?.agents ?? {}).find((a) => deriveState(a, Date.now(), stateSettings()) === 'needs-you');
      if (waiting !== undefined) panel.focusAgent(waiting.id);
    }),
    vscode.commands.registerCommand('fleet.openChat', async (sessionId: unknown) => {
      const opened = typeof sessionId === 'string' && (await core.openChat(sessionId));
      if (!opened) void vscode.window.showWarningMessage('Fleet: that session is not known any more.');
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
  context.subscriptions.push(core, ...registerBuiltins(core, (id) => AgentViewPanel.open?.togglePin(id)));
  void connection.start();

  // Test probe: a fake agent source, and the extras the view would get for one of its agents.
  const testAgents: Agent[] = [];
  const probe: FleetTestProbe = {
    statusBarTexts: () => statusBar.texts(),
    connected: () => connection.connected,
    extrasFor: (agentId) => {
      const state = core.viewState() ?? { ...EMPTY_FLEET };
      const withTest = { ...state, agents: { ...state.agents, ...Object.fromEntries(testAgents.map((a) => [`fleet.test:${a.id}`, { ...a, id: `fleet.test:${a.id}` }])) } };
      const extras = core.extras(withTest, core.badge() ?? { shipped: 0, successPercent: null, streak: 0, agentMs: 0 });
      const id = `fleet.test:${agentId}`;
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
