import { homedir } from 'node:os';
import { execFileRunner, type Exec } from '@herd/claude-cli';
import * as vscode from 'vscode';
import { CatalogPanel, type DataMessage, type PanelDeps } from './panel.js';
import { CatalogStore } from './store.js';

function envOr(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

export interface ContextRegistration {
  readonly disposables: readonly vscode.Disposable[];
  /** Opens the Context tab (or reveals it). Used by the URI handler and the open command. */
  readonly openContext: () => void;
  /** The last data the open Context panel got, or undefined while it has not opened. For tests. */
  readonly data: () => DataMessage | undefined;
}

/** Registers the Context commands. Nothing is read, stored or run until a command runs. */
export function registerContext(context: vscode.ExtensionContext): ContextRegistration {
  const claude = envOr('HERD_CLAUDE', 'claude');
  // The claude command comes from HERD_CLAUDE so tests never run the real CLI.
  const exec: Exec = (_file, args, options) => execFileRunner(claude, args, options);
  let deps: PanelDeps | undefined;
  const panelDeps = (): PanelDeps => {
    deps ??= { extensionUri: context.extensionUri, store: new CatalogStore(context.globalState), exec, home: envOr('HERD_CONTEXT_HOME', homedir()), env: process.env, now: Date.now };
    return deps;
  };
  const openContext = (): void => {
    CatalogPanel.show(panelDeps());
  };
  const disposables = [
    vscode.commands.registerCommand('herd.openContext', openContext),
    vscode.commands.registerCommand('herd.refreshContext', async () => {
      const open = CatalogPanel.open;
      if (open === undefined) openContext();
      else await open.reload(true);
    }),
    { dispose: () => { CatalogPanel.open?.dispose(); } },
  ];
  return { disposables, openContext, data: () => CatalogPanel.open?.lastData };
}
