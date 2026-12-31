// The `db` the claude.ai task page template reads, fed from Herd's page socket instead of claude.ai.
import { isUndoText, replyPrompt, type AutoSensitivity, type PageClientMessage, type PageServerMessage } from '@herd/model';
import { agentDocs, answerFor, askDoc, autoContinuesDoc, autoUntrustedDoc, autoWaitDoc, chatAnswerIds, metaDoc, openTurn, taskDocs, type AgentDoc, type AskDoc, type AutoContinuesDoc, type AutoUntrustedDoc, type AutoWaitDoc, type LostReplyDoc, type MetaDoc, type OpenTurn, type TaskDoc } from './documents.js';

export type DbErrorCode = 'herd-offline' | 'herd-untracked' | 'no-ask' | 'bad-answer';

/** The template shows `code` in its status lines. */
export class DbError extends Error {
  readonly code: DbErrorCode;

  constructor(code: DbErrorCode) {
    super(code);
    this.name = 'DbError';
    this.code = code;
  }
}

/** A restarted service listens on a new port, so a reload cannot help. */
export const OFFLINE_SUBTITLE = 'Herd restarted or stopped. Open the monitor again from Herd.';

export interface DocSnapshot<T> {
  readonly exists: boolean;
  data(): T;
}

export interface QuerySnapshot<T> {
  readonly docs: readonly { data(): T }[];
}

export type OnError = (error: DbError) => void;
export type Unsubscribe = () => void;

export interface DocRef<T> {
  onSnapshot(next: (snapshot: DocSnapshot<T>) => void, error?: OnError): Unsubscribe;
}

/** What the template writes when the user answers. `answeredAt` is ignored: the service keeps its own time. */
export interface AskUpdate {
  readonly answer?: string;
  readonly answeredAt?: string;
}

export interface AskRef extends DocRef<AskDoc> {
  update(data: AskUpdate): Promise<void>;
  /** Sends the owner's reply to the turn end `turn`. `picks`: one index per ask, null for none; empty for a next step. How it goes shows in `AskDoc.turn.reply`. */
  reply(turn: number, picks: readonly (number | null)[], text: string): Promise<void>;
  /** Closes the question or the next step of the turn end `turn` with no answer. Claude gets nothing. */
  dismiss(turn: number): Promise<void>;
  /** The prompt that this reply to the shown turn end becomes. Null when it cannot be sent. */
  replyText(picks: readonly (number | null)[], text: string): string | null;
}

export interface ContinuesRef extends DocRef<AutoContinuesDoc> {
  /** Sends `text` to Claude, which undoes the answer and asks again. */
  undo(answerId: string, text: string): Promise<void>;
  /** Closes the card in every view. The answer stays. */
  close(answerId: string): Promise<void>;
  /** Changes the level of the rule behind an answer or a stop. The service finds the rule. */
  setSensitivity(itemId: string, sensitivity: AutoSensitivity): Promise<void>;
}

export interface UntrustedRef extends DocRef<AutoUntrustedDoc> {
  /** Trusts a rule file: sends the path and hash exactly as given, which are the ones the page showed. */
  trust(path: string, hash: string): Promise<void>;
}

export interface WaitRef extends DocRef<AutoWaitDoc | null> {
  /** "I'll answer": no rule answers the question of this wait. */
  hold(waitId: string): Promise<void>;
}

export interface LostReplyRef extends DocRef<LostReplyDoc | null> {
  /** The owner has seen it. */
  close(): void;
}

/** A reply that this page sent, until it is known how it went. */
interface SentReply {
  readonly turn: number;
  /** The prompt that it becomes. */
  readonly text: string;
  /** The answers of rules that showed before it. */
  readonly known: readonly string[];
  /** The service had it. */
  readonly isTaken: boolean;
}

export interface Query<T> {
  onSnapshot(next: (snapshot: QuerySnapshot<T>) => void, error?: OnError): Unsubscribe;
}

export interface Collection<T> {
  /** Docs always come in list order, which is the `order` field. */
  orderBy(field: string): Query<T>;
}

/** A document or row this db does not hold. */
export type NoDoc = Readonly<Record<string, never>>;

export interface Db {
  doc(path: 'asks/current'): AskRef;
  doc(path: 'meta/page'): DocRef<MetaDoc>;
  doc(path: 'auto/continues'): ContinuesRef;
  doc(path: 'auto/untrusted'): UntrustedRef;
  doc(path: 'auto/wait'): WaitRef;
  doc(path: 'asks/lost'): LostReplyRef;
  doc(path: string): DocRef<NoDoc>;
  collection(name: 'tasks'): Collection<TaskDoc>;
  collection(name: 'agents'): Collection<AgentDoc>;
  collection(name: string): Collection<NoDoc>;
}

export interface Transport {
  /** False when the message could not go out (the socket is not open). */
  send(message: PageClientMessage): boolean;
}

export interface HerdDb {
  readonly db: Db;
  /** Takes one page message from the service. */
  receive(message: PageServerMessage): void;
  /** The socket has been down too long. */
  offline(): void;
}

/** What the page sees as `window.claude`. */
export interface ClaudeApi {
  use(name: string): Promise<Db | undefined>;
}

declare global {
  interface Window {
    claude?: ClaudeApi;
  }
}

export function claudeApi(db: Db): ClaudeApi {
  return { use: (name) => Promise.resolve(name === 'db' ? db : undefined) };
}

interface Listener<S> {
  readonly next: (snapshot: S) => void;
  readonly error: OnError | undefined;
}

/** One document's listeners and its last value. `key` is the value as JSON, to see whether it changed. */
class Channel<T, S> {
  private readonly listeners = new Set<Listener<S>>();
  private last: { readonly key: string; readonly value: T } | undefined;

  constructor(private readonly snapshot: (value: T) => S) {}

  get current(): T | undefined {
    return this.last?.value;
  }

  /** Calls the listeners only when `value` differs from the last one. */
  set(value: T): void {
    const key = JSON.stringify(value);
    if (this.last?.key === key) return;
    this.last = { key, value };
    for (const l of [...this.listeners]) l.next(this.snapshot(value));
  }

  /** Forgets the last value, so the next `set` reaches the listeners even when it is the same. */
  fail(error: DbError): void {
    this.last = undefined;
    for (const l of [...this.listeners]) l.error?.(error);
  }

  add(listener: Listener<S>, failure: DbError | undefined): Unsubscribe {
    this.listeners.add(listener);
    if (failure !== undefined) listener.error?.(failure);
    else if (this.last !== undefined) listener.next(this.snapshot(this.last.value));
    return () => { this.listeners.delete(listener); };
  }
}

const docSnapshot = <T>(value: T): DocSnapshot<T> => ({ exists: true, data: () => value });
const querySnapshot = <T>(rows: readonly T[]): QuerySnapshot<T> => ({ docs: rows.map((row) => ({ data: () => row })) });
const noDoc: DocRef<NoDoc> = { onSnapshot: (next) => { next({ exists: false, data: () => ({}) }); return () => undefined; } };
const noCollection: Collection<NoDoc> = { orderBy: () => ({ onSnapshot: (next) => { next({ docs: [] }); return () => undefined; } }) };

export function createDb(transport: Transport): HerdDb {
  const tasks = new Channel<readonly TaskDoc[], QuerySnapshot<TaskDoc>>(querySnapshot);
  const ask = new Channel<AskDoc, DocSnapshot<AskDoc>>(docSnapshot);
  const meta = new Channel<MetaDoc, DocSnapshot<MetaDoc>>(docSnapshot);
  // No errors: the page keeps its live state from the tasks collection; an untracked session has no agents.
  const agents = new Channel<readonly AgentDoc[], QuerySnapshot<AgentDoc>>(querySnapshot);
  const continues = new Channel<AutoContinuesDoc, DocSnapshot<AutoContinuesDoc>>(docSnapshot);
  const untrusted = new Channel<AutoUntrustedDoc, DocSnapshot<AutoUntrustedDoc>>(docSnapshot);
  const wait = new Channel<AutoWaitDoc | null, DocSnapshot<AutoWaitDoc | null>>(docSnapshot);
  const lost = new Channel<LostReplyDoc | null, DocSnapshot<LostReplyDoc | null>>(docSnapshot);
  let sentReply: SentReply | null = null;
  let message: PageServerMessage | null = null;
  /** Why the tasks listeners got an error; cleared by the next message with a session. */
  let failure: DbError | undefined;

  function fail(code: 'herd-offline' | 'herd-untracked'): void {
    if (failure?.code === code) return;
    failure = new DbError(code);
    tasks.fail(failure);
  }

  function update(data: AskUpdate): Promise<void> {
    const open = message?.ask ?? null;
    if (open === null) return Promise.reject(new DbError('no-ask'));
    const answer = data.answer === undefined ? null : answerFor(open.spec, data.answer);
    if (answer === null) return Promise.reject(new DbError('bad-answer'));
    if (!transport.send({ type: 'ask-answer', askId: open.id, answer })) return Promise.reject(new DbError('herd-offline'));
    return Promise.resolve();
  }

  const deliver = (out: PageClientMessage): Promise<void> => (transport.send(out) ? Promise.resolve() : Promise.reject(new DbError('herd-offline')));
  const shownTurn = (): OpenTurn | undefined => (message === null ? undefined : openTurn(message));
  function replyText(picks: readonly (number | null)[], text: string): string | null {
    const shown = shownTurn();
    return shown === undefined ? null : replyPrompt(shown.turnQuestion.card, { picks, text });
  }
  /**
   * Finds a reply whose place a rule's answer took. A prompt of the owner takes the count of automatic answers away, so a new
   * answer with a count means that none came after it. The answer can show some time after its card went.
   */
  function checkSentReply(session: PageServerMessage['session']): void {
    if (sentReply === null) return;
    if (session?.stoppedAt === sentReply.turn && session.turnQuestion !== undefined) {
      if (session.turnQuestion.reply === 'sending') sentReply = { ...sentReply, isTaken: true };
      // The card itself says that it failed.
      else if (sentReply.isTaken) sentReply = null;
      return;
    }
    const { text, known } = sentReply;
    // From the next turn end on, a new answer is one to another question.
    if (session === null || session.stoppedAt !== undefined) {
      sentReply = null;
      return;
    }
    if ((session.autoSincePrompt ?? 0) === 0 || chatAnswerIds(session).every((id) => known.includes(id))) return;
    sentReply = null;
    lost.set({ text });
  }
  /** The service may be gone for good, so a reply on its way is not `sending` any more. The next message says how it is. */
  function showUnsure(): void {
    const shown = ask.current;
    if (shown?.open !== true || shown.turn === undefined) return;
    const { turn } = shown;
    if (turn.reply === 'sending' || sentReply?.turn === turn.id) ask.set({ ...shown, turn: { ...turn, reply: 'unknown', canSend: false } });
  }
  const askRef: AskRef = {
    onSnapshot: (next, error) => ask.add({ next, error }, undefined),
    update,
    // The service refuses a bad reply without a word, so it is checked here.
    reply: (turn, picks, text) => {
      const shown = shownTurn();
      if (shown?.id !== turn || !shown.canSend) return Promise.reject(new DbError('no-ask'));
      const prompt = replyText(picks, text);
      if (prompt === null) return Promise.reject(new DbError('bad-answer'));
      if (message?.session) sentReply = { turn, text: prompt, known: chatAnswerIds(message.session), isTaken: false };
      return deliver({ type: 'turn-reply', turn, picks, text }).catch((error: unknown) => {
        sentReply = null;
        throw error;
      });
    },
    dismiss: (turn) => (shownTurn()?.id === turn ? deliver({ type: 'turn-dismiss', turn }) : Promise.reject(new DbError('no-ask'))),
    replyText,
  };
  const metaRef: DocRef<MetaDoc> = { onSnapshot: (next, error) => meta.add({ next, error }, undefined) };
  const continuesRef: ContinuesRef = {
    onSnapshot: (next, error) => continues.add({ next, error }, undefined),
    undo: (answerId, text) => (isUndoText(text) ? deliver({ type: 'auto-undo', answerId, text }) : Promise.reject(new DbError('bad-answer'))),
    close: (answerId) => deliver({ type: 'auto-close', answerId }),
    setSensitivity: (itemId, sensitivity) => deliver({ type: 'auto-sensitivity', itemId, sensitivity }),
  };
  const untrustedRef: UntrustedRef = {
    onSnapshot: (next, error) => untrusted.add({ next, error }, undefined),
    trust: (path, hash) => deliver({ type: 'trust-rules', path, hash }),
  };
  const waitRef: WaitRef = {
    onSnapshot: (next, error) => wait.add({ next, error }, undefined),
    hold: (waitId) => deliver({ type: 'auto-hold', waitId }),
  };
  const lostRef: LostReplyRef = {
    onSnapshot: (next, error) => lost.add({ next, error }, undefined),
    close: () => { lost.set(null); },
  };
  const tasksCollection: Collection<TaskDoc> = { orderBy: () => ({ onSnapshot: (next, error) => tasks.add({ next, error }, failure) }) };
  const agentsCollection: Collection<AgentDoc> = { orderBy: () => ({ onSnapshot: (next, error) => agents.add({ next, error }, undefined) }) };

  function doc(path: 'asks/current'): AskRef;
  function doc(path: 'meta/page'): DocRef<MetaDoc>;
  function doc(path: 'auto/continues'): ContinuesRef;
  function doc(path: 'auto/untrusted'): UntrustedRef;
  function doc(path: 'auto/wait'): WaitRef;
  function doc(path: 'asks/lost'): LostReplyRef;
  function doc(path: string): DocRef<NoDoc>;
  function doc(path: string): AskRef | DocRef<MetaDoc> | ContinuesRef | UntrustedRef | WaitRef | LostReplyRef | DocRef<NoDoc> {
    if (path === 'asks/current') return askRef;
    if (path === 'meta/page') return metaRef;
    if (path === 'auto/continues') return continuesRef;
    if (path === 'auto/untrusted') return untrustedRef;
    if (path === 'auto/wait') return waitRef;
    if (path === 'asks/lost') return lostRef;
    return noDoc;
  }
  function collection(name: 'tasks'): Collection<TaskDoc>;
  function collection(name: 'agents'): Collection<AgentDoc>;
  function collection(name: string): Collection<NoDoc>;
  function collection(name: string): Collection<TaskDoc> | Collection<AgentDoc> | Collection<NoDoc> {
    if (name === 'tasks') return tasksCollection;
    if (name === 'agents') return agentsCollection;
    return noCollection;
  }

  return {
    db: { doc, collection },
    receive(next) {
      message = next;
      checkSentReply(next.session);
      // Before the card: a card that changes keeps no line of a wait that is over.
      wait.set(autoWaitDoc(next));
      const askNow = askDoc(next);
      ask.set(askNow);
      meta.set(metaDoc(next));
      agents.set(agentDocs(next));
      continues.set(autoContinuesDoc(next));
      untrusted.set(autoUntrustedDoc(next));
      if (next.session === null) {
        fail('herd-untracked');
        return;
      }
      failure = undefined;
      tasks.set(taskDocs(next.session, next.nowMs, next.live, askNow.open));
    },
    offline() {
      fail('herd-offline');
      wait.set(null);
      showUnsure();
      meta.set({ ...(meta.current ?? { title: '' }), subtitle: OFFLINE_SUBTITLE });
    },
  };
}
