import type { Disposable } from '@fleet/api';
import { avatarFor, formatElapsed } from '@fleet/model';
import * as vscode from 'vscode';
import { chatTarget } from './chat-target.js';
import { openInChat, openInTerminal } from './openers.js';
import type { FleetCore } from './core.js';
import { SERVICE_SOURCE } from './registry.js';

function openFolders(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
}

/**
 * Fleet's own source, openers, actions, avatars, and badge stats, on the same registries as add-ons
 * (spec 8). `togglePin` reaches the open agent view, where pins live.
 */
export function registerBuiltins(core: FleetCore, togglePin: (agentId: string) => void): Disposable[] {
  const { registries, connection } = core;
  return [
    // The fleet service is the first agent source (spec 8); its agents keep their session ids.
    // Composition reads them from the connection on a typed path (registry.ts withSources).
    registries.agentSources.register({
      id: SERVICE_SOURCE,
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
      id: 'fleet.pin',
      label: 'Pin',
      when: () => true,
      run: (agent) => {
        togglePin(agent.id);
      },
    }),
    registries.agentActions.register({
      id: 'fleet.openChat',
      label: 'Open chat',
      when: (agent) => {
        const session = core.findAgent(agent.sessionId);
        return session !== undefined && registries.defaultOpener(session, core.safe) !== undefined;
      },
      run: async (agent) => {
        await core.openChat(agent.sessionId);
      },
    }),
    // Opens the session's folder in a new window. Not the default: spike S1's next step (open the
    // chat in that window) is not proven, so "Open chat" stays with the terminal for other folders.
    registries.sessionOpeners.register({
      id: 'fleet.newWindow',
      label: 'new window',
      priority: -5,
      canOpen: (agent) => agent.kind === 'session' && !registries.isSourceAgent(agent.id) && chatTarget(agent, openFolders()).kind === 'terminal',
      open: async (agent) => {
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(agent.cwd ?? agent.place.path), { forceNewWindow: true });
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
    // Badge card rows (spec 6.5); add-on rows come after these.
    registries.badgeStats.register({
      id: 'fleet.streak',
      label: 'Streak',
      value: (stats) => `🔥 ${String(stats.streak)} ${stats.streak === 1 ? 'day' : 'days'}`,
    }),
    registries.badgeStats.register({
      id: 'fleet.fastest',
      label: 'Fastest',
      value: (stats) => (stats.fastestMs === undefined ? undefined : `⚡ ${formatElapsed(stats.fastestMs)}`),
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
