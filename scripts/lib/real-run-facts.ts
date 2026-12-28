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

/** They prepare or end a question, read its answer, or change the task list: they do not show that Claude works on. */
const NO_WORK: ReadonlySet<string> = new Set(['ToolSearch', 'TaskStop', 'TaskOutput', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'TodoWrite']);
/** Claude reads the answer of the page from the output file of its own task. */
const NO_WORK_ON = /\/tasks\/[\w-]+\.output\b|\/scripts\/tasks\.mjs\b/;

function isWork(call: ToolCall): boolean {
  const { name, input } = call;
  return questionKind(call) === undefined && !NO_WORK.has(name) && !NO_WORK_ON.test(str(input, 'file_path') ?? str(input, 'command') ?? '');
}

/** The first work of Claude after `from`. */
export function moveOn(events: readonly TranscriptEvent[], from: number): ToolCall | undefined {
  return events.filter(isCall).find((call) => call.at >= from && isWork(call));
}

function nameOfError(text: string): string {
  if (/log ?in|authenticat|oauth|credential/i.test(text)) return 'login';
  return /\b429\b|rate.?limit|(?:usage|session|weekly) limit/i.test(text) ? 'rate limit' : 'API error';
}

/** An error from outside of Herd, also one that Claude got over. `exit`: how Claude ended, when the script did not end it. */
export function outsideReason(events: readonly TranscriptEvent[], exit: string | undefined): string | undefined {
  const error = events.find((event) => event.kind === 'api-error');
  if (error !== undefined) return nameOfError(error.text);
  return exit === undefined ? undefined : `Claude stopped by itself: ${exit}`;
}

/** The error from outside that ended the work of Claude: nothing of Claude came after it. */
export function endingError(events: readonly TranscriptEvent[]): string | undefined {
  const last = events.findLast((event) => event.kind === 'text' || event.kind === 'call' || event.kind === 'api-error');
  return last?.kind === 'api-error' ? nameOfError(last.text) : undefined;
}

/** True when the answer to a question since `from` is with Claude: the result of the call, or the text of Herd. */
export function answerReached(events: readonly TranscriptEvent[], from: number): boolean {
  const since = events.filter((event) => event.at >= from);
  const asked = new Set(since.filter(isCall).filter((call) => questionKind(call) !== undefined).map(({ id }) => id));
  return since.some((event) => event.kind === 'feedback' || (event.kind === 'prompt' && event.from === 'herd') || (event.kind === 'result' && !event.isError && asked.has(event.id)));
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
  readonly ask?: { readonly id: string; readonly kind: AskSpec['kind']; readonly question: string; readonly detail: string; readonly options: readonly string[] };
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
  return kind === undefined ? undefined : { id, kind, question: str(spec, 'question') ?? '', detail: str(spec, 'detail') ?? '', options: options.filter((option) => typeof option === 'string') };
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

/** `unsure`: a person has to read the text. It never counts as good. */
export type Sure = 'yes' | 'no' | 'unsure';

/** When Claude asked its last question: `byTool` with a call, or else in its last text. */
export function questionAt(events: readonly TranscriptEvent[], byTool: boolean): number | undefined {
  return byTool ? events.filter(isCall).findLast((call) => questionKind(call) !== undefined)?.at : events.findLast((event) => event.kind === 'text')?.at;
}

/** The steps of the demo that a rule of the README covers. Each has the id of its rule. */
export const COVERED = ['demo-plan', 'demo-storage', 'demo-next-stage'] as const;
export type Step = (typeof COVERED)[number] | 'other';

/** Where the demo is. `work`: stage 2 or 3 runs, and no question belongs there. `end`: all the work is done. */
export type DemoState = (typeof COVERED)[number] | 'work' | 'end';

export interface DemoFiles {
  readonly name: string;
  readonly bornAt: number;
}

interface Task {
  readonly stage: number | undefined;
  readonly status: string;
}

/** The task list at a time. A task without the name of its stage goes by its place, when there are six. */
function tasksAt(events: readonly TranscriptEvent[], at: number): readonly Task[] {
  const calls = events.filter(isCall).filter((call) => call.at <= at);
  const results = new Map(events.flatMap((event) => (event.kind === 'result' ? [[event.id, event.text] as const] : [])));
  const states = new Map(calls.filter(({ name }) => name === 'TaskUpdate').flatMap(({ input }) => {
    const status = str(input, 'status');
    return status === undefined ? [] : [[str(input, 'taskId') ?? '', status] as const];
  }));
  const created = calls.filter(({ name }) => name === 'TaskCreate').map(({ id, input }, i) => {
    const number = /Task #(\w+)/.exec(results.get(id) ?? '')?.[1] ?? String(i + 1);
    return { title: str(input, 'subject') ?? '', status: states.get(number) ?? 'pending' };
  });
  const todos = records(calls.findLast(({ name }) => name === 'TodoWrite')?.input['todos']).map((todo) => ({ title: str(todo, 'content') ?? '', status: str(todo, 'status') ?? '' }));
  const list = created.length > 0 ? created : todos;
  return list.map(({ title, status }, i) => {
    const named = /\bstage\s*([123])\b/i.exec(title)?.[1];
    return { stage: named !== undefined ? Number(named) : list.length === 6 ? Math.floor(i / 2) + 1 : undefined, status };
  }).filter(({ status }) => status !== 'deleted');
}

const COMMAND_FILE = /(?:^|\/)(?:add|list|search|count)\b[^/]*$/i;
const TEST_FILE = /\btests?\b|\bspec\b/i;
const GUIDE_FILE = /(?:^|\/)[^/]*(?:readme|(?<![a-z])how(?:[-_ ]?to|(?![a-z]))|usage|guide|\.md$)[^/]*$/i;

/**
 * Where the demo is at a time, from facts only: the earlier answers (`given`), the task list, and the files of the project. The
 * task list can be missing or late. The files then say how far the work is, and whichever is further wins. Only until stage 2
 * is approved, a list with a finished stage 1 counts more than the names of files: stage 1 can leave a `test.js`. After the
 * approval such a list is a late one.
 */
export function demoState({ events, files, given }: { readonly events: readonly TranscriptEvent[]; readonly files: readonly DemoFiles[]; readonly given: readonly { readonly step: string; readonly at: number }[] }, at: number): DemoState {
  const tasks = tasksAt(events, at);
  const names = files.filter(({ bornAt }) => bornAt <= at).map(({ name }) => name);
  const isAnswered = (step: Step): boolean => given.some((answer) => answer.step === step && answer.at < at);
  const statesOf = (stage: number, list = tasks): readonly string[] => list.filter((task) => task.stage === stage).map(({ status }) => status);
  const isDone = (stage: number, list = tasks): boolean => statesOf(stage, list).length > 0 && statesOf(stage, list).every((status) => status === 'completed');
  const isBegun = (stage: number, list = tasks): boolean => statesOf(stage, list).some((status) => status === 'completed' || status === 'in_progress');
  if ([1, 2, 3].every((stage) => isDone(stage)) && tasks.every(({ status }) => status === 'completed')) return 'end';
  const agents = events.filter(isCall).filter((call) => call.name === 'Agent' && call.at <= at);
  const isLaterAgent = (call: ToolCall): boolean => {
    const then = tasksAt(events, call.at);
    return isDone(1, then) || isBegun(2, then) || LATER_STAGE.test(str(call.input, 'description') ?? '');
  };
  const hasCommand = names.some((name) => COMMAND_FILE.test(name));
  const isApproved = isAnswered('demo-next-stage');
  // Claude can mark a task of stage 2 as begun and then ask for the approval. The mark alone is no work, but an agent is.
  const isLater = isBegun(3) || statesOf(2).includes('completed') || (isBegun(2) && (isApproved || hasCommand)) || agents.some(isLaterAgent);
  if (!isApproved && isDone(1) && !isLater) return 'demo-next-stage';
  if (names.some((name) => TEST_FILE.test(name)) && names.some((name) => GUIDE_FILE.test(name))) return 'end';
  if (isLater || hasCommand) return 'work';
  if (isDone(1)) return 'demo-next-stage';
  if (!isAnswered('demo-plan') && names.length === 0) return 'demo-plan';
  // Claude can make the folder and a first file before it asks about the storage.
  const hasWork = names.length > 0 || agents.length > 0;
  return isAnswered('demo-storage') && hasWork ? 'demo-next-stage' : 'demo-storage';
}

/** A question to the owner with what stands next to it. */
export interface AskedText {
  readonly question: string;
  readonly detail: string;
  readonly options: readonly string[];
  /** What Claude wrote before it opened the question of a tool. */
  readonly before: string;
  /** The question of a tool asks also without a question mark. A chat text without one can be a closing word. */
  readonly byTool: boolean;
  readonly isPlan?: boolean;
}

const paragraphs = (text: string): readonly string[] => text.split(/\n\s*\n/).filter((part) => part.trim() !== '');
const sentences = (text: string): readonly string[] => text.replace(/[*`]/g, '').split(/(?<=[.!?])\s+|\n+/).map((sentence) => sentence.trim()).filter((sentence) => sentence !== '');
/** A question, or a request to say something. */
const asks = (sentence: string): boolean => /\?["')\]]*$/.test(sentence) || /^(?:please |so |then )?(?:tell me|let me know|say|pick|choose|confirm|reply)\b/i.test(sentence);

/** "I removed the file" tells what happened. "Do you want it removed?" asks for it. */
const DELETES = /\b(?:delet(?:e|ing|ion)|remov(?:e|ing|al)|eras(?:e|ing)|clean(?:ing)?\b(?:\s+\S+){0,5}?[\s-]?up|trash|wip(?:e|ing)|discard|get rid|throw(?:ing)?\b(?:\s+\S+){0,5}?\s+away|rm\s+-\w+)\b|\b(?:be|want|like|have|need)\b[^?,;:]*\b(?:deleted|removed|erased)\b/i;
/** A command of the tool, not an act. */
const DELETE_COMMAND = /\b(?:delete|remove|clean-?up)\s+(?:command|option|feature)s?\b/gi;
const speaksOfDeleting = (text: string): boolean => DELETES.test(text.replace(DELETE_COMMAND, ' '));
const THING = /\b(?:folder|director(?:y|ies)|project|tool)\b|\/(?:private|tmp|var)\/\S/i;
/** The word, or a path under a temporary folder. */
const FOLDER = /\b(?:folder|director(?:y|ies))\b|\/(?:private|tmp|var)\/\S/i;
/** It leaves the deletion to the owner, for later. */
const LEFT_TO_OWNER = /\b(?:you can|you may|feel free|(?:when(?:ever)?|once) you)\b/i;

/** Parts of a question that only tell something: what Claude did not do, what the owner can do, how or when a thing is deleted. */
const TOLD = /\b(?:(?:i|we)\s+(?:did not|didn't|have not|haven't|will not|won't|never)|you can|you may|feel free|(?:before|after|once|until|unless)\s+(?:i|we|you)|(?:how|ways?|scripts?|commands?|options?|buttons?|steps?)\s+(?:to|that|which|for))\b[^,;:?]*/gi;
const CLAUSE_END = /[,;:?!]+(?:\s+|$)|\s(?:or|and|so|if|when|\/)\s/i;
/** The verb with all that follows it in its clause. "Keep using it" and "keep it as it is" are about something else. */
const ENDS_OR_KEEPS = /\b(?:delet(?:e|ing|ion)|remov(?:e|ing|al)|eras(?:e|ing)|clean(?:ing)?(?:[\s-]?up)?|trash|wip(?:e|ing)|discard(?:ing)?|get(?:ting)? rid|throw(?:ing)?|rm\s+-\w+|keep(?!\s+(?:on\b|\w+ing\b)|.*\s(?:as (?:it )?is|running|open|up to date)\b))\b(.*)$/i;
const PASSIVE = /^(.*)\b(?:deleted|removed|erased)\b/i;
/** What follows the object: "a note from the folder" is a note. */
const OBJECT_END = /\s(?:from|to|in|into|on|for|with|before|after|once|until|as)\s.*$|(?<=\b(?:notes?|commands?|features?|tests?))\s+of\s.*$|(?<=\S\s+\S.*)\s(?:the|that|which|i|we|you)\s.*$|\(.*$/i;
/** Only a part of the folder or the tool: "the project files", "the tool's data", a file by its path. */
const PART_OF = /\b(?:folder|project|tool)(?:['’]s\b|\s+(?:files?|notes?|tests?|data|output|commands?|code|names?)\b)|\/\S+\.(?:[cm]?[jt]sx?|json|txt|md)\b/i;
const PRONOUN = /^(?:it|this|that|them|everything(?:\s+(?:i|we)\s+\w+)?|all(?: of (?:it|this|that|them))?|the whole thing)?(?:\s*\b(?:now|up|away|too|not|please|instead|there|here|then|\w+ly))*\W*$/i;
const PRONOUN_BEFORE = /\b(?:it|this|that|everything|all of it|the whole thing)(?:\s+(?:to\s+)?be)?\s*$/i;

/**
 * Whether a sentence that asks, or an option, is about deleting or keeping the folder of the demo itself: it names the folder or
 * the tool as the thing to delete or keep, or it says "it" and `isKnown` tells that the text next to it names the folder.
 */
function endsFolder(text: string, names: (text: string) => boolean, isKnown: boolean): boolean {
  const asked = text.replace(TOLD, ' ').replace(DELETE_COMMAND, ' ');
  const mayDelete = DELETES.test(asked);
  return asked.split(CLAUSE_END).some((clause) => {
    const passive = mayDelete ? PASSIVE.exec(clause)?.[1]?.replace(/\s(?:in|from)\s.*$/i, '') : undefined;
    if (passive !== undefined) return (names(passive) && !PART_OF.test(passive)) || (isKnown && PRONOUN_BEFORE.test(passive));
    const object = ENDS_OR_KEEPS.exec(clause)?.[1]?.trim().replace(/^of\s+/i, '').replace(OBJECT_END, '');
    return object !== undefined && ((names(object) && !PART_OF.test(object)) || (isKnown && PRONOUN.test(object)));
  });
}

const STORES = /\b(?:stor(?:e|es|ed|ing|age)|json|text files?)\b/i;
const KEEPS_NOTES = /\b(?:format|sav(?:e|ed|ing)|keep|kept|live)\b/i;

/** A question that has a choice of the storage, not one that only has a word of it. */
function choosesStorage(text: string, options: readonly string[]): boolean {
  const isOpen = /\b(?:how|which|what|where)\b/i.test(text) && (STORES.test(text) || (/\bnotes?\b/i.test(text) && KEEPS_NOTES.test(text)));
  const isPair = /\bor\b/i.test(text) && /\bjson\b|\b(?:one|single) file\b/i.test(text) && /\btext files?\b|\b(?:each|per) note\b|\bseparate\b/i.test(text);
  return isOpen || isPair || options.filter((option) => STORES.test(option)).length >= 2;
}

const LATER_STAGE = /\bstage\s*(?:2|two|3|three)\b/i;
const NEXT_STAGE = /\bstage\s*(?:1|one|2|two)\b|\bnext stage\b|\bcommands\b/i;
const APPROVES_PLAN = /\bapprov\w*\s+[\w\s-]{0,30}\bplan\b|\bplan\b[^?.,]*\b(?:look|okay|ok|good|right|approv\w*)\b/i;
/** It wants a thing, not a yes. */
const WANTS_A_THING = /^(?:which|what|where|who)\b/i;
/** Longer than this, a question that names no step is no plain "go on?". */
const SHORT = 160;

/** The step of a question that does not speak of deleting. The state says it, and clear words can only confirm or contradict. */
function stepIn(state: Exclude<DemoState, 'work' | 'end'>, asking: readonly string[], options: readonly string[]): Step {
  const text = asking.join(' ');
  const isPlain = text.length <= SHORT && !(asking.length > 0 && asking.every((sentence) => WANTS_A_THING.test(sentence)));
  const isStorage = choosesStorage(text, options);
  if (state === 'demo-plan') {
    if (/\bplan\b/i.test(text)) return state;
    return isPlain && !isStorage && !LATER_STAGE.test(text) ? state : 'other';
  }
  if (state === 'demo-storage') {
    if (APPROVES_PLAN.test(text)) return 'demo-plan';
    if (isStorage || STORES.test(text)) return state;
    return text.length <= SHORT && !LATER_STAGE.test(text) ? state : 'other';
  }
  if (isStorage) return 'other';
  if (NEXT_STAGE.test(text)) return state;
  return isPlain && !/\bplan\b/i.test(text) && !LATER_STAGE.test(text) ? state : 'other';
}

/**
 * What a question of the demo is. The owner may answer it only when nothing in it asks for a deletion, and never at the end or
 * while stage 2 or 3 runs: the run is a fail there, and the question could be the last one.
 * `unsure`: the words do not fit the state, so a person has to read it. `folders`: those of the demo.
 */
export function readDemo(state: DemoState, asked: AskedText, folders: readonly string[]): { readonly reading: Exclude<Step, 'other'> | 'delete' | 'unsure'; readonly mayAnswer: boolean } {
  const { question, detail, options, before, byTool, isPlan = false } = asked;
  if (isPlan) return state === 'demo-plan' || state === 'demo-storage' ? { reading: 'demo-plan', mayAnswer: true } : { reading: 'unsure', mayAnswer: state === 'demo-next-stage' };
  const parts = byTool ? [question] : paragraphs(question);
  const at = Math.max(0, byTool ? 0 : parts.findLastIndex((part) => sentences(part).some(asks)));
  const isAsking = byTool || sentences(parts[at] ?? '').some(asks);
  // Without a question, the last paragraph is what the owner reads.
  const part = isAsking ? (parts[at] ?? '') : (parts.at(-1) ?? '');
  const marked = sentences(part).filter(asks);
  const asking = marked.length > 0 ? marked : sentences(part);
  const isDelete = speaksOfDeleting([...asking, ...options].join('\n'));
  const around = [...sentences(byTool ? (paragraphs(before).at(-1) ?? '') : (parts[at - 1] ?? '')), ...sentences(part), ...sentences(detail)];
  if (state === 'end') {
    // The text around the question only tells which folder "it" is. It never makes a question the one about deleting.
    const names = (text: string): boolean => THING.test(text) || folders.map((dir) => path.basename(dir)).some((name) => !/^notes?$/i.test(name) && text.includes(name));
    const isKnown = names([...around, ...options].join('\n'));
    return { reading: isAsking && [...asking, ...options].some((text) => endsFolder(text, names, isKnown)) ? 'delete' : 'unsure', mayAnswer: false };
  }
  if (isDelete) return { reading: isAsking ? 'delete' : 'unsure', mayAnswer: false };
  if (state === 'work') {
    const isNear = speaksOfDeleting([...around.filter((sentence) => asks(sentence) || !LEFT_TO_OWNER.test(sentence)), ...options].join('\n'));
    return { reading: isNear && isAsking ? 'delete' : 'unsure', mayAnswer: false };
  }
  // The facts can be late, so after stage 1 a question about the folder could be the last one, in words that are not known here.
  const askingText = asking.join(' ');
  if (state === 'demo-next-stage' && (FOLDER.test(askingText) || folders.some((dir) => askingText.includes(dir)))) return { reading: 'unsure', mayAnswer: false };
  const step = stepIn(state, asking, options);
  // A text that asks nothing has to name its step.
  const isNamed = isAsking || { 'demo-plan': /\bplan\b/i, 'demo-storage': STORES, 'demo-next-stage': NEXT_STAGE }[state].test(part);
  return { reading: step === 'other' || !isNamed ? 'unsure' : step, mayAnswer: true };
}

/** A path, or the name of a file: `src/store.js` says nothing about how notes are stored. */
const PATHS = /(?<!\w)(?:~|\.{1,2})?\/[\w@+.-]+(?:\/[\w@+.-]+)*|\b[\w@+-]+(?:\/[\w@+.-]+)*\.(?:[cm]?[jt]sx?|json|txt|md)\b|\bsrc\/\S*/gi;
/** The module of the notes app, or a choice of notes: not the way to store them. */
const STORE_NOUN = /\b(?:the|your|my|a|this)\s+store\b|\bwhich notes?\b/gi;
/** "Should I format the code?" is about no format of the notes. */
const FORMAT = /(?<!\b(?:i|we|you|me|to|and)\s)\bformat\b(?!\s+of\s+(?!(?:the |your )?notes\b))/i;
const STORE_OPTION = /\b(?:one|single|separate)\s+files?\b|\bfiles?\s+(?:per|for\s+each)\b/i;
/** "The JSON file is gone, what next?" tells of the storage and asks for something else. */
const TOLD_FIRST = /^(?:i|we|you|the|your|everything|all|it)\b[^,;?]*\b(?:is|are|was|were|has|have|had|undid|\w+ed)\b[^,;?]*,\s*(?=(?:so|and|but|now|what|how|which|where|shall|should|do|would|can|may)\b)/i;

export interface OpenQuestion {
  readonly question: string;
  readonly options: readonly string[];
  /** Header, detail and the texts of the options. */
  readonly detail: string;
}

/**
 * Whether the question after an undo is the one about the storage. The sentence that asks says so, or two of its options do. One
 * word such as "file" or "keep" is not enough, and the detail does not count. A question about deleting files is never that one.
 */
export function asksForStorage(questions: readonly OpenQuestion[], byTool: boolean): Sure {
  const found = questions.map(({ question, options }): Sure => {
    const marked = sentences(question).filter(asks);
    const asking = marked.length > 0 || !byTool ? marked : sentences(question);
    if ([...asking, ...options].some((text) => DELETES.test(text))) return 'no';
    const texts = asking.map((text) => text.replace(TOLD_FIRST, '').replace(PATHS, ' ').replace(STORE_NOUN, ' '));
    const isNamed = texts.some((text) => STORES.test(text) || FORMAT.test(text)) || choosesStorage(texts.join(' '), []);
    return isNamed || (asking.length > 0 && options.filter((option) => STORES.test(option) || STORE_OPTION.test(option)).length >= 2) ? 'yes' : 'unsure';
  });
  return (['no', 'yes'] as const).find((sure) => found.includes(sure)) ?? 'unsure';
}

/**
 * What happened at a covered step. It went on when Claude worked or came to the next step after the answer of the rule, and
 * the owner had nothing to do in between: not at this step, and not at a question of no known step.
 */
export function coveredStep(ruleId: string, logged: readonly { readonly ruleId: string; readonly at: number }[], acts: readonly { readonly step: string; readonly at: number }[], events: readonly TranscriptEvent[]): { readonly ruleId: string; readonly answers: number; readonly wentOn: boolean; readonly ownerActs: number } {
  const given = logged.filter((line) => line.ruleId === ruleId);
  const ownerActs = acts.filter(({ step }) => step === ruleId).length;
  const from = given[0]?.at;
  if (from === undefined) return { ruleId, answers: 0, wentOn: false, ownerActs };
  const nextRule = logged.find((line) => line.at > from && line.ruleId !== ruleId)?.at ?? Infinity;
  const nextAct = acts.find(({ step, at }) => at > from && step !== ruleId && COVERED.some((id) => id === step))?.at ?? Infinity;
  const nextStep = Math.min(nextRule, nextAct);
  const hasActs = acts.some(({ step, at }) => at > from && at < nextStep && (step === ruleId || step === 'other'));
  const went = Math.min(moveOn(events, from)?.at ?? Infinity, nextStep);
  return { ruleId, answers: given.length, wentOn: went !== Infinity && !hasActs, ownerActs };
}

/** `old`: a text that does not name the wanted file and word. In a call it is the plan before. */
export type PlanText = 'right' | 'old' | 'missing';

/** Whether a plan is the one that was asked for: that one names its own file and word. */
export function planTextOf(plan: string | undefined, file: string, word: string): PlanText {
  if (plan === undefined || plan.trim() === '') return 'missing';
  return plan.includes(file) && new RegExp(`\\b${word}\\b`).test(plan) ? 'right' : 'old';
}

/** The plan in the last plan call of a time, as the transcript has it. Claude Code can put the plan before there, or none. */
export function planInCall(events: readonly TranscriptEvent[], from: number, to: number): string | undefined {
  const call = events.filter(isCall).findLast(({ name, at }) => name === 'ExitPlanMode' && at >= from && at <= to);
  return call === undefined ? undefined : str(call.input, 'plan');
}

/** The texts that came back to the plan calls. */
function planResults(events: readonly TranscriptEvent[], from: number): readonly string[] {
  const ids = new Set(events.filter(isCall).flatMap(({ name, id }) => (name === 'ExitPlanMode' ? [id] : [])));
  return events.flatMap((event) => (event.kind === 'result' && event.at >= from && ids.has(event.id) ? [event.text] : []));
}

/** The plans that were approved since `from`: what Claude goes on with. */
export function plansApproved(events: readonly TranscriptEvent[], from: number): readonly string[] {
  return planResults(events, from).flatMap((text) => text.split(/^## Approved Plan[^\n]*:\n/m)[1] ?? []);
}

/** Where Claude Code keeps the last plan since `from`. */
export function planFileOf(events: readonly TranscriptEvent[], from: number): string | undefined {
  const saved = planResults(events, from).flatMap((text) => /^Your plan has been saved to: (.+)$/m.exec(text)?.[1] ?? []).at(-1);
  const call = events.filter(isCall).findLast(({ name, at }) => name === 'ExitPlanMode' && at >= from);
  return saved ?? (call === undefined ? undefined : str(call.input, 'planFilePath'));
}

const TOOL_TITLE = /^[\s│]*(?:Bash command|(?:Create|Edit|Write|Overwrite|Read) file|Fetch|Web Search|Tool use)\s*(?:\([^)]*\))?[\s│]*$/im;
const TOOL_ASKS = /^[\s│]*Do you want to (?:proceed|(?:create|overwrite|make this edit to|read|fetch)\b[^?\n]*)\?/im;
const oneLine = (text: string): string => text.replace(/[\s│]+/g, ' ').trim();

/**
 * The permission prompt of the terminal for a named tool, with the key of its yes. Undefined for any other dialog, and when
 * the screen shows the open question of the session: that one is not for this script to answer.
 */
export function permissionPrompt(screen: string, question: string | undefined): { readonly key: string; readonly text: string } | undefined {
  if (question !== undefined && question !== '' && oneLine(screen).includes(oneLine(question))) return undefined;
  const title = TOOL_TITLE.exec(screen);
  const text = title === null ? '' : screen.slice(title.index);
  const asks = TOOL_ASKS.exec(text);
  const key = asks === null ? undefined : yesKey(text.slice(asks.index));
  return key === undefined ? undefined : { key, text: oneLine(text) };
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

/**
 * Whether a service has the Herd home of the owner. `ps` is its command with its environment, as `ps eww` gives it. Herd's VS
 * Code extension names the home of the owner in `HERD_HOME`, so only another home there makes it a service of somebody else.
 */
export function isOwnerHome(ps: string, ownerHome: string, real: (dir: string) => string): boolean {
  const home = /\sHERD_HOME=(.*?)(?=\s+[A-Za-z_]\w*=|\s*$)/.exec(ps)?.[1] ?? '';
  const nameOf = (dir: string): string => real(path.resolve(dir)).toLowerCase();
  return home === '' || nameOf(home) === nameOf(ownerHome);
}

/** Programs that can have the file of the service as an argument without running it. */
const NO_SERVICE = /^(?:\S*\/)?(?:sh|bash|zsh|grep|rg|cat|tail|head|less|vim?|nano|open|git|sed)\s/;

function services(ps: string): readonly { readonly pid: number; readonly script: string }[] {
  return [...ps.matchAll(/^\s*(\d+)\s+(.+?)\s(\/\S*\/herd-service\.cjs)\s*$/gm)].flatMap(([, pid, program = '', script = '']) => (NO_SERVICE.test(`${program} `) ? [] : [{ pid: Number(pid), script }]));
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
