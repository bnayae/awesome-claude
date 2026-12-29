import { AGENT_STATE_GLYPH, cardChips, cardIsEmpty, DOCS_WORDS, type CardChip, needsYouLine, pctDoneText, ROW_WORDS, agentStateTitle, type ActivityLevels, type Agent, type AutoLine, ageTone, avatarFor, badgeMarkdown, type BarMarks, buildView, DEFAULT_STATE_SETTINGS, formatAgo, formatElapsed, GLYPH, headLineNow, isMonitorUrl, nextAutoLine, questionAutoWait, RING, sessionActivity, sessionEnd, sessionMarks, sessionWaits, sessionSummary, taskActivity, type BadgeStats, type ArchivedEntry, type ChromeInfo, ORDERS, WINDOWS, type Avatar, type HerdState, type RibbonModel, type SessionSummary, type ViewModel } from '@herd/model';
import { html, LitElement, nothing, svg, type TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { Answers } from './answers.js';
import { autoLineRow, autoLineStatus, HOLD_AGAIN_MS } from './auto-line.js';
import { activityChart, cssom, kpiGrid, stateBar, taskList } from './card.js';
import { defaultProfile, editButton, focusPicker, OPEN_WAIT_MS, pickerChoice, profileChoice, profilePicker, startPicker, type PickerState } from './profile-picker.js';
import { chipLabel, readyCount, setupCard, setupVisible } from './setup-card.js';
import { DEFAULT_UI, NO_EXTRAS, parseHostMessage, type Extras, type KeyAction, type SetupState, type UiState, type ViewMessage } from './messages.js';

/** A session's activity chart and its marks (amber wait mark, subagent dots), one per bar. */
interface SessionChart {
  readonly chart: ActivityLevels;
  readonly marks: readonly BarMarks[];
}

interface Permission {
  readonly requestId: string;
  readonly sessionId: string;
  readonly question: string;
  readonly detail: string;
}

/** Actions the row draws itself (📌, Open ▾): the menu lists the other actions (Stop, add-ons) after a separator. */
const ROW_ACTIONS: ReadonlySet<string> = new Set(['herd.pin', 'herd.openChat']);
/** Stop (Herd's own) first, then add-on actions in registry order. */
function menuActions<T extends { readonly id: string }>(actions: readonly T[]): T[] {
  return actions.filter((a) => !ROW_ACTIONS.has(a.id)).sort((x, y) => Number(y.id === 'herd.stop') - Number(x.id === 'herd.stop'));
}

/**
 * Archive: takes a session off the live list. It says nothing about success (a session can end
 * without succeeding), so never a ✓. One place for its icon and words.
 */
const ARCHIVE = {
  title: 'Archive · keeps it under Archived',
  group: 'Archived',
  restore: 'Restore',
  past: 'archived',
  icon: svg`<svg class="i16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z"/><circle cx="8" cy="8" r="1.8"/><path d="M3 13L13 3"/></svg>`,
} as const;
const RESTORE_ICON = svg`<svg class="i12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8a5 5 0 1 0 1.5-3.5"/><path d="M3 2.5V5h2.5"/></svg>`;
/** Menu icons, in the same 16px line style as the archive icon (no icon font, no emoji fallbacks). */
const ico = (d: TemplateResult): TemplateResult => svg`<svg class="i16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const MENU_ICONS = {
  chat: ico(svg`<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>`),
  terminal: ico(svg`<rect x="2" y="3" width="12" height="10" rx="1"/><path d="M4.5 6.5l2 1.5-2 1.5M8 10h3"/>`),
  open: ico(svg`<path d="M9 3h4v4M13 3L7.5 8.5M11 9.5V13H3V5h3.5"/>`),
  monitor: ico(svg`<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.8 2 1.8 9 0 11M8 2.5c-1.8 2-1.8 9 0 11"/>`),
};
/** How long the Undo toast stays. */
const TOAST_MS = 4_000;

/** A state message comes each second. A clock that is further off than this has jumped, as after a sleep. */
const CLOCK_JUMP_MS = 2_000;

/** Digit height in the rolling badge numbers, in pixels (matches `.roll .col span`). */
const DIGIT_PX = 18;

/** The operating system's reduce-motion setting (spec 6.6). Replaceable in tests. */
export const motion = {
  reduced: (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
};

/**
 * The agent view (spec 6). Light DOM, so the stylesheet and VS Code theme variables apply.
 * State is kept in private fields and redrawn with `requestUpdate`; there are no reactive properties.
 */
export class AgentView extends LitElement {
  /** Sends a message to the extension. Set by `main.ts` (or a test). */
  post: (message: ViewMessage) => void = () => undefined;

  private herd: HerdState | undefined;
  private setup: SetupState | null = null;
  private setupHiddenAt: SetupState | null = null;
  private readyAcknowledged = false;
  private setupCommands: readonly string[] = [];
  private legacyCommands: readonly string[] = [];
  private cardOpen = false;
  private quietAfterMs = DEFAULT_STATE_SETTINGS.quietAfterMs;
  private connected = true;
  private answerFromView = false;
  private nowMs = 0;
  private ui: UiState = DEFAULT_UI;
  private readonly permissions = new Map<string, Permission>();
  private historyOpen = false;
  private badgeOpen = false;
  private badge: BadgeStats | null = null;
  private extras: Extras = NO_EXTRAS;
  private focusId: string | undefined;
  private archived: Readonly<Record<string, ArchivedEntry>> = {};
  /** The ribbon whose Open ▾ menu is open. Survives the once-a-second state redraw. */
  private menuId: string | undefined;
  private toast: { readonly sessionId: string; readonly name: string } | undefined;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly motion = !motion.reduced();
  private order: readonly string[] = [];
  /** The one open task drill-down (view state, not saved). */
  private drill: { readonly sessionId: string; readonly taskId: string } | undefined;
  /** Session cards whose done tasks are unfolded (view state, not saved). */
  private readonly doneOpen = new Set<string>();
  /** Chrome profiles from the service; undefined from an older one. */
  private chrome: ChromeInfo | undefined;
  /** The one open Chrome profile picker. Survives the once-a-second state redraw. */
  private picker: { readonly agentId: string; readonly state: PickerState } | undefined;
  /** Sessions whose open-page was just sent: a second click sends nothing until `OPEN_WAIT_MS` passes. No answer comes back to the view. */
  private readonly opening = new Map<string, ReturnType<typeof setTimeout>>();

  /** The countdown line of each session that has one, by agent id. */
  private autoLines: ReadonlyMap<string, AutoLine> = new Map();
  /** The waits in the region for screen readers. */
  private said: readonly string[] = [];
  /** The last `I'll answer` of each session. */
  private readonly holds = new Map<string, { readonly waitId: string; readonly atMs: number }>();
  /** The clock of the messages minus the steady one of this page. */
  private clockAt = 0;
  private clockJumps = 0;
  private readonly answers = new Answers({ post: (message) => { this.post(message); }, redraw: () => { this.requestUpdate(); } });
  /** The agent whose `I'll answer` has the keyboard focus while a redraw runs. */
  private holdFocus: string | undefined;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('click', this.onOutsideClick);
  }

  override disconnectedCallback(): void {
    this.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('click', this.onOutsideClick);
    clearTimeout(this.toastTimer);
    for (const timer of this.opening.values()) clearTimeout(timer);
    this.opening.clear();
    super.disconnectedCallback();
  }

  /** Applies one message from the extension. Malformed messages are ignored (the last state stays). */
  receive(json: unknown): void {
    const message = parseHostMessage(json);
    if (message === null) return;
    switch (message.type) {
      case 'state':
        this.herd = message.state;
        this.setup = message.setup;
        this.connected = message.connected;
        this.answerFromView = message.answerFromView;
        this.nowMs = message.nowMs;
        this.setupHiddenAt = message.setupHiddenAt;
        this.readyAcknowledged = message.readyAcknowledged;
        this.setupCommands = message.setupCommands;
        this.legacyCommands = message.legacyCommands;
        this.quietAfterMs = message.quietAfterMs;
        this.badge = message.badge;
        this.extras = message.extras;
        this.archived = message.archived;
        this.chrome = message.chrome;
        this.dropStalePermissions();
        this.updateAutoLines();
        this.answers.update([...Object.values(this.herd.agents), ...this.herd.history].filter((a) => a.kind === 'session'), this.nowMs, this.connected);
        break;
      case 'ui':
        this.ui = message.ui;
        break;
      case 'permission':
        this.permissions.set(message.requestId, message);
        break;
      case 'permission-cancel':
        this.permissions.delete(message.requestId);
        break;
      case 'key':
        this.key(message.action);
        break;
      case 'toggle-pin':
        this.setUi({ ...this.ui, pinned: this.toggle(this.ui.pinned, message.id) });
        break;
      case 'open-setup':
        this.cardOpen = true;
        break;
      case 'focus-agent':
        this.focusId = message.id;
        this.scrollToFocus();
        break;
    }
    this.requestUpdate();
  }

  setFilter(text: string): void {
    this.setUi({ ...this.ui, filter: text });
  }

  private setUi(ui: UiState): void {
    this.ui = ui;
    this.post({ type: 'ui', ui });
    this.requestUpdate();
  }

  private toggle(list: readonly string[], id: string): string[] {
    return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  }

  private cycleOrder(): void {
    const i = ORDERS.findIndex((o) => o.id === this.ui.order);
    const next = ORDERS[(i + 1) % ORDERS.length] ?? ORDERS[0];
    if (next !== undefined) this.setUi({ ...this.ui, order: next.id });
  }

  /** The newest prompt for a session (a later prompt replaces an earlier one). */
  private permissionFor(sessionId: string): Permission | undefined {
    return [...this.permissions.values()].reverse().find((p) => p.sessionId === sessionId);
  }

  /** Prompts for sessions that no longer wait are gone (answered elsewhere, timed out, or ended). */
  private dropStalePermissions(): void {
    for (const [id, p] of this.permissions) {
      if (this.herd?.agents[p.sessionId]?.question === undefined) this.permissions.delete(id);
    }
  }

  private updateAutoLines(): void {
    const clockAt = this.nowMs - performance.now();
    if (Math.abs(clockAt - this.clockAt) > CLOCK_JUMP_MS) this.clockJumps += 1;
    this.clockAt = clockAt;
    const next = new Map<string, AutoLine>();
    for (const agent of Object.values(this.herd?.agents ?? {})) {
      // Without the service nothing answers.
      const line = nextAutoLine(this.autoLines.get(agent.id), agent.question, this.connected ? questionAutoWait(agent) : undefined, this.nowMs);
      if (line !== undefined) next.set(agent.id, line);
    }
    this.autoLines = next;
    for (const id of this.holds.keys()) if (!next.has(id)) this.holds.delete(id);
  }

  /** The waits that show. While the service is lost, one that was announced stays in: it can come back, and must not be read again. */
  private waitsToSay(view: ViewModel): readonly string[] {
    this.said = view.needsYou.flatMap((r) => {
      const line = this.autoLines.get(r.agent.id);
      return line === undefined || (line.over && (this.connected || !this.said.includes(line.waitId))) ? [] : [line.waitId];
    });
    return this.said;
  }

  private isCounting(id: string): boolean {
    return this.autoLines.get(id)?.over === false;
  }

  private isHoldSent(id: string, waitId: string): boolean {
    const hold = this.holds.get(id);
    return hold?.waitId === waitId && this.nowMs - hold.atMs < HOLD_AGAIN_MS;
  }

  private hold(agent: Agent, line: AutoLine): void {
    if (line.over || this.isHoldSent(agent.id, line.waitId)) return;
    this.holds.set(agent.id, { waitId: line.waitId, atMs: this.nowMs });
    this.post({ type: 'auto-hold', sessionId: agent.sessionId, waitId: line.waitId });
    this.requestUpdate();
  }

  private answer(sessionId: string, behavior: 'allow' | 'deny'): void {
    const permission = this.permissionFor(sessionId);
    if (!this.answerFromView || permission === undefined) return;
    this.post({ type: 'answer', requestId: permission.requestId, behavior });
    this.permissions.delete(permission.requestId);
    this.requestUpdate();
  }

  /** A click outside the open menu closes it. */
  private readonly onOutsideClick = (event: MouseEvent): void => {
    if (this.menuId === undefined) return;
    if (event.target instanceof Element && event.target.closest('.menu, [data-act=menu]') !== null) return;
    this.menuId = undefined;
    this.requestUpdate();
  };

  /** Takes a session off the live list; the toast offers Undo for a few seconds. */
  private archiveSession(r: RibbonModel): void {
    this.menuId = undefined;
    this.post({ type: 'archive', sessionId: r.agent.sessionId });
    this.toast = { sessionId: r.agent.sessionId, name: r.agent.name };
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toast = undefined;
      this.requestUpdate();
    }, TOAST_MS);
    this.requestUpdate();
  }

  private restore(sessionId: string): void {
    this.post({ type: 'restore', sessionId });
    if (this.toast?.sessionId === sessionId) this.toast = undefined;
    this.requestUpdate();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    // Typing in the filter or a list box, pressing a button, or a shortcut with a modifier is never a view key.
    if (event.key === 'Escape' && this.menuId !== undefined) {
      this.menuId = undefined;
      this.requestUpdate();
      return;
    }
    if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement || (event.target instanceof Element && event.target.closest('.menu') !== null)) return;
    if (event.target instanceof HTMLInputElement) {
      if (event.key === 'Escape') this.key('escape');
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')) return;
    const map: Readonly<Record<string, KeyAction>> = { j: 'next', k: 'prev', Enter: 'expand', p: 'pin', a: 'allow', d: 'deny', o: 'order', g: 'grouping', '/': 'filter', Escape: 'escape' };
    const action = map[event.key];
    if (action === undefined) return;
    event.preventDefault();
    this.key(action);
    this.requestUpdate();
  };

  /** Keyboard actions (spec 6.8), from keys in the view or from VS Code commands. */
  private key(action: KeyAction): void {
    const index = this.focusId === undefined ? -1 : this.order.indexOf(this.focusId);
    const focused = this.focusId;
    switch (action) {
      case 'next':
        this.focusId = this.order[Math.min(index + 1, this.order.length - 1)];
        break;
      case 'prev':
        this.focusId = this.order[Math.max(index - 1, 0)];
        break;
      case 'expand':
        if (focused !== undefined) this.setUi({ ...this.ui, expanded: this.toggle(this.ui.expanded, focused) });
        break;
      case 'pin':
        if (focused !== undefined) this.setUi({ ...this.ui, pinned: this.toggle(this.ui.pinned, focused) });
        break;
      case 'allow':
      case 'deny': {
        const agent = focused === undefined ? undefined : this.herd?.agents[focused];
        if (agent !== undefined) this.answer(agent.sessionId, action);
        break;
      }
      case 'order':
        this.cycleOrder();
        break;
      case 'grouping':
        this.setUi({ ...this.ui, grouping: this.ui.grouping === 'repo' ? 'flat' : 'repo' });
        break;
      case 'filter':
        void this.updateComplete.then(() => {
          const input = this.querySelector('.vf input');
          if (input instanceof HTMLInputElement) input.focus();
        });
        break;
      case 'escape':
        this.menuId = undefined;
        this.historyOpen = false;
        this.badgeOpen = false;
        if (this.ui.filter !== '') this.setUi({ ...this.ui, filter: '' });
        break;
    }
    this.scrollToFocus();
  }

  private scrollToFocus(): void {
    const id = this.focusId;
    if (id === undefined) return;
    void this.updateComplete.then(() => {
      const el = this.querySelector(`.rib[data-id="${CSS.escape(id)}"]`);
      if (el instanceof HTMLElement && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
    });
  }

  protected override willUpdate(): void {
    this.answers.beforeDraw();
    const focused = document.activeElement;
    this.holdFocus = focused instanceof HTMLElement && focused.dataset['act'] === 'auto-hold' ? this.stripRowId(focused) : undefined;
  }

  private stripRowId(inRow: HTMLElement): string | undefined {
    const row = inRow.closest('.sq');
    return row instanceof HTMLElement ? row.dataset['id'] : undefined;
  }

  /** The window list's choice is set after its options exist (Lit binds the select before its options). */
  protected override updated(): void {
    this.answers.afterDraw(this);
    const select = this.querySelector('.vf .win');
    if (select instanceof HTMLSelectElement && select.value !== this.ui.activeWithin) select.value = this.ui.activeWithin;
    // The button is gone with its wait: the keyboard goes on from the question.
    if (this.holdFocus === undefined || this.isCounting(this.holdFocus)) return;
    const question = this.querySelector(`.sq[data-id="${CSS.escape(this.holdFocus)}"] .ap`);
    if (question instanceof HTMLElement) question.focus();
  }

  protected override render(): TemplateResult {
    const activeWithinMs = WINDOWS.find((w) => w.id === this.ui.activeWithin)?.ms;
    const view =
      this.herd === undefined
        ? undefined
        : buildView(
            this.herd,
            { ...this.ui, pinned: new Set(this.ui.pinned), settings: { ...DEFAULT_STATE_SETTINGS, quietAfterMs: this.quietAfterMs }, archived: this.archived, ...(activeWithinMs === undefined ? {} : { activeWithinMs }) },
            this.nowMs,
          );
    this.order = view === undefined ? [] : view.groups.flatMap((g) => (this.ui.collapsedRepos.includes(g.repo) ? [] : g.ribbons.map((r) => r.agent.id)));
    return html`<div class="view ${this.motion ? 'motion' : ''}" tabindex="0">
      ${this.header()} ${this.filterBox()}
      <div class="vl ${this.connected ? '' : 'stale'}">
        ${this.connected ? nothing : html`<div class="offline">Herd service not connected. Retrying…</div>`}
        ${this.cardOpen && this.setup !== null
          ? setupCard(this.setup, this.setupCommands, this.legacyCommands, () => { this.post({ type: 'setup-install' }); }, () => { this.post({ type: 'setup-remove-legacy' }); }, () => { this.cardOpen = false; this.requestUpdate(); })
          : nothing}
        ${this.note()}
        ${view === undefined ? html`<div class="empty">Waiting for the Herd service…</div>` : html`${this.hiddenNote(view)}${this.list(view)}${this.archivedGroup(view)}`}
      </div>
      ${this.toastBar()} ${autoLineStatus(view === undefined ? [] : this.waitsToSay(view))} ${this.answers.status()}
      ${this.historyOpen ? this.history() : nothing} ${this.badgeCard()} ${view === undefined ? nothing : this.footer(view)}
    </div>`;
  }

  private header(): TemplateResult {
    const order = ORDERS.find((o) => o.id === this.ui.order)?.label ?? '';
    const seg = (on: boolean, label: string, act: () => void): TemplateResult =>
      html`<button class=${on ? 'on' : ''} @click=${act}>${label}</button>`;
    return html`<div class="vh">
      <span class="title">Agents</span>
      <span class="seg"
        >${seg(this.ui.grouping === 'repo', 'By repo', () => { this.setUi({ ...this.ui, grouping: 'repo' }); })}${seg(this.ui.grouping === 'flat', 'Flat', () => { this.setUi({ ...this.ui, grouping: 'flat' }); })}</span
      >
      <span class="sp"></span>
      ${this.chip()}
      <button class="sortb" data-act="order" title="Change order (o)" @click=${() => { this.cycleOrder(); }}>⇅ ${order}</button>
      <button class="docs" type="button" data-act="docs" title=${DOCS_WORDS.name} aria-label=${DOCS_WORDS.name} @click=${() => { this.post({ type: 'open-docs', section: 'agents' }); }}>${DOCS_WORDS.label}</button>
    </div>`;
  }

  private setupShown(): boolean {
    return this.setup !== null && setupVisible(this.setup, this.setupHiddenAt);
  }

  private hideSetup(): void {
    this.setupHiddenAt = this.setup;
    this.post({ type: 'setup-hide' });
    this.requestUpdate();
  }

  /** Setup chip (spec 5.5 steps 2, 5, 6): calm, no blinking. */
  private chip(): TemplateResult | typeof nothing {
    const setup = this.setup;
    if (setup === null || !this.setupShown()) return nothing;
    if (readyCount(setup) === 3 && !setup.legacy && this.readyAcknowledged) return nothing;
    return html`<button class="chip" title="Herd setup" @click=${() => { this.cardOpen = !this.cardOpen; this.requestUpdate(); }}>${chipLabel(setup)}</button>`;
  }

  /** The missing-parts line (spec 5.5 step 3), in the user's own numbers. */
  private note(): TemplateResult | typeof nothing {
    if (this.setup === null || this.setup.reporter === 'ready' || this.setup.reporter === 'unknown' || !this.setupShown()) return nothing;
    const polled = Object.values(this.herd?.sources ?? {}).filter((s) => s === 'poll').length;
    return html`<div class="note">
      <span>Showing ${polled} ${polled === 1 ? 'session' : 'sessions'} from claude agents. Install the Claude plugin for live status of every session.</span>
      <span class="sp"></span>
      <button class="btn" @click=${() => { this.cardOpen = true; this.requestUpdate(); }}>Set up</button>
      <button class="ib" data-act="setup-hide" title="Hide" @click=${() => { this.hideSetup(); }}>✕</button>
    </div>`;
  }

  /** The text filter (every word must match) and the "active within" window, on one row. */
  private filterBox(): TemplateResult {
    return html`<div class="vf">
      <input
        placeholder="Filter: name, repo, branch, step… (/)"
        .value=${this.ui.filter}
        @input=${(e: Event) => { if (e.target instanceof HTMLInputElement) this.setFilter(e.target.value); }}
      />
      <select
        class="win"
        data-act="window"
        title="Show agents active within"
        @change=${(e: Event) => { if (e.target instanceof HTMLSelectElement) this.setUi({ ...this.ui, activeWithin: e.target.value }); }}
      >
        ${WINDOWS.map((w) => html`<option value=${w.id} >${w.ms === undefined ? w.label : `Active ≤ ${w.label}`}</option>`)}
      </select>
    </div>`;
  }

  private hiddenNote(view: ViewModel): TemplateResult | typeof nothing {
    if (view.hidden === 0) return nothing;
    return html`<div class="hidn">
      ${view.hidden} older ${view.hidden === 1 ? 'agent' : 'agents'} hidden ·
      <button class="lnk" data-act="show-all" @click=${() => { this.setUi({ ...this.ui, activeWithin: 'all' }); }}>show all</button>
    </div>`;
  }

  /** Archived sessions, collapsed at the bottom; the text filter applies to them too. */
  private archivedGroup(view: ViewModel): TemplateResult | typeof nothing {
    if (view.archived.length === 0) return nothing;
    const open = this.ui.archivedOpen;
    return html`<div class="rh arch-h" data-act="archived" @click=${() => { this.setUi({ ...this.ui, archivedOpen: !open }); }}>
        <span>${open ? '▾' : '▸'}</span><span class="rn">${ARCHIVE.group}</span><span>${view.archived.length}</span>
      </div>
      ${open ? html`<div class="archived">${view.archived.map((r) => this.archivedRow(r))}</div>` : nothing}`;
  }

  /** An archived row keeps the state it was in (dimmed), so the list still says how each one ended. */
  private archivedRow(r: RibbonModel): TemplateResult {
    const entry = this.archived[r.agent.sessionId];
    const when = entry === undefined ? '' : `${ARCHIVE.past} ${formatAgo(this.nowMs - entry.at)}`;
    return html`<div class="rib cl" data-id=${r.agent.id}>
      <div class="l1">
        ${this.icon(r)}${this.avatar(this.avatarOf(r), this.avatarTitle(r.agent))}<span class="name" title=${r.agent.name}>${r.agent.name}</span>
        <span class="inl" title=${when}>${when}</span>
        <button class="restore" data-act="restore" title="Restore: put it back on the live list" @click=${(e: Event) => { e.stopPropagation(); this.restore(r.agent.sessionId); }}>${RESTORE_ICON}${ARCHIVE.restore}</button>
      </div>
    </div>`;
  }

  private toastBar(): TemplateResult | typeof nothing {
    const t = this.toast;
    if (t === undefined) return nothing;
    return html`<div class="toast" role="status"><span class="ti" title="Archived">${ARCHIVE.icon}</span><span class="tt" title=${t.name}>“${t.name}” ${ARCHIVE.past}</span>
      <button class="lnk" data-act="undo" @click=${() => { this.restore(t.sessionId); }}>Undo</button></div>`;
  }

  private list(view: ViewModel): TemplateResult {
    const strip = view.needsYou.length === 0 ? nothing : html`<div class="strip">${repeat(view.needsYou, (r) => r.agent.id, (r) => this.stripRow(r))}</div>`;
    const ribbons = view.groups.flatMap((g) => g.ribbons);
    const answers = this.answers.cards(ribbons.map((r) => r.agent).filter((a) => a.kind === 'session'));
    if (ribbons.length === 0) return html`${strip}<div class="empty">No agents running.</div>`;
    return html`${strip}${answers}${view.groups.map((g) => {
      if (g.repo === '') return g.ribbons.map((r) => this.ribbon(r));
      const collapsed = this.ui.collapsedRepos.includes(g.repo);
      const first = g.ribbons[0];
      return html`<div class="rh" @click=${() => { this.setUi({ ...this.ui, collapsedRepos: this.toggle(this.ui.collapsedRepos, g.repo) }); }}>
          <span>${collapsed ? '▸' : '▾'}</span>${first === undefined ? nothing : this.avatar(first.avatar.kind === 'letter' ? first.avatar : { kind: 'letter', letter: g.repo.at(0)?.toUpperCase() ?? '?', colour: '#aaa' }, `Repository ${g.repo}`)}
          <span class="rn">${g.repo}</span>${g.running > 0 ? html`<span class="c-run" title=${`${String(g.running)} running`}>✻ ${g.running}</span>` : nothing}${g.needsYou > 0 ? html`<span class="c-need" title=${`${String(g.needsYou)} need you`}>? ${g.needsYou}</span>` : nothing}
        </div>
        ${collapsed ? nothing : g.ribbons.map((r) => this.ribbon(r))}`;
    })}`;
  }

  private stripRow(r: RibbonModel): TemplateResult {
    const permission = this.answerFromView ? this.permissionFor(r.agent.sessionId) : undefined;
    const line = this.autoLines.get(r.agent.id);
    return html`<div class="sq" data-id=${r.agent.id}><div class="sr ${this.isCounting(r.agent.id) ? 'counting' : ''}">
        ${this.icon(r)}<span class="at">${ROW_WORDS.needsYou}</span>
        <span class="ap" tabindex="-1" title=${r.agent.question ?? ''}>${needsYouLine(r.agent)}</span>
        <span class="sb">
          ${permission === undefined ? nothing : html`<button class="btn pri" data-act="allow" @click=${() => { this.answer(r.agent.sessionId, 'allow'); }}>Allow</button><button class="btn dng" data-act="deny" @click=${() => { this.answer(r.agent.sessionId, 'deny'); }}>Deny</button>`}
          <button class="btn" data-act="open-monitor" title="Monitor in browser" @click=${() => { this.post({ type: 'open-monitor', agentId: r.agent.id }); }}>${ROW_WORDS.monitor}</button>
          <button class="btn" data-act="open-chat" @click=${() => { this.post({ type: 'open-chat', sessionId: r.agent.sessionId }); }}>Open chat</button>
        </span>
      </div>
      ${line === undefined ? nothing : autoLineRow({ line, nowMs: this.nowMs, clockJumps: this.clockJumps, pressed: this.isHoldSent(r.agent.id, line.waitId), onHold: () => { this.hold(r.agent, line); } })}
      ${permission === undefined ? nothing : html`<div class="detail">${permission.detail}</div>`}</div>`;
  }

  private icon(r: RibbonModel): TemplateResult {
    const t = r.agent.tasks;
    const ring =
      t !== undefined && t.total > 0 && (r.state === 'running' || r.state === 'near' || r.state === 'quiet')
        ? svg`<svg class="ring" viewBox="0 0 ${RING.box} ${RING.box}"><circle cx=${RING.box / 2} cy=${RING.box / 2} r=${RING.radius} class="rt"/><circle cx=${RING.box / 2} cy=${RING.box / 2} r=${RING.radius} class="rf" stroke-dasharray="${((t.done / t.total) * RING.length).toFixed(1)} ${RING.length}"/></svg>`
        : nothing;
    // A session that waits for you carries the hand on its icon's corner, as a waiting task does (`stateIcon`). The tooltip already says it waits.
    // By state, not by `sessionWaits`: an ended session keeps its last question in memory, and it does not wait.
    const hand = r.state === 'needs-you' ? html`<i class="wm" aria-hidden="true">${GLYPH.waitMark}</i>` : nothing;
    return html`<span class="ico st-${r.state}" title=${agentStateTitle(r.state)}>${ring}<span class="g">${AGENT_STATE_GLYPH[r.state]}</span>${hand}</span>`;
  }

  /** Every icon says what it is on hover: the repository for a letter, the agent type for an emoji. */
  private avatar(a: Avatar, title: string): TemplateResult {
    return a.kind === 'emoji' ? html`<span class="av" title=${title}>${a.emoji}</span>` : html`<span class="mono" title=${title} ${cssom({ background: a.colour })}>${a.letter}</span>`;
  }

  private ribbon(r: RibbonModel): TemplateResult {
    const id = r.agent.id;
    const open = this.ui.expanded.includes(id) || r.pinned;
    const summary = this.summaryOf(r);
    const needsYou = (r.agent.question !== undefined || r.agent.ask !== undefined);
    // The summary line is the owner's exception to the one-line card (2026-12-16). A session with no tasks has no sub line.
    const hasTasks = summary !== null && summary.total > 0;
    // One chart of the whole session (as on the task page): the head line shows its newest bars, the open card all of them.
    const chart = sessionActivity(r.agent, this.nowMs);
    const session: SessionChart | undefined = chart === undefined ? undefined : { chart, marks: sessionMarks(r.agent, chart, this.nowMs) };
    // The head line has one duration, the elapsed time: the quiet age (seconds resolution) gives its place to the chart (owner, 2026-12-16).
    const now = headLineNow(r);
    return html`<div class="rib s-${r.state} hcard ${this.focusId === id ? 'focus' : ''} ${this.isCounting(id) ? 'counting' : ''}" data-id=${id}>
      <div class="l1" @click=${() => { this.focusId = id; this.setUi({ ...this.ui, expanded: this.toggle(this.ui.expanded, id) }); }}>
        ${this.icon(r)}${this.avatar(this.avatarOf(r), this.avatarTitle(r.agent))}<span class="name" title=${r.agent.name}>${r.agent.name}</span>
        ${r.pinned ? html`<span class="pinm" title="Pinned: stays open">📌</span>` : nothing}
        <span class="inl ${r.state === 'quiet' ? `age-${String(ageTone(this.nowMs - r.agent.lastStepAt))}` : ''}" title=${now}>${now}</span>${needsYou ? html`<span class="pill">${ROW_WORDS.needsYou}</span>` : nothing}${session === undefined ? nothing : activityChart(session.chart, 'mini', { nowMs: this.nowMs, marks: session.marks })}<span class="el">${r.elapsed}</span>
        ${this.rowActions(r)}
      </div>
      ${r.agent.kind === 'session' && r.agent.task !== undefined ? html`<div class="task" title=${r.agent.task}>${r.agent.task}</div>` : nothing}
      ${hasTasks ? html`${this.subLine(r, summary)}${this.oneLine(summary)}` : nothing}
      ${this.menuId === id ? this.menu(r) : nothing}
      ${r.state === 'needs-you' && !open ? html`<div class="acts">${this.answerButtons(r)}</div>` : nothing} ${open ? this.details(r, summary, session) : nothing}
    </div>`;
  }

  /** The session's summary, from its subagents in the herd state: running ones, then finished ones from the history. */
  private summaryOf(r: RibbonModel): SessionSummary | null {
    const ofSession = (a: Agent): boolean => a.kind === 'subagent' && a.sessionId === r.agent.sessionId;
    const subagents = [...Object.values(this.herd?.agents ?? {}), ...(this.herd?.history ?? [])].filter(ofSession);
    return sessionSummary(r.agent, subagents, this.nowMs);
  }

  /** `repo · place · N% done`; the place truncates first. Only for a session with tasks. */
  private subLine(r: RibbonModel, summary: SessionSummary): TemplateResult {
    const a = r.agent;
    return html`<div class="sub">
      <span>${a.repo.name}</span>${a.place.name === '' ? nothing : html`<span class="sw" title=${a.place.name}> · ${a.place.name}</span>`}<span> · ${pctDoneText(summary.pct)}</span>
    </div>`;
  }

  /** State bar and `done/total`. Only for a session with tasks. The activity chart is on the head line. */
  private oneLine(s: SessionSummary): TemplateResult {
    return html`<div class="ol">${stateBar(s.counts, s.total)}<span class="dt">${s.done}/${s.total}</span></div>`;
  }

  /** Open ▾, 📌 and Archive: shown on hover and keyboard focus, over the end of the line. */
  private rowActions(r: RibbonModel): TemplateResult {
    const id = r.agent.id;
    const stop = (act: () => void) => (e: Event): void => {
      // The line's own click expands the ribbon; a button press must not.
      e.stopPropagation();
      act();
    };
    return html`<span class="racts ${this.menuId === id ? 'held' : ''}">
      <button class="obtn" data-act="menu" title="Open: task monitor, chat, terminal" aria-haspopup="menu" aria-expanded=${this.menuId === id ? 'true' : 'false'} @click=${stop(() => { this.menuId = this.menuId === id ? undefined : id; this.requestUpdate(); })}>Open ▾</button>
      <button class="ib ${r.pinned ? 'on' : ''}" data-act="pin" title=${r.pinned ? 'Unpin (p)' : 'Pin: keep it open (p)'} @click=${stop(() => { this.setUi({ ...this.ui, pinned: this.toggle(this.ui.pinned, id) }); })}>📌</button>
      ${r.agent.kind === 'session' ? html`<button class="ib" data-act="archive" title=${ARCHIVE.title} @click=${stop(() => { this.archiveSession(r); })}>${ARCHIVE.icon}</button>` : nothing}
    </span>`;
  }

  /** Every way to open the agent, then its other actions (Stop, add-ons) after a separator. */
  private menu(r: RibbonModel): TemplateResult {
    const a = r.agent;
    const actions = this.extras.actions[a.id] ?? [];
    const canChat = actions.some((x) => x.id === 'herd.openChat');
    const openers = this.extras.openers[a.id] ?? [];
    const others = menuActions(actions);
    const item = (key: string, icon: TemplateResult, label: string, run: () => void, disabled = false, title = label): TemplateResult =>
      html`<button role="menuitem" class="mi" data-mi=${key} ?disabled=${disabled} title=${title} @click=${(e: Event) => { e.stopPropagation(); this.menuId = undefined; run(); this.requestUpdate(); }}>${icon}<span>${label}</span></button>`;
    // The monitor comes first: in the external browser, then in the VS Code integrated browser.
    return html`<div class="menu" role="menu">
      ${item('monitor', MENU_ICONS.monitor, 'Monitor in browser', () => { this.post({ type: 'open-monitor', agentId: a.id }); })}
      ${item('monitor-integrated', MENU_ICONS.monitor, 'Monitor in integrated browser', () => { this.post({ type: 'open-monitor', agentId: a.id, where: 'integrated' }); }, false, 'Monitor in the VS Code integrated browser')}
      ${item('chat', MENU_ICONS.chat, 'Open chat', () => { this.post({ type: 'open-chat', sessionId: a.sessionId }); }, !canChat, canChat ? 'Open chat: the Claude Code chat for this session' : 'This session cannot be opened from here')}
      ${openers.map((o) => item(`opener:${o.id}`, o.id === 'herd.terminal' ? MENU_ICONS.terminal : MENU_ICONS.open, `Open in ${o.label}`, () => { this.post({ type: 'open-with', agentId: a.id, openerId: o.id }); }))}
      ${others.length === 0 ? nothing : html`<hr />${others.map((x) => html`<button role="menuitem" class="mi ${x.danger ? 'dng' : ''}" data-action=${x.id} @click=${(e: Event) => { e.stopPropagation(); this.menuId = undefined; this.post({ type: 'action', agentId: a.id, actionId: x.id }); this.requestUpdate(); }}>${x.label}</button>`)}`}
    </div>`;
  }

  /** Ribbons offer Open chat only: Allow and Deny live in the strip, next to the full request. */
  private answerButtons(r: RibbonModel): TemplateResult {
    return html`<button class="btn" data-act="open-chat" @click=${() => { this.post({ type: 'open-chat', sessionId: r.agent.sessionId }); }}>Open chat</button>`;
  }

  /**
   * The expanded ribbon: only what this agent reported, drawn small. Where (branch or worktree),
   * a task bar, calls and errors when there are any, recent activity when there was some, cost,
   * then the last steps and subagents. Actions live on the line (Open ▾). A session shows no tool calls
   * and no steps; its card body (activity, KPIs, tasks) follows the chips instead.
   */
  private details(r: RibbonModel, summary: SessionSummary | null, session: SessionChart | undefined): TemplateResult {
    const a = r.agent;
    const shown = cardChips(a, this.ui.grouping, summary);
    const chips = shown.map((c) => this.cardChip(c));
    const subagents = r.subagents;
    if (cardIsEmpty(shown, subagents.length, summary)) return html`<div class="det"><span class="dim">${ROW_WORDS.nothing}</span>${this.claudePage(a)}${this.answers.recent(a)}</div>`;
    return html`<div class="det">
      ${chips.length === 0 ? nothing : html`<div class="chips">${chips}</div>`}
      ${summary === null ? nothing : this.cardBody(a, summary, session)}
      ${this.claudePage(a)}
      ${subagents.length === 0 ? nothing : html`<div class="subs">${subagents.map((sub) => html`<div class="subr">${this.icon(sub)}${this.avatar(sub.avatar, this.avatarTitle(sub.agent))}<span class="sn">${sub.agent.name}</span><span class="ss">${sub.now}</span><span class="el">${sub.elapsed}</span></div>`)}</div>`}
      ${this.answers.recent(a)}
    </div>`;
  }

  /** One chip of the open card (`cardChips`). */
  private cardChip(c: CardChip): TemplateResult {
    switch (c.kind) {
      case 'place':
        return html`<span class="ch" title=${c.title}>${c.repo === undefined ? nothing : html`<b>${c.repo}</b> `}${c.text}</span>`;
      case 'tasks':
        return html`<span class="ch" title=${c.title}><span class="pb"><i ${cssom({ width: `${String(c.percent)}%` })}></i></span>${c.text}</span>`;
      case 'errors':
        return html`<span class="ch err" title=${c.title}>${c.text}</span>`;
      case 'tokens':
        return html`<span class="ch" title=${c.title}>${c.text}</span>`;
      case 'spark':
        return this.spark(c.activity);
    }
  }

  /**
   * Tool calls per second over the last 30 s, drawn by the chart rules: bars `--bar` wide with a `--gap` gap, a level is
   * the second's calls over the most in any second, a worked bar is at least `--bar-min` tall, an idle second the idle tick.
   */
  private spark(activity: readonly number[]): TemplateResult {
    const most = Math.max(...activity);
    return html`<span class="spark" title="tool calls per second, last 30 s">${activity.map((v) =>
      v > 0 ? html`<i ${cssom({ height: `${String(Math.round((v / most) * 100))}%` })}></i>` : html`<i class="idle"></i>`)}</span>`;
  }

  /** The claude.ai page row: the link once the session has a page (checked again here, the host opens it); else nothing. */
  private claudePage(a: Agent): TemplateResult | typeof nothing {
    return a.monitorUrl !== undefined && isMonitorUrl(a.monitorUrl) ? this.pageLink(a.id, a.monitorUrl) : nothing;
  }

  /**
   * The link. With two or more Chrome profiles (and a connection) the service opens it: a click opens it in
   * the default profile, or shows the picker when there is none; ✎ changes the default. Otherwise a plain
   * link the host opens. A link-styled button, not an anchor: the webview host opens any clicked anchor.
   */
  private pageLink(agentId: string, url: string): TemplateResult {
    const chrome = this.connected ? profileChoice(this.chrome) : undefined;
    if (chrome === undefined) return html`<div class="pgrow"><a href=${url}>${ROW_WORDS.taskPage}</a></div>`;
    const picker = this.picker?.agentId === agentId ? this.picker.state : undefined;
    const click = (): void => {
      if (defaultProfile(chrome) !== undefined) this.openPage(agentId, {});
      else this.togglePicker(agentId, chrome, false);
    };
    return html`<div class="pgrow"><button class="pglink" data-act="open-page" aria-expanded=${picker !== undefined && !picker.editing ? 'true' : 'false'} @click=${click}>${ROW_WORDS.taskPage}</button>${editButton(chrome, picker?.editing === true, () => { this.togglePicker(agentId, chrome, true); })}</div>${picker === undefined
      ? nothing
      : profilePicker(chrome, picker, `pp-${agentId}`, {
          select: (dir) => { this.updatePicker((p) => ({ ...p, selected: dir })); },
          remember: (on) => { this.updatePicker((p) => ({ ...p, remember: on })); },
          open: () => {
            const choice = this.picker === undefined ? undefined : pickerChoice(this.picker.state);
            if (choice !== undefined) this.openPage(agentId, choice);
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
        })}`;
  }

  private openPage(agentId: string, choice: { readonly profile?: string; readonly remember?: boolean }): void {
    if (this.opening.has(agentId)) return;
    this.opening.set(agentId, setTimeout(() => { this.opening.delete(agentId); }, OPEN_WAIT_MS));
    this.picker = undefined;
    this.post({ type: 'open-page', agentId, ...choice });
    this.requestUpdate();
  }

  /** Opens the picker (the ✎ one when `editing`) and moves focus into it, or closes the same one. */
  private togglePicker(agentId: string, chrome: ChromeInfo, editing: boolean): void {
    const same = this.picker?.agentId === agentId && this.picker.state.editing === editing;
    this.picker = same ? undefined : { agentId, state: startPicker(chrome, editing) };
    this.requestUpdate();
    if (!same) void this.updateComplete.then(() => { focusPicker(this); });
  }

  private updatePicker(change: (p: PickerState) => PickerState): void {
    if (this.picker === undefined) return;
    this.picker = { agentId: this.picker.agentId, state: change(this.picker.state) };
    this.requestUpdate();
  }

  /** Expanded session card: the whole-session activity chart, KPIs, task list. */
  private cardBody(a: Agent, s: SessionSummary, session: SessionChart | undefined): TemplateResult {
    const { sessionId } = a;
    const redraw = (): void => { this.requestUpdate(); };
    // An idle session (turn ended, process alive) has no end yet: its open tasks run to now.
    const alive = this.herd?.pids[a.id] !== undefined;
    return html`${session === undefined ? nothing : activityChart(session.chart, 'full', { nowMs: this.nowMs, marks: session.marks })}${kpiGrid(s.kpis, this.nowMs)}${s.tasks.length === 0
      ? nothing
      : taskList(s, this.nowMs, {
          openTaskId: this.drill?.sessionId === sessionId ? this.drill.taskId : undefined,
          doneOpen: this.doneOpen.has(sessionId),
          onToggleTask: (taskId) => {
            this.drill = this.drill?.sessionId === sessionId && this.drill.taskId === taskId ? undefined : { sessionId, taskId };
            redraw();
          },
          onToggleDone: () => {
            if (!this.doneOpen.delete(sessionId)) this.doneOpen.add(sessionId);
            redraw();
          },
        }, (t) => taskActivity(t, a, this.nowMs, alive), sessionEnd(a, alive), sessionWaits(a))}`;
  }

  private roll(n: number): TemplateResult {
    return html`<span class="roll">${String(n)
      .split('')
      .map((d) => html`<span class="col" ${cssom({ transform: `translateY(${String(-DIGIT_PX * Number(d))}px)` })}>${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((x) => html`<span>${x}</span>`)}</span>`)}</span>`;
  }

  /** The badge card (spec 6.5, moment 5). The Markdown is copied, never fetched or sent. */
  private badgeCard(): TemplateResult | typeof nothing {
    const b = this.badge;
    if (!this.badgeOpen || b === null) return nothing;
    const md = badgeMarkdown(b);
    const cell = (k: string, v: string): TemplateResult => html`<div><div class="k">${k}</div><div class="val">${v}</div></div>`;
    return html`<div class="pop">
      <h4>Today</h4>
      <div class="card-stats">
        ${cell('Shipped', String(b.shipped))} ${cell('Success', b.successPercent === null ? '–' : `${String(b.successPercent)}%`)}
        ${this.extras.stats.filter((x) => x.id.startsWith('herd.')).map((x) => cell(x.label, x.value))}
        ${cell('Agent time', formatElapsed(b.agentMs))} ${b.tokens === undefined ? nothing : cell('Tokens', b.tokens.toLocaleString())}
        ${this.extras.stats.filter((x) => !x.id.startsWith('herd.')).map((x) => cell(x.label, x.value))}
      </div>
      <div class="md">${md}</div>
      <button class="btn pri" data-act="copy-badge" @click=${() => { this.post({ type: 'copy', text: md }); }}>Copy badge as Markdown</button>
    </div>`;
  }

  /** An avatar from the registry (spec 8) wins: add-ons first, then the built-in set (which gives sessions none). */
  private avatarTitle(a: { readonly kind: string; readonly agentType?: string; readonly repo: { readonly name: string } }): string {
    return a.kind === 'subagent' ? `${a.agentType ?? 'Subagent'} subagent · ${a.repo.name}` : `Session in ${a.repo.name}`;
  }

  private avatarOf(r: RibbonModel): Avatar {
    const emoji = this.extras.avatars[r.agent.id];
    return emoji === undefined ? r.avatar : { kind: 'emoji', emoji };
  }

  private footer(view: ViewModel): TemplateResult {
    const c = view.counts;
    return html`<div class="foot">
      <span class="badge" title="Today, since local midnight: click for stats" @click=${() => { this.badgeOpen = !this.badgeOpen; this.requestUpdate(); }}>
        <span class="bl">agents</span><span class="br">${this.roll(c.running)}&nbsp;running</span><span class="bs">${this.roll(c.shipped)}&nbsp;shipped</span>${c.failed > 0 ? html`<span class="bf">${this.roll(c.failed)}&nbsp;✕</span>` : nothing}
      </span>
      <button class="hist" data-act="history" @click=${() => { this.historyOpen = !this.historyOpen; this.requestUpdate(); }}>history ${this.historyOpen ? '▴' : '▾'}</button>
    </div>`;
  }

  private history(): TemplateResult {
    const list = this.herd?.history ?? [];
    return html`<div class="histp">
      ${list.length === 0 ? html`<div class="empty">Nothing finished yet today.</div>` : nothing}
      ${list.map((a) => {
        const failed = a.failReason !== undefined;
        return html`<div class="dr" data-id=${a.id}>
          <span class=${failed ? 'st-failed' : 'st-shipped'} title=${failed ? 'Failed' : 'Shipped'}>${failed ? '✕' : '✓'}</span>${this.avatar(avatarFor(a), this.avatarTitle(a))}<span>${a.name}</span><span class="v">${a.repo.name}</span>
          ${failed ? html`<span class="why">${a.failReason}</span>` : nothing}
          <span class="dm">${formatElapsed((a.endedAt ?? a.startedAt) - a.startedAt)} · <button class="lnk" @click=${() => { this.post({ type: 'open-chat', sessionId: a.sessionId }); }}>open</button></span>
        </div>`;
      })}
    </div>`;
  }
}

if (customElements.get('herd-agent-view') === undefined) customElements.define('herd-agent-view', AgentView);
