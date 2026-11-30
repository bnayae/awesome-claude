import { isRecord, str, type JsonRecord } from './guards.js';

/** Scalar fields of a tool's input. Nested values are dropped: only short summaries are kept. */
export type ToolInput = Readonly<Record<string, string | number | boolean | null>>;

interface Base {
  readonly sessionId: string;
  readonly cwd: string;
  /** Set when the event comes from a subagent. */
  readonly agentId?: string;
  readonly agentType?: string;
}

interface ToolBase extends Base {
  readonly toolName: string;
  readonly toolInput: ToolInput;
}

/** Claude Code hook input, typed. Field names follow https://code.claude.com/docs/en/hooks.md. */
export type HookEvent =
  | (Base & { readonly event: 'SessionStart'; readonly source?: string; readonly sessionTitle?: string })
  | (Base & { readonly event: 'UserPromptSubmit'; readonly sessionTitle?: string })
  | (ToolBase & { readonly event: 'PreToolUse' })
  | (ToolBase & { readonly event: 'PostToolUseFailure'; readonly error?: string })
  | (ToolBase & { readonly event: 'PermissionRequest' })
  | (ToolBase & { readonly event: 'PermissionDenied'; readonly reason?: string })
  | (Base & { readonly event: 'Notification'; readonly message?: string; readonly notificationType?: string })
  | (Base & { readonly event: 'SubagentStart' })
  | (Base & { readonly event: 'SubagentStop'; readonly lastAssistantMessage?: string })
  | (Base & { readonly event: 'TaskCreated'; readonly taskId?: string })
  | (Base & { readonly event: 'TaskCompleted'; readonly taskId?: string })
  | (Base & { readonly event: 'Stop' })
  | (Base & { readonly event: 'StopFailure'; readonly error?: string })
  | (Base & { readonly event: 'SessionEnd'; readonly reason?: string });

export type HookEventName = HookEvent['event'];

function toolInput(raw: JsonRecord): ToolInput {
  const value = raw['tool_input'];
  if (!isRecord(value)) return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, field] of Object.entries(value)) {
    if (typeof field === 'string' || typeof field === 'number' || typeof field === 'boolean' || field === null) out[key] = field;
  }
  return out;
}

/** `{ key: value }` when value is set, else `{}`. Spread it to add an optional field under exactOptionalPropertyTypes. */
function opt<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  if (value === undefined) return {};
  const out: Partial<Record<K, string>> = {};
  out[key] = value;
  return out;
}

/** Parses one hook's stdin JSON. Returns null for anything Fleet does not use. */
export function parseHookEvent(input: unknown): HookEvent | null {
  if (!isRecord(input)) return null;
  const sessionId = str(input, 'session_id');
  const event = str(input, 'hook_event_name');
  if (sessionId === undefined || event === undefined) return null;
  const base: Base = {
    sessionId,
    cwd: str(input, 'cwd') ?? '',
    ...opt('agentId', str(input, 'agent_id')),
    ...opt('agentType', str(input, 'agent_type')),
  };
  const tool = (): ToolBase => ({ ...base, toolName: str(input, 'tool_name') ?? '', toolInput: toolInput(input) });
  switch (event) {
    case 'SessionStart':
      return ({ event, ...base, ...opt('source', str(input, 'source')), ...opt('sessionTitle', str(input, 'session_title')) });
    case 'UserPromptSubmit':
      return ({ event, ...base, ...opt('sessionTitle', str(input, 'session_title')) });
    case 'PreToolUse':
    case 'PermissionRequest':
      return { event, ...tool() };
    case 'PostToolUseFailure':
      return ({ event, ...tool(), ...opt('error', str(input, 'error')) });
    case 'PermissionDenied':
      return ({ event, ...tool(), ...opt('reason', str(input, 'reason')) });
    case 'Notification':
      return ({ event, ...base, ...opt('message', str(input, 'message')), ...opt('notificationType', str(input, 'notification_type')) });
    case 'SubagentStart':
    case 'Stop':
      return { event, ...base };
    case 'SubagentStop':
      return ({ event, ...base, ...opt('lastAssistantMessage', str(input, 'last_assistant_message')) });
    case 'TaskCreated':
    case 'TaskCompleted':
      return ({ event, ...base, ...opt('taskId', str(input, 'task_id')) });
    case 'StopFailure':
      return ({ event, ...base, ...opt('error', str(input, 'error')) });
    case 'SessionEnd':
      return ({ event, ...base, ...opt('reason', str(input, 'reason')) });
    default:
      return null;
  }
}

const MAX_SUMMARY = 60;
const DETAIL_KEYS = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt'] as const;
const PATH_KEYS: ReadonlySet<string> = new Set(['file_path', 'path']);

function baseName(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts.at(-1) ?? p;
}

/** One short line for a tool call, for example `Bash: pnpm test` or `Edit: state.ts`. */
export function summarizeTool(toolName: string, input: ToolInput): string {
  for (const key of DETAIL_KEYS) {
    const value = input[key];
    if (typeof value !== 'string' || value.trim() === '') continue;
    const detail = PATH_KEYS.has(key) ? baseName(value) : value.replace(/\s+/g, ' ').trim();
    const cut = detail.length > MAX_SUMMARY ? `${detail.slice(0, MAX_SUMMARY - 1)}…` : detail;
    return `${toolName}: ${cut}`;
  }
  return toolName;
}
