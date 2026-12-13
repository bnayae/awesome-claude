import { avatarFor, badgeMarkdown, buildView, DEFAULT_STATE_SETTINGS, formatElapsed, type BadgeStats, ORDERS, type Avatar, type HerdState, type RibbonModel, type ViewModel } from '@herd/model';
import { html, LitElement, nothing, svg, type TemplateResult } from 'lit';
import type { DirectiveResult } from 'lit/directive.js';
import { ref, type RefOrCallback } from 'lit/directives/ref.js';
import { chipLabel, readyCount, setupCard, setupVisible } from './setup-card.js';
import { DEFAULT_UI, NO_EXTRAS, parseHostMessage, type Extras, type KeyAction, type SetupState, type UiState, type ViewMessage } from './messages.js';

interface Permission {
  readonly requestId: string;
  readonly sessionId: string;
  readonly question: string;
  readonly detail: string;
}

const STATE_TITLE: Readonly<Record<RibbonModel['state'], string>> = {
  running: 'Running',
  near: 'Near done: 75%+ of its tasks',
  'needs-you': 'Needs you: Claude waits for your answer',
  quiet: 'Quiet: no step for a while',
  shipped: 'Shipped: finished successfully',
  failed: 'Failed: error, or stopped by you',
};
const STATE_GLYPH: Readonly<Record<RibbonModel['state'], string>> = { running: '✻', near: '✻', 'needs-you': '?', quiet: '⏸', shipped: '✓', failed: '✕' };
/**
 * Sets inline styles through CSSOM (`style.setProperty`). Lit's style-map directive writes a `style`
 * attribute on first render, which the webview CSP (no 'unsafe-inline') blocks. Keys are CSS names.
 */
function cssom(styles: Readonly<Record<string, string>>): DirectiveResult {
  const apply: RefOrCallback = (el) => {
    if (!(el instanceof HTMLElement)) return;
    for (const [name, value] of Object.entries(styles)) el.style.setProperty(name, value);
  };
  return ref(apply);
}

/** Spec 6.4 Actions order: Pin, Open chat, Stop (Herd's own, from the registry), then add-on actions. */
const BUILTIN_ACTION_ORDER: readonly string[] = ['herd.pin', 'herd.openChat', 'herd.stop'];
function orderedActions<T extends { readonly id: string }>(actions: readonly T[]): T[] {
  const rank = (id: string): number => {
    const i = BUILTIN_ACTION_ORDER.indexOf(id);
    return i === -1 ? BUILTIN_ACTION_ORDER.length : i;
  };
  return [...actions].sort((x, y) => rank(x.id) - rank(y.id));
}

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
  private filterOpen = false;
  private focusId: string | undefined;
  private readonly motion = !motion.reduced();
  private order: readonly string[] = [];

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener('keydown', this.onKeyDown);
  }

  override disconnectedCallback(): void {
    this.removeEventListener('keydown', this.onKeyDown);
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
        this.dropStalePermissions();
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

  private answer(sessionId: string, behavior: 'allow' | 'deny'): void {
    const permission = this.permissionFor(sessionId);
    if (!this.answerFromView || permission === undefined) return;
    this.post({ type: 'answer', requestId: permission.requestId, behavior });
    this.permissions.delete(permission.requestId);
    this.requestUpdate();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    // Typing in the filter, pressing a button, or a shortcut with a modifier is never a view key.
    if (event.target instanceof HTMLInputElement) {
      if (event.key === 'Escape') this.key('escape');
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')) return;
    const map: Readonly<Record<string, KeyAction>> = { j: 'next', k: 'prev', Enter: 'expand', p: 'pin', a: 'allow', d: 'deny', o: 'order', s: 'mode', g: 'grouping', '/': 'filter', Escape: 'escape' };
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
      case 'mode':
        this.setUi({ ...this.ui, mode: this.ui.mode === 'sessions' ? 'agents' : 'sessions' });
        break;
      case 'grouping':
        this.setUi({ ...this.ui, grouping: this.ui.grouping === 'repo' ? 'flat' : 'repo' });
        break;
      case 'filter':
        this.filterOpen = true;
        void this.updateComplete.then(() => {
          this.querySelector('.vf input')?.dispatchEvent(new FocusEvent('focus'));
          const input = this.querySelector('.vf input');
          if (input instanceof HTMLInputElement) input.focus();
        });
        break;
      case 'escape':
        this.filterOpen = false;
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

  protected override render(): TemplateResult {
    const view = this.herd === undefined ? undefined : buildView(this.herd, { ...this.ui, pinned: new Set(this.ui.pinned), settings: { ...DEFAULT_STATE_SETTINGS, quietAfterMs: this.quietAfterMs } }, this.nowMs);
    this.order = view === undefined ? [] : view.groups.flatMap((g) => (this.ui.collapsedRepos.includes(g.repo) ? [] : g.ribbons.map((r) => r.agent.id)));
    return html`<div class="view ${this.motion ? 'motion' : ''}" tabindex="0">
      ${this.header()} ${this.filterOpen || this.ui.filter !== '' ? this.filterBox() : nothing}
      <div class="vl ${this.connected ? '' : 'stale'}">
        ${this.connected ? nothing : html`<div class="offline">Herd service not connected. Retrying…</div>`}
        ${this.cardOpen && this.setup !== null
          ? setupCard(this.setup, this.setupCommands, this.legacyCommands, () => { this.post({ type: 'setup-install' }); }, () => { this.post({ type: 'setup-remove-legacy' }); }, () => { this.cardOpen = false; this.requestUpdate(); })
          : nothing}
        ${this.note()}
        ${view === undefined ? html`<div class="empty">Waiting for the Herd service…</div>` : this.list(view)}
      </div>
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
        >${seg(this.ui.mode === 'sessions', 'Sessions', () => { this.setUi({ ...this.ui, mode: 'sessions' }); })}${seg(this.ui.mode === 'agents', 'Agents', () => { this.setUi({ ...this.ui, mode: 'agents' }); })}</span
      >
      <span class="seg"
        >${seg(this.ui.grouping === 'repo', 'By repo', () => { this.setUi({ ...this.ui, grouping: 'repo' }); })}${seg(this.ui.grouping === 'flat', 'Flat', () => { this.setUi({ ...this.ui, grouping: 'flat' }); })}</span
      >
      <span class="sp"></span>
      ${this.chip()}
      <button class="sortb" data-act="order" title="Change order (o)" @click=${() => { this.cycleOrder(); }}>⇅ ${order}</button>
      <button class="ib" data-act="filter" title="Filter (/)" @click=${() => { this.key('filter'); this.requestUpdate(); }}>⌕</button>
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

  private filterBox(): TemplateResult {
    return html`<div class="vf">
      <input
        placeholder="Filter agents, repos, steps…"
        .value=${this.ui.filter}
        @input=${(e: Event) => { if (e.target instanceof HTMLInputElement) this.setFilter(e.target.value); }}
      />
    </div>`;
  }

  private list(view: ViewModel): TemplateResult {
    const strip = view.needsYou.length === 0 ? nothing : html`<div class="strip">${view.needsYou.map((r) => this.stripRow(r))}</div>`;
    const ribbons = view.groups.flatMap((g) => g.ribbons);
    if (ribbons.length === 0) return html`${strip}<div class="empty">No agents running.</div>`;
    return html`${strip}${view.groups.map((g) => {
      if (g.repo === '') return g.ribbons.map((r) => this.ribbon(r));
      const collapsed = this.ui.collapsedRepos.includes(g.repo);
      const first = g.ribbons[0];
      return html`<div class="rh" @click=${() => { this.setUi({ ...this.ui, collapsedRepos: this.toggle(this.ui.collapsedRepos, g.repo) }); }}>
          <span>${collapsed ? '▸' : '▾'}</span>${first === undefined ? nothing : this.avatar(first.avatar.kind === 'letter' ? first.avatar : { kind: 'letter', letter: g.repo.at(0)?.toUpperCase() ?? '?', colour: '#aaa' })}
          <span class="rn">${g.repo}</span>${g.running > 0 ? html`<span class="c-run">✻ ${g.running}</span>` : nothing}${g.needsYou > 0 ? html`<span class="c-need">? ${g.needsYou}</span>` : nothing}
        </div>
        ${collapsed ? nothing : g.ribbons.map((r) => this.ribbon(r))}`;
    })}`;
  }

  private stripRow(r: RibbonModel): TemplateResult {
    const permission = this.answerFromView ? this.permissionFor(r.agent.sessionId) : undefined;
    return html`<div class="sr">
        ${this.icon(r)}<span class="at">needs you</span>
        <span class="ap" title=${r.agent.question ?? ''}>${r.agent.name} · ${r.agent.repo.name}: ${r.agent.question ?? 'Claude is waiting for you'}</span>
        ${permission === undefined ? nothing : html`<button class="btn pri" data-act="allow" @click=${() => { this.answer(r.agent.sessionId, 'allow'); }}>Allow</button><button class="btn dng" data-act="deny" @click=${() => { this.answer(r.agent.sessionId, 'deny'); }}>Deny</button>`}
        <button class="btn" data-act="open-chat" @click=${() => { this.post({ type: 'open-chat', sessionId: r.agent.sessionId }); }}>Open chat</button>
      </div>
      ${permission === undefined ? nothing : html`<div class="detail">${permission.detail}</div>`}`;
  }

  private icon(r: RibbonModel): TemplateResult {
    const t = r.agent.tasks;
    const ring =
      t !== undefined && t.total > 0 && (r.state === 'running' || r.state === 'near' || r.state === 'quiet')
        ? svg`<svg class="ring" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8" class="rt"/><circle cx="10" cy="10" r="8" class="rf" stroke-dasharray="${((t.done / t.total) * 50.3).toFixed(1)} 50.3"/></svg>`
        : nothing;
    return html`<span class="ico st-${r.state}" title=${STATE_TITLE[r.state]}>${ring}<span class="g">${STATE_GLYPH[r.state]}</span></span>`;
  }

  private avatar(a: Avatar): TemplateResult {
    return a.kind === 'emoji' ? html`<span class="av">${a.emoji}</span>` : html`<span class="mono" ${cssom({ background: a.colour })}>${a.letter}</span>`;
  }

  private ribbon(r: RibbonModel): TemplateResult {
    const id = r.agent.id;
    const open = this.ui.expanded.includes(id) || r.pinned;
    return html`<div class="rib s-${r.state} ${this.focusId === id ? 'focus' : ''}" data-id=${id}>
      <div class="l1" @click=${() => { this.focusId = id; this.setUi({ ...this.ui, expanded: this.toggle(this.ui.expanded, id) }); }}>
        ${this.icon(r)}${this.avatar(this.avatarOf(r))}<span class="name" title=${r.agent.name}>${r.agent.name}</span>
        ${r.session === undefined ? nothing : html`<span class="parent">↳ ${r.session}</span>`} ${r.pinned ? html`<span class="pinm" title="pinned">📌</span>` : nothing}
        <span class="inl" title=${r.now}>${r.now}</span><span class="el">${r.elapsed}</span>
      </div>
      ${r.state === 'needs-you' && !open ? html`<div class="acts">${this.answerButtons(r)}</div>` : nothing} ${open ? this.details(r) : nothing}
    </div>`;
  }

  /** Ribbons offer Open chat only: Allow and Deny live in the strip, next to the full request. */
  private answerButtons(r: RibbonModel): TemplateResult {
    return html`<button class="btn" data-act="open-chat" @click=${() => { this.post({ type: 'open-chat', sessionId: r.agent.sessionId }); }}>Open chat</button>`;
  }

  private details(r: RibbonModel): TemplateResult {
    const a = r.agent;
    const t = a.tasks;
    const quiet = r.state === 'quiet' ? html` · <span ${cssom({ color: '#e2b86f' })}>quiet ${formatElapsed(this.nowMs - a.lastStepAt)}</span>` : nothing;
    const steps = a.recentSteps.slice(-6);
    return html`<div class="det">
      <div class="row"><b>Where</b><span class="v">${a.repo.name}</span>${a.place.kind === 'worktree' ? '⎇ worktree' : '⑂ branch'} <span class="v">${a.place.name}</span></div>
      <div class="row">
        <b>Progress</b>${t === undefined || t.total === 0
          ? html`<span>no task list</span>`
          : html`<span class="pb"><i ${cssom({ width: `${String(Math.round((t.done / t.total) * 100))}%` })}></i></span><span class="v">${t.done} / ${t.total} tasks</span>`}
      </div>
      <div class="row"><b>Health</b><span class="v">${a.toolCalls}</span> tool calls · <span class=${a.errors > 0 ? 'v' : ''}>${a.errors} errors</span>${quiet}</div>
      <div class="row">
        <b>Activity</b><span class="spark" title="tool calls per second, last 30 s">${a.activity.slice(-30).map((v) => html`<i ${cssom({ height: `${String(v > 0 ? 4 + v * 4 : 1)}px` })}></i>`)}</span>
      </div>
      ${a.tokens === undefined ? nothing : html`<div class="row"><b>Cost</b><span class="v">${a.tokens}</span> tokens · ${a.model ?? ''}</div>`}
      <div class="row" ${cssom({ 'align-items': 'flex-start' })}>
        <b>Steps</b>
        <div class="tl">${steps.length === 0 ? html`<div>no steps reported</div>` : steps.map((s, i) => html`<div class=${i === steps.length - 1 && a.endedAt === undefined ? 'now' : ''}>${s}</div>`)}</div>
      </div>
      ${this.ui.mode === 'sessions' && r.subagents.length > 0
        ? html`<div class="row" ${cssom({ 'align-items': 'flex-start' })}>
            <b>Subagents</b>
            <div ${cssom({ flex: '1', 'min-width': '0' })}>
              ${r.subagents.map((s) => html`<div class="subr">${this.icon(s)}${this.avatar(s.avatar)}<span class="sn">${s.agent.name}</span><span class="ss">${s.now}</span><span class="el">${s.elapsed}</span></div>`)}
            </div>
          </div>`
        : nothing}
      <div class="row">
        <b>Actions</b>
        <span class="acts" ${cssom({ 'margin-top': '0' })}>
          ${orderedActions(this.extras.actions[a.id] ?? []).map(
            (x) => html`<button class="btn ${x.danger ? 'dng' : ''}" data-action=${x.id} @click=${() => { this.post({ type: 'action', agentId: a.id, actionId: x.id }); }}>${x.id === 'herd.pin' && r.pinned ? 'Unpin' : x.label}</button>`,
          )}
          ${a.monitorUrl === undefined ? nothing : html`<button class="btn" data-act="open-monitor" @click=${() => { this.post({ type: 'open-monitor', agentId: a.id }); }}>Open monitor</button>`}
          ${(this.extras.openers[a.id] ?? []).map((o) => html`<button class="btn" data-opener=${o.id} @click=${() => { this.post({ type: 'open-with', agentId: a.id, openerId: o.id }); }}>Open in ${o.label}</button>`)}
        </span>
      </div>
    </div>`;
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
          <span class=${failed ? 'st-failed' : 'st-shipped'}>${failed ? '✕' : '✓'}</span>${this.avatar(avatarFor(a))}<span>${a.name}</span><span class="v">${a.repo.name}</span>
          ${failed ? html`<span class="why">${a.failReason}</span>` : nothing}
          <span class="dm">${formatElapsed((a.endedAt ?? a.startedAt) - a.startedAt)} · <button class="lnk" @click=${() => { this.post({ type: 'open-chat', sessionId: a.sessionId }); }}>open</button></span>
        </div>`;
      })}
    </div>`;
  }
}

if (customElements.get('herd-agent-view') === undefined) customElements.define('herd-agent-view', AgentView);
