import type { Agent } from '@fleet/model';
import * as vscode from 'vscode';
import { chatTarget } from './chat-target.js';

/**
 * "Open chat" (spec 6.7). In this window's folders: the official chat with `session=` only
 * (never `prompt=`: it would send a message, spike S5). Elsewhere: a terminal that resumes the
 * session where it started (spike S1).
 */
export async function openChat(session: Agent): Promise<void> {
  const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
  const target = chatTarget(session, folders);
  if (target.kind === 'chat') {
    const uri = vscode.Uri.from({ scheme: vscode.env.uriScheme, authority: 'anthropic.claude-code', path: '/open', query: `session=${encodeURIComponent(session.sessionId)}` });
    await vscode.env.openExternal(uri);
    return;
  }
  const terminal = vscode.window.createTerminal({ name: `Claude: ${session.name}`, cwd: target.cwd, shellPath: 'claude', shellArgs: ['--resume', session.sessionId] });
  terminal.show();
}
