import { stat } from 'node:fs/promises';
import { isRecord, str, type JsonRecord } from '@herd/model';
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

/**
 * The text that Claude wrote last in its turn before a tool call. Other tool calls may stand between them. `whole`: the
 * lines start at the start of the file. An Error when a text may be missing: then the question is not clear.
 */
export function textBeforeCall(lines: readonly string[], toolUseId: string, whole: boolean): FoundCall | Error {
  const at = lines.findLastIndex((line) => {
    // Most lines are not parsed: a line can hold a whole file.
    const value = line.includes(toolUseId) ? parse(line) : null;
    return value !== null && value['type'] === 'assistant' && (partsOf(value) ?? []).some((part) => isCall(part, toolUseId));
  });
  if (at === -1) return { found: false };
  const texts: string[] = [];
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
      // A prompt starts the turn. A tool result is part of it.
      if (parts.some((part) => part['type'] !== 'tool_result')) return found();
      if (texts.length > 0) return found();
      continue;
    }
    const call = parts.findIndex((part) => isCall(part, toolUseId));
    for (const part of (call === -1 ? parts : parts.slice(0, call)).toReversed()) {
      const text = part['type'] === 'text' ? (str(part, 'text') ?? '') : '';
      if (text.trim() !== '') texts.unshift(text);
      else if (part['type'] === 'tool_use' && texts.length > 0) return found();
    }
  }
  return whole ? found() : new Error(UNCLEAR);
}

async function look({ path, toolUseId }: ToolCall): Promise<FoundCall | Error> {
  try {
    const { size } = await stat(path);
    const offset = Math.max(0, size - TAIL_BYTES);
    const read = await readNewLines(path, { offset, rest: '' }, TAIL_BYTES);
    if (read instanceof Error) return new Error(UNREADABLE);
    // The first line of a part of a file is cut.
    return textBeforeCall(offset === 0 ? read.lines : read.lines.slice(1), toolUseId, offset === 0);
  } catch {
    return new Error(UNREADABLE);
  }
}

/** Reads what Claude wrote before a tool call from the end of the transcript. Looks again for 2 s while the call is not there. Never throws. */
export async function readBeforeCall(call: ToolCall, schedule: GateDeps['schedule'], signal: AbortSignal): Promise<{ readonly text?: string } | Error> {
  for (let looks = 0; ; looks += 1) {
    const seen = await look(call);
    if (seen instanceof Error) return seen;
    if (seen.found) return seen.text === undefined ? {} : { text: seen.text };
    if (looks === LOOKS || signal.aborted) return new Error(NOT_THERE);
    await new Promise<void>((resolve) => {
      const cancel = schedule(LOOK_EVERY_MS, resolve);
      signal.addEventListener('abort', () => { cancel(); resolve(); }, { once: true });
    });
  }
}
