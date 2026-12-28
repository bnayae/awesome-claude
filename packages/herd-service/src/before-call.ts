import { stat } from 'node:fs/promises';
import { isRecord, isTaskNotification, str, type JsonRecord } from '@herd/model';
import type { GateDeps } from './auto-gate.js';
import { readNewLines } from './transcript.js';

/** A tool call of the main session, as its `PreToolUse` hook named it. */
export interface ToolCall {
  /** The transcript of the session. */
  readonly path: string;
  readonly toolUseId: string;
}
export type FoundCall = { readonly found: false } | { readonly found: true; readonly text?: string };

/** How much of a transcript's end is read. The text right before a call is close to it. */
const TAIL_BYTES = 1024 * 1024;
/** Claude Code writes a call after its hooks started: 0.1 to 0.5 s later in a real session. */
const LOOK_EVERY_MS = 100;
const LOOKS = 20;

// These errors are logged: they never hold a path or transcript text.
const UNREADABLE = 'the transcript could not be read';
const UNCLEAR = 'the transcript is not clear before the question';
const NOT_THERE = 'the transcript does not show the question';

function parse(line: string): JsonRecord | null {
  try {
    const value: unknown = JSON.parse(line);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** The parts of a user or assistant message. A plain text is one part. Null when the line has none. */
function partsOf(line: JsonRecord): readonly JsonRecord[] | null {
  const { message } = line;
  const content = isRecord(message) ? message['content'] : undefined;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter(isRecord) : null;
}

const isCall = (part: JsonRecord, id: string): boolean => part['type'] === 'tool_use' && part['id'] === id;

/** The place of the call's line, or -1. */
function callAt(lines: readonly string[], toolUseId: string): number {
  return lines.findLastIndex((line) => {
    // Most lines are not parsed: a line can hold a whole file.
    const value = line.includes(toolUseId) ? parse(line) : null;
    return value !== null && value['type'] === 'assistant' && (partsOf(value) ?? []).some((part) => isCall(part, toolUseId));
  });
}

function replyId({ message }: JsonRecord): string | undefined {
  return isRecord(message) ? str(message, 'id') : undefined;
}

/**
 * All that Claude wrote between the last tool result, or the prompt, and a tool call. With no text there: the last text
 * before it in the same turn, as in "Next I drop the table", a task update, "Shall I go on?". A result that stands
 * inside the reply of the call belongs to a parallel call, so it cuts nothing off. `whole`: the lines start at the start of the
 * file. An Error when a text may be missing: then the question is not clear.
 */
export function textBeforeCall(lines: readonly string[], toolUseId: string, whole: boolean): FoundCall | Error {
  const at = callAt(lines, toolUseId);
  if (at === -1) return { found: false };
  const texts: string[] = [];
  let reply: string | undefined;
  let pastResult = false;
  const found = (): FoundCall => ({ found: true, ...(texts.length === 0 ? {} : { text: texts.join('\n\n') }) });
  for (const line of lines.slice(0, at + 1).reverse()) {
    const value = parse(line);
    // The summary of a compacted session stands in for texts that are gone.
    if (value === null || value['isCompactSummary'] === true) return new Error(UNCLEAR);
    const type = value['type'];
    if ((type !== 'user' && type !== 'assistant') || value['isSidechain'] === true || value['isMeta'] === true) continue;
    const parts = partsOf(value);
    if (parts === null) return new Error(UNCLEAR);
    if (type === 'user') {
      // The end of a background command is written as a prompt, but the turn goes on.
      if (parts.length > 0 && parts.every((part) => isTaskNotification(str(part, 'text') ?? ''))) continue;
      // A prompt starts the turn. A tool result is part of it.
      if (parts.some((part) => part['type'] !== 'tool_result')) return found();
      pastResult = true;
      continue;
    }
    const id = replyId(value);
    if (pastResult && (id === undefined || id !== reply)) {
      if (texts.length > 0) return found();
      // An earlier reply of the turn: its text counts only when no later one had any.
      reply = id;
    }
    const call = parts.findIndex((part) => isCall(part, toolUseId));
    if (call !== -1) reply = id;
    for (const part of (call === -1 ? parts : parts.slice(0, call)).toReversed()) {
      const text = part['type'] === 'text' ? (str(part, 'text') ?? '') : '';
      if (text.trim() !== '') texts.unshift(text);
    }
  }
  return whole ? found() : new Error(UNCLEAR);
}

/** The last lines of a transcript. `rest`: a last line that is still being written. `whole`: they are all its lines. */
async function readTail(path: string): Promise<{ readonly lines: readonly string[]; readonly rest: string; readonly whole: boolean } | Error> {
  try {
    const { size } = await stat(path);
    const offset = Math.max(0, size - TAIL_BYTES);
    const read = await readNewLines(path, { offset, rest: '' }, TAIL_BYTES);
    if (read instanceof Error) return new Error(UNREADABLE);
    // The first line of a part of a file is cut.
    return { lines: offset === 0 ? read.lines : read.lines.slice(1), rest: read.rest, whole: offset === 0 };
  } catch {
    return new Error(UNREADABLE);
  }
}

/**
 * True while the transcript shows no result of the call. Claude Code writes one when the person answers, approves,
 * rejects or presses Esc, 0.1 to 0.3 s later. False also when that is not clear. Never throws.
 */
export async function isUnanswered({ path, toolUseId }: ToolCall): Promise<boolean> {
  const tail = await readTail(path);
  if (tail instanceof Error) return false;
  const at = callAt(tail.lines, toolUseId);
  // Any later line that names the call may be its result, also one that is not clear.
  return at !== -1 && ![...tail.lines.slice(at + 1), tail.rest].some((line) => line.includes(toolUseId));
}

/** Waits. Ends early when the gate is over. */
export function pause(ms: number, schedule: GateDeps['schedule'], signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const cancel = schedule(ms, resolve);
    signal.addEventListener('abort', () => { cancel(); resolve(); }, { once: true });
  });
}

/** Reads what Claude wrote before a tool call from the end of the transcript. Looks again for 2 s while the call is not there. Never throws. */
export async function readBeforeCall(call: ToolCall, schedule: GateDeps['schedule'], signal: AbortSignal): Promise<{ readonly text?: string } | Error> {
  for (let looks = 0; ; looks += 1) {
    const tail = await readTail(call.path);
    const seen = tail instanceof Error ? tail : textBeforeCall(tail.lines, call.toolUseId, tail.whole);
    if (seen instanceof Error) return seen;
    if (seen.found) return seen.text === undefined ? {} : { text: seen.text };
    if (looks === LOOKS || signal.aborted) return new Error(NOT_THERE);
    await pause(LOOK_EVERY_MS, schedule, signal);
  }
}

/** The error field of the call's result. Undefined while the transcript shows no result. */
function resultOf(lines: readonly string[], toolUseId: string): { readonly error: unknown } | undefined {
  const at = callAt(lines, toolUseId);
  for (const line of at === -1 ? [] : lines.slice(at + 1)) {
    const value = line.includes(toolUseId) ? parse(line) : null;
    if (value === null || value['type'] !== 'user' || value['isSidechain'] === true) continue;
    const result = partsOf(value)?.find((part) => part['type'] === 'tool_result' && part['tool_use_id'] === toolUseId);
    if (result !== undefined) return { error: result['is_error'] };
  }
  return undefined;
}

/**
 * True when the transcript shows that the call was done: for a plan, that the person approved it. A no is written as an
 * error. Looks again for 2 s while there is no result. Never throws.
 */
export async function wasDone({ path, toolUseId }: ToolCall, schedule: GateDeps['schedule']): Promise<boolean> {
  const never = new AbortController().signal;
  for (let looks = 0; ; looks += 1) {
    const tail = await readTail(path);
    const result = tail instanceof Error ? undefined : resultOf(tail.lines, toolUseId);
    if (result !== undefined) return result.error === undefined || result.error === false;
    if (tail instanceof Error || looks === LOOKS) return false;
    await pause(LOOK_EVERY_MS, schedule, never);
  }
}
