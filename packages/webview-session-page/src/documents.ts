// Pure mapping from a Herd page message to the documents the claude.ai task page template reads.
import { ANSWER_MAX, deriveState, splitSubject, type Agent, type AgentState, type AskAnswer, type AskSpec, type PageServerMessage, type TaskState } from '@herd/model';

/** One row of `tasks/<id>`. */
export interface TaskDoc {
  readonly id: string;
  readonly title: string;
  readonly group: string;
  readonly status: TaskState;
  readonly note: string;
  readonly order: number;
  readonly updatedAt: string;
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

export function taskDocs(session: Agent | null): TaskDoc[] {
  return (session?.taskList ?? []).map((t, order) => {
    const { group, title } = splitSubject(t.subject ?? `Task ${t.id}`);
    return { id: t.id, title, group: group ?? DEFAULT_GROUP, status: t.state, note: t.note ?? '', order, updatedAt: new Date(t.since).toISOString() };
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

/** Title, `repo · place · state`, and the summary of the current work. Depends on `nowMs` only through the state label. */
export function metaDoc(message: PageServerMessage): MetaDoc {
  const session = message.session;
  if (session === null) return { title: '', subtitle: 'This session is no longer tracked.' };
  const state = deriveState(session, message.nowMs, undefined, message.live);
  const subtitle = `${session.repo.name} · ${session.place.name} · ${STATE_LABEL[state]}`;
  return { title: session.name, subtitle, ...(session.task === undefined || session.task === '' ? {} : { summary: session.task }) };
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
