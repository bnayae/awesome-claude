import { open, stat } from 'node:fs/promises';
import { isRecord, str, type JsonRecord } from '@herd/model';

/** What a session transcript line tells about background work. */
export type TranscriptFact =
  | { readonly kind: 'job-id'; readonly toolUseId: string; readonly jobId: string }
  | { readonly kind: 'job-end'; readonly jobId: string; readonly state: 'done' | 'failed' | 'stopped'; readonly exitCode?: number }
  /** A resumed session's notice of an agent the previous process left has no tool use id: only the agent id. */
  | { readonly kind: 'agent-end'; readonly toolUseId?: string; readonly agentId?: string };

/** Where a read left off: the byte offset, and a last line not yet ended by `\n`. */
export interface ReadPoint {
  readonly offset: number;
  readonly rest: string;
}

/** Most bytes one read takes, so a large transcript does not stall a poll. */
const MAX_READ = 4 * 1024 * 1024;
const NOTIFICATION = /<task-notification>([\s\S]*?)<\/task-notification>/g;
/** `completed (exit code 2)` and `failed with exit code 143`. */
const EXIT_CODE = /(?:\(|failed with )exit code (-?\d+)/;
/** Summaries of a subagent's end: `Agent "X" finished`, `Background agent "X" didn't finish ...`. */
const AGENT_SUMMARY = /^(Background )?agent /i;

function tag(text: string, name: string): string | undefined {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
  return match?.[1]?.trim();
}

/** The job id of a background `Bash` call: `toolUseResult.backgroundTaskId` and the result's `tool_use_id`. */
function jobIdOf(line: JsonRecord): readonly TranscriptFact[] {
  const result = line['toolUseResult'];
  const message = line['message'];
  if (!isRecord(result) || !isRecord(message)) return [];
  const jobId = str(result, 'backgroundTaskId');
  const content = message['content'];
  const first: unknown = Array.isArray(content) ? content[0] : undefined;
  const toolUseId = isRecord(first) ? str(first, 'tool_use_id') : undefined;
  return jobId === undefined || toolUseId === undefined ? [] : [{ kind: 'job-id', toolUseId, jobId }];
}

/** One `<task-notification>` body. Unknown status: nothing. */
function endOf(body: string): TranscriptFact | undefined {
  const status = tag(body, 'status');
  const summary = tag(body, 'summary') ?? '';
  if (status !== 'completed' && status !== 'failed' && status !== 'killed' && status !== 'stopped') return undefined;
  const taskId = tag(body, 'task-id');
  const jobId = taskId === '' ? undefined : taskId;
  if (AGENT_SUMMARY.test(summary)) {
    const given = tag(body, 'tool-use-id');
    const toolUseId = given === '' ? undefined : given;
    if (toolUseId === undefined && jobId === undefined) return undefined;
    return { kind: 'agent-end', ...(toolUseId === undefined ? {} : { toolUseId }), ...(jobId === undefined ? {} : { agentId: jobId }) };
  }
  if (jobId === undefined) return undefined;
  const code = EXIT_CODE.exec(summary)?.[1];
  const exitCode = code === undefined ? undefined : Number(code);
  const state = status === 'stopped' ? 'stopped' : status === 'killed' || status === 'failed' || (exitCode !== undefined && exitCode !== 0) ? 'failed' : 'done';
  return { kind: 'job-end', jobId, state, ...(exitCode === undefined ? {} : { exitCode }) };
}

/** The facts on one transcript line. Broken JSON and other lines give none. */
export function parseTranscriptLine(line: string): readonly TranscriptFact[] {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return [];
  }
  if (!isRecord(value)) return [];
  const type = str(value, 'type');
  if (type === 'user') return jobIdOf(value);
  if (type !== 'queue-operation' || str(value, 'operation') !== 'enqueue') return [];
  const content = str(value, 'content') ?? '';
  const facts: TranscriptFact[] = [];
  for (const match of content.matchAll(NOTIFICATION)) {
    const fact = endOf(match[1] ?? '');
    if (fact !== undefined) facts.push(fact);
  }
  return facts;
}

/** Bytes at the end of `bytes` that start a UTF-8 character the buffer does not hold whole. */
function cutCharBytes(bytes: Buffer): number {
  for (let back = 1; back <= Math.min(3, bytes.length); back += 1) {
    const byte = bytes[bytes.length - back] ?? 0;
    if ((byte & 0xc0) !== 0x80) {
      const size = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
      return size > back ? back : 0;
    }
  }
  return 0;
}

/**
 * Reads the lines added to a file since `from`. A last line with no `\n` yet comes back in `rest`; a
 * character cut in the middle stays in the file for the next read. A file shorter than the offset was
 * replaced: it is read again from the start. One call reads at most `maxBytes`; the next call goes on
 * from the offset reached. A path that is not a regular file, or a read error, comes back as an Error.
 */
export async function readNewLines(path: string, from: ReadPoint, maxBytes = MAX_READ): Promise<{ readonly lines: readonly string[]; readonly offset: number; readonly rest: string } | Error> {
  try {
    // Never open what is not a regular file: a FIFO with no writer would block the read.
    if (!(await stat(path)).isFile()) return new Error(`not a regular file: ${path}`);
    const file = await open(path, 'r');
    try {
      const { size } = await file.stat();
      const start = size < from.offset ? { offset: 0, rest: '' } : from;
      const bytes = Buffer.alloc(Math.min(size - start.offset, maxBytes));
      let read = 0;
      while (read < bytes.length) {
        const { bytesRead } = await file.read(bytes, read, bytes.length - read, start.offset + read);
        if (bytesRead === 0) break;
        read += bytesRead;
      }
      const whole = bytes.subarray(0, read);
      const kept = whole.subarray(0, whole.length - cutCharBytes(whole));
      const parts = (start.rest + kept.toString('utf8')).split('\n');
      const rest = parts.pop() ?? '';
      return { lines: parts.filter((line) => line !== ''), offset: start.offset + kept.length, rest };
    } finally {
      await file.close();
    }
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}
