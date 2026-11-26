import { DEFAULT_STATE_SETTINGS } from '@fleet/model';
import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Fleet');
  context.subscriptions.push(output);
  // Proves the workspace package is bundled; replaced by real startup work in M1.
  output.appendLine(`Fleet activated. State settings: ${JSON.stringify(DEFAULT_STATE_SETTINGS)}`);
}

export function deactivate(): void {
  // Nothing to release yet; subscriptions are disposed by VS Code.
}
