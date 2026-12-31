// Pure mapping from a Herd page message to the documents the claude.ai task page template reads.
import {
  AGENT_STATE_LABEL, AGENT_STATE_PAGE_NOTE, ANSWER_MAX, answerViews, cardAutoWait, CHART, deriveState, groupActivity, projectLine, sessionActivity, sessionEnd, splitSubject, taskActivity, taskEnd, taskPicture, taskWaits,
  type ActivityLevels, type Agent, type AgentState, type AnswerView, type AskAnswer, type AskSpec, type PageServerMessage, type PictureAgent, type SessionTask, type TaskPicture, type TaskState, type AutoWait, type TurnAsk, type TurnQuestion, type TurnReplyState, type UntrustedRuleFile,
} from '@herd/model';

/** A bar chart of tool calls: one level (0 to 1) per bar, oldest first, over the span `from` to `to` (ISO). No `to`: the span ends now. */
export interface ActivityDoc {
  readonly bars: readonly number[];
  readonly barMinutes: number;
  readonly from: string;
  readonly to?: string;
}

/** One row of `tasks/<id>`. */
export interface TaskDoc {
  readonly id: string;
  readonly title: string;
  readonly group: string;
  readonly status: TaskState;
  readonly note: string;
  readonly order: number;
  readonly updatedAt: string;
  /** At most `CHART.rowBars` bars. None for a task that never started or a span without work. */
  readonly activity?: ActivityDoc;
  /** ISO time the task started. None for a task that never started. */
  readonly startedAt?: string;
  /** ISO time a started task ended. None while it is open. */
  readonly endedAt?: string;
  /** The task waits for you (`taskWaits`): the page puts `GLYPH.waitMark` on its state icon. None when it does not wait. */
  readonly waiting?: true;
}

/** One `meta/page.groups[]` entry: a group with a started task. */
export interface GroupDoc {
  /** The `group` of the group's task documents. */
  readonly name: string;
  readonly activity?: ActivityDoc;
  /** ISO time of the earliest task start in the group. */
  readonly startedAt?: string;
  /** ISO time of the latest task end, only when every started task in the group has ended. */
  readonly endedAt?: string;
}

export interface AskOption {
  readonly label: string;
}

/** The end of a turn that waits for the owner: the card's buttons and text box go to Claude as the owner's prompt. */
export interface TurnDoc {
  /** The session's `stoppedAt`. */
  readonly id: number;
  /** Empty for a next step, and while nothing is known but the question: the text box answers it. */
  readonly asks: readonly TurnAsk[];
  /** Claude asked more than `asks` holds. */
  readonly more?: true;
  /** A stage is done and work is left. An empty suggestion: Claude named no step. */
  readonly next?: { readonly done: string; readonly suggestion: string };
  /** False: the mod of the session takes no reply, so the page offers to copy it. */
  readonly canSend: boolean;
  readonly reply?: TurnReplyState;
}

/** `asks/current`. The optional fields are the ones the template reads; an absent field keeps the template's default. */
export type AskDoc =
  | { readonly open: false }
  | {
      readonly open: true;
      readonly question: string;
      readonly detail?: string;
      readonly options?: readonly AskOption[];
      /** `false` hides the reply box. */
      readonly reply?: false;
      readonly replyLabel?: string;
      readonly link?: string;
      /** `chat`: the card is read-only; the question is answered in the Claude chat. */
      readonly answerOn?: 'chat';
      /** The question is the one at the end of a turn, or the card is a next step. */
      readonly turn?: TurnDoc;
    };

/** One row of `agents/<id>`: a subagent or background shell job of the session. Only the local Herd page fills it. */
export interface AgentDoc {
  readonly id: string;
  readonly kind: 'agent' | 'shell';
  readonly label: string;
  readonly state: 'running' | 'done' | 'failed' | 'stopped';
  /** The task the agent sits under. None for an agent with no task. */
  readonly taskId?: string;
  /** The link to the task is a guess, not a tag. */
  readonly guessed?: true;
  readonly startedAt: string;
  readonly endedAt?: string;
  /** A shell job that ended with one. */
  readonly exitCode?: number;
  readonly order: number;
}

/** One `meta/page.earlier[]` entry: a finished milestone of the session, shown as one line. */
export interface EarlierDoc {
  readonly name: string;
  readonly done: number;
  readonly total: number;
}

/** `meta/page.session`: the row of the main session, on a page with no task list. */
export interface SessionDoc {
  readonly state: AgentState;
  /** What the session does now, after its state label: its current step, what an idle session waits for, why it failed. */
  readonly text?: string;
  readonly startedAt: string;
  /** Only once the session really ended (`sessionEnd`): an idle session's run time counts to now. */
  readonly endedAt?: string;
}

/** `meta/page`. */
export interface MetaDoc {
  readonly title: string;
  /** `projectLine`: the repository and branch. Apart from `subtitle`, so that the offline text does not hide it. */
  readonly project?: string;
  readonly subtitle: string;
  readonly summary?: string;
  /** The session's chart: the whole session, at most 60 bars. */
  readonly activity?: ActivityDoc;
  /** One entry per group that has a started task or a chart. */
  readonly groups?: readonly GroupDoc[];
  /** An orange advice box under the header: its text, then a command to type in the session. Herd fills it. */
  readonly notice?: NoticeDoc;
  /** The ids of the tasks the live main session works on. None when it works on none. */
  readonly main?: readonly string[];
  /** The session's earlier milestones, one line each. Their tasks have no rows. None when there are none. */
  readonly earlier?: readonly EarlierDoc[];
  /**
   * The main session's own row. Only for a session with no task list: with one, the session shows as the main mark on
   * its tasks (`main`), and this field would draw the page again at every step.
   */
  readonly session?: SessionDoc;
}

export interface NoticeDoc {
  readonly text: string;
  readonly command: string;
}

/**
 * The advice for a session that shows no steps because it never learned to report them: it started before Herd's start
 * note had the task list part (or before Herd was installed), and `/herd:monitor` never ran in it.
 */
const MONITOR_NOTICE: NoticeDoc = {
  text: 'This session shows no steps yet. For the full monitor, with its task list, type this in the session:',
  command: '/herd:monitor',
};

/** The session needs the advice: no task list, no guide (`Agent.taskGuide`), and it can still take a prompt (not closed, not shipped). */
function needsMonitorNotice(session: Agent, live: boolean): boolean {
  const shipped = session.endedAt !== undefined && !live;
  return session.taskGuide === undefined && (session.taskList ?? []).length === 0 && session.closedAt === undefined && !shipped;
}


const DEFAULT_GROUP = 'Tasks';
const APPROVE = 'Approve';
const REJECT = 'Reject';
const REJECT_LABEL = 'Or reject with a reason';
const OTHER_LABEL = 'Or write your own answer';

function activityDoc(levels: ActivityLevels | undefined): { activity: ActivityDoc } | Record<string, never> {
  if (levels === undefined) return {};
  const { bars, barMinutes, fromMs, toMs } = levels;
  return { activity: { bars, barMinutes, from: new Date(fromMs).toISOString(), ...(toMs === undefined ? {} : { to: new Date(toMs).toISOString() }) } };
}

const groupOf = (t: SessionTask): string => splitSubject(t.subject ?? `Task ${t.id}`).group ?? DEFAULT_GROUP;

/**
 * The task rows. Charts change at most once a minute: they depend on `nowMs` only through its minute. `live` is the
 * page message's: an open task of an idle session (turn ended, process alive) has no end. A row's chart has at most
 * `CHART.rowBars` bars, for the page's Activity column: up to 6 hours of the task fit, a longer task keeps its newest bars. `sessionWaiting`: the session has an open question
 * or ask (the page's ask card is open, `askDoc(message).open`); a task then waits as `taskWaits` says.
 */
export function taskDocs(session: Agent | null, nowMs: number, live: boolean, sessionWaiting: boolean): TaskDoc[] {
  if (session === null) return [];
  return (session.taskList ?? []).map((t, order) => {
    const { title } = splitSubject(t.subject ?? `Task ${t.id}`);
    return {
      id: t.id, title, group: groupOf(t), status: t.state, note: t.note ?? '', order, updatedAt: new Date(t.since).toISOString(),
      ...activityDoc(taskActivity(t, session, nowMs, live, CHART.rowBars)),
      ...taskTimes(t, sessionEnd(session, live)),
      ...(taskWaits(t.state, sessionWaiting) ? { waiting: true as const } : {}),
    };
  });
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** A started task's start, and its end once it ended (or the session really ended). Nothing for a task that never started. */
function taskTimes(t: SessionTask, sessionEndedAt: number | undefined): { startedAt?: string; endedAt?: string } {
  if (t.startedAt === undefined) return {};
  const end = taskEnd(t, sessionEndedAt);
  return { startedAt: iso(t.startedAt), ...(end === undefined ? {} : { endedAt: iso(end) }) };
}

/** The earliest start of the started tasks, and their latest end once every one of them ended (or the session really ended). */
function groupTimes(tasks: readonly SessionTask[], sessionEndedAt: number | undefined): { startedAt?: string; endedAt?: string } {
  const started = tasks.flatMap((t) => (t.startedAt === undefined ? [] : [{ start: t.startedAt, end: taskEnd(t, sessionEndedAt) }]));
  if (started.length === 0) return {};
  const ends = started.flatMap(({ end }) => (end === undefined ? [] : [end]));
  return {
    startedAt: iso(Math.min(...started.map(({ start }) => start))),
    ...(ends.length === started.length ? { endedAt: iso(Math.max(...ends)) } : {}),
  };
}

/** One entry per group, in order of first appearance, for the groups with a started task or a chart. */
function groupDocs(session: Agent, nowMs: number, live: boolean): GroupDoc[] {
  const byName = new Map<string, SessionTask[]>();
  for (const t of session.taskList ?? []) byName.set(groupOf(t), [...(byName.get(groupOf(t)) ?? []), t]);
  return [...byName].flatMap(([name, tasks]) => {
    const chart = activityDoc(groupActivity(tasks, session, nowMs, live));
    const times = groupTimes(tasks, sessionEnd(session, live));
    return 'activity' in chart || times.startedAt !== undefined ? [{ name, ...chart, ...times }] : [];
  });
}

/** The session's task picture, from its running and ended subagents. Null with no session. */
function pictureOf(message: PageServerMessage): TaskPicture | null {
  return message.session === null ? null : taskPicture(message.session, [...message.subagents, ...message.finished]);
}

function agentDoc(agent: PictureAgent, taskId: string | undefined, order: number): AgentDoc {
  return {
    id: agent.id, kind: agent.kind, label: agent.label, state: agent.state,
    ...(taskId === undefined ? {} : { taskId }),
    ...(agent.guessed ? { guessed: true as const } : {}),
    startedAt: iso(agent.startedAt),
    ...(agent.endedAt === undefined ? {} : { endedAt: iso(agent.endedAt) }),
    ...(agent.exitCode === undefined ? {} : { exitCode: agent.exitCode }),
    order,
  };
}

/**
 * The session's subagents and shell jobs, as the task picture places them: under each task of a current milestone (running
 * first, then finished), then the ones with no task. Agents of an earlier milestone's tasks have no row.
 */
export function agentDocs(message: PageServerMessage): AgentDoc[] {
  const picture = pictureOf(message);
  if (picture === null) return [];
  const placed = [
    ...picture.milestones.flatMap((m) => m.tasks.flatMap((t) => [...t.running, ...t.finished].map((agent) => ({ agent, taskId: t.task.id })))),
    ...[...picture.unlinked.running, ...picture.unlinked.finished].map((agent) => ({ agent, taskId: undefined })),
  ];
  return placed.map(({ agent, taskId }, order) => agentDoc(agent, taskId, order));
}

export interface OpenTurn {
  readonly id: number;
  readonly turnQuestion: TurnQuestion;
  readonly canSend: boolean;
}

/** The turn end that the card shows. None while the card is about something else: an open ask, a dialog or a permission prompt. */
export function openTurn({ ask, session }: PageServerMessage): OpenTurn | undefined {
  if (ask !== null || session === null) return undefined;
  const { question, dialogQuestion, turnQuestion, stoppedAt, replyReady } = session;
  if (turnQuestion === undefined || stoppedAt === undefined || dialogQuestion === true || question !== turnQuestion.text) return undefined;
  return { id: stoppedAt, turnQuestion, canSend: replyReady === true };
}

function turnAskDoc({ id, turnQuestion: { text, card, reply }, canSend }: OpenTurn): AskDoc {
  const rest = { canSend, ...(reply === undefined ? {} : { reply }) };
  if (card?.kind === 'next') {
    const { done, suggestion = '' } = card;
    return { open: true, question: done, turn: { id, asks: [], next: { done, suggestion }, ...rest } };
  }
  const asks = card?.asks ?? [];
  return { open: true, question: asks[0]?.question ?? text, turn: { id, asks, ...(card?.more === true ? { more: true } : {}), ...rest } };
}

/** The open Herd ask, else the end of the turn, else the session's waiting question (read-only), else closed. */
export function askDoc(message: PageServerMessage): AskDoc {
  const ask = message.ask;
  if (ask === null) {
    const turn = openTurn(message);
    if (turn !== undefined) return turnAskDoc(turn);
    const question = message.session?.question;
    return question === undefined ? { open: false } : { open: true, question, answerOn: 'chat' };
  }
  const spec = ask.spec;
  const base = { open: true as const, question: spec.question, ...(spec.detail === undefined ? {} : { detail: spec.detail }) };
  switch (spec.kind) {
    case 'choice':
      return { ...base, options: spec.options.map((label) => ({ label })), replyLabel: OTHER_LABEL };
    case 'approval':
      return { ...base, options: [{ label: APPROVE }, { label: REJECT }], replyLabel: REJECT_LABEL, ...(spec.link === undefined ? {} : { link: spec.link }) };
    case 'text':
      return base;
  }
}

/** What the main session does now, after its state label on its row. None when the state says it all. */
function sessionText(session: Agent, state: AgentState): string | undefined {
  switch (state) {
    case 'running':
    case 'near':
    case 'quiet':
      return session.currentStep;
    case 'idle':
      return AGENT_STATE_PAGE_NOTE.idle;
    case 'failed':
      return session.failReason;
    // The ask card holds the question; a shipped session has nothing to add.
    case 'needs-you':
    case 'shipped':
      return undefined;
  }
}

function sessionDoc(session: Agent, state: AgentState, live: boolean): SessionDoc {
  const text = sessionText(session, state);
  const end = sessionEnd(session, live);
  return {
    state,
    ...(text === undefined || text === '' ? {} : { text }),
    startedAt: iso(session.startedAt),
    ...(end === undefined ? {} : { endedAt: iso(end) }),
  };
}

/** Title, project line, state, the summary of the current work, and the charts. Depends on `nowMs` only through the state label and its minute. */
export function metaDoc(message: PageServerMessage): MetaDoc {
  const session = message.session;
  if (session === null) return { title: '', subtitle: 'This session is no longer tracked.' };
  const state = deriveState(session, message.nowMs, undefined, message.live);
  const note = state === 'idle' ? ` · ${AGENT_STATE_PAGE_NOTE.idle}` : '';
  const subtitle = `${AGENT_STATE_LABEL[state]}${note}`;
  const project = projectLine(session);
  const groups = groupDocs(session, message.nowMs, message.live);
  const picture = pictureOf(message);
  const main = picture?.milestones.flatMap((m) => m.tasks.filter((t) => t.main).map((t) => t.task.id)) ?? [];
  const earlier = picture?.earlier.map(({ name, done, total }) => ({ name, done, total })) ?? [];
  return {
    title: session.name,
    ...(project === '' ? {} : { project }),
    subtitle,
    ...(session.task === undefined || session.task === '' ? {} : { summary: session.task }),
    ...activityDoc(sessionActivity(session, message.nowMs)),
    ...(groups.length === 0 ? {} : { groups }),
    ...(needsMonitorNotice(session, message.live) ? { notice: MONITOR_NOTICE } : {}),
    ...(main.length === 0 ? {} : { main }),
    ...(earlier.length === 0 ? {} : { earlier }),
    ...((session.taskList ?? []).length === 0 ? { session: sessionDoc(session, state, message.live) } : {}),
  };
}

/** One `auto/continues` answer that a rule gave. `at` is ISO. */
export type AnswerDoc = Omit<AnswerView, 'at'> & { readonly at: string };

/** `auto/continues`: the answers that Herd gave in the session, newest first. Only the local Herd page fills it. */
export interface AutoContinuesDoc {
  /** They stay below the open question until the owner closes them. */
  readonly cards: readonly AnswerDoc[];
  readonly recent: readonly AnswerDoc[];
}

/** `auto/untrusted`: the rule files of the session's root that wait for trust, as the service sent them. */
export interface AutoUntrustedDoc {
  readonly files: readonly UntrustedRuleFile[];
}

export function autoContinuesDoc({ session }: PageServerMessage): AutoContinuesDoc {
  if (session === null) return { cards: [], recent: [] };
  const doc = (view: AnswerView): AnswerDoc => ({ ...view, at: iso(view.at) });
  const { cards, recent } = answerViews(session);
  return { cards: cards.map(doc), recent: recent.map(doc) };
}

export function autoUntrustedDoc(message: PageServerMessage): AutoUntrustedDoc {
  return { files: message.untrusted ?? [] };
}

/** `auto/wait`: a rule may answer the question on the card. `nowMs` is the service clock. It never tells the rule or the answer. */
export type AutoWaitDoc = AutoWait & { readonly nowMs: number };

export function autoWaitDoc({ session, ask, nowMs }: PageServerMessage): AutoWaitDoc | null {
  const wait = cardAutoWait(session, ask);
  return wait === undefined ? null : { ...wait, nowMs };
}

/** `asks/lost`: a reply from this page whose card a rule's answer closed. It lives in this page only. */
export interface LostReplyDoc {
  readonly text: string;
}

/** The answers that rules gave to questions from the chat. */
export const chatAnswerIds = ({ autoContinues = [] }: Agent): readonly string[] => autoContinues.flatMap((item) => (item.id !== undefined && item.kind === 'chat' ? [item.id] : []));

/** The answer a text from the page gives to `spec`, or null when it does not answer it. */
export function answerFor(spec: AskSpec, text: string): AskAnswer | null {
  if (text.trim() === '' || text.length > ANSWER_MAX) return null;
  switch (spec.kind) {
    case 'choice': {
      // The template trims a label before it sends it. Other text is the user's own answer.
      const choice = spec.options.find((o) => o === text || o.trim() === text.trim());
      return choice === undefined ? { kind: 'choice', other: text } : { kind: 'choice', choice };
    }
    case 'approval':
      if (text === APPROVE) return { kind: 'approval', decision: 'approve' };
      return { kind: 'approval', decision: 'reject', reason: text === REJECT ? '' : text };
    case 'text':
      return { kind: 'text', text };
  }
}
