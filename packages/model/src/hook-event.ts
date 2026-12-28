import { isRecord, str, type JsonRecord } from './guards.js';
import { PROMPT_MAX } from './prompt-excerpt.js';
import type { TaskChange } from './task-list.js';

/** Scalar fields of a tool's input. Nested values are dropped: only short summaries are kept. */
export type ToolInput = Readonly<Record<string, string | number | boolean | null>>;

interface Base {
  readonly sessionId: string;
  readonly cwd: string;
  /** Set when the event comes from a subagent. */
  readonly agentId?: string;
  readonly agentType?: string;
  /** Path of the session transcript file. */
  readonly transcriptPath?: string;
}

interface ToolBase extends Base {
  readonly toolName: string;
  readonly toolInput: ToolInput;
  /** Id of the tool call, from `tool_use_id`. */
  readonly toolUseId?: string;
}

/** Claude Code hook input, typed. Field names follow https://code.claude.com/docs/en/hooks.md. */
export type HookEvent =
  | (Base & { readonly event: 'SessionStart'; readonly source?: string; readonly sessionTitle?: string })
  | (Base & { readonly event: 'UserPromptSubmit'; readonly sessionTitle?: string; readonly prompt?: string; /** Set by the service only: Herd sent this prompt. */ readonly byHerd?: true; /** Set by the service only: Herd's mod did not see the owner send this prompt. */ readonly byOther?: true })
  | (ToolBase & { readonly event: 'PreToolUse' })
  | (ToolBase & { readonly event: 'PostToolUse'; readonly taskChange?: TaskChange })
  | (ToolBase & { readonly event: 'PostToolUseFailure'; readonly error?: string })
  | (ToolBase & { readonly event: 'PermissionRequest'; readonly dialogQuestion?: string })
  | (ToolBase & { readonly event: 'PermissionDenied'; readonly reason?: string })
  | (Base & { readonly event: 'Notification'; readonly message?: string; readonly notificationType?: string })
  | (Base & { readonly event: 'SubagentStart' })
  | (Base & { readonly event: 'SubagentStop'; readonly lastAssistantMessage?: string })
  | (Base & { readonly event: 'TaskCreated'; readonly taskId?: string })
  | (Base & { readonly event: 'TaskCompleted'; readonly taskId?: string })
  | (Base & { readonly event: 'Stop'; readonly lastAssistantMessage?: string })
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

type NativeStatus = 'pending' | 'in_progress' | 'completed';

function nativeStatus(value: string | undefined): NativeStatus | undefined {
  return value === 'pending' || value === 'in_progress' || value === 'completed' ? value : undefined;
}

/**
 * The task change a task tool made, read from the hook's `tool_input` and `tool_response`. Other tools give none.
 * The transcript rebuild passes a call's input and its `toolUseResult` in the same shape.
 */
export function taskChange(toolName: string, input: JsonRecord): TaskChange | undefined {
  const toolIn = isRecord(input['tool_input']) ? input['tool_input'] : {};
  const toolOut = isRecord(input['tool_response']) ? input['tool_response'] : {};
  switch (toolName) {
    case 'TaskCreate': {
      const task = isRecord(toolOut['task']) ? toolOut['task'] : undefined;
      const id = task === undefined ? undefined : str(task, 'id');
      if (id === undefined) return undefined;
      const subject = str(task ?? {}, 'subject') ?? str(toolIn, 'subject');
      return { kind: 'native', id, status: 'pending', ...(subject === undefined ? {} : { subject }) };
    }
    case 'TaskUpdate': {
      const id = str(toolIn, 'taskId');
      const given = str(toolIn, 'status');
      const status = given === 'deleted' ? given : nativeStatus(given);
      if (id === undefined || status === undefined || toolOut['success'] === false) return undefined;
      const subject = str(toolIn, 'subject');
      return { kind: 'native', id, status, ...(subject === undefined ? {} : { subject }) };
    }
    case 'TodoWrite': {
      const list = toolIn['todos'];
      if (!Array.isArray(list)) return undefined;
      const todos = list.flatMap((item: unknown) => {
        const content = isRecord(item) ? str(item, 'content') : undefined;
        const status = isRecord(item) ? nativeStatus(str(item, 'status')) : undefined;
        return content === undefined || status === undefined ? [] : [{ content, status }];
      });
      return { kind: 'todos', todos };
    }
    default:
      return undefined;
  }
}

/** The most characters of the last chat message that a Stop event keeps. */
export const LAST_MESSAGE_MAX = 4000;

/** Tools that open a dialog and wait for the user. */
export function isDialogTool(toolName: string): boolean {
  return toolName === 'AskUserQuestion' || toolName === 'ExitPlanMode';
}

/** The end of a message, at most LAST_MESSAGE_MAX characters. The cut never leaves half a surrogate pair. */
function tailOf(message: string): string {
  return message.slice(-LAST_MESSAGE_MAX).replace(/^[\uDC00-\uDFFF]/, '');
}

/** The question a dialog tool shows. Undefined for other tools or when no question text is found. */
function dialogQuestion(toolName: string, raw: JsonRecord): string | undefined {
  if (toolName === 'ExitPlanMode') return 'Approve the plan?';
  if (toolName !== 'AskUserQuestion') return undefined;
  const toolIn = isRecord(raw['tool_input']) ? raw['tool_input'] : {};
  const questions = toolIn['questions'];
  if (!Array.isArray(questions)) return undefined;
  const first: unknown = questions[0];
  const text = isRecord(first) ? str(first, 'question')?.trim() : undefined;
  if (text === undefined || text === '') return undefined;
  return questions.length > 1 ? `${text} (+${String(questions.length - 1)} more)` : text;
}

/** Claude Code sends the end of a background command to Claude as a prompt. No field of the hook tells it apart. */
export function isTaskNotification(prompt: string): boolean {
  return prompt.trimStart().startsWith('<task-notification>');
}

/** True when the owner sent this prompt, as far as Herd can tell: not a subagent's, not a notice that Claude Code wrote, and not marked by the service. */
export function isOwnerPrompt(event: HookEvent): boolean {
  return event.event === 'UserPromptSubmit' && event.agentId === undefined && event.byHerd !== true && event.byOther !== true && !isTaskNotification(event.prompt ?? '');
}

/** Parses one hook's stdin JSON. Returns null for anything Herd does not use. */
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
    ...opt('transcriptPath', str(input, 'transcript_path')),
  };
  const tool = (): ToolBase => ({ ...base, toolName: str(input, 'tool_name') ?? '', toolInput: toolInput(input), ...opt('toolUseId', str(input, 'tool_use_id')) });
  switch (event) {
    case 'SessionStart':
      return ({ event, ...base, ...opt('source', str(input, 'source')), ...opt('sessionTitle', str(input, 'session_title')) });
    case 'UserPromptSubmit':
      return ({ event, ...base, ...opt('sessionTitle', str(input, 'session_title')), ...opt('prompt', str(input, 'prompt')?.slice(0, PROMPT_MAX)) });
    case 'PreToolUse':
      return { event, ...tool() };
    case 'PermissionRequest':
      return { event, ...tool(), ...opt('dialogQuestion', dialogQuestion(str(input, 'tool_name') ?? '', input)) };
    case 'PostToolUse': {
      const change = taskChange(str(input, 'tool_name') ?? '', input);
      return { event, ...tool(), ...(change === undefined ? {} : { taskChange: change }) };
    }
    case 'PostToolUseFailure':
      return ({ event, ...tool(), ...opt('error', str(input, 'error')) });
    case 'PermissionDenied':
      return ({ event, ...tool(), ...opt('reason', str(input, 'reason')) });
    case 'Notification':
      return ({ event, ...base, ...opt('message', str(input, 'message')), ...opt('notificationType', str(input, 'notification_type')) });
    case 'SubagentStart':
      return { event, ...base };
    case 'Stop': {
      const message = str(input, 'last_assistant_message');
      return { event, ...base, ...opt('lastAssistantMessage', message === undefined ? undefined : tailOf(message)) };
    }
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
