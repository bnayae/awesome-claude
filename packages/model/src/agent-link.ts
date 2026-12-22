import type { SessionTask } from './task-list.js';

export type TaskLink = { readonly taskId: string; readonly by: 'tag' | 'guess' };

const TAG = /^\[([A-Za-z0-9._-]{1,64})\][ \t]*/;
const WORKING: ReadonlySet<string> = new Set(['running', 'review', 'fixing']);
const HERD_JOB = /\bherd\b[^\s"']*[\\/]scripts[\\/](ask|tasks)\.mjs/;

/** Links an agent to a task: by a leading `[id]` tag, else by the single working task. */
export function linkAgent(description: string, tasks: readonly SessionTask[]): { readonly label: string; readonly link?: TaskLink } {
  const tag = TAG.exec(description);
  const tagged = tag?.[1];
  if (tag && tagged !== undefined && tasks.some((task) => task.id === tagged)) {
    return { label: description.slice(tag[0].length), link: { taskId: tagged, by: 'tag' } };
  }
  const working = tasks.filter((task) => WORKING.has(task.state));
  const only = working.length === 1 ? working[0] : undefined;
  return only ? { label: description, link: { taskId: only.id, by: 'guess' } } : { label: description };
}

/** True for a shell command that runs Herd's own ask.mjs or tasks.mjs script. */
export function isHerdJob(command: string): boolean {
  return HERD_JOB.test(command);
}
