import path from 'node:path';
import type { Agent } from '@fleet/model';

export type ChatTarget = { readonly kind: 'chat' } | { readonly kind: 'terminal'; readonly cwd: string };

function inside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Where "Open chat" goes (spec 6.7). Only the folder the session runs in counts: a worktree of an
 * open repository is another folder, and the official URI cannot reach it (spike S1). The terminal
 * starts where the session started, because `claude --resume` looks up sessions by that folder.
 */
export function chatTarget(session: Pick<Agent, 'cwd' | 'place'>, openFolders: readonly string[]): ChatTarget {
  const folder = session.cwd ?? session.place.path;
  return openFolders.some((f) => inside(folder, f)) ? { kind: 'chat' } : { kind: 'terminal', cwd: folder };
}
