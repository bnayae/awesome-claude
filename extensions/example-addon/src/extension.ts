// A template for Herd add-ons: one session opener and one agent action through the public API.
// Copy this folder, rename the ids, and change what open() and run() do.
// Types only: `@herd/api` is not on npm yet, so an add-on outside this repository copies its
// src/index.ts. The version is a plain number here, not a runtime import.
import type { HerdApi } from '@herd/api';
import * as vscode from 'vscode';

const HERD_ID = 'BnayaEshet.herd';
/** The Herd API version this add-on was written for. */
const API_VERSION = 1;

/** The Herd API, if Herd is installed and speaks the version this add-on was written for. */
function isHerdApi(value: unknown): value is HerdApi {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    value.version === API_VERSION &&
    'sessionOpeners' in value &&
    'agentActions' in value
  );
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // `extensionDependencies` makes VS Code activate Herd first; activate() returns its API.
  const exports: unknown = await vscode.extensions.getExtension(HERD_ID)?.activate();
  if (!isHerdApi(exports)) {
    void vscode.window.showWarningMessage(`Herd example add-on: Herd API version ${String(API_VERSION)} not found.`);
    return;
  }
  const herd = exports;

  context.subscriptions.push(
    // Shows as "Open in Finder / Explorer" in an expanded ribbon. A low priority keeps it from
    // becoming the default "Open chat".
    herd.sessionOpeners.register({
      id: 'example.revealFolder',
      label: 'Finder / Explorer',
      priority: -10,
      canOpen: (agent) => agent.place.path !== '',
      open: async (agent) => {
        await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(agent.place.path));
      },
    }),
    // A button in the expanded ribbon's Actions row, for every session.
    herd.agentActions.register({
      id: 'example.copySessionId',
      label: 'Copy session id',
      when: (agent) => agent.kind === 'session',
      run: async (agent) => {
        await vscode.env.clipboard.writeText(agent.sessionId);
      },
    }),
  );
}

export function deactivate(): void {
  // Registrations are disposed through context.subscriptions.
}
