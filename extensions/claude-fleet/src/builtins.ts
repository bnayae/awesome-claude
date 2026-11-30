import type { Disposable } from '@fleet/api';
import { avatarFor } from '@fleet/model';
import * as vscode from 'vscode';
import { chatTarget } from './chat-target.js';
import { openInChat, openInTerminal } from './openers.js';
import type { Registries } from './registry.js';
import type { FleetConnection } from './service.js';

function openFolders(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
}

/** Fleet's own openers, actions, and avatars, registered through the public API (spec 8). */
export function registerBuiltins(registries: Registries, connection: FleetConnection): Disposable[] {
  return [
    // The fleet service is the first agent source (spec 8); its agents keep their session ids.
    registries.agentSources.register({
      id: 'fleet.service',
      agents: () => Object.values(connection.state?.agents ?? {}),
      onDidChange: (listener) => connection.onDidChange(listener),
    }),
    registries.sessionOpeners.register({
      id: 'fleet.officialChat',
      label: 'Claude Code chat',
      priority: 100,
      // Agents from add-on sources are not Claude sessions this machine can resume.
      canOpen: (agent) => !registries.isSourceAgent(agent.id) && chatTarget(agent, openFolders()).kind === 'chat',
      open: (agent) => openInChat(agent),
    }),
    registries.sessionOpeners.register({
      id: 'fleet.terminal',
      label: 'terminal',
      priority: 0,
      canOpen: (agent) => !registries.isSourceAgent(agent.id),
      open: (agent) => {
        openInTerminal(agent);
      },
    }),
    registries.agentActions.register({
      id: 'fleet.stop',
      label: 'Stop',
      danger: true,
      // Only background sessions can be stopped from outside (spike S8).
      when: (agent) => agent.kind === 'session' && agent.endedAt === undefined && connection.state?.kinds[agent.id] === 'background',
      run: (agent) => {
        connection.stop(agent.id);
      },
    }),
    registries.avatars.register({
      id: 'fleet.builtin',
      avatar: (agent) => {
        const a = avatarFor(agent);
        return a.kind === 'emoji' ? a.emoji : undefined;
      },
    }),
  ];
}
