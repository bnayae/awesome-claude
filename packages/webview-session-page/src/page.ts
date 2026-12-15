import { ANSWER_MAX, avatarFor, CHROME_NOT_FOUND, claudePageRow, PAGE_REASK_MS, deriveState, formatElapsed, isFinished, sessionSummary, splitSubject, taskBars, TASK_STATES, type Agent, type AgentState, type Bar, type Ask, type AskAnswer, type ChromeInfo, type OpenPageResult, type PageClientMessage, type PageServerMessage, parseOpenPageResult, parsePageServerMessage, type SessionSummary, type SessionTask, type TaskGroup, type TaskState } from '@herd/model';
import { activityChart, type ChartTimes, kpiGrid, stateBar, taskDrill } from '@herd/webview-agent-view/card';
import { defaultProfile, editButton, focusPicker, OPEN_WAIT_MS, PAGE_LINK_TEXT, pickerChoice, profileChoice, profilePicker, startPicker, type PickerState } from '@herd/webview-agent-view/picker';
import { css, html, LitElement, nothing, unsafeCSS, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { AVATAR_COLOURS, PAGE_STYLES } from './styles.js';

export type Connection = 'live' | 'retrying' | 'lost';

const STATE_LABEL: Readonly<Record<AgentState, string>> = {
  running: 'Running',
  near: 'Near done',
  'needs-you': 'Needs you',
  quiet: 'Quiet',
  idle: 'Idle · waiting for your prompt',
  shipped: 'Shipped',
  failed: 'Failed',
};

/** How a task state reads in the legend and the status pills. */
const TASK_LABEL: Readonly<Record<TaskState, string>> = {
  done: 'Done',
  skipped: 'Skipped',
  running: 'Running',
  review: 'In review',
  fixing: 'Fixing',
  blocked: 'Blocked',
  failed: 'Failed',
  pending: 'Pending',
};

/** Per viewer, so it lives in this browser only. `'1'` folds done rows. */
const COLLAPSE_KEY = 'herd-page:collapse-done';
const COLUMNS = 5;
/** The summary chart is small: at most this many bars. */
const SUMMARY_BARS = 34;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** `Dec 15, 3:04 PM`, local time. Built by hand: locale formats differ between browsers. */
function updatedText(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  return `${MONTHS[d.getMonth()] ?? ''} ${String(d.getDate())}, ${String(h % 12 === 0 ? 12 : h % 12)}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

function readCollapse(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCollapse(on: boolean): void {
  try {
    localStorage.setItem(COLLAPSE_KEY, on ? '1' : '0');
  } catch {
    // Storage is off (private mode or policy): the toggle still works for this visit.
  }
}

/** Start and end of a task's work for the chart's time line. A task with no work has none. An open task has no end (reads `now`). */
function taskTimes(t: SessionTask, bars: readonly Bar[], nowMs: number): { times?: ChartTimes } {
  const first = bars[0];
  if (first === undefined) return {};
  const startedAt = t.startedAt ?? first.minute * 60_000;
  const endedAt = t.endedAt ?? (isFinished(t.state) ? (t.doneAt ?? nowMs) : undefined);
  return { times: endedAt === undefined ? { startedAt } : { startedAt, endedAt } };
}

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
  /** This browser's clock when the last message came: the service clock moves on from `nowMs` by this much. */
  private receivedAt = Date.now();
  /** Redraws the page row when a request becomes old enough for Ask again; no service push comes for that. */
  private askAgainTimer: ReturnType<typeof setTimeout> | undefined;
  private lostConnection: Connection = 'live';
  private rejecting = false;
  private reason = '';
  private answerText = '';
  /** The one open task drill-down, the collapse toggle and the groups whose done rows were opened (view state). */
  private openTaskId: string | undefined;
  private collapseDone = readCollapse();
  private readonly openGroups = new Set<string>();
  /** A group the viewer opened or closed by hand. Page memory only: a reload starts from the default (finished groups closed). */
  private readonly groupChoice = new Map<string, boolean>();
  /** The open Chrome profile picker. */
  private picker: PickerState | undefined;
  /** An open-page message waits for its answer: a second click sends nothing. */
  private opening = false;
  /** Ends the wait when the service never answers. */
  private openingTimer: ReturnType<typeof setTimeout> | undefined;
  /** Why the last open failed; `fallback` adds a plain link the viewer clicks (a popup after the answer would be blocked). */
  private openNote: { readonly message: string; readonly fallback: boolean } | undefined;

  get connection(): Connection {
    return this.lostConnection;
  }

  set connection(value: Connection) {
    this.lostConnection = value;
    // A message sent on the old socket gets no answer.
    this.stopOpening();
    this.requestUpdate();
  }

  /** Takes one raw WebSocket payload. Anything that is not a page message is dropped. */
  receive(json: unknown): void {
    const result = parseOpenPageResult(json);
    if (result !== null) {
      this.openResult(result);
      return;
    }
    const next = parsePageServerMessage(json);
    if (next === null) return;
    if (next.ask?.id !== this.message?.ask?.id) {
      this.rejecting = false;
      this.reason = '';
      this.answerText = '';
    }
    this.message = next;
    this.receivedAt = Date.now();
    this.requestUpdate();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this.askAgainTimer);
    this.stopOpening();
  }

  protected override render(): TemplateResult {
    const m = this.message;
    return html`${this.banner()}${m === null ? nothing : m.session === null ? html`<div class="empty">This session is no longer tracked.</div>` : this.body(m, m.session)}`;
  }

  private banner(): TemplateResult | typeof nothing {
    if (this.lostConnection === 'lost') return html`<div class="banner lost">Herd restarted. Open the monitor again from Herd.</div>`;
    // With a session shown, the header says it; without one there is no header.
    if (this.lostConnection === 'retrying' && (this.message === null || this.message.session === null)) return html`<div class="banner">Reconnecting…</div>`;
    return nothing;
  }

  private body(m: PageServerMessage, session: Agent): TemplateResult {
    const summary = sessionSummary(session, m.subagents, m.nowMs, SUMMARY_BARS);
    return html`
      ${m.ask === null ? nothing : this.askCard(m.ask)}
      <div class="hcard">
        ${this.header(m, session)}
        ${summary === null ? nothing : this.summaryCard(summary, m.nowMs)}
        ${session.question === undefined ? nothing : html`<div class="q">${session.question}</div>${m.ask === null ? html`<div class="meta">Answer it in the terminal or VS Code.</div>` : nothing}`}
        ${summary === null ? nothing : summary.groups.map((g) => this.group(g, summary, m.nowMs))}
      </div>
      ${m.subagents.length === 0 ? nothing : html`<h2>Subagents</h2><div class="card">${m.subagents.map((s) => this.subagent(s))}</div>`}
      ${this.claudePage(session, m.nowMs + Date.now() - this.receivedAt, m.live)}`;
  }

  /** The claude.ai page: its link, or that it was asked for (with Ask again once old), or a button that asks Claude to make it. */
  private claudePage(session: Agent, nowMs: number, processAlive: boolean): TemplateResult | typeof nothing {
    const row = claudePageRow(session, nowMs, processAlive);
    clearTimeout(this.askAgainTimer);
    if (row.kind === 'requested' && !row.askAgain && session.pageRequestedAt !== undefined) {
      const due = session.pageRequestedAt + PAGE_REASK_MS;
      const later = claudePageRow(session, due, processAlive);
      if (later.kind === 'requested' && later.askAgain) this.askAgainTimer = setTimeout(() => { this.requestUpdate(); }, Math.max(0, due - nowMs));
    }
    const ask = (label: string): TemplateResult => html`<button ?disabled=${!this.live} @click=${() => { this.post({ type: 'page-request' }); }}>${label}</button>`;
    switch (row.kind) {
      case 'link':
        return this.pageLink(row.url);
      case 'requested':
        return html`<p class="pgrow"><span class="meta">claude.ai page requested · made on the next turn</span>${row.askAgain ? html` ${ask('Ask again')}` : nothing}</p>`;
      case 'create':
        return html`<p class="pgrow">${ask('Create claude.ai page')}</p>`;
      case 'none':
        return nothing;
    }
  }

  /**
   * The link. With two or more Chrome profiles (and a live socket) the service opens it: a click opens it in
   * the default profile, or shows the picker when there is none; ✎ changes the default. Otherwise a plain
   * link. A click with a modifier key opens the link as usual.
   */
  private pageLink(url: string): TemplateResult {
    const plain = (): TemplateResult => html`<a href=${url} target="_blank" rel="noopener noreferrer">${PAGE_LINK_TEXT}</a>`;
    const chrome = this.lostConnection === 'live' ? profileChoice(this.message?.chrome) : undefined;
    if (chrome === undefined) return html`<p class="pgrow">${plain()}</p>`;
    const picker = this.picker;
    const click = (e: MouseEvent): void => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (defaultProfile(chrome) !== undefined) this.openPage({});
      else this.togglePicker(chrome, false);
    };
    const note = this.openNote;
    return html`<p class="pgrow"><a href=${url} target="_blank" rel="noopener noreferrer" aria-expanded=${picker !== undefined && !picker.editing ? 'true' : 'false'} @click=${click}>${PAGE_LINK_TEXT}</a>${editButton(chrome, picker?.editing === true, () => { this.togglePicker(chrome, true); })}</p>${picker === undefined
      ? nothing
      : profilePicker(chrome, picker, 'ppick', {
          select: (dir) => { this.updatePicker((p) => ({ ...p, selected: dir })); },
          remember: (on) => { this.updatePicker((p) => ({ ...p, remember: on })); },
          open: () => {
            const choice = this.picker === undefined ? undefined : pickerChoice(this.picker);
            if (choice !== undefined) this.openPage(choice);
          },
          clear: () => {
            this.picker = undefined;
            this.post({ type: 'set-chrome-profile', profile: null });
            this.requestUpdate();
          },
          close: () => {
            this.picker = undefined;
            this.requestUpdate();
          },
        })}${note === undefined ? nothing : html`<p class="pgnote"><span class="meta">${note.message}</span>${note.fallback ? html` ${plain()}` : nothing}</p>`}`;
  }

  private openPage(choice: { readonly profile?: string; readonly remember?: boolean }): void {
    if (this.opening) return;
    this.opening = true;
    this.openingTimer = setTimeout(() => { this.stopOpening(); }, OPEN_WAIT_MS);
    this.picker = undefined;
    this.openNote = undefined;
    this.post({ type: 'open-page', ...choice });
    this.requestUpdate();
  }

  private openResult(result: OpenPageResult): void {
    const session = this.message?.session;
    if (session !== null && session !== undefined && result.sessionId !== session.sessionId) return;
    this.stopOpening();
    const message = result.message ?? 'could not open Chrome';
    this.openNote = result.ok ? undefined : { message, fallback: message === CHROME_NOT_FOUND };
    this.requestUpdate();
  }

  private stopOpening(): void {
    this.opening = false;
    clearTimeout(this.openingTimer);
    this.openingTimer = undefined;
  }

  /** Opens the picker (the ✎ one when `editing`) and moves focus into it, or closes the same one. */
  private togglePicker(chrome: ChromeInfo, editing: boolean): void {
    const same = this.picker?.editing === editing;
    this.picker = same ? undefined : startPicker(chrome, editing);
    this.requestUpdate();
    if (!same) void this.updateComplete.then(() => { focusPicker(this.renderRoot); });
  }

  private updatePicker(change: (p: PickerState) => PickerState): void {
    if (this.picker === undefined) return;
    this.picker = change(this.picker);
    this.requestUpdate();
  }

  private liveState(): TemplateResult {
    const live = this.lostConnection === 'live';
    const label = live ? 'Live' : this.lostConnection === 'retrying' ? 'Reconnecting…' : 'Offline';
    return html`<span class="live ${live ? 'on' : ''}"><span class="ldot"></span>${label}</span>`;
  }

  private avatar(agent: Agent): TemplateResult {
    const a = avatarFor(agent);
    if (a.kind === 'emoji') return html`<span class="av emoji">${a.emoji}</span>`;
    const i = AVATAR_COLOURS.findIndex((c) => c === a.colour);
    return html`<span class=${i < 0 ? 'av' : `av avc-${String(i)}`}>${a.letter}</span>`;
  }

  /** Name, `repo · place`, state and the live dot; the current step under it. */
  private header(m: PageServerMessage, s: Agent): TemplateResult {
    const state = deriveState(s, m.nowMs, undefined, m.live);
    const needsYou = s.question !== undefined || s.ask !== undefined || m.ask !== null;
    return html`<header>
      <div class="head">${this.avatar(s)}<h1 class="name">${s.name}</h1>${needsYou ? html`<span class="pill">needs you</span>` : nothing}<span class="state ${state}">${STATE_LABEL[state]}</span>${this.liveState()}</div>
      <div class="hsub meta">${s.repo.name} · ${s.place.name} · ${formatElapsed((s.endedAt ?? m.nowMs) - s.startedAt)}${s.errors > 0 ? html` · ${String(s.errors)} errors` : nothing}</div>
      ${s.currentStep === undefined ? nothing : html`<div class="now">${s.currentStep}</div>`}
    </header>`;
  }

  /** `N of M tasks done`, the collapse toggle (only with tasks), then one line of state bar and session chart (at most 34 bars), the legend and KPIs. */
  private summaryCard(summary: SessionSummary, nowMs: number): TemplateResult {
    const shown = TASK_STATES.filter((st) => summary.counts[st] > 0);
    return html`<div class="card summary">
      ${summary.total === 0
        ? nothing
        : html`<div class="srow"><div class="count"><big>${String(summary.done)}</big> of ${String(summary.total)} tasks done</div>${summary.done === 0
            ? nothing
            : html`<button class="toggle" aria-pressed=${this.collapseDone ? 'true' : 'false'} @click=${() => { this.toggleCollapse(); }}>${this.collapseDone ? 'Show done tasks' : 'Collapse done tasks'}</button>`}</div>`}
      <div class="prow">${stateBar(summary.counts, summary.total)}${activityChart(summary, 'summary')}</div>
      ${summary.total === 0 ? nothing : html`<div class="legend">${shown.map((st) => html`<span><i class="sw st-${st}"></i>${TASK_LABEL[st]} ${String(summary.counts[st])}</span>`)}</div>`}
      ${kpiGrid(summary.kpis, nowMs)}
    </div>`;
  }

  private toggleCollapse(): void {
    this.collapseDone = !this.collapseDone;
    // openGroups (done fold) and groupChoice (group open/closed) are independent.
    this.openGroups.clear();
    writeCollapse(this.collapseDone);
    this.requestUpdate();
  }

  /** One group: a heading (named groups only) and its task table. A finished group starts closed. */
  private group(g: TaskGroup, s: SessionSummary, nowMs: number): TemplateResult {
    const key = g.name ?? '';
    const finished = g.tasks.length > 0 && g.tasks.every((t) => isFinished(t.state));
    const open = g.name === undefined || (this.groupChoice.get(key) ?? !finished);
    return html`<section class="group">
      ${g.name === undefined ? nothing : this.groupHead(g, s, key, open)}
      ${open ? this.groupTable(g, s, key, nowMs) : nothing}
    </section>`;
  }

  /** Caret, name, `N of M done`, a mini bar of the task states, then the group chart. The whole heading toggles the group. */
  private groupHead(g: TaskGroup, s: SessionSummary, key: string, open: boolean): TemplateResult {
    const name = g.name ?? '';
    const counts: Record<TaskState, number> = { done: 0, skipped: 0, running: 0, review: 0, fixing: 0, blocked: 0, failed: 0, pending: 0 };
    for (const t of g.tasks) counts[t.state] += 1;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.toggleGroupOpen(key, open);
      }
    };
    return html`<div class="ghead" role="button" tabindex="0" aria-expanded=${open ? 'true' : 'false'} @click=${() => { this.toggleGroupOpen(key, open); }} @keydown=${onKey}>
      <span class="caret" aria-hidden="true">${open ? '▾' : '▸'}</span><h2><span class="gname">${name}</span> <span class="gcount">${String(g.done)} of ${String(g.total)} done</span></h2>${stateBar(counts, g.tasks.length)}${activityChart(s, 'task', { bars: g.bars, dots: false, label: name })}
    </div>`;
  }

  private groupTable(g: TaskGroup, s: SessionSummary, key: string, nowMs: number): TemplateResult {
    const done = g.tasks.filter((t) => isFinished(t.state));
    const hasFold = this.collapseDone && done.length > 0;
    const folded = hasFold && !this.openGroups.has(key);
    const rows = folded ? g.tasks.filter((t) => !isFinished(t.state)) : g.tasks;
    return html`<div class="tablewrap"><table>
        <thead><tr><th>Task</th><th>What</th><th>Status</th><th>Note</th><th>Updated</th></tr></thead>
        <tbody>
          ${folded ? html`<tr class="dfold"><td colspan=${COLUMNS}><button aria-expanded="false" @click=${() => { this.toggleGroup(key); }}>✓ ${plural(done.length, 'done task')}</button></td></tr>` : nothing}
          ${rows.map((t) => this.taskRow(t, s, nowMs))}
          ${hasFold && !folded ? html`<tr class="dfold"><td colspan=${COLUMNS}><button aria-expanded="true" @click=${() => { this.toggleGroup(key); }}>Hide done tasks</button></td></tr>` : nothing}
        </tbody>
      </table></div>`;
  }

  private toggleGroupOpen(key: string, open: boolean): void {
    this.groupChoice.set(key, !open);
    this.requestUpdate();
  }

  private toggleGroup(key: string): void {
    if (this.openGroups.has(key)) this.openGroups.delete(key);
    else this.openGroups.add(key);
    this.requestUpdate();
  }

  private toggleTask(id: string): void {
    this.openTaskId = this.openTaskId === id ? undefined : id;
    this.requestUpdate();
  }

  /** `#id`, title and task chart, status pill, note (the blocked reason while blocked), last change. A click opens the drill-down. */
  private taskRow(t: SessionTask, s: SessionSummary, nowMs: number): TemplateResult {
    const open = this.openTaskId === t.id;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.toggleTask(t.id);
      } else if (e.key === 'Escape' && open) {
        this.toggleTask(t.id);
        if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
      }
    };
    const bars = taskBars(t, s);
    const title = splitSubject(t.subject ?? `Task ${t.id}`).title;
    const note = t.state === 'blocked' ? (t.blockedReason ?? t.note) : t.note;
    return html`<tr class="task ${open ? 'sel' : ''}" data-task=${t.id} role="button" tabindex="0" aria-expanded=${open ? 'true' : 'false'} @click=${() => { this.toggleTask(t.id); }} @keydown=${onKey}>
        <td class="id">#${t.id}</td>
        <td class="what"><div class="wbox"><span class="wt" title=${title}>${title}</span>${activityChart(s, 'task', { bars, dots: false, ...taskTimes(t, bars, nowMs) })}</div>${note ? html`<div class="nline">${note}</div>` : nothing}</td>
        <td><span class="spill st-${t.state}">${TASK_LABEL[t.state]}</span></td>
        <td class="note">${note ?? ''}</td>
        <td class="when">${updatedText(t.since)}</td>
      </tr>
      ${open ? html`<tr class="drow"><td colspan=${COLUMNS}>${taskDrill(t, nowMs)}<div class="dwhen">Updated ${updatedText(t.since)}</div></td></tr>` : nothing}`;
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
