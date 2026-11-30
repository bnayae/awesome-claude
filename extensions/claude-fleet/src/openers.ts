import type { Agent } from '@fleet/model';
import * as vscode from 'vscode';
import { chatTarget } from './chat-target.js';

/** The official chat with `session=` only (never `prompt=`: it would send a message, spike S5). */
export async function openInChat(session: Agent): Promise<void> {
  const uri = vscode.Uri.from({ scheme: vscode.env.uriScheme, authority: 'anthropic.claude-code', path: '/open', query: `session=${encodeURIComponent(session.sessionId)}` });
  await vscode.env.openExternal(uri);
}

/** A terminal that resumes the session where it started (spike S1). */
export function openInTerminal(session: Agent): void {
  const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
  const target = chatTarget(session, folders);
  const cwd = target.kind === 'terminal' ? target.cwd : (session.cwd ?? session.place.path);
  const terminal = vscode.window.createTerminal({ name: `Claude: ${session.name}`, cwd, shellPath: 'claude', shellArgs: ['--resume', session.sessionId] });
  terminal.show();
}
