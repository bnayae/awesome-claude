import { computeSetup, execFileRunner, listPlugins, type PartState, type SetupState } from '@herd/claude-cli';
import * as vscode from 'vscode';
import { commandLines, DEFAULT_SOURCE, legacyRemoveLines } from './setup-lines.js';

const PLUGIN_VERSION = '0.0.1';

/** The exact commands the setup card shows and runs for the plugin's state (spec 5.5 step 4). */
export function installCommandLines(state: PartState, legacy: boolean): readonly string[] {
  // Only the user's own (global) value counts: a cloned repository's settings must not choose
  // where a plugin gets installed from. The manifest also scopes this setting to `machine`.
  const inspected = vscode.workspace.getConfiguration('herd').inspect<string>('marketplaceSource');
  return commandLines(state, inspected?.globalValue ?? inspected?.defaultValue ?? DEFAULT_SOURCE, legacy);
}

/** Reads the plugin state from `claude plugin list` now, without waiting for the service. */
export async function readSetup(): Promise<SetupState> {
  return computeSetup(await listPlugins(execFileRunner), PLUGIN_VERSION);
}

/** Runs the install commands in a terminal the user sees. Called only from a click (spec 5.5 step 7). */
export function runInstall(state: PartState, legacy: boolean, log: (line: string) => void): void {
  const lines = installCommandLines(state, legacy);
  if (lines.length === 0) return;
  log(`Running setup: ${lines.join(' ; ')}`);
  const terminal = vscode.window.createTerminal({ name: 'Herd setup' });
  terminal.show();
  // `;`, not `&&`: `marketplace add` fails when the marketplace is already known, and install must still run.
  terminal.sendText(lines.join(' ; '));
}

/** Runs the removal commands in a terminal the user sees. Called only from a click. */
export function runLegacyRemove(log: (line: string) => void): void {
  const lines = legacyRemoveLines();
  log(`Removing the old Fleet plugin: ${lines.join(' ; ')}`);
  const terminal = vscode.window.createTerminal({ name: 'Herd setup' });
  terminal.show();
  // `;`, not `&&`: the marketplace should still go when the plugin was already uninstalled.
  terminal.sendText(lines.join(' ; '));
}
