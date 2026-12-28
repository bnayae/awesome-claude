import { randomUUID } from 'node:crypto';
import {
  applyAutoAnswer,
  applyAutoContinue,
  applyAutoWait,
  applyAutoWaitEnd,
  applyTurnQuestion,
  isOwnerPrompt,
  isRecord,
  parseDialogItems,
  str,
  type AnswerDecision,
  type Ask,
  type AskAnswer,
  type AutoContinue,
  type AutoItem,
  type AutoKind,
  type AutoQuestion,
  type AutoScope,
  type HerdState,
  type HookEvent,
  type HookEventName,
  type ScopedRule,
  type ToolInput,
} from '@herd/model';
import { AUTO_DECIDE_TIMEOUT_MS, type DecideAuto } from './auto-decide.js';
import { createGates, type GateDeps, type GateEnd, type GateInput } from './auto-gate.js';
import { isUnanswered, pause, readBeforeCall, type ToolCall } from './before-call.js';

type StopEvent = Extract<HookEvent, { readonly event: 'Stop' }>;
type PermissionEvent = Extract<HookEvent, { readonly event: 'PermissionRequest' }>;
type AnswerEnd = Extract<GateEnd, { readonly kind: 'answer' }>;

/** The rule that gave an answer, as `ask.mjs` prints it. A person's answer has none. */
export interface AnswerRule {
  readonly id: string;
  readonly scope: AutoScope;
}
export type DialogReply = { readonly decision: 'answer'; readonly answers: Readonly<Record<string, string>> } | { readonly decision: 'approve-plan' };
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
  readonly belowCap: GateDeps['belowCap'];
  readonly now: () => number;
  readonly schedule: GateDeps['schedule'];
  readonly state: () => HerdState;
  readonly update: (next: HerdState) => void;
  /** Writes the log line of an answer that goes out. Must not throw. */
  readonly record: (sessionId: string, cwd: string, item: AutoContinue) => void;
  readonly log: (line: string) => void;
  /** Applies a `Stop` at a time. False when there is nothing to answer after it. */
  readonly applyStop: (event: StopEvent, at?: number) => boolean;
  /** True while the session still stands at the `Stop` of that time. */
  readonly stillStopped: (sessionId: string, stoppedAt: number) => boolean;
  /** The check that shows a chat question when no rule is there to answer it. */
  readonly checkTurnEnd: (sessionId: string, stoppedAt: number, message: string) => void;
}

/** Called right before a gate opens: from here the answer may take minutes. */
type Opened = () => void;

/** Each of these three gives null when the question stays with the owner. An answer it gives is counted already: send it. */
export interface AutoAnswers {
  /** A question dialog or a plan. `toolInput` is the hook's own, not parsed. */
  dialog(event: PermissionEvent, toolInput: unknown, gone: AbortSignal, opened: Opened): Promise<DialogReply | null>;
  /** Applies the `Stop`, once, and answers the question at the end of its message. */
  chat(event: StopEvent, gone: AbortSignal, opened: Opened): Promise<ChatReply | null>;
  page(sessionId: string, ask: Ask, gone: AbortSignal): Promise<PageReply | null>;
  /** Call it for each event, before the event is applied: the owner may have answered. */
  onEvent(event: HookEvent): void;
  /** A rule or its trust changed: leaves every open question to the owner, so that no wait runs for a dead rule. */
  rulesChanged(): void;
  /** "I'll answer": leaves the question of this wait to the owner. An old wait, or one of another session, changes nothing. */
  hold(sessionId: string, waitId: string): void;
  /** The question dialog of the session closed. */
  dialogClosed(sessionId: string): void;
  /** What Claude must hear about the last answered dialog or plan. Given once. */
  takeNote(sessionId: string): string | undefined;
  /** True while a rule may answer this `Stop`, so no other check needs to run for it. */
  claims(sessionId: string, stoppedAt: number): boolean;
  /** Leaves every open question to the owner. */
  stop(): void;
}

/** The events that Claude Code sends only after the question of the main session is over. Others, such as `Notification`, come while it is open. */
const MOVED_ON: ReadonlySet<HookEventName> = new Set(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied', 'Stop', 'StopFailure', 'SessionEnd']);

/** True when the event means that nobody waits for the answer to an open question of this kind. */
export function endsGate(kind: AutoKind, event: HookEvent): boolean {
  if (event.agentId !== undefined) return false;
  // Claude works on, and may even stop, while a question waits on the page. Closing the ask ends that gate too.
  return kind === 'page' ? event.event === 'SessionEnd' || isOwnerPrompt(event) : MOVED_ON.has(event.event);
}

const PLAN_FIELDS: ReadonlySet<string> = new Set(['plan', 'planFilePath']);
/** The input of `AskUserQuestion` in Claude Code 2.1.358. */
const DIALOG_FIELDS: ReadonlySet<string> = new Set(['questions', 'answers', 'annotations', 'metadata']);

/** The plan to approve. Null when the approval would cover something that is not in its text, such as permissions. */
function planOf(toolInput: unknown): string | null {
  if (!isRecord(toolInput)) return null;
  const plan = str(toolInput, 'plan');
  const known = Object.entries(toolInput).every(([key, value]) => PLAN_FIELDS.has(key) || (Array.isArray(value) && value.length === 0));
  return plan === undefined || plan.trim() === '' || !known ? null : plan;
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

/** The question of a dialog tool's input. Null when it cannot be read whole. */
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
  return a.enabled && b.enabled && a.id === b.id && a.scope === b.scope && a.action === b.action && a.when === b.when && a.how === b.how && a.waitSeconds === b.waitSeconds;
}

/** A run of the plugin's own `ask.mjs`, then its session id. The plugin folder can differ from this service's: each version has its own. */
const ASK_CALL = /\bnode\s+(?:"[^"]*|'[^']*|)\bherd\b[^\s"']*[\\/]scripts[\\/]ask\.mjs["']?\s+["']?([^\s"']+)/;

/** `ASK_CALL` gets slow on a long text. An ask that the service takes is shorter. */
const ASK_CALL_MAX = 10_000;

/** The kind of question that a tool call opens. A Bash call of the plugin's `ask.mjs` opens the one on the page. */
function askedBy(sessionId: string, toolName: string, { command }: ToolInput): Exclude<AutoKind, 'chat'> | undefined {
  if (toolName === 'AskUserQuestion') return 'dialog';
  if (toolName === 'ExitPlanMode') return 'plan';
  return toolName === 'Bash' && typeof command === 'string' && command.length <= ASK_CALL_MAX && ASK_CALL.exec(command)?.[1] === sessionId ? 'page' : undefined;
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
  return `Answered by the owner's Herd rule "${rule.id}" (${rule.scope}), not typed by the owner: ${said}. Go on with that one step. The owner can undo this later.`;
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

  const gates = createGates({
    decide,
    now,
    schedule: deps.schedule,
    belowCap: deps.belowCap,
    paused: () => false,
    changed: (sessionId, wait) => {
      if (wait !== null) {
        update(applyAutoWait(state(), sessionId, wait));
        return;
      }
      const session = state().agents[sessionId] ?? state().history.find((h) => h.id === sessionId);
      if (session?.autoWait !== undefined) update(applyAutoWaitEnd(state(), sessionId, session.autoWait.id));
    },
  });

  /** The rules that may answer now. None when the engine is off or the session had all its automatic answers. */
  const rulesIn = (sessionId: string, cwd: string): readonly ScopedRule[] => (deps.decide === undefined || !deps.belowCap(sessionId) ? [] : deps.rulesFor(cwd));

  /** True when a new read of the rules still gives this one: up to 10 minutes passed since the agent used it. */
  const stillApplies = (cwd: string): NonNullable<GateInput['applies']> => (rule) => deps.rulesFor(cwd).some((found) => isSameRule(found, rule));
  /** Adds what Claude wrote before the question. The word check and the agent must see it. */
  const withBefore = (question: Exclude<AutoQuestion, { readonly kind: 'chat' }>, call: ToolCall | undefined): NonNullable<GateInput['prepare']> => async (signal) => {
    const before = call === undefined ? new Error('the transcript of the question is not known') : await readBeforeCall(call, deps.schedule, signal);
    if (before instanceof Error) {
      if (!signal.aborted) log(`auto check failed: ${before.message}`);
      return before;
    }
    return before.text === undefined ? question : { ...question, lastMessage: before.text };
  };

  /** Counts and logs an answer that goes out now. False when nobody waits for it or the session moved on: then it must not go out. */
  const count = (sessionId: string, cwd: string, item: AutoContinue, gone: AbortSignal, apply: (from: HerdState) => HerdState): boolean => {
    if (gone.aborted || stopped) return false;
    const next = apply(state());
    if (next === state()) return false;
    update(next);
    deps.record(sessionId, cwd, item);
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
  });

  const answerChat = async (event: StopEvent, message: string, rules: readonly ScopedRule[], at: number, gone: AbortSignal, opened: Opened): Promise<ChatReply | null> => {
    const { sessionId } = event;
    if (!deps.applyStop(event, at)) return null;
    const show = (question: string): void => {
      update(applyTurnQuestion(state(), sessionId, question, at));
    };
    opened();
    const end = await gates.open({ sessionId, kind: 'chat', question: { kind: 'chat', lastMessage: message }, rules, openedAt: at, gone, asked: show, applies: stillApplies(event.cwd) });
    if (stopped || !deps.stillStopped(sessionId, at)) return null;
    if (end.kind === 'answer') {
      const item = itemOf('chat', end.decision.question, end.decision.text ?? 'Approved', end);
      if (count(sessionId, event.cwd, item, gone, (from) => applyAutoContinue(from, sessionId, item, at))) return { ruleId: end.rule.id, reason: chatReason(end) };
      show(end.decision.question);
      return null;
    }
    if (end.question !== undefined) show(end.question);
    else if (end.done !== true) {
      release(sessionId, at);
      deps.checkTurnEnd(sessionId, at, message);
    }
    return null;
  };

  return {
    dialog: async (event, toolInput, gone, opened) => {
      const { sessionId, cwd } = event;
      const question = event.agentId === undefined ? questionOf(event.toolName, toolInput) : null;
      const call = question === null ? undefined : takeCall(sessionId, question.kind);
      const rules = question === null ? [] : rulesIn(sessionId, cwd);
      if (question === null || rules.length === 0) return null;
      opened();
      // No event comes when the owner approves or rejects a plan, and the hook may go on.
      const stillOpen = async (signal: AbortSignal): Promise<boolean> => {
        await pause(LAST_LOOK_MS, deps.schedule, signal);
        return call !== undefined && (await isUnanswered(call));
      };
      const end = await gates.open({ sessionId, kind: question.kind, question, rules, openedAt: now(), gone, prepare: withBefore(question, call), stillOpen, applies: stillApplies(cwd) });
      if (end.kind !== 'answer') return null;
      const reply: DialogReply = question.kind === 'plan' ? { decision: 'approve-plan' } : { decision: 'answer', answers: dialogAnswers(question.items, end.decision) };
      const shown = question.kind === 'plan' ? 'Approved' : end.decision.answers.map(labelsText).join('; ');
      const item = itemOf(question.kind, event.dialogQuestion ?? '', shown, end);
      if (!count(sessionId, cwd, item, gone, (from) => applyAutoAnswer(from, sessionId, item))) return null;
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
      try {
        return await answerChat(event, message, rules, at, gone, opened);
      } finally {
        release(sessionId, at);
      }
    },
    page: async (sessionId, { spec, openedAt }, gone) => {
      const cwd = state().agents[sessionId]?.cwd;
      const call = takeCall(sessionId, 'page');
      // A question that asks for typed text needs the owner. No gate, so no wait shows.
      const rules = cwd === undefined || spec.kind === 'text' ? [] : rulesIn(sessionId, cwd);
      if (cwd === undefined || rules.length === 0) return null;
      const question = { kind: 'page', spec } as const;
      const end = await gates.open({ sessionId, kind: 'page', question, rules, openedAt, gone, prepare: withBefore(question, call), applies: stillApplies(cwd) });
      if (end.kind !== 'answer') return null;
      const choice = end.decision.answers[0]?.[0];
      if (spec.kind === 'choice' && choice === undefined) return null;
      const answer: AskAnswer = choice === undefined ? { kind: 'approval', decision: 'approve' } : { kind: 'choice', choice };
      const item = itemOf('page', spec.question, choice ?? 'Approved', end);
      if (!count(sessionId, cwd, item, gone, (from) => applyAutoAnswer(from, sessionId, item))) return null;
      return { answer, rule: { id: end.rule.id, scope: end.rule.scope } };
    },
    onEvent: (event) => {
      const { sessionId } = event;
      const kind = gates.openKind(sessionId);
      if (kind !== undefined && endsGate(kind, event)) gates.ownerActed(sessionId);
      if (event.event === 'PreToolUse' && event.agentId === undefined) {
        const opens = askedBy(sessionId, event.toolName, event.toolInput);
        const { transcriptPath: path, toolUseId } = event;
        if (opens !== undefined && path !== undefined && toolUseId !== undefined) toolCalls.set(callKey(sessionId, opens), { path, toolUseId });
        else if (opens !== undefined) toolCalls.delete(callKey(sessionId, opens));
        // It may run `ask.mjs` in a way that is not seen here. The older call must not stand in for it.
        if (opens === undefined && event.toolName === 'Bash') toolCalls.delete(callKey(sessionId, 'page'));
      }
      if (event.agentId === undefined && (event.event === 'UserPromptSubmit' || event.event === 'SessionEnd')) for (const kind of ['dialog', 'plan', 'page'] as const) toolCalls.delete(callKey(sessionId, kind));
      // A note that no hook took is about an older turn.
      if (isOwnerPrompt(event) || (event.agentId === undefined && event.event === 'SessionEnd')) notes.delete(sessionId);
    },
    rulesChanged: () => {
      gates.endAll();
    },
    hold: (sessionId, waitId) => {
      gates.hold(sessionId, waitId);
    },
    dialogClosed: (sessionId) => {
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
      gates.stop();
    },
  };
}
