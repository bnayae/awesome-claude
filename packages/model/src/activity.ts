import type { ToolInput } from './hook-event.js';

/** What a tool call does, in the order charts list the kinds. */
export type ToolKind = 'reading' | 'editing' | 'commands' | 'delegating' | 'web' | 'other';
export const TOOL_KINDS: readonly ToolKind[] = ['reading', 'editing', 'commands', 'delegating', 'web', 'other'];

const KIND_OF: Readonly<Record<string, ToolKind>> = {
  Read: 'reading',
  Grep: 'reading',
  Glob: 'reading',
  LS: 'reading',
  Edit: 'editing',
  Write: 'editing',
  NotebookEdit: 'editing',
  Bash: 'commands',
  Agent: 'delegating',
  Task: 'delegating',
  WebFetch: 'web',
  WebSearch: 'web',
};

export function toolKind(toolName: string): ToolKind {
  return KIND_OF[toolName] ?? 'other';
}

const UPKEEP_TOOLS: ReadonlySet<string> = new Set(['ArtifactData', 'TaskCreate', 'TaskUpdate', 'TodoWrite']);
const UPKEEP_PREFIX = 'mcp__claude-artifacts__db_';
const UPKEEP_SCRIPT = /\/herd\/\S*\/(?:ask|task-state|monitor-link|report|session-note|tasks)\.mjs/;

/** Monitor upkeep: calls that keep the Herd page current. They are not work and never mark a minute. */
export function isUpkeep(toolName: string, toolInput: ToolInput): boolean {
  if (UPKEEP_TOOLS.has(toolName) || toolName.startsWith(UPKEEP_PREFIX)) return true;
  const command = toolInput['command'];
  return toolName === 'Bash' && typeof command === 'string' && UPKEEP_SCRIPT.test(command);
}
