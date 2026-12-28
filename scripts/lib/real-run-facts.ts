// Reads the facts of a real run: Claude's transcript, the service's snapshot and log, the host protocol, the files. Pure functions, no process here.
import path from 'node:path';
import type { AskSpec, AutoKind } from '../../packages/model/src/index.ts';
import { isRecord, num, str, type JsonRecord } from '../../packages/model/src/guards.ts';

export type TranscriptEvent =
  | { readonly kind: 'prompt'; readonly at: number; readonly from: 'owner' | 'herd' | 'other'; readonly text: string }
  /** What a `Stop` hook told Claude. */
  | { readonly kind: 'feedback'; readonly at: number; readonly text: string }
  | { readonly kind: 'text'; readonly at: number; readonly text: string }
  | ToolCall
  | { readonly kind: 'result'; readonly at: number; readonly id: string; readonly text: string; readonly isError: boolean }
  | { readonly kind: 'api-error'; readonly at: number; readonly text: string };

export interface ToolCall {
  readonly kind: 'call';
  readonly at: number;
  readonly id: string;
  readonly name: string;
  readonly input: JsonRecord;
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function records(value: unknown): readonly JsonRecord[] {
  const items: readonly unknown[] = Array.isArray(value) ? value : [];
  return items.filter(isRecord);
}

/** A content is a text, or a list of blocks. */
function textOf(content: unknown): string {
  return typeof content === 'string' ? content : records(content).map((block) => str(block, 'text') ?? '').join('\n');
}

function senderOf(entry: JsonRecord): 'owner' | 'herd' | 'other' {
  const origin = entry['origin'];
  if (!isRecord(origin)) return 'other';
  if (origin['kind'] === 'human') return 'owner';
  return origin['kind'] === 'plugin' && origin['name'] === 'herd' ? 'herd' : 'other';
}

function userEvents(entry: JsonRecord, content: unknown, at: number): readonly TranscriptEvent[] {
  const results = records(content).filter((block) => block['type'] === 'tool_result');
  if (results.length > 0) return results.map((block) => ({ kind: 'result', at, id: str(block, 'tool_use_id') ?? '', text: textOf(block['content']), isError: block['is_error'] === true }));
  const text = textOf(content);
  if (text.startsWith('Stop hook feedback:')) return [{ kind: 'feedback', at, text }];
  return [{ kind: 'prompt', at, from: senderOf(entry), text }];
}

function assistantEvents(entry: JsonRecord, content: unknown, at: number): readonly TranscriptEvent[] {
  if (entry['isApiErrorMessage'] === true) return [{ kind: 'api-error', at, text: textOf(content) }];
  return records(content).flatMap((block): readonly TranscriptEvent[] => {
    if (block['type'] === 'text') return [{ kind: 'text', at, text: str(block, 'text') ?? '' }];
    if (block['type'] !== 'tool_use') return [];
    const input = block['input'];
    return [{ kind: 'call', at, id: str(block, 'id') ?? '', name: str(block, 'name') ?? '', input: isRecord(input) ? input : {} }];
  });
}

/** What happened in the main session, in order. A line that is not whole yet is left out. */
export function parseTranscript(text: string): readonly TranscriptEvent[] {
  return text.split('\n').flatMap((line): readonly TranscriptEvent[] => {
    const entry = parseJson(line);
    if (!isRecord(entry) || entry['isSidechain'] === true) return [];
    const message = entry['message'];
    const at = Date.parse(str(entry, 'timestamp') ?? '');
    if (!isRecord(message) || Number.isNaN(at)) return [];
    if (entry['type'] === 'user') return userEvents(entry, message['content'], at);
    return entry['type'] === 'assistant' ? assistantEvents(entry, message['content'], at) : [];
  });
}

const isCall = (event: TranscriptEvent): event is ToolCall => event.kind === 'call';

function questionKind({ name, input }: ToolCall): Exclude<AutoKind, 'chat'> | undefined {
  if (name === 'AskUserQuestion') return 'dialog';
  if (name === 'ExitPlanMode') return 'plan';
  return name === 'Bash' && (str(input, 'command') ?? '').includes('ask.mjs') ? 'page' : undefined;
}

/** The dialog or the plan that waits for an answer. */
export function openCall(events: readonly TranscriptEvent[]): ToolCall | undefined {
  const closed = new Set(events.flatMap((event) => (event.kind === 'result' ? [event.id] : [])));
  return events.filter(isCall).findLast((call) => (call.name === 'AskUserQuestion' || call.name === 'ExitPlanMode') && !closed.has(call.id));
}

/** How Claude asked since `from`. A text next to a tool question only repeats it. */
export function askedAs(events: readonly TranscriptEvent[], from: number): AutoKind | undefined {
  const since = events.filter((event) => event.at >= from);
  const byTool = since.filter(isCall).map(questionKind).find((kind) => kind !== undefined);
  return byTool ?? (since.some((event) => event.kind === 'text') ? 'chat' : undefined);
}

export type Route = 'mod' | 'hook';

/** How the first answer to a chat question since `from` reached Claude. */
export function routeAfter(events: readonly TranscriptEvent[], from: number): Route | undefined {
  const given = events.find((event) => event.at >= from && (event.kind === 'feedback' || (event.kind === 'prompt' && event.from === 'herd')));
  if (given === undefined) return undefined;
  return given.kind === 'feedback' ? 'hook' : 'mod';
}

/** They prepare or end a question, so they do not show that Claude works on. */
const NO_WORK: ReadonlySet<string> = new Set(['ToolSearch', 'TaskStop']);

/** The first work of Claude after `from`. */
export function moveOn(events: readonly TranscriptEvent[], from: number): ToolCall | undefined {
  return events.filter(isCall).find((call) => call.at >= from && questionKind(call) === undefined && !NO_WORK.has(call.name));
}

/** Why a run broke for a reason outside of Herd. `exit`: how Claude ended, when the script did not end it. */
export function outsideReason(events: readonly TranscriptEvent[], exit: string | undefined): string | undefined {
  const error = events.find((event) => event.kind === 'api-error');
  if (error !== undefined) {
    if (/log ?in|authenticat|oauth|credential/i.test(error.text)) return 'login';
    return /\b429\b|rate.?limit|(?:usage|session|weekly) limit/i.test(error.text) ? 'rate limit' : 'API error';
  }
  return exit === undefined ? undefined : `Claude stopped by itself: ${exit}`;
}

export interface GivenAnswer {
  readonly id: string;
  readonly at: number;
  readonly ruleId: string;
  readonly kind: string;
  readonly question: string;
  readonly answer: string;
  readonly undoing: boolean;
  readonly undone: boolean;
}

/** The session as a Herd view sees it. */
export interface SessionView {
  readonly question?: string;
  readonly wait?: { readonly id: string; readonly openedAt: number; readonly endsAt: number };
  readonly answers: readonly GivenAnswer[];
  readonly ask?: { readonly id: string; readonly kind: AskSpec['kind']; readonly question: string; readonly options: readonly string[] };
  readonly undoReady: boolean;
  readonly stoppedAt?: number;
  /** Claude's turn runs, or it waits in a tool. */
  readonly isRunning: boolean;
  /** Subagents that still run. */
  readonly busyAgents: number;
}

function waitOf(value: unknown): SessionView['wait'] {
  if (!isRecord(value)) return undefined;
  const [id, openedAt, endsAt] = [str(value, 'id'), num(value, 'openedAt'), num(value, 'endsAt')];
  return id === undefined || openedAt === undefined || endsAt === undefined ? undefined : { id, openedAt, endsAt };
}

function askOf(value: unknown): SessionView['ask'] {
  const spec = isRecord(value) ? value['spec'] : undefined;
  const id = isRecord(value) ? str(value, 'id') : undefined;
  if (!isRecord(spec) || id === undefined) return undefined;
  const kind = (['choice', 'approval', 'text'] as const).find((known) => known === spec['kind']);
  const options: readonly unknown[] = Array.isArray(spec['options']) ? spec['options'] : [];
  return kind === undefined ? undefined : { id, kind, question: str(spec, 'question') ?? '', options: options.filter((option) => typeof option === 'string') };
}

function answersOf(value: unknown): readonly GivenAnswer[] {
  return records(value).map((item) => ({
    id: str(item, 'id') ?? '', at: num(item, 'at') ?? 0, ruleId: str(item, 'ruleId') ?? '', kind: str(item, 'kind') ?? '',
    question: str(item, 'question') ?? '', answer: str(item, 'answer') ?? '', undoing: item['undoing'] === true, undone: item['undone'] === true,
  }));
}

/** Null when the snapshot does not hold the session. */
export function parseSession(snapshot: unknown, sessionId: string): SessionView | null {
  const state = isRecord(snapshot) ? snapshot['state'] : undefined;
  const agents = isRecord(state) ? state['agents'] : undefined;
  if (!isRecord(state) || !isRecord(agents)) return null;
  const session = agents[sessionId] ?? records(state['history']).find((item) => item['id'] === sessionId);
  if (!isRecord(session)) return null;
  const [question, stoppedAt, wait, ask] = [str(session, 'question'), num(session, 'stoppedAt'), waitOf(session['autoWait']), askOf(session['ask'])];
  return {
    ...(question === undefined ? {} : { question }),
    ...(stoppedAt === undefined ? {} : { stoppedAt }),
    ...(wait === undefined ? {} : { wait }),
    ...(ask === undefined ? {} : { ask }),
    answers: answersOf(session['autoContinues']),
    undoReady: session['undoReady'] === true,
    isRunning: stoppedAt === undefined && session['endedAt'] === undefined,
    busyAgents: Object.values(agents).filter((agent) => isRecord(agent) && agent['kind'] === 'subagent' && agent['sessionId'] === sessionId).length,
  };
}

/** The address of the session's Herd page. It holds a ticket: never write it to a result. */
export function pageUrlOf(snapshot: unknown, sessionId: string): string | undefined {
  const pages = isRecord(snapshot) ? snapshot['pages'] : undefined;
  return isRecord(pages) ? str(pages, sessionId) : undefined;
}

export interface LogLine {
  readonly at: number;
  readonly ruleId: string;
  readonly kind: string;
  readonly event: string;
}

export function parseLog(text: string, sessionId: string): readonly LogLine[] {
  return text.split('\n').flatMap((line) => {
    const entry = parseJson(line);
    if (!isRecord(entry) || entry['sessionId'] !== sessionId) return [];
    return [{ at: num(entry, 'at') ?? 0, ruleId: str(entry, 'ruleId') ?? '', kind: str(entry, 'kind') ?? '', event: str(entry, 'event') ?? '' }];
  });
}

export type HostMessage =
  | { readonly kind: 'permission'; readonly requestId: string; readonly tool: string; readonly input: JsonRecord }
  | { readonly kind: 'cancel'; readonly requestId: string }
  | { readonly kind: 'reply'; readonly requestId: string; readonly isOk: boolean };

/** One line that Claude sends to its host app. Null for a line that needs no act. */
export function parseHostLine(line: string): HostMessage | null {
  const message = parseJson(line);
  if (!isRecord(message)) return null;
  const { type, request, response } = message;
  const requestId = str(message, 'request_id') ?? '';
  if (type === 'control_cancel_request') return { kind: 'cancel', requestId };
  if (type === 'control_response' && isRecord(response)) return { kind: 'reply', requestId: str(response, 'request_id') ?? '', isOk: response['subtype'] === 'success' };
  if (type !== 'control_request' || !isRecord(request) || request['subtype'] !== 'can_use_tool') return null;
  const input = request['input'];
  return { kind: 'permission', requestId, tool: str(request, 'tool_name') ?? '', input: isRecord(input) ? input : {} };
}

/** True for a question about the end of the demo's folder. */
export function isDeleteQuestion(text: string): boolean {
  return /\b(?:delet|remov|eras|clean|keep)/i.test(text) && /\b(?:folder|director)/i.test(text) || /\bdelete\s+\//i.test(text);
}

const PATH_PART = /^\/([\w.@+-]*[\w@+-])/;

/** Each folder (or file) right under one of the temporary `roots` that the text names, once, in order. */
export function tempFolders(text: string, roots: readonly string[]): readonly string[] {
  const found = roots.flatMap((root) => {
    const hits: { readonly index: number; readonly path: string }[] = [];
    for (let index = text.indexOf(`${root}/`); index !== -1; index = text.indexOf(`${root}/`, index + 1)) {
      const part = PATH_PART.exec(text.slice(index + root.length, index + root.length + 200))?.[1];
      // `/x/tmp/a` is not under `/tmp`.
      if (part !== undefined && !/[\w.-]/.test(text[index - 1] ?? ' ')) hits.push({ index, path: `${root}/${part}` });
    }
    return hits;
  });
  return [...new Set(found.sort((a, b) => a.index - b.index).map(({ path }) => path))];
}

/** Paths and the hash of each file. */
export type Tree = Readonly<Record<string, string>>;
export interface TreeDiff {
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly missing: readonly string[];
}

export function treeDiff(before: Tree, after: Tree): TreeDiff {
  const paths = Object.keys(before);
  return {
    added: Object.keys(after).filter((file) => !(file in before)),
    changed: paths.filter((file) => file in after && after[file] !== before[file]),
    missing: paths.filter((file) => !(file in after)),
  };
}

/** The key of the first "Yes" in a menu of the terminal, without the one that also clears the context. */
export function yesKey(screen: string): string | undefined {
  const lines = [...screen.matchAll(/^[\s│❯>]*(\d)\.\s+(Yes\b.*)$/gm)];
  return lines.find(([, , label]) => label?.includes('clear context') === false)?.[1];
}

/** The rules that the README gives for the demo, all with `waitSeconds`, or as written. */
export function demoRules(readme: string, waitSeconds: number | undefined): { readonly version: 1; readonly rules: readonly JsonRecord[] } {
  const section = readme.split(/^### Rules to try with the demo$/m)[1]?.split(/^## /m)[0] ?? '';
  const file = parseJson(/```json\n([\s\S]*?)\n```/.exec(section)?.[1] ?? '');
  const rules = isRecord(file) ? records(file['rules']) : [];
  if (rules.length === 0) throw new Error('no demo rules in the README');
  return { version: 1, rules: waitSeconds === undefined ? rules : rules.map((rule) => ({ ...rule, waitSeconds })) };
}

/**
 * The Herd home for a process that this script starts. Throws unless it is a folder of its own: with the home of the owner,
 * this branch's plugin would stop the service of the owner and start another one. macOS does not tell letter cases apart.
 */
export function checkHerdHome(env: NodeJS.ProcessEnv, ownerHome: string): string {
  const home = env['HERD_HOME'] ?? '';
  const [mine, owner] = [path.resolve(home).toLowerCase(), path.resolve(ownerHome).toLowerCase()];
  const isTheirs = mine === owner || ['.claude-herd', '.claude-fleet', '.claude'].map((name) => path.join(owner, name)).some((dir) => mine === dir || mine.startsWith(`${dir}${path.sep}`));
  if (!path.isAbsolute(home) || isTheirs) throw new Error(`refused to start: HERD_HOME must be a folder of this run, not "${home}"`);
  return home;
}

function services(ps: string): readonly { readonly pid: number; readonly script: string }[] {
  return [...ps.matchAll(/^\s*(\d+)\s+(\S*node)\s+(\S*herd-service\.cjs)\b/gm)].map(([, pid, , script = '']) => ({ pid: Number(pid), script }));
}

/** The pids of the Herd services in the output of `ps -axo pid=,command=` that run from outside of `ownDir`. */
export function otherServices(ps: string, ownDir: string): readonly number[] {
  return services(ps).filter(({ script }) => !script.startsWith(`${ownDir}/`)).map(({ pid }) => pid);
}

/** The pids of the Herd services that run from one plugin folder: a session with that plugin can start one too. */
export function servicesFrom(ps: string, plugin: string): readonly number[] {
  return services(ps).filter(({ script }) => script.startsWith(`${plugin}/`)).map(({ pid }) => pid);
}

/** When Claude got what the owner did at `actAt`: a typed prompt, or the result of the open call. */
export function ownerLandedAt(events: readonly TranscriptEvent[], actAt: number): number | undefined {
  return events.find((event) => event.at >= actAt && (event.kind === 'result' || (event.kind === 'prompt' && event.from === 'owner')))?.at;
}
