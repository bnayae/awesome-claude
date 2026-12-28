/** The answers that Herd gave: gray cards below the open questions, and the recent list of each session, both with `Undo`. */
import { answerBoard, ANSWER_WORDS, isUndoText, UNDO_TEXT_MAX, type Agent, type AnswerBoard, type AnswerView, type BoardAnswer } from '@herd/model';
import { html, nothing, svg, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { repeat } from 'lit/directives/repeat.js';
import type { ViewMessage } from './messages.js';

/** How long a button waits for its answer to change before it works again: no reply comes back to the view. */
const SEND_AGAIN_MS = 5_000;

export interface AnswersHost {
  readonly post: (message: ViewMessage) => void;
  readonly redraw: () => void;
}

/** What the owner did with an answer. It stays while the view draws again and when a card moves to the list. */
interface Form {
  readonly open: boolean;
  /** The changed message. */
  readonly text?: string;
  readonly copied?: boolean;
  readonly sentAt?: number;
  readonly closedAt?: number;
}

const spinner = svg`<svg class="undo-spin" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="6"/><circle class="arc" cx="7" cy="7" r="6" pathLength="100"/></svg>`;

export class Answers {
  private readonly forms = new Map<string, Form>();
  private nowMs = 0;
  private connected = true;
  private board: AnswerBoard = answerBoard([]);
  private states: ReadonlyMap<string, AnswerView['state']> | undefined;
  private news: { readonly key: string; readonly text: string } | undefined;
  /** The answer with the keyboard focus while a redraw runs. */
  private focused: string | undefined;

  constructor(private readonly host: AnswersHost) {}

  /** Takes one state message. What is there in the first one is not read out. */
  update(agents: readonly Agent[], nowMs: number, connected: boolean): void {
    this.nowMs = nowMs;
    this.connected = connected;
    const { cards, recentOf } = answerBoard(agents);
    const items = [...agents.flatMap(({ id }) => recentOf(id)), ...cards.toReversed()].filter(({ view }) => view.id !== undefined);
    const before = this.states;
    if (before !== undefined) {
      for (const { key, view } of items) {
        const was = before.get(key);
        // One that is `given` again did not reach Claude: its box is back.
        if (was === view.state || (was !== undefined && view.state === 'given')) continue;
        this.news = { key: `${key} ${view.state}`, text: view.state === 'given' ? `${ANSWER_WORDS.title}: ${view.question} ${view.answer}` : view.status };
      }
    }
    this.states = new Map(items.map(({ key, view }) => [key, view.state]));
  }

  /** The cards of the sessions in the view. Call it before `recent`. */
  cards(sessions: readonly Agent[]): TemplateResult | typeof nothing {
    this.board = answerBoard(sessions);
    const { cards } = this.board;
    return cards.length === 0 ? nothing : html`<div class="answers">${repeat(cards, ({ key }) => key, (item) => this.card(item))}</div>`;
  }

  /** The answers of a session that have no card. */
  recent({ id }: Agent): TemplateResult | typeof nothing {
    const items = this.board.recentOf(id);
    if (items.length === 0) return nothing;
    return html`<div class="recent"><div class="recent-h">${ANSWER_WORDS.recent}</div>${repeat(items, ({ key }) => key, (item) => this.row(item))}</div>`;
  }

  /** What a screen reader hears. The region is always there: a reader announces only what is added to one. */
  status(): TemplateResult {
    return html`<div class="said answer-news" role="status">${repeat(this.news === undefined ? [] : [this.news], ({ key }) => key, ({ text }) => html`<div>${text}</div>`)}</div>`;
  }

  beforeDraw(): void {
    const box = document.activeElement?.closest('[data-answer]');
    this.focused = box instanceof HTMLElement ? box.dataset['answer'] : undefined;
  }

  /** The part with the keyboard focus can go in a redraw: the focus then stays with its answer. */
  afterDraw(root: HTMLElement): void {
    if (this.focused === undefined || document.activeElement?.closest('[data-answer]') != null) return;
    const box = root.querySelector(`[data-answer="${CSS.escape(this.focused)}"]`);
    const next = box?.querySelector('textarea') ?? box?.querySelector('[data-act=undo-open]') ?? box?.querySelector('.answer-q') ?? root.querySelector('.view');
    if (next instanceof HTMLElement) next.focus({ preventScroll: true });
  }

  private card(item: BoardAnswer): TemplateResult {
    const { key, name, view } = item;
    const undoing = view.state === 'undoing';
    return html`<div class="answer" role="group" aria-label="${ANSWER_WORDS.title}: ${view.question}" data-answer=${key}>
      <div class="answer-h">
        <i class="answer-dot"></i><span class="answer-title">${undoing ? ANSWER_WORDS.undoing : ANSWER_WORDS.title}</span><span class="answer-name" title=${name}>${name}</span>
        ${undoing ? nothing : html`<button class="ib" type="button" data-act="auto-close" aria-label=${ANSWER_WORDS.close} title=${ANSWER_WORDS.closeHint} aria-disabled=${this.isBusy(this.formOf(key).closedAt) ? 'true' : nothing} @click=${() => { this.close(item); }}>✕</button>`}
      </div>
      <div class="answer-q" tabindex="-1">${view.question}</div>
      <div class="answer-a">${view.answer}</div>
      <div class="answer-why">${view.reason}</div>
      ${this.undo(item)}
    </div>`;
  }

  private row(item: BoardAnswer): TemplateResult {
    const { key, view } = item;
    return html`<div class="recent-i" role="group" aria-label="${ANSWER_WORDS.title}: ${view.question}" data-answer=${key}>
      <div class="answer-q" tabindex="-1" title=${view.reason}>${view.answer === '' ? view.question : `${view.question} → ${view.answer}`}</div>
      ${this.undo(item)}
    </div>`;
  }

  /** What Claude does with the answer and `Undo`, or the message to send. */
  private undo(item: BoardAnswer): TemplateResult | typeof nothing {
    const { key, view } = item;
    const form = this.formOf(key);
    if (view.undo === undefined || !form.open) {
      if (view.undo === undefined && view.status === '') return nothing;
      return html`<div class="answer-acts"><span class="answer-status">${view.state === 'undoing' ? spinner : nothing}<span>${view.status}</span></span>${view.undo === undefined ? nothing : html`<button class="auto-hold" type="button" data-act="undo-open" @click=${() => { this.change(key, { open: true }); }}>${ANSWER_WORDS.undo}</button>`}</div>`;
    }
    const copy = view.undo === 'copy';
    const text = form.text ?? view.undoText ?? '';
    const id = `undo-${key.replaceAll(' ', '-')}`;
    const note = text.trimStart().startsWith('/') ? ANSWER_WORDS.noCommand : form.copied === true ? ANSWER_WORDS.copied : undefined;
    const keep = (): void => { this.change(key, { open: false, copied: false }); };
    return html`<div class="undo-form">
      <label for=${id}>${copy ? ANSWER_WORDS.copyLabel : ANSWER_WORDS.label}</label>
      <textarea id=${id} rows="6" maxlength=${UNDO_TEXT_MAX} .value=${live(text)}
        @input=${(e: Event) => { if (e.target instanceof HTMLTextAreaElement) this.change(key, { text: e.target.value, copied: false }); }}
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) keep(); }}></textarea>
      <div class="answer-acts">
        <button class="btn pri" type="button" data-act="auto-undo" aria-disabled=${this.maySend(item, text) ? nothing : 'true'} @click=${() => { this.send(item, text); }}>${copy ? ANSWER_WORDS.copy : ANSWER_WORDS.send}</button>
        <button class="auto-hold" type="button" data-act="undo-keep" @click=${keep}>${ANSWER_WORDS.keep}</button>
      </div>
      <div class="undo-note" role="status">${note ?? nothing}</div>
    </div>`;
  }

  private formOf(key: string): Form {
    return this.forms.get(key) ?? { open: false };
  }

  private change(key: string, change: Partial<Form>): void {
    this.forms.set(key, { ...this.formOf(key), ...change });
    this.host.redraw();
  }

  private isBusy(pressedAt: number | undefined): boolean {
    return pressedAt !== undefined && this.nowMs - pressedAt < SEND_AGAIN_MS;
  }

  /** A copy needs no service. */
  private maySend({ key, view }: BoardAnswer, text: string): boolean {
    return isUndoText(text) && (view.undo === 'copy' || (this.connected && !this.isBusy(this.formOf(key).sentAt)));
  }

  private send(item: BoardAnswer, text: string): void {
    const { key, sessionId, view } = item;
    if (view.id === undefined || !this.maySend(item, text)) return;
    const copy = view.undo === 'copy';
    if (copy) this.host.post({ type: 'copy', text });
    // With a copy the service then knows the message when it arrives.
    this.host.post({ type: 'auto-undo', sessionId, answerId: view.id, text });
    this.change(key, copy ? { copied: true } : { sentAt: this.nowMs });
  }

  private close({ key, sessionId, view }: BoardAnswer): void {
    if (view.id === undefined || !this.connected || this.isBusy(this.formOf(key).closedAt)) return;
    this.host.post({ type: 'auto-close', sessionId, answerId: view.id });
    this.change(key, { closedAt: this.nowMs });
  }
}
