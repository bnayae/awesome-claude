// Pure mapping from a Herd page message to the documents the claude.ai task page template reads.
import {
  ANSWER_MAX, deriveState, groupActivity, sessionActivity, splitSubject, taskActivity,
  type ActivityLevels, type Agent, type AgentState, type AskAnswer, type AskSpec, type PageServerMessage, type SessionTask, type TaskState,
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
  /** None for a task that never started or a span without work. */
  readonly activity?: ActivityDoc;
}

export interface AskOption {
  readonly label: string;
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
    };

/** `meta/page`. */
export interface MetaDoc {
  readonly title: string;
  readonly subtitle: string;
  readonly summary?: string;
  /** The session's chart: the whole session, at most 60 bars. */
  readonly activity?: ActivityDoc;
  /** One chart per group that has one. `name` is the `group` of the group's task documents. */
  readonly groups?: readonly { readonly name: string; readonly activity: ActivityDoc }[];
}

const STATE_LABEL: Readonly<Record<AgentState, string>> = {
  running: 'Running',
  near: 'Near done',
  'needs-you': 'Needs you',
  quiet: 'Quiet',
  idle: 'Idle · waiting for your prompt',
  shipped: 'Shipped',
  failed: 'Failed',
};

const DEFAULT_GROUP = 'Tasks';
const APPROVE = 'Approve';
const REJECT = 'Reject';
const REJECT_LABEL = 'Or reject with a reason';

function activityDoc(levels: ActivityLevels | undefined): { activity: ActivityDoc } | Record<string, never> {
  if (levels === undefined) return {};
  const { bars, barMinutes, fromMs, toMs } = levels;
  return { activity: { bars, barMinutes, from: new Date(fromMs).toISOString(), ...(toMs === undefined ? {} : { to: new Date(toMs).toISOString() }) } };
}

const groupOf = (t: SessionTask): string => splitSubject(t.subject ?? `Task ${t.id}`).group ?? DEFAULT_GROUP;

/** The task rows. Charts change at most once a minute: they depend on `nowMs` only through its minute. */
export function taskDocs(session: Agent | null, nowMs: number): TaskDoc[] {
  if (session === null) return [];
  return (session.taskList ?? []).map((t, order) => {
    const { title } = splitSubject(t.subject ?? `Task ${t.id}`);
    return {
      id: t.id, title, group: groupOf(t), status: t.state, note: t.note ?? '', order, updatedAt: new Date(t.since).toISOString(),
      ...activityDoc(taskActivity(t, session, nowMs)),
    };
  });
}

/** One chart per group, in order of first appearance, for the groups that have one. */
function groupCharts(session: Agent, nowMs: number): { name: string; activity: ActivityDoc }[] {
  const byName = new Map<string, SessionTask[]>();
  for (const t of session.taskList ?? []) byName.set(groupOf(t), [...(byName.get(groupOf(t)) ?? []), t]);
  return [...byName].flatMap(([name, tasks]) => {
    const chart = activityDoc(groupActivity(tasks, session, nowMs));
    return 'activity' in chart ? [{ name, activity: chart.activity }] : [];
  });
}

/** The open Herd ask, else the session's waiting question (read-only), else closed. */
export function askDoc(message: PageServerMessage): AskDoc {
  const ask = message.ask;
  if (ask === null) {
    const question = message.session?.question;
    return question === undefined ? { open: false } : { open: true, question, answerOn: 'chat' };
  }
  const spec = ask.spec;
  const base = { open: true as const, question: spec.question, ...(spec.detail === undefined ? {} : { detail: spec.detail }) };
  switch (spec.kind) {
    case 'choice':
      return { ...base, options: spec.options.map((label) => ({ label })), reply: false };
    case 'approval':
      return { ...base, options: [{ label: APPROVE }, { label: REJECT }], replyLabel: REJECT_LABEL, ...(spec.link === undefined ? {} : { link: spec.link }) };
    case 'text':
      return base;
  }
}

/** Title, `repo · place · state`, the summary of the current work, and the charts. Depends on `nowMs` only through the state label and its minute. */
export function metaDoc(message: PageServerMessage): MetaDoc {
  const session = message.session;
  if (session === null) return { title: '', subtitle: 'This session is no longer tracked.' };
  const state = deriveState(session, message.nowMs, undefined, message.live);
  const subtitle = `${session.repo.name} · ${session.place.name} · ${STATE_LABEL[state]}`;
  const groups = groupCharts(session, message.nowMs);
  return {
    title: session.name,
    subtitle,
    ...(session.task === undefined || session.task === '' ? {} : { summary: session.task }),
    ...activityDoc(sessionActivity(session, message.nowMs)),
    ...(groups.length === 0 ? {} : { groups }),
  };
}

/** The answer a text from the page gives to `spec`, or null when it does not answer it. */
export function answerFor(spec: AskSpec, text: string): AskAnswer | null {
  if (text.trim() === '' || text.length > ANSWER_MAX) return null;
  switch (spec.kind) {
    case 'choice': {
      // The template trims a label before it sends it.
      const choice = spec.options.find((o) => o === text || o.trim() === text.trim());
      return choice === undefined ? null : { kind: 'choice', choice };
    }
    case 'approval':
      if (text === APPROVE) return { kind: 'approval', decision: 'approve' };
      return { kind: 'approval', decision: 'reject', reason: text === REJECT ? '' : text };
    case 'text':
      return { kind: 'text', text };
  }
}
