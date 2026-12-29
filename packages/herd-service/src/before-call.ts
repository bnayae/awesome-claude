import { stat } from 'node:fs/promises';
import { isRecord, isTaskNotification, LAST_MESSAGE_MAX, str, type AskSpec, type JsonRecord } from '@herd/model';
import { opensAsk } from './ask-command.js';
import type { GateDeps } from './auto-gate.js';
import { readNewLines } from './transcript.js';

/** A tool call of the main session, as its `PreToolUse` hook named it. */
export interface ToolCall {
  /** The transcript of the session. */
  readonly path: string;
  readonly toolUseId: string;
}
/** What Claude wrote in the turn up to its question. `earlier`: the blocks of text before `text`, oldest first. */
export interface TurnText {
  readonly text?: string;
  readonly earlier?: readonly string[];
  /** The turn has, or may have, text before `earlier`. */
  readonly earlierCut?: true;
  /** The last block of `earlier` is the start of the reply that ends with the question. */
  readonly splitReply?: true;
}
export type FoundText = { readonly found: false } | ({ readonly found: true } & TurnText);

/** How much of the earlier text the agent reads: its end. */
export const EARLIER_TEXT_MAX = 4_000;
/** How much of a transcript's end is read. */
const TAIL_BYTES = 1024 * 1024;
/** How much is read when the turn started before that. */
const LONG_TAIL_BYTES = 16 * TAIL_BYTES;
/** Claude Code writes a call after its hooks started: 0.1 to 0.5 s later in a real session. The last text can come late at a `Stop` too. */
const LOOK_EVERY_MS = 100;
const LOOKS = 20;

// These errors are logged: they never hold a path or transcript text.
const UNREADABLE = 'the transcript could not be read';
const UNCLEAR = 'the transcript is not clear before the question';
const MANY = 'the transcript shows more than one call for the question';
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

/** The parts of a reply with text, up to the call with this id. */
function textsOf(parts: readonly JsonRecord[], toolUseId?: string): readonly string[] {
  const call = toolUseId === undefined ? -1 : parts.findIndex((part) => isCall(part, toolUseId));
  return (call === -1 ? parts : parts.slice(0, call)).map((part) => (part['type'] === 'text' ? (str(part, 'text') ?? '') : '')).filter((text) => text.trim() !== '');
}

interface TurnBlocks {
  readonly blocks: readonly (readonly string[])[];
  readonly cut: boolean;
}

const joined = (texts: readonly string[]): string => texts.join('\n\n');

/**
 * What Claude wrote in the turn that `lines` end in, as blocks of texts, oldest first. A tool result ends a block. One
 * that stands inside the last reply belongs to a parallel call, so it cuts nothing off. `whole`: the lines start at the start
 * of the file. An Error when a text may be missing. Once the blocks before the last one hold all that the agent reads, older text
 * is left out, and `cut` tells that there is, or may be, some.
 */
function turnBlocks(lines: readonly string[], whole: boolean, toolUseId?: string): TurnBlocks | Error {
  const blocks: string[][] = [[]];
  const missing = (): TurnBlocks | Error => (isFull ? { blocks, cut: true } : new Error(UNCLEAR));
  let isFull = false;
  let reply: string | undefined;
  let pastResult = false;
  for (const line of [...lines].reverse()) {
    const value = parse(line);
    // The summary of a compacted session stands in for texts that are gone.
    if (value === null || value['isCompactSummary'] === true) return missing();
    const type = value['type'];
    if ((type !== 'user' && type !== 'assistant') || value['isSidechain'] === true || value['isMeta'] === true) continue;
    const parts = partsOf(value);
    if (parts === null) return missing();
    if (type === 'user') {
      // The end of a background command is written as a prompt, but the turn goes on.
      if (parts.length > 0 && parts.every((part) => isTaskNotification(str(part, 'text') ?? ''))) continue;
      // A prompt starts the turn. A tool result is part of it.
      if (parts.some((part) => part['type'] !== 'tool_result')) return { blocks, cut: false };
      pastResult = true;
      continue;
    }
    const id = replyId(value);
    const texts = textsOf(parts, toolUseId);
    if (pastResult && (id === undefined || id !== reply) && blocks[0]?.length !== 0) {
      isFull ||= blocks.slice(0, -1).reduce((sum, block) => sum + joined(block).length, 0) >= EARLIER_TEXT_MAX;
      if (isFull && texts.length > 0) return { blocks, cut: true };
      if (isFull) continue;
      blocks.unshift([]);
    }
    // Before the first result, only the reply of the question itself counts as the last one.
    if (pastResult || reply === undefined) reply = id;
    blocks[0]?.unshift(...texts);
  }
  return whole ? { blocks, cut: false } : missing();
}

/** The last block is the text of the question, the others came before it. */
function turnText({ blocks, cut }: TurnBlocks): TurnText {
  const texts = blocks.filter((block) => block.length > 0).map(joined);
  const text = texts.at(-1);
  const earlier = texts.slice(0, -1);
  return { ...(text === undefined ? {} : { text }), ...(earlier.length === 0 ? {} : { earlier }), ...(cut ? { earlierCut: true } : {}) };
}

/**
 * All that Claude wrote between the last tool result, or the prompt, and a tool call. With no text there: the last text
 * before it in the same turn, as in "Next I drop the table", a task update, "Shall I go on?". `earlier` has the rest of the turn.
 */
export function textBeforeCall(lines: readonly string[], toolUseId: string, whole: boolean): FoundText | Error {
  const at = callAt(lines, toolUseId);
  if (at === -1) return { found: false };
  const turn = turnBlocks(lines.slice(0, at + 1), whole, toolUseId);
  return turn instanceof Error ? turn : { found: true, ...turnText(turn) };
}

/** A question on the page, with what is known of the tool call that opened it. */
export interface PageCall {
  /** The transcript that the hooks of the session named. */
  readonly path: string;
  readonly sessionId: string;
  readonly spec: AskSpec;
  /** The newest call of `ask.mjs`, when its hook reported it. The report can be lost, or come after the question. */
  readonly reported?: string;
  /** The calls of earlier questions. */
  readonly used: ReadonlySet<string>;
}

/** The end of a background command names its call. */
const ENDED_CALL = /<tool-use-id>([^<]+)<\/tool-use-id>/g;

/** The calls of the running turn that open this very question and did not end. An Error when a line cannot be read. */
function openCalls(lines: readonly string[], { sessionId, spec, used }: PageCall): readonly string[] | Error {
  const ended = new Set(used);
  const results = new Set<string>();
  const open: string[] = [];
  for (const line of [...lines].reverse()) {
    const value = parse(line);
    if (value === null) return new Error(UNCLEAR);
    const { type } = value;
    if (value['isCompactSummary'] === true) break;
    if (type === 'user' || type === 'queue-operation') for (const [, id] of line.matchAll(ENDED_CALL)) if (id !== undefined) ended.add(id);
    if ((type !== 'user' && type !== 'assistant') || value['isSidechain'] === true || value['isMeta'] === true) continue;
    const parts = partsOf(value) ?? [];
    if (type === 'user') {
      if (parts.some((part) => part['type'] !== 'tool_result' && !isTaskNotification(str(part, 'text') ?? ''))) break;
      for (const part of parts) {
        const id = str(part, 'tool_use_id');
        if (id !== undefined) (part['is_error'] === true ? ended : results).add(id);
      }
      continue;
    }
    for (const part of parts) {
      const id = str(part, 'id');
      const input = part['type'] === 'tool_use' && part['name'] === 'Bash' && isRecord(part['input']) ? part['input'] : {};
      // The result of a background command comes at its start.
      const isOver = id === undefined || ended.has(id) || (results.has(id) && input['run_in_background'] !== true);
      if (!isOver && opensAsk(str(input, 'command') ?? '', sessionId, spec)) open.push(id);
    }
  }
  return open;
}

/** What Claude wrote before the call that opened a question on the page. Only one open call may fit the question. */
export function textBeforeAsk(lines: readonly string[], page: PageCall, whole: boolean): (FoundText & { readonly toolUseId?: string }) | Error {
  if (page.reported !== undefined && callAt(lines, page.reported) === -1) return { found: false };
  const open = openCalls(lines, page);
  if (open instanceof Error) return open;
  const [toolUseId, ...others] = open;
  if (toolUseId === undefined) return { found: false };
  if (others.length > 0) return new Error(MANY);
  const text = textBeforeCall(lines, toolUseId, whole);
  return text instanceof Error ? text : { ...text, toolUseId };
}

/** A line of the main session's talk, or one that cannot be read. */
function isTalk(line: string): boolean {
  const value = parse(line);
  return value === null || ((value['type'] === 'user' || value['type'] === 'assistant') && value['isSidechain'] !== true);
}

/**
 * What Claude wrote in the turn before the last text of a `Stop`. Claude Code gives that text trimmed. Not found while it is not the
 * end of the transcript: the last lines may still be on their way. The hook keeps only the end of a long text.
 */
export function textBeforeStop(lines: readonly string[], message: string, whole: boolean): FoundText | Error {
  const at = lines.findLastIndex(isTalk);
  const line = at === -1 ? undefined : lines[at];
  if (line === undefined) return { found: false };
  const value = parse(line);
  if (value === null) return new Error(UNCLEAR);
  const last = value['type'] === 'assistant' ? partsOf(value)?.at(-1) : undefined;
  const text = (last?.['type'] === 'text' ? (str(last, 'text') ?? '') : '').trim();
  const isCut = message.length >= LAST_MESSAGE_MAX - 1;
  if (text === '' || (isCut ? !text.endsWith(message.trim()) : text !== message.trim())) return { found: false };
  const turn = turnBlocks(lines.slice(0, at + 1), whole);
  if (turn instanceof Error) return turn;
  const block = turn.blocks.at(-1) ?? [];
  const found = turnText({ ...turn, blocks: [...turn.blocks.slice(0, -1), block.slice(0, -1), block.slice(-1)] });
  return { found: true, ...found, ...(block.length > 1 ? { splitReply: true } : {}) };
}

/** The last lines of a transcript. `rest`: a last line that is still being written. `whole`: they are all its lines. */
async function readTail(path: string, bytes = TAIL_BYTES): Promise<{ readonly lines: readonly string[]; readonly rest: string; readonly whole: boolean } | Error> {
  try {
    const { size } = await stat(path);
    const offset = Math.max(0, size - bytes);
    const read = await readNewLines(path, { offset, rest: '' }, bytes);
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

/** Reads the text of a turn from the end of the transcript. Looks again for 2 s while the question is not there. Never throws. */
async function readTurn(path: string, find: (lines: readonly string[], whole: boolean) => FoundText | Error, schedule: GateDeps['schedule'], signal: AbortSignal): Promise<TurnText | Error> {
  for (let looks = 0; ; looks += 1) {
    let tail = await readTail(path);
    let seen = tail instanceof Error ? tail : find(tail.lines, tail.whole);
    if (seen instanceof Error && !(tail instanceof Error) && !tail.whole) {
      tail = await readTail(path, LONG_TAIL_BYTES);
      seen = tail instanceof Error ? tail : find(tail.lines, tail.whole);
    }
    if (seen instanceof Error) return seen;
    if (seen.found) {
      const { found: _found, ...turn } = seen;
      return turn;
    }
    if (looks === LOOKS || signal.aborted) return new Error(NOT_THERE);
    await pause(LOOK_EVERY_MS, schedule, signal);
  }
}

/** What Claude wrote before a tool call. */
export function readBeforeCall({ path, toolUseId }: ToolCall, schedule: GateDeps['schedule'], signal: AbortSignal): Promise<TurnText | Error> {
  return readTurn(path, (lines, whole) => textBeforeCall(lines, toolUseId, whole), schedule, signal);
}

/** What Claude wrote before the call that opened a question on the page. `found` gets that call. */
export function readBeforeAsk(page: PageCall, found: (toolUseId: string) => void, schedule: GateDeps['schedule'], signal: AbortSignal): Promise<TurnText | Error> {
  const find = (lines: readonly string[], whole: boolean): FoundText | Error => {
    const seen = textBeforeAsk(lines, page, whole);
    if (seen instanceof Error || !seen.found) return seen;
    const { toolUseId, ...text } = seen;
    if (toolUseId !== undefined) found(toolUseId);
    return text;
  };
  return readTurn(page.path, find, schedule, signal);
}

/** What Claude wrote before the last text of a `Stop`. */
export function readBeforeStop(path: string, message: string, schedule: GateDeps['schedule'], signal: AbortSignal): Promise<TurnText | Error> {
  return readTurn(path, (lines, whole) => textBeforeStop(lines, message, whole), schedule, signal);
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
