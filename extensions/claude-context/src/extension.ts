import { homedir } from 'node:os';
import { execFileRunner, type Exec } from '@fleet/claude-cli';
import * as vscode from 'vscode';
import { CatalogPanel, type DataMessage } from './panel.js';
import { CatalogStore } from './store.js';

/** Internal probe for the extension tests, under `_test` on the exports. Not a public API. */
export interface CatalogTestProbe {
  readonly lastData: () => DataMessage | undefined;
}

function envOr(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

export function activate(context: vscode.ExtensionContext): { readonly _test: CatalogTestProbe | undefined } {
  const claude = envOr('FLEET_CLAUDE', 'claude');
  // The claude command comes from FLEET_CLAUDE so tests never run the real CLI.
  const exec: Exec = (_file, args, options) => execFileRunner(claude, args, options);
  const store = new CatalogStore(context.globalState);
  const deps = { extensionUri: context.extensionUri, store, exec, home: envOr('CLAUDE_CONTEXT_HOME', homedir()), env: process.env, now: Date.now };
  context.subscriptions.push(
    vscode.commands.registerCommand('context.open', () => {
      CatalogPanel.show(deps);
    }),
    vscode.commands.registerCommand('context.refresh', async () => {
      const open = CatalogPanel.open;
      if (open === undefined) CatalogPanel.show(deps);
      else await open.reload(true);
    }),
  );
  const probe: CatalogTestProbe = { lastData: () => CatalogPanel.open?.lastData };
  return { _test: context.extensionMode === vscode.ExtensionMode.Test ? probe : undefined };
}

export function deactivate(): void {
  CatalogPanel.open?.dispose();
}
