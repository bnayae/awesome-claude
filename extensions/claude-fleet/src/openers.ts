import path from 'node:path';
import type { Agent } from '@fleet/model';
import * as vscode from 'vscode';

function inside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** True when the session's folder belongs to a folder open in this window. */
export function inThisWindow(agent: Agent): boolean {
  return (vscode.workspace.workspaceFolders ?? []).some((f) => f.uri.scheme === 'file' && (inside(agent.place.path, f.uri.fsPath) || inside(agent.repo.root, f.uri.fsPath)));
}

/**
 * "Open chat" (spec 6.7). In this window's folders: the official chat with `session=` only
 * (never `prompt=`: it would send a message, spike S5). Elsewhere: a terminal that resumes the
 * session in its own folder, because the official URI does not reach other folders (spike S1).
 */
export async function openChat(session: Agent): Promise<void> {
  if (inThisWindow(session)) {
    const uri = vscode.Uri.from({ scheme: vscode.env.uriScheme, authority: 'anthropic.claude-code', path: '/open', query: `session=${encodeURIComponent(session.sessionId)}` });
    await vscode.env.openExternal(uri);
    return;
  }
  const terminal = vscode.window.createTerminal({ name: `Claude: ${session.name}`, cwd: session.place.path, shellPath: 'claude', shellArgs: ['--resume', session.sessionId] });
  terminal.show();
}
