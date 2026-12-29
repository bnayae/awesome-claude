import { defaultStates, describeOption, formatQuery, listView, parseQuery, SCOPE_FILES, SCOPE_REACH, SCOPE_TITLES, scopeOptions, webFor, type Kind, type OptionContext, type Query, type Row, type ScopeName, type ScopeOption, type Seg, type SortId, type StateChip, type Target, type Unit, type Usage } from '@herd/context-model';
import { DOCS_WORDS, isRecord, str } from '@herd/model';
import { html, LitElement, nothing, type TemplateResult } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import { repeat } from 'lit/directives/repeat.js';
import { DEFAULT_UI, parseToWebview, type CatalogUi, type FromWebview, type UndoChange } from './messages.js';

const SCOPES: readonly ScopeName[] = ['user', 'project', 'local'];
const LETTER: Readonly<Record<ScopeName, string>> = { user: 'U', project: 'P', local: 'L' };
/** Not set shows no icon. */
const SEG_ICON: Readonly<Record<Seg, string>> = { on: '✓', off: '✕', unset: '', locked: '•' };
const SEG_WORD: Readonly<Record<Seg, string>> = { on: 'on', off: 'off', unset: 'not set', locked: 'locked' };
const ITEM_LABEL: Readonly<Record<Target, string>> = { on: 'On', off: 'Off', unset: 'Not set' };
const ITEM_ICON: Readonly<Record<Target, string>> = { on: '✓', off: '✕', unset: '' };
/** A plugin skill is blocked, not off. */
const BLOCK_LABEL: Readonly<Record<Target, string>> = { on: 'On', off: 'Blocked', unset: 'Not set' };
const BLOCK_ICON: Readonly<Record<Target, string>> = { on: '✓', off: '⊘', unset: '' };
const UNDO_TIP = 'Undo all changes to this row since the panel opened.';
const VALUE_WORD: Readonly<Record<Target, string>> = { on: 'on', off: 'off', unset: 'not set' };
/** A plugin skill is blocked, not off. */
const BLOCK_WORD: Readonly<Record<Target, string>> = { on: 'on', off: 'blocked', unset: 'not set' };
const BLOCK_TIP = 'Claude cannot run this skill. It stays listed and still costs context.';
const ADD_CHOICE: Readonly<Record<ScopeName, string>> = { user: 'User (everywhere)', project: 'This repository, for everyone', local: 'This repository, just for me' };
const NEEDS_USAGE = 'needs Herd or an import';
const ROW_PAGE = 200;
const NOTE_MS = 4000;
const PICKER_CAP = 50;

const SORTS: readonly { readonly id: SortId; readonly label: string; readonly needsUsage: boolean }[] = [
  { id: 'best', label: 'Best match', needsUsage: false },
  { id: 'az', label: 'A–Z', needsUsage: false },
  { id: 'popularity', label: 'Popularity', needsUsage: false },
  { id: 'most-used', label: 'Most used', needsUsage: true },
  { id: 'cost', label: 'Context cost', needsUsage: false },
  { id: 'least-used', label: 'Least used', needsUsage: true },
  { id: 'recent', label: 'Recently added or updated', needsUsage: false },
];
const KIND_CHIPS: readonly { readonly kind: Kind | 'all'; readonly label: string }[] = [
  { kind: 'all', label: 'All' },
  { kind: 'plugin', label: 'Plugins' },
  { kind: 'skill', label: 'Skills' },
  { kind: 'mcp', label: 'MCP' },
  { kind: 'agent', label: 'Agents' },
];
const STATE_CHIPS: readonly { readonly state: StateChip; readonly label: string }[] = [
  { state: 'active', label: 'Active' },
  { state: 'inactive', label: 'Inactive' },
  { state: 'not-installed', label: 'Not installed' },
];

type PickerKey = 'plugin' | 'marketplace' | 'scope';
interface Filters {
  plugin: string | undefined;
  marketplace: string | undefined;
  scope: ScopeName | undefined;
}

interface Pending {
  readonly unitId: string;
  readonly scope: ScopeName;
}

/** The open scope menu: in the row line or in the expanded row. */
interface OpenMenu {
  readonly unitId: string;
  readonly scope: ScopeName;
  readonly where: 'row' | 'detail';
}

/** Keeps a click from reaching the row line (which expands the row) and the click-outside handler. */
const stop = (fn: () => void) => (e: Event): void => {
  e.stopPropagation();
  fn();
};

/** The repository a confirm acts in: its folder name, or all repositories for user scope. */
function repoName(scope: ScopeName, repo: string | null): string {
  if (scope === 'user' || repo === null) return 'all repositories';
  return repo.split(/[\\/]/).filter((p) => p !== '').at(-1) ?? repo;
}

/** Mirrors `commandText` in @herd/claude-cli (node-only, so not imported here). */
function commandLine(verb: 'install', id: string, scope: ScopeName): string {
  return `claude plugin ${verb} ${id} --scope ${scope}`;
}

const pluginIdOf = (u: Unit): string => u.id.replace(/^plugin:/, '');

function formatTokens(n: number): string {
  if (n < 1000) return `~${String(Math.round(n))} tok`;
  return `~${(n / 1000).toFixed(1).replace(/\.0$/, '')}k tok`;
}

function withFilters(q: Query, filters: Filters): Query {
  return {
    text: q.text,
    kinds: q.kinds,
    states: q.states,
    favOnly: q.favOnly,
    ...(filters.plugin === undefined ? {} : { plugin: filters.plugin }),
    ...(filters.marketplace === undefined ? {} : { marketplace: filters.marketplace }),
    ...(filters.scope === undefined ? {} : { scope: filters.scope }),
  };
}

function viaOf(unit: Unit): string {
  if (unit.plugin !== undefined) return `in ${unit.plugin}`;
  if (unit.kind === 'plugin') return unit.marketplace ?? '';
  return `your ${unit.kind === 'mcp' ? 'server' : unit.kind}`;
}

/** Calls in 30 days; a plugin adds up its parts. */
function callsFor(unit: Unit, units: readonly Unit[], usage: Usage): number {
  const own = usage.counts[unit.usageKey] ?? 0;
  if (unit.kind !== 'plugin') return own;
  return units.reduce((sum, u) => (u.plugin === unit.name ? sum + (usage.counts[u.usageKey] ?? 0) : sum), own);
}

/**
 * The context catalog (spec 6). Light DOM, so the stylesheet and VS Code theme variables apply.
 * State is kept in private fields and redrawn with `requestUpdate`. The host stores `ui`.
 */
export class CatalogView extends LitElement {
  /** Sends a message to the extension. Set by `main.ts` (or a test). */
  post: (message: FromWebview) => void = () => undefined;

  private units: readonly Unit[] = [];
  private usage: Usage | null = null;
  private repos: readonly string[] = [];
  private repo: string | null = null;
  private notes: readonly string[] = [];
  private refreshedAt = 0;
  private ui: CatalogUi = DEFAULT_UI;
  private readonly busy = new Set<string>();
  /** The result of the last click per row. An ok note goes after 4 s; an error stays until the next click. */
  private readonly rowNotes = new Map<string, { kind: 'ok' | 'error'; text: string }>();
  private readonly noteTimers = new Map<string, number>();
  private sortOpen = false;
  private picker: PickerKey | null = null;
  private pickerText = '';
  private pending: Pending | null = null;
  private menu: OpenMenu | null = null;
  private undoMap: Readonly<Record<string, readonly UndoChange[]>> = {};
  /** The row whose Undo confirm is open. */
  private undoing: string | null = null;
  private scopeErrors: Partial<Record<ScopeName, string>> = {};
  /** The user settings file text from the host. */
  private userFile = SCOPE_FILES.user;
  private lineTimer: number | undefined;
  private rowLimit = ROW_PAGE;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  private readonly onDocumentClick = (): void => {
    if (this.menu !== null) this.closeMenu(false);
  };

  private readonly onDocumentKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.menu !== null) this.closeMenu(true);
  };

  override connectedCallback(): void {
    super.connectedCallback();
    document.addEventListener('click', this.onDocumentClick);
    document.addEventListener('keydown', this.onDocumentKey);
  }

  override disconnectedCallback(): void {
    document.removeEventListener('click', this.onDocumentClick);
    document.removeEventListener('keydown', this.onDocumentKey);
    window.clearTimeout(this.lineTimer);
    for (const timer of this.noteTimers.values()) window.clearTimeout(timer);
    this.noteTimers.clear();
    super.disconnectedCallback();
  }

  /** Handles a message from the extension. Malformed messages are ignored. */
  receive(json: unknown): void {
    const message = parseToWebview(json);
    if (message === null) {
      const type = isRecord(json) ? str(json, 'type') : undefined;
      if (type !== undefined) this.post({ type: 'dropped', messageType: type });
      return;
    }
    switch (message.type) {
      case 'data':
        // A confirm belongs to the repository it was opened for.
        if (message.repo !== this.repo) {
          this.pending = null;
          this.menu = null;
          this.undoing = null;
        }
        this.undoMap = message.undo;
        if (this.undoing !== null && (message.undo[this.undoing] ?? []).length === 0) this.undoing = null;
        this.units = message.units;
        this.usage = message.usage;
        this.repos = message.repos;
        this.repo = message.repo;
        this.notes = message.notes;
        this.scopeErrors = message.scopeErrors;
        this.userFile = message.userFile;
        this.refreshedAt = message.refreshedAt;
        break;
      case 'ui': {
        // The host echoes older state: keep the line while the user types.
        const typing = this.lineTimer !== undefined || this.hasFocusInInput();
        const line = typing ? this.ui.line : message.ui.line;
        if (line !== this.ui.line || message.ui.sort !== this.ui.sort) this.rowLimit = ROW_PAGE;
        this.ui = { ...message.ui, line };
        break;
      }
      case 'busy':
        if (message.busy) this.busy.add(message.unitId);
        else this.busy.delete(message.unitId);
        break;
      case 'note':
        this.setNote(message.unitId, message.kind, message.text);
        break;
    }
    this.requestUpdate();
  }

  private setNote(unitId: string, kind: 'ok' | 'error', text: string): void {
    this.clearNote(unitId);
    this.rowNotes.set(unitId, { kind, text });
    if (kind === 'error') return;
    this.noteTimers.set(
      unitId,
      window.setTimeout(() => {
        this.noteTimers.delete(unitId);
        this.rowNotes.delete(unitId);
        this.requestUpdate();
      }, NOTE_MS),
    );
  }

  private clearNote(unitId: string): void {
    window.clearTimeout(this.noteTimers.get(unitId));
    this.noteTimers.delete(unitId);
    this.rowNotes.delete(unitId);
  }

  // ---- ui state ----

  private hasFocusInInput(): boolean {
    const input = this.querySelector('input.q');
    return input !== null && document.activeElement === input;
  }

  private postUi(): void {
    window.clearTimeout(this.lineTimer);
    this.lineTimer = undefined;
    this.post({ type: 'ui', ui: this.ui });
  }

  private setUi(change: Partial<CatalogUi>): void {
    if ('line' in change || 'sort' in change) this.rowLimit = ROW_PAGE;
    this.ui = { ...this.ui, ...change };
    this.postUi();
    this.requestUpdate();
  }

  private onLineInput(line: string): void {
    this.ui = { ...this.ui, line };
    this.rowLimit = ROW_PAGE;
    window.clearTimeout(this.lineTimer);
    this.lineTimer = window.setTimeout(() => {
      this.postUi();
    }, 150);
    this.requestUpdate();
  }

  private get query(): Query {
    return parseQuery(this.ui.line);
  }

  /** Chips show the default states as on when the line names none. */
  private shownStates(q: Query): readonly StateChip[] {
    return q.states.length > 0 ? q.states : defaultStates(this.units, q.text);
  }

  private writeQuery(q: Query): void {
    this.setUi({ line: formatQuery(q) });
  }

  private toggleKind(kind: Kind | 'all'): void {
    const q = this.query;
    const kinds = kind === 'all' ? [] : q.kinds.includes(kind) ? q.kinds.filter((k) => k !== kind) : [...q.kinds, kind];
    this.writeQuery({ ...q, kinds });
  }

  private toggleState(state: StateChip): void {
    const q = this.query;
    const shown = this.shownStates(q);
    const toggled = shown.includes(state) ? shown.filter((s) => s !== state) : [...shown, state];
    // The default needs no `is:` in the line.
    const defaults = defaultStates(this.units, q.text);
    const isDefault = toggled.length === defaults.length && defaults.every((d) => toggled.includes(d));
    this.writeQuery({ ...q, states: isDefault ? [] : toggled });
  }

  private setFilter(key: PickerKey, value: string | undefined): void {
    const q = this.query;
    const current: Filters = { plugin: q.plugin, marketplace: q.marketplace, scope: q.scope };
    const next = { ...current };
    if (key === 'scope') next.scope = SCOPES.find((s) => s === value);
    else next[key] = value;
    this.picker = null;
    this.pickerText = '';
    this.writeQuery(withFilters(q, next));
  }

  // ---- render ----

  protected override render(): TemplateResult {
    const q = this.query;
    const shown = this.shownStates(q);
    const view = listView(this.units, { ...q, states: shown }, this.ui.sort, this.usage);
    return html`
      ${this.renderHead()}
      ${this.currentSort() === 'least-used' && this.usage?.partial === true ? html`<div class="notes partialnote">Partial usage: some calls may be missing</div>` : nothing}
      ${this.notes.length > 0 ? html`<div class="notes">${this.notes.map((n) => html`<div>${n}</div>`)}</div>` : nothing}
      <div class="bar">
        <input class="q" type="text" placeholder="Search, or type:skill is:active plugin:name" .value=${this.ui.line} @input=${(e: Event) => {
          if (e.target instanceof HTMLInputElement) this.onLineInput(e.target.value);
        }} />
        <button class="sortb" title="Change the sort order" @click=${() => {
          this.sortOpen = !this.sortOpen;
          this.requestUpdate();
        }}>⇅ ${SORTS.find((s) => s.id === view.sort)?.label ?? ''} ▾</button>
        ${this.sortOpen ? this.renderSortMenu() : nothing}
      </div>
      <div class="bar">
        ${KIND_CHIPS.map((c) => {
          const on = c.kind === 'all' ? q.kinds.length === 0 : q.kinds.includes(c.kind);
          return html`<button class="chip ${on ? 'on' : ''}" data-chip="kind:${c.kind}" title="Show ${c.label.toLowerCase()} only" @click=${() => { this.toggleKind(c.kind); }}>${c.label} <span class="n">${view.counts.kinds[c.kind]}</span></button>`;
        })}
        <span class="sep">|</span>
        ${STATE_CHIPS.map((c) => html`<button class="chip ${shown.includes(c.state) ? 'on' : ''}" data-chip="state:${c.state}" title="Show or hide ${c.label.toLowerCase()} items" @click=${() => { this.toggleState(c.state); }}>${c.label} <span class="n">${view.counts.states[c.state]}</span></button>`)}
        <span class="sep">|</span>
        ${this.renderPickerChip('plugin', 'plugin', q.plugin)} ${this.renderPickerChip('marketplace', 'marketplace', q.marketplace)} ${this.renderPickerChip('scope', 'scope', q.scope)}
        ${this.picker === null ? nothing : this.renderPicker(this.picker)}
      </div>
      ${view.favorites.length > 0 ? this.renderShelf(view.favorites) : nothing}
      ${view.favorites.length > 0 && view.rest.length > 0 ? html`<div class="grp">Everything else</div>` : nothing}
      ${repeat(view.rest.slice(0, this.rowLimit), (row) => row.unit.id, (row) => this.renderRow(row))}
      ${view.rest.length > this.rowLimit ? html`<button class="btn more" title="Show more rows" @click=${() => {
        this.rowLimit += ROW_PAGE;
        this.requestUpdate();
      }}>Show more (${view.rest.length - this.rowLimit})</button>` : nothing}
      ${view.favorites.length === 0 && view.rest.length === 0 ? html`<div class="empty">Nothing matches.</div>` : nothing}
    `;
  }

  private renderHead(): TemplateResult {
    return html`<div class="head">
      <span>Repository</span>
      <select class="repo" @change=${(e: Event) => {
        if (e.target instanceof HTMLSelectElement) this.post({ type: 'repo', repo: e.target.value === '' ? null : e.target.value });
      }}>
        <option value="" ?selected=${this.repo === null}>No repository</option>
        ${this.repos.map((r) => html`<option value=${r} ?selected=${r === this.repo}>${r}</option>`)}
      </select>
      <button class="btn" data-act="add-repo" title="Add a repository folder to the list" @click=${() => { this.post({ type: 'add-repo' }); }}>Add folder…</button>
      <button class="btn" data-act="refresh" title="Read plugins, skills and settings again" @click=${() => { this.post({ type: 'refresh' }); }}>Refresh</button>
      ${this.refreshedAt > 0 ? html`<span>refreshed ${new Date(this.refreshedAt).toLocaleTimeString()}</span>` : nothing}
      ${this.usage === null ? html`<button class="btn" data-act="import-usage" title="Count past skill, agent and MCP use from your session files" @click=${() => { this.post({ type: 'import-usage' }); }}>Import usage</button>` : this.usage.partial ? html`<span>usage: partial</span>` : nothing}
      <button class="docs" type="button" data-act="docs" title=${DOCS_WORDS.name} aria-label=${DOCS_WORDS.name} @click=${() => { this.post({ type: 'open-docs', section: 'context' }); }}>${DOCS_WORDS.label}</button>
    </div>`;
  }

  private renderSortMenu(): TemplateResult {
    return html`<div class="menu sortmenu">
      ${SORTS.map((s) => html`<button class="opt ${s.id === this.currentSort() ? 'sel' : ''}" data-sort=${s.id} title="Sort by ${s.label}" @click=${() => {
        this.sortOpen = false;
        this.setUi({ sort: s.id });
      }}>${s.label} ${s.needsUsage && this.usage === null ? html`<small>${NEEDS_USAGE}</small>` : nothing}</button>`)}
    </div>`;
  }

  private currentSort(): SortId {
    const q = this.query;
    return this.ui.sort ?? (q.text.trim() === '' ? 'az' : 'best');
  }

  private renderPickerChip(key: PickerKey, label: string, value: string | undefined): TemplateResult {
    return html`<button class="chip ${value === undefined ? '' : 'on'}" data-picker=${key} title="Filter by ${key}" @click=${() => {
      this.picker = this.picker === key ? null : key;
      this.pickerText = '';
      this.requestUpdate();
    }}>${value === undefined ? label : `${label}: ${value}`} ▾</button>`;
  }

  private pickerOptions(key: PickerKey): string[] {
    if (key === 'scope') return [...SCOPES];
    const values = new Set<string>();
    for (const u of this.units) {
      if (key === 'plugin' && u.kind === 'plugin') values.add(u.name);
      if (key === 'marketplace' && u.marketplace !== undefined) values.add(u.marketplace);
    }
    return [...values].sort();
  }

  private renderPicker(key: PickerKey): TemplateResult {
    const needle = this.pickerText.toLowerCase();
    const matching = this.pickerOptions(key).filter((o) => o.toLowerCase().includes(needle));
    const capped = needle === '' && matching.length > PICKER_CAP;
    const options = capped ? matching.slice(0, PICKER_CAP) : matching;
    return html`<div class="picker">
      <input type="text" placeholder="Filter ${key}" .value=${this.pickerText} @input=${(e: Event) => {
        if (e.target instanceof HTMLInputElement) {
          this.pickerText = e.target.value;
          this.requestUpdate();
        }
      }} />
      <button class="clr opt-any" title="Remove the ${key} filter" @click=${() => { this.setFilter(key, undefined); }}>Any ${key}</button>
      ${options.map((o) => html`<button class="opt" title="Filter by ${key} ${o}" @click=${() => { this.setFilter(key, o); }}>${o}</button>`)}
      ${capped ? html`<div class="hint">${matching.length - PICKER_CAP} more… type to filter</div>` : nothing}
    </div>`;
  }

  private renderShelf(rows: readonly Row[]): TemplateResult {
    const open = this.ui.favoritesOpen;
    return html`<button class="favh" title="Show or hide your favorites" @click=${() => { this.setUi({ favoritesOpen: !open }); }}>${open ? '▾' : '▸'} ★ Favorites (${rows.length})</button>
      ${open ? html`<div class="shelf">${rows.map((row) => this.renderRow(row))}</div>` : nothing}`;
  }

  private renderRow(row: Row): TemplateResult {
    const u = row.unit;
    const expanded = this.ui.expanded === u.id;
    return html`<div class="row ${u.installed && u.effective !== true ? 'inactive' : ''} ${this.busy.has(u.id) ? 'busy' : ''}" data-id=${u.id}>
      <div class="l1" @click=${() => { this.setUi({ expanded: expanded ? null : u.id }); }}>
        <button class="star ${u.favorite ? '' : 'off'}" title=${u.favorite ? 'Remove from favorites' : 'Add to favorites'} @click=${stop(() => { this.post({ type: 'favorite', unitId: u.id }); })}>${u.favorite ? '★' : '☆'}</button>
        <span class="kind k-${u.kind}">${u.kind}</span>
        <span class="tgl" tabindex="0" role="button" title="Show or hide the details" aria-expanded=${expanded ? 'true' : 'false'} @keydown=${(e: KeyboardEvent) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          this.setUi({ expanded: expanded ? null : u.id });
        }}>
          <span class="name">${u.name}</span>${this.renderBlockedTag(u)}
          <span class="via">${viaOf(u)}</span>
          <span class="sp"></span>
          <span class="metric">${row.metric}</span>
        </span>
        <span class="cost">${u.cost !== undefined ? formatTokens(u.cost) : u.detailsError === true ? 'details unavailable' : u.installed ? '—' : ''}</span>
        ${this.renderRowState(u)}
        ${this.renderControl(u)}
      </div>
      ${this.pending?.unitId === u.id ? this.renderConfirm(u, this.pending) : nothing}
      ${this.undoing === u.id ? this.renderUndoConfirm(u) : nothing}
      ${expanded ? this.renderDetail(u) : nothing}
    </div>`;
  }

  /** "saving…" while the host writes, else the result of the last click. */
  private renderRowState(u: Unit): TemplateResult | typeof nothing {
    if (this.busy.has(u.id)) return html`<span class="saving">saving…</span>`;
    const note = this.rowNotes.get(u.id);
    return note === undefined ? nothing : html`<span class="rownote ${note.kind}">${note.text}</span>`;
  }

  private renderControl(u: Unit): TemplateResult {
    if (!u.installed) {
      return html`<button class="add" title="Install ${u.name}. You choose the scope first." @click=${stop(() => {
        this.pending = { unitId: u.id, scope: 'user' };
        this.requestUpdate();
      })}>+ Add</button>`;
    }
    if (u.switchable === 'plugin-only' && u.block === undefined) {
      return html`<span class="only" title="Turn it off with its plugin" @click=${stop(() => { this.showPlugin(u); })}><span class="sw locked ${u.effective === true ? 'on' : ''}"></span><span>only with its plugin: ${u.plugin ?? ''}</span></span>`;
    }
    const scopes = html`<span class="st">${this.scopesOf(u).map((s) => this.renderScope(u, s, 'row'))}</span>`;
    const undo = this.renderUndo(u);
    return u.block === undefined ? html`${scopes}${undo}` : html`${this.renderPluginLink(u)}${scopes}${undo}`;
  }

  /** The quiet "Undo row" link, only on a row whose scopes changed since the panel opened. */
  private renderUndo(u: Unit): TemplateResult | typeof nothing {
    if ((this.undoMap[u.id] ?? []).length === 0) return nothing;
    return html`<button class="undo" data-act="undo" title=${UNDO_TIP} aria-label=${`Undo row ${u.name}. ${UNDO_TIP}`} @click=${stop(() => {
      this.menu = null;
      this.undoing = u.id;
      this.requestUpdate();
    })}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>Undo row</button>`;
  }

  private renderUndoConfirm(u: Unit): TemplateResult {
    const changes = this.undoMap[u.id] ?? [];
    const words = u.block === undefined ? VALUE_WORD : BLOCK_WORD;
    const line = (c: UndoChange): string => `${SCOPE_TITLES[c.scope]}: ${words[c.from]} → ${words[c.to]} (${this.fileOf(c.scope)})${c.cannot === undefined ? '' : `. Cannot restore: ${c.cannot}`}`;
    return html`<div class="confirm undoing">
      <div>This undoes every change to <b>${u.name}</b> since the panel opened, not only the last one.</div>
      ${changes.map((c) => html`<div class="change">${line(c)}</div>`)}
      <div class="acts">
        <button class="btn pri go" ?disabled=${changes.every((c) => c.cannot !== undefined)} title="Writes these values back to their files." @click=${stop(() => {
          this.undoing = null;
          this.clearNote(u.id);
          this.post({ type: 'undo', unitId: u.id, repo: this.repo });
          this.requestUpdate();
        })}>Undo row</button>
        <button class="btn cancel" title="Closes this box. Changes nothing." @click=${stop(() => {
          this.undoing = null;
          this.requestUpdate();
        })}>Cancel</button>
      </div>
    </div>`;
  }

  /** The small link of a plugin skill that jumps to its plugin row. */
  private renderPluginLink(u: Unit): TemplateResult {
    return html`<a class="plink" role="button" tabindex="0" title="The skill turns on and off with its plugin. Click to show the plugin." @click=${stop(() => { this.showPlugin(u); })} @keydown=${(e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      this.showPlugin(u);
    }}>with its plugin: ${u.plugin ?? ''}</a>`;
  }

  /** The "blocked" tag after a plugin skill's name: some scope holds the rule and the plugin is not off. */
  private renderBlockedTag(u: Unit): TemplateResult | typeof nothing {
    if (u.block === undefined || !Object.values(u.block).includes('off')) return nothing;
    const parent = this.units.find((p) => p.kind === 'plugin' && p.name === u.plugin && p.marketplace === u.marketplace);
    if (parent?.effective === false) return nothing;
    return html`<span class="tag-blocked" title=${BLOCK_TIP}>blocked</span>`;
  }

  /** The scopes a row shows: the ones it has. With no repository the host sends no P or L, so they show for kinds that can have them. */
  private scopesOf(u: Unit): ScopeName[] {
    const noRepoScopes = this.repo === null && u.kind !== 'mcp';
    const inView = u.block ?? u.segments;
    return SCOPES.filter((s) => inView[s] !== undefined || (noRepoScopes && s !== 'user'));
  }

  private optionContext(u: Unit, s: ScopeName): OptionContext {
    const fileError = this.scopeErrors[s];
    return { hasRepo: this.repo !== null, busy: this.busy.has(u.id), userFile: this.userFile, ...(fileError === undefined ? {} : { fileError }) };
  }

  /** The settings file of a scope as shown: the user file comes from the host. */
  private fileOf(s: ScopeName): string {
    return s === 'user' ? this.userFile : SCOPE_FILES[s];
  }

  /** One scope button with its menu. The button never disables: the menu always opens and says why an item is refused. */
  private renderScope(u: Unit, s: ScopeName, where: OpenMenu['where']): TemplateResult {
    const seg: Seg = (u.block ?? u.segments)[s] ?? 'unset';
    const blocked = u.block !== undefined && seg === 'off';
    const ctx = this.optionContext(u, s);
    const options = scopeOptions(u, s, ctx);
    const open = this.menu?.unitId === u.id && this.menu.scope === s && this.menu.where === where;
    const label = where === 'detail' ? SCOPE_TITLES[s] : LETTER[s];
    const text = [label, blocked ? BLOCK_ICON.off : SEG_ICON[seg], '▾'].filter((part) => part !== '').join(' ');
    const word = blocked ? 'blocked' : SEG_WORD[seg];
    const file = where === 'detail' ? ` File: ${this.fileOf(s)}.` : '';
    const title = `${SCOPE_TITLES[s]}: ${word}. Applies ${SCOPE_REACH[s]}.${file} Click to change.`;
    const refused = options.every((o) => o.refusal !== undefined);
    return html`<span class="seg"><button class=${refused ? `${seg} dis` : seg} data-scope=${s} data-where=${ifDefined(where === 'detail' ? 'detail' : undefined)} aria-haspopup="menu" aria-expanded=${open ? 'true' : 'false'} title=${title} aria-label=${title} @click=${stop(() => {
      if (open) this.closeMenu(false);
      else this.openMenu({ unitId: u.id, scope: s, where });
    })}>${text}</button>${open ? this.renderMenu(u, s, options, ctx) : nothing}</span>`;
  }

  private renderMenu(u: Unit, s: ScopeName, options: readonly ScopeOption[], ctx: OptionContext): TemplateResult {
    return html`<div class="smenu" role="menu" @click=${stop(() => undefined)}>${options.map((option) => {
      const { does, why } = describeOption(u, s, option, ctx);
      const tip = why === undefined ? does : `${does} Not available: ${why}`;
      const label = (u.block === undefined ? ITEM_LABEL : BLOCK_LABEL)[option.target];
      const icon = (u.block === undefined ? ITEM_ICON : BLOCK_ICON)[option.target];
      return html`<div class="mi" role="menuitemradio" data-target=${option.target} aria-checked=${option.current ? 'true' : 'false'} aria-disabled=${option.refusal === undefined ? 'false' : 'true'} tabindex="0" aria-label=${`${label}. ${tip}`} @click=${stop(() => { this.pick(u, s, option); })} @keydown=${(e: KeyboardEvent) => { this.onItemKey(e, () => { this.pick(u, s, option); }); }}><span class="ic">${icon}</span><span class="lb">${label}</span>${option.current ? html`<span class="tag">current</span>` : nothing}<span class="info" tabindex="0" data-tip=${tip} @click=${stop(() => undefined)}>ⓘ</span></div>`;
    })}</div>`;
  }

  private openMenu(menu: OpenMenu): void {
    this.menu = menu;
    this.requestUpdate();
    void this.updateComplete.then(() => {
      const items = [...this.querySelectorAll('.smenu .mi')];
      const first = items.find((i) => i.getAttribute('aria-checked') === 'true') ?? items[0];
      if (first instanceof HTMLElement) first.focus();
    });
  }

  /** `refocus`: put the focus back on the button, for a keyboard user. */
  private closeMenu(refocus: boolean): void {
    const closed = this.menu;
    this.menu = null;
    this.requestUpdate();
    if (!refocus || closed === null) return;
    void this.updateComplete.then(() => {
      const row = [...this.querySelectorAll('.row')].find((r) => r instanceof HTMLElement && r.dataset['id'] === closed.unitId);
      const button = [...(row?.querySelectorAll('button[data-scope]') ?? [])].find((b) => b instanceof HTMLElement && b.dataset['scope'] === closed.scope && (b.dataset['where'] ?? 'row') === closed.where);
      if (button instanceof HTMLElement) button.focus();
    });
  }

  /** A refused item stays in the menu. The current value only closes it. */
  private pick(u: Unit, s: ScopeName, option: ScopeOption): void {
    if (option.refusal !== undefined) return;
    this.closeMenu(true);
    if (option.current) return;
    this.clearNote(u.id);
    this.post({ type: 'set', unitId: u.id, scope: s, target: option.target, repo: this.repo });
  }

  private onItemKey(e: KeyboardEvent, pick: () => void): void {
    const item = e.currentTarget;
    if (e.target !== item || !(item instanceof Element)) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? item.nextElementSibling : item.previousElementSibling;
      if (next instanceof HTMLElement) next.focus();
    }
  }

  /** Expands the plugin a part belongs to and scrolls to it, when it is in the list. */
  private showPlugin(part: Unit): void {
    const parent = this.units.find((p) => p.kind === 'plugin' && p.name === part.plugin && p.marketplace === part.marketplace);
    if (parent === undefined) return;
    this.setUi({ expanded: parent.id });
    void this.updateComplete.then(() => {
      const row = [...this.querySelectorAll('.row')].find((r) => r instanceof HTMLElement && r.dataset['id'] === parent.id);
      row?.scrollIntoView({ block: 'nearest' });
    });
  }

  private renderConfirm(u: Unit, pending: Pending): TemplateResult {
    const command = commandLine('install', pluginIdOf(u), pending.scope);
    return html`<div class="confirm">
      <div>Install <b>${u.name}</b> at which scope?</div>
      <div class="choices">${SCOPES.map((s) => html`<button class=${s === pending.scope ? 'sel' : ''} data-add-scope=${s} ?disabled=${this.repo === null && s !== 'user'} title="${ADD_CHOICE[s]}: ${this.fileOf(s)}" @click=${() => {
        this.pending = { unitId: u.id, scope: s };
        this.requestUpdate();
      }}>${ADD_CHOICE[s]} <span class="via">${this.fileOf(s)}</span></button>`)}</div>
      <div class="cmd">${command}</div>
      <div class="via">Repository: ${repoName(pending.scope, this.repo)}</div>
      <div class="acts">
        <button class="btn pri go" title="Run ${command}" @click=${() => {
          this.pending = null;
          this.post({ type: 'add', unitId: u.id, scope: pending.scope, repo: this.repo });
          this.requestUpdate();
        }}>Install</button>
        <button class="btn cancel" title="Close this without installing" @click=${() => {
          this.pending = null;
          this.requestUpdate();
        }}>Cancel</button>
      </div>
    </div>`;
  }

  /** The page of a plugin, or of the plugin a part belongs to. The host looks the URL up. */
  private renderWeb(u: Unit): TemplateResult | typeof nothing {
    const url = webFor(u, this.units);
    if (url === undefined) return nothing;
    const label = u.kind === 'plugin' ? 'Learn more:' : `Learn more (plugin ${u.plugin ?? ''}):`;
    return html`<div class="web"><span class="wl">${label}</span> <button class="wlink" data-act="open-link" title=${`Opens ${url} in your browser.`} @click=${stop(() => { this.post({ type: 'open-link', unitId: u.id }); })}><span class="wu">${url.replace(/^https:\/\//, '')}</span> ↗</button></div>`;
  }

  private renderDetail(u: Unit): TemplateResult {
    const parts = u.kind === 'plugin' && u.installed ? this.units.filter((p) => p.plugin === u.name && p.marketplace === u.marketplace) : [];
    const hooks = u.kind === 'plugin' && u.installed ? (u.hooks ?? []) : [];
    const scopes = u.installed && (u.switchable !== 'plugin-only' || u.block !== undefined) ? this.scopesOf(u) : [];
    return html`<div class="detail">
      <div class="desc">${u.description === '' ? 'No description.' : u.description}</div>
      ${this.renderWeb(u)}
      ${u.kind === 'plugin' && !u.installed ? html`<div class="via">Parts are listed after install.</div>` : nothing}
      ${u.detailsError === true ? html`<div class="via">Parts unavailable: details failed</div>` : nothing}
      ${scopes.length > 0
        ? html`<h5>Scopes · ${this.repo ?? 'no repository'}</h5>
            <div class="sline">${scopes.map((s) => this.renderScope(u, s, 'detail'))}</div>`
        : nothing}
      ${u.block !== undefined ? html`<div class="via">${this.renderPluginLink(u)}</div>` : nothing}
      ${parts.length + hooks.length > 0
        ? html`<h5>Parts</h5><ul class="parts">${parts.map((p) => html`<li><span class="kind k-${p.kind}">${p.kind}</span> <span class="name">${p.name}</span> <span class="pc">${p.cost === undefined ? '—' : formatTokens(p.cost)}</span></li>`)}${hooks.map((h) => html`<li><span class="kind k-hook">hook</span> <span class="name">${h}</span></li>`)}</ul>`
        : nothing}
      <h5>Usage</h5>
      <div class="usage">${this.usage === null ? `Usage: ${NEEDS_USAGE}` : `${String(callsFor(u, this.units, this.usage))} calls in 30 days${this.usage.partial ? ' (partial)' : ''}`}</div>
    </div>`;
  }
}

if (!customElements.get('herd-context-catalog')) customElements.define('herd-context-catalog', CatalogView);
