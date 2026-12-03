import { computeSetup, execFileRunner, legacyRemoveCommands, listPlugins, setupCommands, type PartState, type SetupState } from '@herd/claude-cli';
import * as vscode from 'vscode';

const PLUGIN_VERSION = '0.0.1';
const DEFAULT_SOURCE = 'bnayae/awesome-claude';

/** POSIX shell quoting for the setup terminal. Windows support comes later (spec 3). */
function shellQuote(arg: string): string {
  return /^[\w@./:-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** The exact commands the setup card shows and runs for the plugin's state (spec 5.5 step 4). */
export function installCommandLines(state: PartState): readonly string[] {
  // Only the user's own (global) value counts: a cloned repository's settings must not choose
  // where a plugin gets installed from. The manifest also scopes this setting to `machine`.
  const inspected = vscode.workspace.getConfiguration('herd').inspect<string>('marketplaceSource');
  const source = inspected?.globalValue ?? inspected?.defaultValue ?? DEFAULT_SOURCE;
  return setupCommands(state, source, false).map((args) => args.map(shellQuote).join(' '));
}

/** The exact commands that remove the old Fleet plugin. */
export function legacyRemoveLines(): readonly string[] {
  return legacyRemoveCommands().map((args) => args.map(shellQuote).join(' '));
}

/** Reads the plugin state from `claude plugin list` now, without waiting for the service. */
export async function readSetup(): Promise<SetupState> {
  return computeSetup(await listPlugins(execFileRunner), PLUGIN_VERSION);
}

/** Runs the install commands in a terminal the user sees. Called only from a click (spec 5.5 step 7). */
export function runInstall(state: PartState, log: (line: string) => void): void {
  const lines = installCommandLines(state);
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
