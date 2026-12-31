import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  applyAnswerMark,
  applyAutoAnswer,
  applyAutoContinue,
  applyAutoCount,
  applyAutoStop,
  applyAutoWait,
  applyAutoWaitEnd,
  applyStopClose,
  applyTurnDismiss,
  applyTurnQuestion,
  applyTurnReply,
  applyUndoReady,
  findAnswer,
  isDialogTool,
  isOwnerPrompt,
  isRecord,
  isTaskNotification,
  parseDialogItems,
  replyPrompt,
  ruleSensitivity,
  str,
  type Agent,
  type AnswerDecision,
  type Ask,
  type AskAnswer,
  type AutoContinue,
  type AutoItem,
  type AutoKind,
  type AutoQuestion,
  type AutoRulesView,
  type AutoScope,
  type AutoSensitivity,
  type HerdState,
  type HookEvent,
  type HookEventName,
  type ScopedRule,
  type ToolInput,
  type TurnQuestion,
  type TurnReplyRequest,
  type TurnReplyState,
} from '@herd/model';
import { AUTO_DECIDE_TIMEOUT_MS, type DecideAuto } from './auto-decide.js';
import { createGates, type GateDeps, type GateEnd, type GateInput } from './auto-gate.js';
import { createLevels, isSameText, type LevelsDeps } from './auto-levels.js';
import { createUndos, type Outgoing, type Undos } from './auto-undo.js';
import { isAskCommand } from './ask-command.js';
import { isUnanswered, pause, readBeforeAsk, readBeforeCall, readBeforeStop, wasDone, type ToolCall, type TurnText } from './before-call.js';
import { createPromptOrigins, type Missed } from './prompt-origin.js';
import { readRuleFile } from './rule-file-read.js';
import { createUndoPauses } from './undo-pause.js';

type StopEvent = Extract<HookEvent, { readonly event: 'Stop' }>;
type PermissionEvent = Extract<HookEvent, { readonly event: 'PermissionRequest' }>;
type AnswerEnd = Extract<GateEnd, { readonly kind: 'answer' }>;

/** The rule that gave an answer, as `ask.mjs` prints it. A person's answer has none. */
export interface AnswerRule {
  readonly id: string;
  readonly scope: AutoScope;
}
export type DialogReply = { readonly decision: 'answer'; readonly answers: Readonly<Record<string, string>> } | { readonly decision: 'approve-plan'; readonly plan: string };
export interface ChatReply {
  readonly ruleId: string;
  readonly reason: string;
}
export interface PageReply {
  readonly answer: AskAnswer;
  readonly rule: AnswerRule;
}

export interface AutoAnswersDeps {
  /** Absent: the engine is off, and every question waits for the owner. */
  readonly decide: DecideAuto | undefined;
  /** The trusted, enabled rules for a folder. */
  readonly rulesFor: (cwd: string) => readonly ScopedRule[];
  /** `onTheWay`: answers that went out and are not in the count yet. */
  readonly belowCap: (sessionId: string, onTheWay: number) => boolean;
  readonly now: () => number;
  readonly schedule: GateDeps['schedule'];
  readonly state: () => HerdState;
  readonly update: (next: HerdState) => void;
  /** Writes the log line of an answer that goes out, or of an undo that Claude got. Must not throw. */
  readonly record: (sessionId: string, cwd: string, item: AutoContinue, event: 'answer' | 'undo') => void;
  readonly log: (line: string) => void;
  /** Applies a `Stop` at a time. False when there is nothing to answer after it. */
  readonly applyStop: (event: StopEvent, at?: number) => boolean;
  /** True while the session still stands at the `Stop` of that time. */
  readonly stillStopped: (sessionId: string, stoppedAt: number) => boolean;
  /** The last prompt of the session was the owner's, although its event did not say so. */
  readonly ownerPrompted: (sessionId: string) => void;
  /** Claude has the owner's reply from the page, and no hook told it yet: applies a prompt of the owner. */
  readonly replied: (sessionId: string, at: number) => void;
  /** Reads the turn for the owner: a question gets its card, and finished work may have a next step. Call it once per `Stop`, when no rule answers. */
  readonly checkTurnEnd: (sessionId: string, stoppedAt: number, message: string) => void;
  /** The sessions that were paused by an undo in the last run of the service, and what stores a change. Must not throw. */
  readonly pausedSessions: readonly string[];
  readonly savePaused: (sessionId: string, isOn: boolean) => void;
  /** Reads and changes the rule files. A change must also do what a change from the rules pane does. Absent: no level can be changed. */
  readonly ruleAdmin: LevelsDeps['admin'];
  readonly ruleRootOf: LevelsDeps['rootOf'];
  /** A folder that always exists. */
  readonly home: string;
}

/** What the mod of a session tells when it asks for a prompt. */
export interface ModReport {
  /** The answers whose submit failed, went in, and still runs. An older mod never names one that went in. */
  readonly failed?: string | undefined;
  readonly done?: string | undefined;
  readonly pending?: string | undefined;
  /** It tells of each prompt of the owner (`typed`). An older mod does not. */
  readonly tells?: boolean;
  /** It knows the kind `owner`. */
  readonly takesReplies?: boolean;
}

/** A `Stop` that was applied at `at`, and the rules that may answer its message. */
interface ChatTurn {
  readonly event: StopEvent;
  readonly message: string;
  readonly rules: readonly ScopedRule[];
  readonly at: number;
}

/** Called right before a gate opens: from here the answer may take minutes. */
type Opened = () => void;

/** Each of these three gives null when the question stays with the owner. An answer it gives is counted already: send it. */
export interface AutoAnswers {
  /** A question dialog or a plan. `toolInput` is the hook's own, not parsed. */
  dialog(event: PermissionEvent, toolInput: unknown, gone: AbortSignal, opened: Opened): Promise<DialogReply | null>;
  /**
   * Applies the `Stop`, once, and answers the question at the end of its message. With Herd's mod in the session it gives
   * null at once, so that the owner can type, and the answer goes to the mod (`nextPrompt`) when the window ends.
   */
  chat(event: StopEvent, gone: AbortSignal, opened: Opened): Promise<ChatReply | null>;
  page(sessionId: string, ask: Ask, gone: AbortSignal): Promise<PageReply | null>;
  /** Call it for each event, before the event is applied at this time: the owner may have answered. */
  onEvent(event: HookEvent, at: number): void;
  /** A rule or its trust changed: leaves every open question to the owner, so that no wait runs for a dead rule. `view`: the files now, for the levels on the items. */
  rulesChanged(view?: AutoRulesView): void;
  /** "I'll answer": leaves the question of this wait to the owner. An old wait, or one of another session, changes nothing. */
  hold(sessionId: string, waitId: string): void;
  /** `text` goes to Claude, and from then on no rule answers until the owner has answered one question. */
  undo: Undos['request'];
  /**
   * The owner's reply from the page to the question or the next step of the turn end `turn`. It goes to Claude as a prompt
   * of the owner. Nothing happens when that card is not open, when a reply is on its way, when the mod cannot take one, or
   * when it gives no prompt. Only a message of the session page may call this: no rule and no timer.
   */
  reply(sessionId: string, reply: TurnReplyRequest): void;
  /**
   * The owner does not answer the question, or wants no next step, after the turn end `turn`. Nothing goes to Claude, and no
   * rule answers it later. Nothing happens when a reply is on its way.
   */
  dismiss(sessionId: string, turn: number): void;
  /** Closes the card of an answer, or of a question that a rule left to the owner. False when there is none. */
  close(sessionId: string, itemId: string): boolean;
  /** Changes the level of the rule behind an answer or a stop of this session. The item then shows the level, or why it did not change. */
  setSensitivity(sessionId: string, itemId: string, sensitivity: AutoSensitivity): void;
  /** What the mod of the session must submit now. `undoable`: it should ask often. */
  nextPrompt(sessionId: string, report: ModReport): { readonly undoable: boolean; readonly prompt: Outgoing | null };
  /** The mod saw the owner send this prompt. */
  typed(sessionId: string, text: string): void;
  /**
   * Call it first for each event, once. Gives the event back, marked when it is a prompt that the owner did not send. Null
   * for one of Herd that Claude may not have: `apply` gets it later, or never.
   */
  received(event: HookEvent, at: number, apply: (event: HookEvent, at: number) => void): HookEvent | null;
  /** The owner answered this question on the session page. */
  pageAnswered(sessionId: string, askId: string): void;
  /** The question dialog of the session closed. An older script does not name its call. */
  dialogClosed(sessionId: string, toolUseId: string | undefined): void;
  /** The message of the `Stop` of that time asks the owner something. A next step does not. */
  turnAsks(sessionId: string, stoppedAt: number): void;
  /** What Claude must hear about the last answered dialog or plan. Given once. */
  takeNote(sessionId: string): string | undefined;
  /** True while a rule may answer this `Stop`, so no other check needs to run for it. */
  claims(sessionId: string, stoppedAt: number): boolean;
  /** True while a session with its mod has something to undo, to answer or to send. The service must not stop then: all of it is only in memory. */
  isNeeded(): boolean;
  /** Leaves every open question to the owner. */
  stop(): void;
}

/** The events that Claude Code sends only after the question of the main session is over. Others, such as `Notification`, come while it is open. */
const MOVED_ON: ReadonlySet<HookEventName> = new Set(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied', 'Stop', 'StopFailure', 'SessionEnd']);

/** A prompt that Herd did not send. Who sent it may be unclear, so a question that waits is left to the owner. */
const mayBeOwner = (event: HookEvent): boolean => isOwnerPrompt(event) || (event.event === 'UserPromptSubmit' && event.byOther === true && event.agentId === undefined);

/** The events that only a running turn, or its end, sends. */
const TURN_RUNS: ReadonlySet<HookEventName> = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied', 'Stop', 'StopFailure', 'SessionEnd']);

/** True when the event means that nobody waits for the answer to an open question of this kind. */
export function endsGate(kind: AutoKind, event: HookEvent): boolean {
  if (event.agentId !== undefined) return false;
  // Claude works on, and may even stop, while a question waits on the page. Closing the ask ends that gate too.
  return kind === 'page' ? event.event === 'SessionEnd' || mayBeOwner(event) : MOVED_ON.has(event.event);
}

/** The turn that worked on an undo is over, or it asks the question again. A prompt of the owner says nothing about the work. */
function endsUndo(event: HookEvent): boolean {
  return event.event === 'Stop' || (event.event === 'PermissionRequest' && isDialogTool(event.toolName));
}

const PLAN_FIELDS: ReadonlySet<string> = new Set(['plan', 'planFilePath']);
/** The input of `AskUserQuestion` in Claude Code 2.1.358. */
const DIALOG_FIELDS: ReadonlySet<string> = new Set(['questions', 'answers', 'annotations', 'metadata']);

/**
 * The plan to approve: the text of the plan file, as Claude Code approves that and not the text of the call. Claude Code
 * 2.1.358 puts the path in the input itself, over one that Claude wrote. Null when the file cannot be read whole, or when the
 * approval would cover something that is not in it, such as permissions. Never throws.
 */
function planOf(toolInput: unknown): string | null {
  if (!isRecord(toolInput)) return null;
  const file = str(toolInput, 'planFilePath');
  const known = Object.entries(toolInput).every(([key, value]) => PLAN_FIELDS.has(key) || (Array.isArray(value) && value.length === 0));
  if (file === undefined || !path.isAbsolute(file) || !known) return null;
  const read = readRuleFile(file);
  const plan = read.kind === 'ok' ? read.bytes.toString('utf8') : '';
  return plan.trim() === '' ? null : plan;
}

const isEmpty = (value: unknown): boolean => value === undefined || (isRecord(value) && Object.keys(value).length === 0);

/**
 * True when the input holds only what Claude may say in a question. `answers` and `annotations` are the owner's words,
 * filled in after the answer: Claude can write them too. The owner does not see `metadata`.
 */
function asksOnly(toolInput: Readonly<Record<string, unknown>>): boolean {
  const { answers, annotations, metadata = {} } = toolInput;
  const knownMetadata = isRecord(metadata) && Object.entries(metadata).every(([key, value]) => key === 'source' && typeof value === 'string');
  return Object.keys(toolInput).every((key) => DIALOG_FIELDS.has(key)) && isEmpty(answers) && isEmpty(annotations) && knownMetadata;
}

/** The question of a dialog tool's input, a plan from its file. Null when it cannot be read whole. */
export function questionOf(toolName: string, toolInput: unknown): Extract<AutoQuestion, { readonly kind: 'dialog' | 'plan' }> | null {
  if (toolName === 'ExitPlanMode') {
    const plan = planOf(toolInput);
    return plan === null ? null : { kind: 'plan', plan };
  }
  const known = toolName === 'AskUserQuestion' && isRecord(toolInput) && asksOnly(toolInput);
  const items = known ? parseDialogItems(toolInput) : null;
  return items === null ? null : { kind: 'dialog', items };
}

/** The rule as the agent used it and the owner can read it. */
function isSameRule(a: ScopedRule, b: ScopedRule): boolean {
  return a.enabled && b.enabled && a.id === b.id && a.scope === b.scope && a.action === b.action && a.when === b.when && a.how === b.how && a.waitSeconds === b.waitSeconds
    && ruleSensitivity(a) === ruleSensitivity(b);
}

/** The kind of question that a tool call opens. A Bash call of the plugin's `ask.mjs` opens the one on the page. */
function askedBy(sessionId: string, toolName: string, { command }: ToolInput): Exclude<AutoKind, 'chat'> | undefined {
  if (toolName === 'AskUserQuestion') return 'dialog';
  if (toolName === 'ExitPlanMode') return 'plan';
  return toolName === 'Bash' && typeof command === 'string' && isAskCommand(sessionId, command) ? 'page' : undefined;
}

/** An answer that the owner gave right before the window ended is in the transcript up to 0.3 s later. */
const LAST_LOOK_MS = 500;

const labelsText = (labels: readonly string[] = []): string => labels.join(', ');

function dialogAnswers(items: readonly AutoItem[], { answers }: AnswerDecision): Readonly<Record<string, string>> {
  return Object.fromEntries(items.map((item, i) => [item.question, labelsText(answers[i])]));
}

/** The reason Claude gets with a continue. */
function chatReason({ decision, rule }: AnswerEnd): string {
  const said = (decision.text ?? 'approved').trimEnd().replace(/\.$/, '');
  return `Answered by the owner's Herd rule "${rule.id}" (${rule.scope}), not typed by the owner: ${said}. The owner lets this rule answer such questions for them. This counts as the owner's answer to your question, so do not wait for another one. Go on with that one step. The owner can undo this later.`;
}

/** `permission.mjs` can only print the choice, so this goes to Claude with the next hook. */
function dialogNote({ id, scope }: ScopedRule): string {
  return `Answered by the owner's Herd rule "${id}" (${scope}), not typed by the owner.`;
}

/** Opens a gate for each question that a rule may answer, and turns its end into the reply of the hook or script. No HTTP. */
export function createAutoAnswers(deps: AutoAnswersDeps): AutoAnswers {
  const { state, update, now, log } = deps;
  const notes = new Map<string, string>();
  /**
   * The newest tool call of each session and kind that opens a question. `PermissionRequest` and `ask.mjs` do not name
   * their call, and an older call of the same tool can be the last one in the transcript.
   */
  const toolCalls = new Map<string, ToolCall>();
  const callKey = (sessionId: string, kind: AutoKind): string => JSON.stringify([sessionId, kind]);
  /** Given once: the next question must not take the text before an old call. */
  const takeCall = (sessionId: string, kind: AutoKind): ToolCall | undefined => {
    const key = callKey(sessionId, kind);
    const call = toolCalls.get(key);
    toolCalls.delete(key);
    return call;
  };
  /** The transcript of each session, as the hooks of its main session name it. */
  const transcripts = new Map<string, string>();
  /** The calls of `ask.mjs` that are no longer open for a new question: it was looked for, or a prompt came after them. */
  const pageCalls = new Map<string, Set<string>>();
  const usedCalls = (sessionId: string): Set<string> => {
    const used = pageCalls.get(sessionId) ?? new Set<string>();
    pageCalls.set(sessionId, used);
    return used;
  };
  /** The `Stop` that each session's gate decides. A newer `Stop` has another time, so an old claim never blocks it. */
  const claimed = new Map<string, number>();
  const release = (sessionId: string, at: number): void => {
    if (claimed.get(sessionId) === at) claimed.delete(sessionId);
  };
  let stopped = false;

  /** Logs why there was no decision: the gate only leaves the question to the owner. */
  const decide: DecideAuto = async (question, rules, signal) => {
    const startedAt = now();
    let decision: Awaited<ReturnType<DecideAuto>>;
    try {
      decision = deps.decide === undefined ? new Error('the engine is off') : await deps.decide(question, rules, signal);
    } catch {
      decision = new Error('the auto agent failed');
    }
    const timedOut = now() - startedAt >= AUTO_DECIDE_TIMEOUT_MS;
    if (decision instanceof Error && (signal?.aborted !== true || timedOut)) log(`auto check failed: ${timedOut ? 'no decision in time' : decision.message}`);
    return decision;
  };

  /** Sessions whose open chat gate gives its answer to the mod. */
  const viaMod = new Set<string>();
  const isViaMod = (sessionId: string): boolean => viaMod.has(sessionId) && gates.openKind(sessionId) === 'chat';
  const origins = createPromptOrigins(now, deps.schedule);
  const pauses = createUndoPauses(deps.pausedSessions, deps.savePaused);
  /** The open plan of each paused session. No hook tells how it ends. */
  const openPlans = new Map<string, ToolCall>();
  /** A plan that the owner approved ends the pause. A no, or no result, does not. */
  const checkPlan = (sessionId: string): void => {
    const call = openPlans.get(sessionId);
    openPlans.delete(sessionId);
    if (call === undefined) return;
    void wasDone(call, deps.schedule).then((approved) => {
      if (approved && !stopped) pauses.answered(sessionId, call.toolUseId);
    });
  };
  /** Tells the pause what an event of the main session means for the question that it waits for. */
  const tellPause = (event: HookEvent, at: number): void => {
    const { sessionId } = event;
    if (!pauses.isOn(sessionId)) return;
    if (MOVED_ON.has(event.event)) checkPlan(sessionId);
    if (event.event === 'UserPromptSubmit') {
      if (event.byHerd !== true) pauses.prompt(sessionId, isOwnerPrompt(event));
    } else if (event.event === 'Stop') pauses.opened(sessionId, { kind: 'chat', id: String(at) });
    else if (event.event === 'SessionEnd') pauses.ended(sessionId);
    else if (event.event === 'PermissionRequest' && isDialogTool(event.toolName)) {
      const kind = event.toolName === 'ExitPlanMode' ? 'plan' : 'dialog';
      const call = toolCalls.get(callKey(sessionId, kind));
      if (call === undefined) return;
      pauses.opened(sessionId, { kind, id: call.toolUseId });
      if (kind === 'plan') openPlans.set(sessionId, call);
    } else if (MOVED_ON.has(event.event)) pauses.movedOn(sessionId);
  };
  const undos = createUndos({
    now,
    schedule: deps.schedule,
    find: (sessionId, answerId) => findAnswer(state(), sessionId, answerId),
    mark: (sessionId, answerId, mark) => {
      update(applyAnswerMark(state(), sessionId, answerId, mark));
    },
    present: (sessionId, on, takesReplies) => {
      update(applyUndoReady(state(), sessionId, on, takesReplies));
      // Its hook is over, so nobody is left who could give the answer.
      if (!on && isViaMod(sessionId)) gates.ownerActed(sessionId);
    },
    record: (sessionId, item) => {
      deps.record(sessionId, sessionOf(sessionId)?.cwd ?? '', { ...item, at: now() }, 'undo');
    },
    pauses,
  });
  const sessionOf = (sessionId: string): Agent | undefined => state().agents[sessionId] ?? state().history.find((h) => h.id === sessionId);

  const levels = createLevels({ admin: deps.ruleAdmin, home: deps.home, rootOf: deps.ruleRootOf, state, update, log });
  const belowCap = (sessionId: string): boolean => deps.belowCap(sessionId, undos.answersOut(sessionId));
  const gates = createGates({
    decide,
    now,
    schedule: deps.schedule,
    belowCap,
    paused: (sessionId) => pauses.isOn(sessionId),
    changed: (sessionId, wait) => {
      if (wait !== null) {
        update(applyAutoWait(state(), sessionId, wait));
        return;
      }
      const session = sessionOf(sessionId);
      if (session?.autoWait !== undefined) update(applyAutoWaitEnd(state(), sessionId, session.autoWait.id));
    },
  });

  /** The rules that may answer now. None when the engine is off, after an undo, or when the session had all its automatic answers. */
  const rulesIn = (sessionId: string, cwd: string): readonly ScopedRule[] => (deps.decide === undefined || pauses.isOn(sessionId) || !belowCap(sessionId) ? [] : deps.rulesFor(cwd));

  /** True when a new read of the rules still gives this one: up to 10 minutes passed since the agent used it. */
  const stillApplies = (cwd: string): NonNullable<GateInput['applies']> => (rule) => deps.rulesFor(cwd).some((found) => isSameRule(found, rule));
  /** Adds what Claude wrote before the question in the same turn. The word check and the agent must see it. */
  const withBefore = (question: AutoQuestion, read: (signal: AbortSignal) => Promise<TurnText | Error>): NonNullable<GateInput['prepare']> => async (signal) => {
    const before = await read(signal);
    if (before instanceof Error) {
      if (!signal.aborted) log(`auto check failed: ${before.message}`);
      return before;
    }
    const { text, ...rest } = before;
    // The last message of a chat is the hook's own.
    return { ...question, ...(text === undefined || question.kind === 'chat' ? {} : { lastMessage: text }), ...rest };
  };
  const NO_TRANSCRIPT = new Error('the transcript of the question is not known');
  const beforeCall = (call: ToolCall | undefined) => (signal: AbortSignal): Promise<TurnText | Error> => (call === undefined ? Promise.resolve(NO_TRANSCRIPT) : readBeforeCall(call, deps.schedule, signal));
  /** `ask.mjs` cannot name its call, and the report of the call's hook can be lost or late, so the transcript must show it. */
  const beforeAsk = (sessionId: string, spec: Ask['spec'], reported: string | undefined) => (signal: AbortSignal): Promise<TurnText | Error> => {
    const file = transcripts.get(sessionId);
    if (file === undefined) return Promise.resolve(NO_TRANSCRIPT);
    const used = usedCalls(sessionId);
    const page = { path: file, sessionId, spec, used, ...(reported === undefined ? {} : { reported }) };
    return readBeforeAsk(page, (toolUseId) => { used.add(toolUseId); }, deps.schedule, signal);
  };
  const beforeStop = ({ event: { transcriptPath }, message }: ChatTurn) => (signal: AbortSignal): Promise<TurnText | Error> =>
    transcriptPath === undefined ? Promise.resolve(NO_TRANSCRIPT) : readBeforeStop(transcriptPath, message, deps.schedule, signal);

  /** Shows why no rule answered, once the wait is over. Nothing when no rule was stopped. */
  const showStop = (sessionId: string, cwd: string, kind: AutoKind, question: string, end: GateEnd): void => {
    if (stopped || end.kind === 'answer' || end.stop === undefined) return;
    const { stop, rule } = end;
    const id = randomUUID();
    const level = rule === undefined ? {} : { scope: rule.scope, sensitivity: ruleSensitivity(rule) };
    update(applyAutoStop(state(), sessionId, { id, at: now(), kind, question, stop, ...level }));
    if (rule !== undefined) levels.remember(sessionId, id, cwd, rule);
  };

  /** Counts and logs an answer that goes out now. False when nobody waits for it or the session moved on: then it must not go out. */
  const count = (sessionId: string, cwd: string, item: AutoContinue, rule: ScopedRule, gone: AbortSignal, apply: (from: HerdState) => HerdState): boolean => {
    if (gone.aborted || stopped) return false;
    const next = apply(state());
    if (next === state()) return false;
    update(next);
    levels.remember(sessionId, item.id, cwd, rule);
    deps.record(sessionId, cwd, item, 'answer');
    return true;
  };
  const itemOf = (kind: AutoKind, question: string, answer: string, { decision, rule }: AnswerEnd): AutoContinue => ({
    id: randomUUID(),
    at: now(),
    kind,
    ruleId: rule.id,
    scope: rule.scope,
    question,
    answer,
    why: decision.why,
    sensitivity: ruleSensitivity(rule),
  });

  /** The question at the end of an applied `Stop`. Null when it stays with the owner: then it shows, and the turn is read. */
  const gateChat = async (turn: ChatTurn, show: (question: string) => void, gone?: AbortSignal): Promise<AnswerEnd | null> => {
    const { event: { sessionId, cwd }, message, rules, at } = turn;
    const question = { kind: 'chat', lastMessage: message } as const;
    const end = await gates.open({ sessionId, kind: 'chat', question, rules, openedAt: at, ...(gone === undefined ? {} : { gone }), prepare: withBefore(question, beforeStop(turn)), asked: show, applies: stillApplies(cwd) });
    if (stopped || !deps.stillStopped(sessionId, at)) return null;
    if (end.kind === 'answer') return end;
    if (end.question !== undefined) show(end.question);
    release(sessionId, at);
    deps.checkTurnEnd(sessionId, at, message);
    showStop(sessionId, cwd, 'chat', end.question ?? '', end);
    return null;
  };
  const chatItem = (end: AnswerEnd): AutoContinue => itemOf('chat', end.decision.question, end.decision.text ?? 'Approved', end);
  const showIn = ({ event: { sessionId }, at }: ChatTurn) => (question: string): void => {
    update(applyTurnQuestion(state(), sessionId, question, at));
  };

  const answerByHook = async (turn: ChatTurn, gone: AbortSignal): Promise<ChatReply | null> => {
    const { sessionId, cwd } = turn.event;
    const show = showIn(turn);
    const end = await gateChat(turn, show, gone);
    if (end === null) return null;
    const item = chatItem(end);
    if (count(sessionId, cwd, item, end.rule, gone, (from) => applyAutoContinue(from, sessionId, item, turn.at))) return { ruleId: end.rule.id, reason: chatReason(end) };
    show(end.decision.question);
    return null;
  };

  const answerByMod = async (turn: ChatTurn): Promise<void> => {
    const { sessionId, cwd } = turn.event;
    const show = showIn(turn);
    viaMod.add(sessionId);
    const end = await gateChat(turn, show);
    if (gates.openKind(sessionId) !== 'chat') viaMod.delete(sessionId);
    if (end === null) return;
    // It stays the owner's question until Claude has the answer.
    show(end.decision.question);
    const planned = chatItem(end);
    let isCounted = false;
    const given = (at: number): void => {
      // The level may have changed while the answer was on its way.
      const current = deps.rulesFor(cwd).find((found) => found.scope === end.rule.scope && isSameText(found, end.rule));
      const item = { ...planned, at, sensitivity: ruleSensitivity(current ?? end.rule) };
      const next = isCounted ? state() : applyAutoContinue(state(), sessionId, item, turn.at);
      // A prompt, or the end of the turn, may have come before the mod reported. Claude has it, so it counts all the same.
      update(next === state() ? applyAutoCount(state(), sessionId, isCounted ? 0 : 1, item) : next);
      levels.remember(sessionId, item.id, cwd, end.rule);
      // The owner can have turned the rule off on the way.
      if (current === undefined) levels.check(sessionId, item.id);
      deps.record(sessionId, cwd, item, 'answer');
    };
    unread.set(sessionId, { at: turn.at, message: turn.message });
    undos.sendAnswer(sessionId, {
      answerId: planned.id,
      text: chatReason(end),
      mayGo: () => deps.stillStopped(sessionId, turn.at) && rulesIn(sessionId, cwd).some((found) => isSameRule(found, end.rule)),
      arrived: given,
      lost: () => {
        // It may never have reached the mod, so nothing may say that it was given.
        isCounted = true;
        update(applyAutoCount(state(), sessionId, 1));
      },
      dropped: () => { readLate(sessionId, turn.at); },
    });
  };

  /** The question or the next step of this turn end shows, and waits for the owner. */
  const openTurn = (sessionId: string, turn: number): TurnQuestion | undefined => (deps.stillStopped(sessionId, turn) ? state().agents[sessionId]?.turnQuestion : undefined);
  /** The last prompt was the owner's, and counted as another's. */
  const correct = (sessionId: string, { count: before }: Missed): void => {
    update(applyAutoCount(state(), sessionId, -before));
    deps.ownerPrompted(sessionId);
    pauses.wasOwner(sessionId);
  };

  /** The turn whose question a rule was to answer through the mod, so that nobody read it for the owner. */
  const unread = new Map<string, Pick<ChatTurn, 'at' | 'message'>>();
  /** No answer went in, so the owner needs the options of the question. Once per turn. */
  const readLate = (sessionId: string, at: number): void => {
    const turn = unread.get(sessionId);
    const open = openTurn(sessionId, at);
    if (turn?.at !== at || open === undefined || open.card !== undefined) return;
    unread.delete(sessionId);
    deps.checkTurnEnd(sessionId, at, turn.message);
  };

  /** The mod has something to wait for in this session. */
  const isAwaited = (sessionId: string): boolean => {
    const session = sessionOf(sessionId);
    const canUndo = session?.closedAt === undefined && session?.autoContinues?.some((item) => item.id !== undefined && item.undone !== true) === true;
    const canReply = session?.replyReady === true && session.turnQuestion !== undefined;
    return canUndo || canReply || undos.busy(sessionId) || isViaMod(sessionId);
  };

  return {
    dialog: async (event, toolInput, gone, opened) => {
      const { sessionId, cwd } = event;
      if (event.agentId !== undefined) return null;
      const question = questionOf(event.toolName, toolInput);
      const call = question === null ? undefined : takeCall(sessionId, question.kind);
      const rules = rulesIn(sessionId, cwd);
      if (rules.length === 0) return null;
      if (question === null) {
        if (event.toolName === 'ExitPlanMode') log('auto check failed: the plan could not be read whole');
        return null;
      }
      const isSamePlan = (): boolean => {
        const isSame = question.kind !== 'plan' || planOf(toolInput) === question.plan;
        if (!isSame) log('auto check failed: the plan changed while it waited');
        return isSame;
      };
      const applies = stillApplies(cwd);
      opened();
      // No event comes when the owner approves or rejects a plan, and the hook may go on.
      const stillOpen = async (signal: AbortSignal): Promise<boolean> => {
        await pause(LAST_LOOK_MS, deps.schedule, signal);
        return call !== undefined && (await isUnanswered(call));
      };
      const end = await gates.open({ sessionId, kind: question.kind, question, rules, openedAt: now(), gone, prepare: withBefore(question, beforeCall(call)), stillOpen, applies: (rule) => applies(rule) && isSamePlan() });
      if (end.kind !== 'answer') {
        if (!gone.aborted) showStop(sessionId, cwd, question.kind, event.dialogQuestion ?? '', end);
        return null;
      }
      const reply: DialogReply = question.kind === 'plan' ? { decision: 'approve-plan', plan: question.plan } : { decision: 'answer', answers: dialogAnswers(question.items, end.decision) };
      const shown = question.kind === 'plan' ? 'Approved' : end.decision.answers.map(labelsText).join('; ');
      const item = itemOf(question.kind, event.dialogQuestion ?? '', shown, end);
      if (!count(sessionId, cwd, item, end.rule, gone, (from) => applyAutoAnswer(from, sessionId, item))) return null;
      notes.set(sessionId, dialogNote(end.rule));
      return reply;
    },
    chat: async (event, gone, opened) => {
      const { sessionId } = event;
      const message = event.lastAssistantMessage ?? '';
      const rules = event.agentId === undefined && message.trim() !== '' ? rulesIn(sessionId, event.cwd) : [];
      if (rules.length === 0) {
        deps.applyStop(event);
        return null;
      }
      const at = now();
      claimed.set(sessionId, at);
      const turn: ChatTurn = { event, message, rules, at };
      const done = (): void => {
        release(sessionId, at);
      };
      if (!deps.applyStop(event, at)) {
        done();
        return null;
      }
      if (undos.modPresent(sessionId)) {
        void answerByMod(turn).catch(() => { log('auto check failed: the wait broke'); }).finally(done);
        return null;
      }
      opened();
      return answerByHook(turn, gone).finally(done);
    },
    page: async (sessionId, { id, spec, openedAt }, gone) => {
      undos.workDone(sessionId);
      pauses.opened(sessionId, { kind: 'page', id });
      const cwd = state().agents[sessionId]?.cwd;
      const reported = takeCall(sessionId, 'page')?.toolUseId;
      // A question that asks for typed text needs the owner. No gate, so no wait shows.
      const rules = cwd === undefined || spec.kind === 'text' ? [] : rulesIn(sessionId, cwd);
      if (cwd === undefined || rules.length === 0) return null;
      const question = { kind: 'page', spec } as const;
      const end = await gates.open({ sessionId, kind: 'page', question, rules, openedAt, gone, prepare: withBefore(question, beforeAsk(sessionId, spec, reported)), applies: stillApplies(cwd) });
      if (end.kind !== 'answer') {
        if (!gone.aborted) showStop(sessionId, cwd, 'page', spec.question, end);
        return null;
      }
      const choice = end.decision.answers[0]?.[0];
      if (spec.kind === 'choice' && choice === undefined) return null;
      const answer: AskAnswer = choice === undefined ? { kind: 'approval', decision: 'approve' } : { kind: 'choice', choice };
      const item = itemOf('page', spec.question, choice ?? 'Approved', end);
      if (!count(sessionId, cwd, item, end.rule, gone, (from) => applyAutoAnswer(from, sessionId, item))) return null;
      return { answer, rule: { id: end.rule.id, scope: end.rule.scope } };
    },
    onEvent: (event, at) => {
      const { sessionId } = event;
      const kind = gates.openKind(sessionId);
      if (kind !== undefined && endsGate(kind, event)) gates.ownerActed(sessionId);
      if (event.agentId === undefined) {
        // Before the queue is told of the end of the session.
        if (MOVED_ON.has(event.event)) unread.delete(sessionId);
        if (endsUndo(event)) undos.workDone(sessionId);
        if (event.event === 'StopFailure') undos.workFailed(sessionId);
        if (event.event === 'SessionEnd') {
          undos.ended(sessionId);
          origins.ended(sessionId);
          transcripts.delete(sessionId);
          pageCalls.delete(sessionId);
        } else if (event.transcriptPath !== undefined) transcripts.set(sessionId, event.transcriptPath);
        tellPause(event, at);
      }
      if (event.event === 'PreToolUse' && event.agentId === undefined) {
        const opens = askedBy(sessionId, event.toolName, event.toolInput);
        const { transcriptPath: path, toolUseId } = event;
        if (opens !== undefined && path !== undefined && toolUseId !== undefined) toolCalls.set(callKey(sessionId, opens), { path, toolUseId });
        else if (opens !== undefined) toolCalls.delete(callKey(sessionId, opens));
        // It may run `ask.mjs` in a way that is not seen here. The older call must not stand in for it.
        if (opens === undefined && event.toolName === 'Bash') toolCalls.delete(callKey(sessionId, 'page'));
      }
      if (event.event === 'UserPromptSubmit' && event.agentId === undefined) {
        // The transcript may not show the prompt yet, and the call is older.
        const asked = toolCalls.get(callKey(sessionId, 'page'));
        if (asked !== undefined) usedCalls(sessionId).add(asked.toolUseId);
      }
      if (event.agentId === undefined && (event.event === 'UserPromptSubmit' || event.event === 'SessionEnd')) for (const kind of ['dialog', 'plan', 'page'] as const) toolCalls.delete(callKey(sessionId, kind));
      // A note that no hook took is about an older turn.
      if (mayBeOwner(event) || (event.agentId === undefined && event.event === 'SessionEnd')) notes.delete(sessionId);
    },
    rulesChanged: (view) => {
      gates.endAll();
      if (view !== undefined) levels.refresh(view);
    },
    hold: (sessionId, waitId) => {
      gates.hold(sessionId, waitId);
    },
    undo: (sessionId, answerId, text) => {
      const result = undos.request(sessionId, answerId, text);
      if (result === 'waiting' && pauses.isOn(sessionId)) {
        gates.ownerActed(sessionId);
        // It tells Claude to go on with the answer.
        notes.delete(sessionId);
      }
      return result;
    },
    reply: (sessionId, { turn, picks, text: typed }) => {
      const open = openTurn(sessionId, turn);
      if (open === undefined || open.reply === 'sending' || sessionOf(sessionId)?.replyReady !== true) return;
      const text = replyPrompt(open.card, { picks, text: typed });
      if (text === null) return;
      // As with "I'll answer": no rule may answer this question any more.
      gates.ownerActed(sessionId);
      const ends = (as: TurnReplyState): void => { update(applyTurnReply(state(), sessionId, turn, as)); };
      update(applyTurnReply(state(), sessionId, turn, 'sending'));
      undos.sendOwner(sessionId, {
        answerId: randomUUID(),
        text,
        mayGo: () => openTurn(sessionId, turn) !== undefined,
        arrived: (at, isSeen) => {
          // The prompt of the hook does all that a prompt of the owner does.
          if (isSeen) return;
          if (openTurn(sessionId, turn) !== undefined) {
            deps.replied(sessionId, at);
            return;
          }
          // Another plugin added to the text, so the hook's prompt was not known.
          const missed = origins.holds(sessionId, text);
          if (missed !== undefined) correct(sessionId, missed);
        },
        lost: () => { ends('unknown'); },
        dropped: () => {
          // Claude may still have an earlier reply.
          ends(open.reply === 'unknown' ? 'unknown' : 'failed');
          // It may have taken the place of the answer of a rule.
          readLate(sessionId, turn);
        },
      });
    },
    dismiss: (sessionId, turn) => {
      const open = openTurn(sessionId, turn);
      if (open === undefined || open.reply === 'sending') return;
      gates.ownerActed(sessionId);
      // The next prompt does not answer it.
      pauses.movedOn(sessionId);
      update(applyTurnDismiss(state(), sessionId, turn, now()));
    },
    close: (sessionId, itemId) => {
      const isAnswer = findAnswer(state(), sessionId, itemId) !== undefined;
      const next = isAnswer ? applyAnswerMark(state(), sessionId, itemId, 'closed') : applyStopClose(state(), sessionId, itemId);
      if (next === state()) return false;
      update(next);
      return true;
    },
    setSensitivity: (sessionId, itemId, sensitivity) => {
      levels.set(sessionId, itemId, sensitivity);
    },
    nextPrompt: (sessionId, { failed, done, pending, tells = false, takesReplies = false }) => {
      if (tells) origins.heard(sessionId);
      if (failed !== undefined) undos.failed(sessionId, failed);
      if (done !== undefined) undos.done(sessionId, done);
      const prompt = undos.take(sessionId, pending, takesReplies);
      return { undoable: isAwaited(sessionId), prompt };
    },
    isNeeded: () => undos.presentSessions().some((sessionId) => isAwaited(sessionId) || gates.openKind(sessionId) !== undefined),
    typed: (sessionId, text) => {
      // The hook was first, and the words were those of the reply on its way.
      if (undos.wasTyped(sessionId, text)) return;
      const missed = origins.typed(sessionId, text);
      // The hook was first, so the prompt counted as another's.
      if (missed !== undefined) correct(sessionId, missed);
    },
    received: (event, at, apply) => {
      const { sessionId } = event;
      if (event.agentId !== undefined) return event;
      if (event.event !== 'UserPromptSubmit') {
        if (TURN_RUNS.has(event.event)) undos.turnRuns(sessionId, at);
        return event;
      }
      const prompt = event.prompt ?? '';
      const byHerd: HookEvent = { ...event, byHerd: true };
      const arrival = undos.arrived(sessionId, prompt, (heldUntil, kind) => { apply(kind === 'owner' ? event : byHerd, heldUntil); }, origins.isTyped(sessionId, prompt));
      if (arrival === 'no') return isTaskNotification(prompt) || origins.isOwner(sessionId, prompt, !undos.answerDue(sessionId), sessionOf(sessionId)?.autoSincePrompt) ? event : { ...event, byOther: true };
      if (pauses.isOn(sessionId)) gates.ownerActed(sessionId);
      if (arrival === 'held') return null;
      return arrival === 'owner' ? event : byHerd;
    },
    pageAnswered: (sessionId, askId) => { pauses.answered(sessionId, askId); },
    turnAsks: (sessionId, stoppedAt) => { pauses.asks(sessionId, String(stoppedAt)); },
    dialogClosed: (sessionId, toolUseId) => {
      if (toolUseId !== undefined) pauses.answered(sessionId, toolUseId);
      if (gates.openKind(sessionId) === 'dialog') gates.ownerActed(sessionId);
    },
    takeNote: (sessionId) => {
      const note = notes.get(sessionId);
      notes.delete(sessionId);
      return note;
    },
    claims: (sessionId, stoppedAt) => claimed.get(sessionId) === stoppedAt,
    stop: () => {
      stopped = true;
      undos.stop();
      origins.stop();
      gates.stop();
    },
  };
}
