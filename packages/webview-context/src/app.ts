import { defaultStates, formatQuery, listView, parseQuery, type Kind, type Query, type Row, type ScopeName, type Seg, type SortId, type StateChip, type Unit, type Usage } from '@herd/context-model';
import { isRecord, str } from '@herd/model';
import { html, LitElement, nothing, type TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { DEFAULT_UI, parseToWebview, type CatalogUi, type ClearPlace, type FromWebview } from './messages.js';

const SCOPES: readonly ScopeName[] = ['user', 'project', 'local'];
const SPECIFIC_FIRST: readonly ScopeName[] = ['local', 'project', 'user'];
const LETTER: Readonly<Record<ScopeName, string>> = { user: 'U', project: 'P', local: 'L' };
const SCOPE_TITLE: Readonly<Record<ScopeName, string>> = { user: 'User', project: 'Project', local: 'Local' };
const SEG_ICON: Readonly<Record<Seg, string>> = { on: '✓', off: '✕', unset: '–', locked: '•' };
const SCOPE_REACH: Readonly<Record<ScopeName, string>> = { user: 'everywhere', project: 'for this repository, everyone', local: 'for this repository, just you' };
const SCOPE_FILE: Readonly<Record<ScopeName, string>> = { user: '~/.claude/settings.json', project: '.claude/settings.json', local: '.claude/settings.local.json' };
const SCOPE_NAME: Readonly<Record<ScopeName, string>> = { user: 'user (everywhere)', project: 'project (this repository, everyone)', local: 'local (this repository, just me)' };
const ADD_CHOICE: Readonly<Record<ScopeName, string>> = { user: 'User (everywhere)', project: 'This repository, for everyone', local: 'This repository, just for me' };
const NO_REPO = 'Open a folder to use project and local scopes';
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

/** The repository a confirm acts in: its folder name, or all repositories for user scope. */
function repoName(scope: ScopeName, repo: string | null): string {
  if (scope === 'user' || repo === null) return 'all repositories';
  return repo.split(/[\\/]/).filter((p) => p !== '').at(-1) ?? repo;
}

interface Moving {
  readonly unitId: string;
  readonly from: ScopeName;
  readonly to: ScopeName;
}

interface Clearing {
  readonly unitId: string;
  /** null while the host looks for places. */
  readonly places: readonly ClearPlace[] | null;
  readonly notes: readonly string[];
  readonly checked: ReadonlySet<number>;
}

/** Mirrors `commandText` in @herd/claude-cli (node-only, so not imported here). */
function commandLine(verb: 'install' | 'uninstall', id: string, scope: ScopeName): string {
  return `claude plugin ${verb} ${id} --scope ${scope}`;
}

const pluginIdOf = (u: Unit): string => u.id.replace(/^plugin:/, '');

function placeLabel(p: ClearPlace): string {
  const where = p.repo === null ? '' : ` · ${p.repo}`;
  const state = p.installed ? 'installed' : `named in settings (${p.enabled === true ? 'on' : 'off'})`;
  return `${LETTER[p.scope]} ${p.scope}${where}: ${state}`;
}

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

function deciding(unit: Unit): ScopeName | undefined {
  return SPECIFIC_FIRST.find((s) => {
    const seg = unit.segments[s];
    return seg !== undefined && seg !== 'unset';
  });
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
  private moving: Moving | null = null;
  private clearing: Clearing | null = null;
  private lineTimer: number | undefined;
  private rowLimit = ROW_PAGE;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override disconnectedCallback(): void {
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
          this.moving = null;
        }
        // The host forgets its Clear lists on every reload and write, so any data closes the open one.
        this.clearing = null;
        this.units = message.units;
        this.usage = message.usage;
        this.repos = message.repos;
        this.repo = message.repo;
        this.notes = message.notes;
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
      case 'places':
        // Only the answer for the open Clear list.
        if (this.clearing?.unitId !== message.unitId) return;
        this.clearing = { unitId: message.unitId, places: message.places, notes: message.notes, checked: new Set() };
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
        <button class="sortb" @click=${() => {
          this.sortOpen = !this.sortOpen;
          this.requestUpdate();
        }}>⇅ ${SORTS.find((s) => s.id === view.sort)?.label ?? ''} ▾</button>
        ${this.sortOpen ? this.renderSortMenu() : nothing}
      </div>
      <div class="bar">
        ${KIND_CHIPS.map((c) => {
          const on = c.kind === 'all' ? q.kinds.length === 0 : q.kinds.includes(c.kind);
          return html`<button class="chip ${on ? 'on' : ''}" data-chip="kind:${c.kind}" @click=${() => { this.toggleKind(c.kind); }}>${c.label} <span class="n">${view.counts.kinds[c.kind]}</span></button>`;
        })}
        <span class="sep">|</span>
        ${STATE_CHIPS.map((c) => html`<button class="chip ${shown.includes(c.state) ? 'on' : ''}" data-chip="state:${c.state}" @click=${() => { this.toggleState(c.state); }}>${c.label} <span class="n">${view.counts.states[c.state]}</span></button>`)}
        <span class="sep">|</span>
        ${this.renderPickerChip('plugin', 'plugin', q.plugin)} ${this.renderPickerChip('marketplace', 'marketplace', q.marketplace)} ${this.renderPickerChip('scope', 'scope', q.scope)}
        ${this.picker === null ? nothing : this.renderPicker(this.picker)}
      </div>
      ${view.favorites.length > 0 ? this.renderShelf(view.favorites) : nothing}
      ${view.favorites.length > 0 && view.rest.length > 0 ? html`<div class="grp">Everything else</div>` : nothing}
      ${repeat(view.rest.slice(0, this.rowLimit), (row) => row.unit.id, (row) => this.renderRow(row))}
      ${view.rest.length > this.rowLimit ? html`<button class="btn more" @click=${() => {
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
      <button class="btn" data-act="add-repo" @click=${() => { this.post({ type: 'add-repo' }); }}>Add folder…</button>
      <button class="btn" data-act="refresh" @click=${() => { this.post({ type: 'refresh' }); }}>Refresh</button>
      ${this.refreshedAt > 0 ? html`<span>refreshed ${new Date(this.refreshedAt).toLocaleTimeString()}</span>` : nothing}
      ${this.usage === null ? html`<button class="btn" data-act="import-usage" @click=${() => { this.post({ type: 'import-usage' }); }}>Import usage</button>` : this.usage.partial ? html`<span>usage: partial</span>` : nothing}
    </div>`;
  }

  private renderSortMenu(): TemplateResult {
    return html`<div class="menu sortmenu">
      ${SORTS.map((s) => html`<button class="opt ${s.id === this.currentSort() ? 'sel' : ''}" data-sort=${s.id} @click=${() => {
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
    return html`<button class="chip ${value === undefined ? '' : 'on'}" data-picker=${key} @click=${() => {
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
      <button class="clr opt-any" @click=${() => { this.setFilter(key, undefined); }}>Any ${key}</button>
      ${options.map((o) => html`<button class="opt" @click=${() => { this.setFilter(key, o); }}>${o}</button>`)}
      ${capped ? html`<div class="hint">${matching.length - PICKER_CAP} more… type to filter</div>` : nothing}
    </div>`;
  }

  private renderShelf(rows: readonly Row[]): TemplateResult {
    const open = this.ui.favoritesOpen;
    return html`<button class="favh" @click=${() => { this.setUi({ favoritesOpen: !open }); }}>${open ? '▾' : '▸'} ★ Favorites (${rows.length})</button>
      ${open ? html`<div class="shelf">${rows.map((row) => this.renderRow(row))}</div>` : nothing}`;
  }

  private renderRow(row: Row): TemplateResult {
    const u = row.unit;
    const expanded = this.ui.expanded === u.id;
    const stop = (fn: () => void) => (e: Event): void => {
      e.stopPropagation();
      fn();
    };
    return html`<div class="row ${u.installed && u.effective !== true ? 'inactive' : ''} ${this.busy.has(u.id) ? 'busy' : ''}" data-id=${u.id}>
      <div class="l1" @click=${() => { this.setUi({ expanded: expanded ? null : u.id }); }}>
        <button class="star ${u.favorite ? '' : 'off'}" title="Favorite" @click=${stop(() => { this.post({ type: 'favorite', unitId: u.id }); })}>${u.favorite ? '★' : '☆'}</button>
        <span class="kind k-${u.kind}">${u.kind}</span>
        <span class="tgl" tabindex="0" role="button" aria-expanded=${expanded ? 'true' : 'false'} @keydown=${(e: KeyboardEvent) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          this.setUi({ expanded: expanded ? null : u.id });
        }}>
          <span class="name">${u.name}</span>
          <span class="via">${viaOf(u)}</span>
          <span class="sp"></span>
          <span class="metric">${row.metric}</span>
        </span>
        <span class="cost">${u.cost !== undefined ? formatTokens(u.cost) : u.detailsError === true ? 'details unavailable' : u.installed ? '—' : ''}</span>
        ${this.renderRowState(u)}
        ${this.renderControl(u, stop)}
      </div>
      ${this.pending?.unitId === u.id ? this.renderConfirm(u, this.pending) : nothing}
      ${expanded ? this.renderDetail(u) : nothing}
    </div>`;
  }

  /** "saving…" while the host writes, else the result of the last click. */
  private renderRowState(u: Unit): TemplateResult | typeof nothing {
    if (this.busy.has(u.id)) return html`<span class="saving">saving…</span>`;
    const note = this.rowNotes.get(u.id);
    return note === undefined ? nothing : html`<span class="rownote ${note.kind}">${note.text}</span>`;
  }

  private renderControl(u: Unit, stop: (fn: () => void) => (e: Event) => void): TemplateResult {
    if (!u.installed) {
      return html`<button class="add" @click=${stop(() => {
        this.pending = { unitId: u.id, scope: 'user' };
        this.requestUpdate();
      })}>+ Add</button>`;
    }
    if (u.switchable === 'plugin-only') {
      return html`<span class="only" title="Turn it off with its plugin" @click=${stop(() => { this.showPlugin(u); })}><span class="sw locked ${u.effective === true ? 'on' : ''}"></span><span>only with its plugin: ${u.plugin ?? ''}</span></span>`;
    }
    const decides = deciding(u);
    const busy = this.busy.has(u.id);
    // With no repository the host sends no P or L; show them disabled for kinds that can have them.
    const noRepoScopes = this.repo === null && u.kind !== 'mcp';
    return html`<span class="st">${SCOPES.filter((s) => u.segments[s] !== undefined || (noRepoScopes && s !== 'user')).map((s) => {
      const seg = u.segments[s] ?? 'unset';
      const noRepo = this.repo === null && s !== 'user';
      const readOnly = u.switchable === 'read-only';
      const disabled = readOnly || noRepo || seg === 'locked' || busy;
      const next = seg === 'on' ? 'off' : seg === 'off' ? 'on' : u.effective === false ? 'on' : 'off';
      const base = readOnly
        ? (u.readOnlyReason ?? '')
        : noRepo
          ? NO_REPO
          : `${SCOPE_NAME[s]}, ${SCOPE_FILE[s]}: ${seg === 'locked' ? 'set to a value Context does not change' : seg === 'unset' ? 'not set' : seg}.${decides === s ? ' This scope decides.' : ''}`;
      const title = disabled ? base : `${base} Click: turn ${next} ${SCOPE_REACH[s]}.`;
      return html`<button class=${seg} data-scope=${s} title=${title} aria-label=${title} ?disabled=${disabled} @click=${stop(() => {
        this.clearNote(u.id);
        this.post({ type: 'toggle', unitId: u.id, scope: s });
        this.requestUpdate();
      })}>${LETTER[s]} ${SEG_ICON[seg]}</button>`;
    })}</span>`;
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
      <div class="choices">${SCOPES.map((s) => html`<button class=${s === pending.scope ? 'sel' : ''} data-add-scope=${s} ?disabled=${this.repo === null && s !== 'user'} title=${SCOPE_FILE[s]} @click=${() => {
        this.pending = { unitId: u.id, scope: s };
        this.requestUpdate();
      }}>${ADD_CHOICE[s]} <span class="via">${SCOPE_FILE[s]}</span></button>`)}</div>
      <div class="cmd">${command}</div>
      <div class="via">Repository: ${repoName(pending.scope, this.repo)}</div>
      <div class="acts">
        <button class="btn pri go" @click=${() => {
          this.pending = null;
          this.post({ type: 'add', unitId: u.id, scope: pending.scope, repo: this.repo });
          this.requestUpdate();
        }}>Install</button>
        <button class="btn cancel" @click=${() => {
          this.pending = null;
          this.requestUpdate();
        }}>Cancel</button>
      </div>
    </div>`;
  }

  private renderDetail(u: Unit): TemplateResult {
    const parts = u.kind === 'plugin' && u.installed ? this.units.filter((p) => p.plugin === u.name && p.marketplace === u.marketplace) : [];
    const hooks = u.kind === 'plugin' && u.installed ? (u.hooks ?? []) : [];
    const setScopes = SCOPES.filter((s) => {
      const seg = u.segments[s];
      return seg === 'on' || seg === 'off';
    });
    const from = setScopes[0];
    const movable = u.kind === 'plugin' && u.installed && u.switchable === 'yes';
    return html`<div class="detail">
      <div class="desc">${u.description === '' ? 'No description.' : u.description}</div>
      ${u.kind === 'plugin' && !u.installed ? html`<div class="via">Parts are listed after install.</div>` : nothing}
      ${u.detailsError === true ? html`<div class="via">Parts unavailable: details failed</div>` : nothing}
      ${u.installed && setScopes.length + SCOPES.filter((s) => u.segments[s] !== undefined).length > 0
        ? html`<h5>Scopes · ${this.repo ?? 'no repository'}</h5>
            <table class="scopes">${SCOPES.filter((s) => u.segments[s] !== undefined).map((s) => html`<tr><td>${LETTER[s]} ${s}</td><td>${SCOPE_FILE[s]}</td><td>${u.segments[s]}</td></tr>`)}</table>`
        : nothing}
      ${parts.length + hooks.length > 0
        ? html`<h5>Parts</h5><ul class="parts">${parts.map((p) => html`<li><span class="kind k-${p.kind}">${p.kind}</span> <span class="name">${p.name}</span> <span class="pc">${p.cost === undefined ? '—' : formatTokens(p.cost)}</span></li>`)}${hooks.map((h) => html`<li><span class="kind k-hook">hook</span> <span class="name">${h}</span></li>`)}</ul>`
        : nothing}
      <h5>Usage</h5>
      <div class="usage">${this.usage === null ? `Usage: ${NEEDS_USAGE}` : `${String(callsFor(u, this.units, this.usage))} calls in 30 days${this.usage.partial ? ' (partial)' : ''}`}</div>
      ${movable
        ? html`<div class="acts">
            ${from === undefined ? nothing : SCOPES.filter((to) => to !== from).map((to) => html`<button class="btn" data-act="move" data-to=${to} title=${`Installs in ${SCOPE_FILE[to]}: ${SCOPE_NAME[to]}. Then removes from ${SCOPE_FILE[from]}.`} ?disabled=${this.repo === null && to !== 'user'} @click=${() => {
              this.moving = { unitId: u.id, from, to };
              this.requestUpdate();
            }}>Move from ${SCOPE_TITLE[from]} to ${SCOPE_TITLE[to]}</button>`)}
            <button class="btn" data-act="clear" @click=${() => {
              this.clearing = { unitId: u.id, places: null, notes: [], checked: new Set() };
              this.post({ type: 'places', unitId: u.id });
              this.requestUpdate();
            }}>Clear from other places</button>
          </div>
          ${this.moving?.unitId === u.id ? this.renderMove(u, this.moving) : nothing}
          ${this.clearing?.unitId === u.id ? this.renderClear(u, this.clearing) : nothing}`
        : nothing}
    </div>`;
  }

  private renderMove(u: Unit, moving: Moving): TemplateResult {
    const id = pluginIdOf(u);
    const { from, to } = moving;
    return html`<div class="confirm moving">
      <div>Move <b>${u.name}</b> from ${SCOPE_NAME[from]} to ${SCOPE_NAME[to]}? It runs:</div>
      <div class="cmd">${commandLine('install', id, to)}</div>
      <div class="via">adds it to ${SCOPE_FILE[to]}</div>
      <div class="cmd">${commandLine('uninstall', id, from)}</div>
      <div class="via">removes it from ${SCOPE_FILE[from]}</div>
      <div class="via">Repository: ${repoName(from === 'user' ? to : from, this.repo)}</div>
      <div class="via">If the install fails, nothing is removed.</div>
      <div class="acts">
        <button class="btn pri go" @click=${() => {
          this.moving = null;
          this.post({ type: 'move', unitId: u.id, from, to, repo: this.repo });
          this.requestUpdate();
        }}>Move</button>
        <button class="btn cancel" @click=${() => {
          this.moving = null;
          this.requestUpdate();
        }}>Cancel</button>
      </div>
    </div>`;
  }

  private renderClear(u: Unit, clearing: Clearing): TemplateResult {
    const close = (): void => {
      this.clearing = null;
      this.requestUpdate();
    };
    const list = clearing.places;
    if (list === null) {
      return html`<div class="confirm clearing"><div>Looking for ${u.name} in every repository…</div><div class="acts"><button class="btn cancel" @click=${close}>Cancel</button></div></div>`;
    }
    const toggleBox = (i: number): void => {
      const checked = new Set(clearing.checked);
      if (checked.has(i)) checked.delete(i);
      else checked.add(i);
      this.clearing = { ...clearing, checked };
      this.requestUpdate();
    };
    return html`<div class="confirm clearing">
      <div>Clear <b>${u.name}</b> from the places you check:</div>
      ${list.length === 0 ? html`<div class="via">Not installed or set anywhere the catalog knows.</div>` : nothing}
      <div class="places">${list.map((p, i) => html`<label class="place">
          <input type="checkbox" data-place=${String(i)} .checked=${clearing.checked.has(i)} @change=${() => { toggleBox(i); }} />
          <span>${placeLabel(p)}</span>
        </label>
        <div class="cmd">${p.action}</div>`)}</div>
      ${clearing.notes.map((n) => html`<div class="via note">${n}</div>`)}
      <div class="acts">
        <button class="btn pri go" ?disabled=${clearing.checked.size === 0} @click=${() => {
          const places = list.filter((_, i) => clearing.checked.has(i)).map((p) => ({ scope: p.scope, repo: p.repo }));
          this.clearing = null;
          this.post({ type: 'clear', unitId: u.id, places });
          this.requestUpdate();
        }}>Clear checked</button>
        <button class="btn cancel" @click=${close}>Cancel</button>
      </div>
    </div>`;
  }
}

if (!customElements.get('herd-context-catalog')) customElements.define('herd-context-catalog', CatalogView);
