import { ANSWER_MAX, avatarFor, deriveState, formatElapsed, sessionSummary, type Agent, type AgentState, type Ask, type AskAnswer, type PageClientMessage, type PageServerMessage, parsePageServerMessage, type SessionSummary } from '@herd/model';
import { activityChart, kpiGrid, stateBar, taskList } from '@herd/webview-agent-view/card';
import { css, html, LitElement, nothing, unsafeCSS, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { AVATAR_COLOURS, PAGE_STYLES } from './styles.js';

export type Connection = 'live' | 'retrying' | 'lost';

const STATE_LABEL: Readonly<Record<AgentState, string>> = {
  running: 'Running',
  near: 'Near done',
  'needs-you': 'Needs you',
  quiet: 'Quiet',
  shipped: 'Shipped',
  failed: 'Failed',
};

/** Only web links become anchors; the service does not check the scheme. */
function webLink(text: string): string | undefined {
  try {
    const { protocol } = new URL(text);
    return protocol === 'http:' || protocol === 'https:' ? text : undefined;
  } catch {
    return undefined;
  }
}

/** The live monitor page for one session. Shadow DOM, so its styles are adopted, never inline. */
export class SessionPage extends LitElement {
  static override styles = css`${unsafeCSS(PAGE_STYLES)}`;

  /** Sends an answer to the service. Set by `main.ts` (or a test). */
  post: (message: PageClientMessage) => void = () => undefined;

  private message: PageServerMessage | null = null;
  private lostConnection: Connection = 'live';
  private rejecting = false;
  private reason = '';
  private answerText = '';
  /** The one open task drill-down and the done fold (view state). */
  private openTaskId: string | undefined;
  private doneOpen = false;

  get connection(): Connection {
    return this.lostConnection;
  }

  set connection(value: Connection) {
    this.lostConnection = value;
    this.requestUpdate();
  }

  /** Takes one raw WebSocket payload. Anything that is not a page message is dropped. */
  receive(json: unknown): void {
    const next = parsePageServerMessage(json);
    if (next === null) return;
    if (next.ask?.id !== this.message?.ask?.id) {
      this.rejecting = false;
      this.reason = '';
      this.answerText = '';
    }
    this.message = next;
    this.requestUpdate();
  }

  protected override render(): TemplateResult {
    const m = this.message;
    return html`${this.banner()}${m === null ? nothing : m.session === null ? html`<div class="empty">This session is no longer tracked.</div>` : this.body(m, m.session)}`;
  }

  private banner(): TemplateResult | typeof nothing {
    if (this.lostConnection === 'lost') return html`<div class="banner lost">Herd restarted. Open the monitor again from Herd.</div>`;
    if (this.lostConnection === 'retrying') return html`<div class="banner">Reconnecting…</div>`;
    return nothing;
  }

  private body(m: PageServerMessage, session: Agent): TemplateResult {
    return html`
      ${m.ask === null ? nothing : this.askCard(m.ask)}
      ${this.sessionCard(m, session)}
      ${m.subagents.length === 0 ? nothing : html`<h2>Subagents</h2><div class="card">${m.subagents.map((s) => this.subagent(s))}</div>`}`;
  }

  private avatar(agent: Agent): TemplateResult {
    const a = avatarFor(agent);
    if (a.kind === 'emoji') return html`<span class="av emoji">${a.emoji}</span>`;
    const i = AVATAR_COLOURS.findIndex((c) => c === a.colour);
    return html`<span class=${i < 0 ? 'av' : `av avc-${String(i)}`}>${a.letter}</span>`;
  }

  private sessionCard(m: PageServerMessage, s: Agent): TemplateResult {
    const state = deriveState(s, m.nowMs);
    const summary = sessionSummary(s, m.subagents, m.nowMs);
    const needsYou = s.question !== undefined || s.ask !== undefined || m.ask !== null;
    return html`<div class="card hcard">
      <div class="head">${this.avatar(s)}<span class="name">${s.name}</span>${needsYou ? html`<span class="pill">needs you</span>` : nothing}<span class="state ${state}">${STATE_LABEL[state]}</span></div>
      <div class="meta">${s.repo.name} · ${s.place.name}${summary !== null && summary.total > 0 ? ` · ${String(summary.pct)}% done` : ''} · ${formatElapsed((s.endedAt ?? m.nowMs) - s.startedAt)}${s.errors > 0 ? html` · ${String(s.errors)} errors` : nothing}</div>
      ${s.currentStep === undefined ? nothing : html`<div class="now">${s.currentStep}</div>`}
      ${s.question === undefined ? nothing : html`<div class="q">${s.question}</div>${m.ask === null ? html`<div class="meta">Answer it in the terminal or VS Code.</div>` : nothing}`}
      ${summary === null ? nothing : this.cardBody(summary, m.nowMs)}
      ${s.monitorUrl === undefined ? nothing : html`<p><a href=${s.monitorUrl} target="_blank" rel="noopener noreferrer">Task page on claude.ai ↗</a></p>`}
    </div>`;
  }

  /** State bar and `done/total`, the full chart, KPIs and the task list. Only when the session has a summary. */
  private cardBody(summary: SessionSummary, nowMs: number): TemplateResult {
    return html`${summary.total === 0 ? nothing : html`<div class="ol">${stateBar(summary.counts, summary.total)}<span class="dt">${String(summary.done)}/${String(summary.total)}</span></div>`}
      ${activityChart(summary, 'full')}${kpiGrid(summary.kpis, nowMs)}
      ${summary.tasks.length === 0
        ? nothing
        : taskList(summary.tasks, nowMs, {
            openTaskId: this.openTaskId,
            doneOpen: this.doneOpen,
            onToggleTask: (id) => {
              this.openTaskId = this.openTaskId === id ? undefined : id;
              this.requestUpdate();
            },
            onToggleDone: () => {
              this.doneOpen = !this.doneOpen;
              this.requestUpdate();
            },
          })}`;
  }

  private subagent(s: Agent): TemplateResult {
    return html`<div class="sub">${this.avatar(s)}<span class="sn">${s.name}</span><span class="ss">${s.currentStep ?? ''}</span></div>`;
  }

  /** Answers go out only on an open socket; a press while it is down would be lost. */
  private get live(): boolean {
    return this.lostConnection === 'live';
  }

  private send(ask: Ask, answer: AskAnswer): void {
    this.post({ type: 'ask-answer', askId: ask.id, answer });
  }

  private askCard(ask: Ask): TemplateResult {
    const spec = ask.spec;
    return html`<div class="card ask">
      <p class="q">${spec.question}</p>
      ${spec.detail === undefined ? nothing : html`<pre class="detail">${spec.detail}</pre>`}
      ${spec.kind === 'choice' ? html`<div class="acts">${spec.options.map((o) => html`<button ?disabled=${!this.live} @click=${() => { this.send(ask, { kind: 'choice', choice: o }); }}>${o}</button>`)}</div>` : nothing}
      ${spec.kind === 'approval' ? this.approval(ask, spec.link) : nothing}
      ${spec.kind === 'text' ? this.textAnswer(ask) : nothing}
    </div>`;
  }

  private approval(ask: Ask, link: string | undefined): TemplateResult {
    const href = link === undefined ? undefined : webLink(link);
    return html`
      ${link === undefined ? nothing : href === undefined ? html`<p>${link}</p>` : html`<p><a href=${href} target="_blank" rel="noopener noreferrer">${link}</a></p>`}
      ${this.rejecting
        ? html`<textarea aria-label="Reason" maxlength=${ANSWER_MAX} placeholder="Reason (optional)" .value=${live(this.reason)} @input=${(e: Event) => { if (e.target instanceof HTMLTextAreaElement) this.reason = e.target.value; }}></textarea>
          <div class="acts"><button class="pri" ?disabled=${!this.live} @click=${() => { this.send(ask, { kind: 'approval', decision: 'reject', reason: this.reason }); }}>Send</button><button @click=${() => { this.rejecting = false; this.requestUpdate(); }}>Cancel</button></div>`
        : html`<div class="acts"><button class="pri" ?disabled=${!this.live} @click=${() => { this.send(ask, { kind: 'approval', decision: 'approve' }); }}>Approve</button><button @click=${() => { this.rejecting = true; this.requestUpdate(); }}>Reject</button></div>`}`;
  }

  private textAnswer(ask: Ask): TemplateResult {
    return html`<textarea aria-label="Answer" maxlength=${ANSWER_MAX} .value=${live(this.answerText)} @input=${(e: Event) => { if (e.target instanceof HTMLTextAreaElement) { this.answerText = e.target.value; this.requestUpdate(); } }}></textarea>
      <div class="acts"><button class="pri" ?disabled=${!this.live || this.answerText.trim() === ''} @click=${() => { this.send(ask, { kind: 'text', text: this.answerText }); }}>Send</button></div>`;
  }
}

if (!customElements.get('session-page')) customElements.define('session-page', SessionPage);
