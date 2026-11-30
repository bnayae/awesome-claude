import { deriveState } from '@fleet/model';
import * as vscode from 'vscode';
import { FleetConnection } from './service.js';
import { checkSetup } from './setup.js';

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Fleet');
  const log = (line: string): void => {
    output.appendLine(line);
  };
  const connection = new FleetConnection(context.asAbsolutePath('dist/fleet-service.cjs'), log);
  context.subscriptions.push(
    output,
    connection,
    vscode.commands.registerCommand('fleet.showState', () => {
      showState(connection, output);
    }),
    vscode.commands.registerCommand('fleet.checkSetup', () => checkSetup(log)),
  );
  void connection.start();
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
