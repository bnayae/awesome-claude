/** The answers that Herd gave and the questions it left for the owner: gray cards below the open questions, and the recent list of each session. */
import { answerBoard, ANSWER_WORDS, AUTO_SENSITIVITIES, isSensitivity, isUndoText, levelLine, SENSITIVITY_WORDS, UNDO_TEXT_MAX, type Agent, type AnswerBoard, type AnswerView, type AutoSensitivity, type BoardAnswer } from '@herd/model';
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
  /** The reason is open: the rule and its level. */
  readonly why?: boolean;
  readonly pick?: LevelPick | undefined;
  readonly unsent?: Unsent | undefined;
}

/** The level and its note at a pick that could not be sent. A change of one of them ends the note about it. */
interface Unsent {
  readonly sensitivity: AutoSensitivity | undefined;
  readonly note: string | undefined;
}

/** A level that was sent. The list shows it until the service answers. */
interface LevelPick {
  readonly level: AutoSensitivity;
  readonly at: number;
  /** The note at the pick: another one is the refusal. */
  readonly note: string | undefined;
}

const NOT_SENT = 'Could not change the level (herd-offline).';

const titleOf = ({ state }: AnswerView): string => (state === 'stopped' ? ANSWER_WORDS.left : ANSWER_WORDS.title);
const newsOf = (view: AnswerView): string => {
  if (view.state === 'stopped') return `${ANSWER_WORDS.left}: ${view.question} ${view.reason}`;
  return view.state === 'given' ? `${ANSWER_WORDS.title}: ${view.question} ${view.answer}` : view.status;
};
const rowText = ({ state, question, answer }: AnswerView): string => {
  if (state === 'stopped') return `${ANSWER_WORDS.left}: ${question}`;
  return answer === '' ? question : `${question} → ${answer}`;
};

const spinner = svg`<svg class="undo-spin" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="6"/><circle class="arc" cx="7" cy="7" r="6" pathLength="100"/></svg>`;

export class Answers {
  private readonly forms = new Map<string, Form>();
  private nowMs = 0;
  private connected = true;
  private board: AnswerBoard = answerBoard([]);
  private states: ReadonlyMap<string, AnswerView['state']> | undefined;
  private news: { readonly key: string; readonly text: string } | undefined;
  /** The answer with the keyboard focus while a redraw runs, and the control in it. */
  private focused: { readonly key: string; readonly act: string | undefined } | undefined;

  constructor(private readonly host: AnswersHost) {}

  /** Takes one state message. What is there in the first one is not read out. */
  update(agents: readonly Agent[], nowMs: number, connected: boolean): void {
    this.nowMs = nowMs;
    this.connected = connected;
    const { cards, recentOf } = answerBoard(agents);
    const items = [...agents.flatMap(({ id }) => recentOf(id)), ...cards.toReversed()].filter(({ view }) => view.id !== undefined);
    for (const item of items) {
      const form = this.forms.get(item.key);
      // Once over, a pick must not come back when the level changes again.
      if (form === undefined) continue;
      const isSame = form.unsent?.sensitivity === item.view.sensitivity && form.unsent?.note === item.view.levelNote;
      this.forms.set(item.key, { ...form, pick: this.pickOf(item), unsent: isSame ? form.unsent : undefined });
    }
    const before = this.states;
    if (before !== undefined) {
      for (const { key, view } of items) {
        const was = before.get(key);
        // One that is `given` again did not reach Claude: its box is back.
        if (was === view.state || (was !== undefined && view.state === 'given')) continue;
        this.news = { key: `${key} ${view.state}`, text: newsOf(view) };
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
    const key = box instanceof HTMLElement ? box.dataset['answer'] : undefined;
    this.focused = key === undefined ? undefined : { key, act: document.activeElement instanceof HTMLElement ? document.activeElement.dataset['act'] : undefined };
  }

  /** The part with the keyboard focus can go in a redraw: the focus then stays with its answer. */
  afterDraw(root: HTMLElement): void {
    if (this.focused === undefined || document.activeElement?.closest('[data-answer]') != null) return;
    const { key, act } = this.focused;
    const box = root.querySelector(`[data-answer="${CSS.escape(key)}"]`);
    const same = act === undefined ? null : box?.querySelector(`[data-act="${CSS.escape(act)}"]`);
    const next = same ?? box?.querySelector('textarea') ?? box?.querySelector('[data-act=undo-open]') ?? box?.querySelector('[data-act=why]') ?? box?.querySelector('.answer-q') ?? root.querySelector('.view');
    if (next instanceof HTMLElement) next.focus({ preventScroll: true });
  }

  private card(item: BoardAnswer): TemplateResult {
    const { key, name, view } = item;
    const undoing = view.state === 'undoing';
    const stopped = view.state === 'stopped';
    return html`<div class="answer" role="group" aria-label="${titleOf(view)}: ${view.question}" data-answer=${key}>
      <div class="answer-h">
        <i class="answer-dot"></i><span class="answer-title">${undoing ? ANSWER_WORDS.undoing : titleOf(view)}</span><span class="answer-name" title=${name}>${name}</span>
        ${undoing ? nothing : html`<button class="ib" type="button" data-act="auto-close" aria-label=${ANSWER_WORDS.close} title=${stopped ? ANSWER_WORDS.close : ANSWER_WORDS.closeHint} aria-disabled=${this.isBusy(this.formOf(key).closedAt) ? 'true' : nothing} @click=${() => { this.close(item); }}>✕</button>`}
      </div>
      <div class="answer-q" tabindex="-1">${view.question}</div>
      ${stopped ? nothing : html`<div class="answer-a">${view.answer}</div>`}
      ${this.decision(item) ?? this.reason(view)}
      ${this.undo(item)}
    </div>`;
  }

  private row(item: BoardAnswer): TemplateResult {
    const { key, view } = item;
    return html`<div class="recent-i" role="group" aria-label="${titleOf(view)}: ${view.question}" data-answer=${key}>
      <div class="answer-q" tabindex="-1" title=${view.reason}>${rowText(view)}</div>
      ${this.decision(item) ?? (view.state === 'stopped' ? this.reason(view) : nothing)}
      ${this.undo(item)}
    </div>`;
  }

  private reason({ reason, levelNote }: AnswerView): TemplateResult {
    return html`<div class="answer-why">${reason}</div>${levelNote === undefined ? nothing : html`<div class="level-note">${levelNote}</div>`}`;
  }

  /** The reason as a button that opens the rule and its level. Undefined when no level can be changed here. */
  private decision(item: BoardAnswer): TemplateResult | undefined {
    const { key, view } = item;
    const { ruleId, scope, sensitivity } = view;
    if (ruleId === undefined || scope === undefined || sensitivity === undefined) return undefined;
    const { why, unsent } = this.formOf(key);
    const open = why === true;
    const pick = this.pickOf(item);
    const shown = pick?.level ?? sensitivity;
    const id = `level-${key.replaceAll(' ', '-')}`;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !open) return;
      // Else it is also a key of the view, which clears the filter.
      e.stopPropagation();
      if (e.currentTarget instanceof HTMLElement) e.currentTarget.querySelector<HTMLElement>('[data-act=why]')?.focus();
      this.change(key, { why: false });
    };
    return html`<div class="why-box" @keydown=${onKey}>
      <button class="answer-why why-btn" type="button" data-act="why" aria-expanded=${open ? 'true' : 'false'} @click=${() => { this.change(key, { why: !open }); }}>${view.reason} <span aria-hidden="true">${open ? '▾' : '▸'}</span></button>
      ${open
        ? html`<div class="decision">
          <div>${ANSWER_WORDS.rule}: ${ruleId}</div>
          <div class="level"><label for=${id}>${ANSWER_WORDS.level}</label><select id=${id} data-act="level" aria-disabled=${this.connected ? nothing : 'true'} aria-describedby=${scope === 'project' ? `${id}-hint ${id}-file` : `${id}-hint`} @change=${(e: Event) => { if (e.target instanceof HTMLSelectElement) this.sendLevel(item, e.target.value); }}>
            ${AUTO_SENSITIVITIES.map((level) => html`<option value=${level} .selected=${live(level === shown)}>${SENSITIVITY_WORDS[level].name}</option>`)}
          </select></div>
          <div id="${id}-hint">${SENSITIVITY_WORDS[shown].hint}</div>
          ${scope === 'project' ? html`<div id="${id}-file">${ANSWER_WORDS.shared}</div>` : nothing}
        </div>`
        : view.state === 'stopped' ? html`<div class="answer-level">${levelLine(view)}</div>` : nothing}
      <div class="level-note" role="status">${pick !== undefined ? nothing : unsent === undefined ? (view.levelNote ?? nothing) : NOT_SENT}</div>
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

  /** The picked level while the service works on it. A refusal that is the same as before comes with no news, so a pick also ends by time. */
  private pickOf({ key, view }: BoardAnswer): LevelPick | undefined {
    const { pick } = this.formOf(key);
    if (pick === undefined || !this.isBusy(pick.at) || pick.level === view.sensitivity) return undefined;
    return view.levelNote !== undefined && view.levelNote !== pick.note ? undefined : pick;
  }

  private sendLevel({ key, sessionId, view }: BoardAnswer, level: string): void {
    if (view.id === undefined || !isSensitivity(level)) {
      this.host.redraw();
      return;
    }
    if (!this.connected) {
      this.change(key, { pick: undefined, unsent: { sensitivity: view.sensitivity, note: view.levelNote } });
      return;
    }
    this.host.post({ type: 'auto-sensitivity', sessionId, itemId: view.id, sensitivity: level });
    this.change(key, { pick: { level, at: this.nowMs, note: view.levelNote }, unsent: undefined });
  }

  private close({ key, sessionId, view }: BoardAnswer): void {
    if (view.id === undefined || !this.connected || this.isBusy(this.formOf(key).closedAt)) return;
    this.host.post({ type: 'auto-close', sessionId, answerId: view.id });
    this.change(key, { closedAt: this.nowMs });
  }
}
