import { randomBytes } from 'node:crypto';
import { basename, join } from 'node:path';
import type { Exec, ScopeName } from '@herd/claude-cli';
import type { Usage } from '@herd/context-model';
import { parseFromWebview, type FromWebview, type PlaceRef, type ToWebview } from '@herd/webview-context';
import * as vscode from 'vscode';
import { addPlugin, clearAction, ClearablePlaces, clearPlaces, movePlugin, places, pluginTarget, resultLines, sameDialogRepo, toggle, WriteTracker } from './actions.js';
import { dataMessage, type DataMessage } from './data-message.js';
import { load } from './loader.js';
import { chooseRepo, herdRepos } from './repos.js';
import type { CatalogStore } from './store.js';
import { importSince, importTranscripts, readUsage } from './usage.js';

export const CATALOG_VIEW_TYPE = 'herd.context';

export interface PanelDeps {
  readonly extensionUri: vscode.Uri;
  readonly store: CatalogStore;
  readonly exec: Exec;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly now: () => number;
  /** One line to the "Herd Context" output channel. */
  readonly log: (line: string) => void;
}

export type { DataMessage };

/** The workspace folder of the active editor, or null when there is none. */
function editorFolder(): string | null {
  const active = vscode.window.activeTextEditor?.document.uri;
  const folder = active === undefined ? undefined : vscode.workspace.getWorkspaceFolder(active);
  return folder?.uri.fsPath ?? null;
}

function workspaceFolders(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
}

/** The catalog in an editor tab. One per window; the second open reveals the first. */
export class CatalogPanel implements vscode.Disposable {
  private static current: CatalogPanel | undefined;

  static show(deps: PanelDeps): CatalogPanel {
    if (CatalogPanel.current !== undefined) {
      CatalogPanel.current.panel.reveal();
      return CatalogPanel.current;
    }
    CatalogPanel.current = new CatalogPanel(deps);
    return CatalogPanel.current;
  }

  static get open(): CatalogPanel | undefined {
    return CatalogPanel.current;
  }

  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private ready = false;
  private generation = 0;
  /** The header picker's choice. `undefined`: none yet, follow the active editor. `null`: user scope only. */
  private choice: string | null | undefined;
  private herd: readonly string[] = [];
  private usage: Usage | null = null;
  private importing = false;
  private latest: DataMessage | undefined;
  private lastRepo: string | null = null;
  private disposed = false;
  /** Writes in flight and the newest write per unit. A second click on a busy unit is ignored. */
  private readonly writes = new WriteTracker();
  /** The places this host computed per unit for the open Clear lists. A clear may only pick from these. */
  private readonly clearable = new ClearablePlaces();
  /** Failed plugin details for this session, by `id@version`. Refresh clears it. */
  private readonly failedDetails = new Map<string, Error>();

  /** The newest data message, for tests. */
  get lastData(): DataMessage | undefined {
    return this.latest;
  }

  private constructor(private readonly deps: PanelDeps) {
    const root = vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview');
    this.panel = vscode.window.createWebviewPanel(CATALOG_VIEW_TYPE, 'Context', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [root],
    });
    this.panel.iconPath = new vscode.ThemeIcon('library');
    this.panel.webview.html = this.html(root);
    this.disposables.push(
      this.panel.onDidDispose(() => {
        this.dispose();
      }),
      this.panel.webview.onDidReceiveMessage((json: unknown) => {
        const message = parseFromWebview(json);
        if (message !== null) void this.handle(message);
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        // No editor (a webview or the output got focus): keep the last repository.
        if (editor === undefined || this.choice !== undefined) return;
        if (this.repoNow() !== this.lastRepo) void this.reload(false);
      }),
    );
    void this.reload(false);
  }

  private repoNow(): string | null {
    return chooseRepo(this.choice, editorFolder(), this.lastRepo, workspaceFolders());
  }

  /** Reads everything again. `force` also re-reads the available-plugin list. */
  async reload(force: boolean): Promise<void> {
    const generation = ++this.generation;
    // A Clear list from before this reload is out of date.
    this.clearable.reset();
    const repo = this.repoNow();
    this.lastRepo = repo;
    const { store, now } = this.deps;
    const current = (): boolean => generation === this.generation;
    const publish = (result: { units: DataMessage['units']; notes: readonly string[]; refreshedAt: number }): void => {
      if (current()) this.sendData(result, repo);
    };
    void herdRepos(this.deps.env).then((roots) => {
      if (!current()) return;
      this.herd = roots;
      if (this.latest !== undefined) this.sendData(this.latest, repo);
    });
    void this.refreshUsage(current, repo);
    try {
      const result = await load({
        exec: this.deps.exec,
        home: this.deps.home,
        repo,
        cache: store.detailsCache(),
        failedDetails: this.failedDetails,
        availableCache: store.availableCache(),
        now,
        favorites: store.favorites(),
        forceRefresh: force,
        onProgress: publish,
      });
      // The memento holds the new value at once, and sendData re-reads store.favorites() on every send,
      // so this publish already shows the moved favorites.
      store.migrateFavorites(result.units.map((u) => u.id));
      publish(result);
    } catch (error) {
      publish({ units: this.latest?.units ?? [], notes: [`Catalog: ${error instanceof Error ? error.message : String(error)}`], refreshedAt: now() });
    }
  }

  /** Reads usage (Herd, else the stored import) and resends the data when it changed. */
  private async refreshUsage(current: () => boolean, repo: string | null): Promise<void> {
    const usage = await readUsage(this.deps.env, this.deps.store, this.deps.now());
    if (!current() || this.disposed) return;
    this.usage = usage;
    if (this.latest !== undefined) this.sendData(this.latest, repo);
  }

  /** Asks first. Then reads the session files once, stores the counts and shows them. */
  private async importUsage(): Promise<void> {
    if (this.importing) return;
    this.importing = true;
    try {
      const picked = await vscode.window.showWarningMessage(
        'Read your Claude session files under ~/.claude/projects once to count past skill, agent and MCP use? The files stay on this machine.',
        { modal: true },
        'Import',
      );
      if (picked !== 'Import') return;
      const now = this.deps.now();
      const counts = await importTranscripts(join(this.deps.home, '.claude', 'projects'), importSince(now));
      this.deps.store.setUsageImport({ counts, importedAt: now });
      if (this.disposed) return;
      await this.reload(false);
    } finally {
      this.importing = false;
    }
  }

  private repoList(repo: string | null): string[] {
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    return [...new Set([...folders, ...this.deps.store.repos(), ...this.herd, ...(repo === null ? [] : [repo])])];
  }

  /** Favorites are read from the store on every send, so one toggled while details load is kept. */
  private sendData(result: { units: DataMessage['units']; notes: readonly string[]; refreshedAt: number }, repo: string | null): void {
    const importedAt = this.usage?.partial === true ? this.deps.store.usageImport()?.importedAt : undefined;
    this.send(dataMessage({ ...result, favorites: this.deps.store.favorites(), usage: this.usage, repos: this.repoList(repo), repo, importedAt }));
  }

  private send(message: ToWebview): void {
    if (message.type === 'data') this.latest = message;
    if (this.ready || message.type === 'ui') void this.panel.webview.postMessage(message);
  }

  /** Handles one message from the webview. Public so tests can send one. */
  async handle(message: FromWebview): Promise<void> {
    const { store } = this.deps;
    switch (message.type) {
      case 'ready':
        this.ready = true;
        void this.panel.webview.postMessage({ type: 'ui', ui: store.ui() } satisfies ToWebview);
        if (this.latest !== undefined) void this.panel.webview.postMessage(this.latest);
        return;
      case 'ui':
        store.setUi(message.ui);
        return;
      case 'favorite': {
        const favorites = store.toggleFavorite(message.unitId);
        if (this.latest !== undefined) {
          const units = this.latest.units.map((u) => ({ ...u, favorite: favorites.includes(u.id) }));
          this.send({ ...this.latest, units });
        }
        return;
      }
      case 'repo':
        // Only a repository the picker offered, or user scope only.
        if (message.repo !== null && !this.repoList(this.lastRepo).includes(message.repo)) return;
        this.choice = message.repo;
        await this.reload(false);
        return;
      case 'add-repo': {
        const picked = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Add repository' });
        const folder = picked?.[0]?.fsPath;
        if (folder === undefined) return;
        store.addRepo(folder);
        this.choice = folder;
        await this.reload(false);
        return;
      }
      case 'refresh':
        await this.reload(true);
        return;
      case 'toggle':
        await this.toggle(message.unitId, message.scope);
        return;
      case 'add':
        await this.add(message.unitId, message.scope, message.repo);
        return;
      case 'move':
        await this.move(message.unitId, message.from, message.to, message.repo);
        return;
      case 'places':
        await this.findPlaces(message.unitId);
        return;
      case 'clear':
        await this.clear(message.unitId, message.places);
        return;
      case 'import-usage':
        await this.importUsage();
        return;
      case 'dropped':
        this.deps.log(`webview dropped a ${message.messageType} message`);
        return;
    }
  }

  /** Posts busy for the unit while `work` runs. Returns the write number with the result. */
  private async whileBusy<T>(unitId: string, work: () => Promise<T>): Promise<{ result: T; write: number }> {
    const write = this.writes.begin(unitId);
    this.clearable.reset();
    this.send({ type: 'busy', unitId, busy: true });
    try {
      return { result: await work(), write };
    } finally {
      if (this.writes.end(unitId, write) && !this.disposed) this.send({ type: 'busy', unitId, busy: false });
    }
  }

  /** Shows the result of a click on the row itself. */
  private note(unitId: string, kind: 'ok' | 'error', text: string): void {
    this.send({ type: 'note', unitId, kind, text });
  }

  /** Flips one scope and reloads, both while the row shows "saving…". The result shows on the row. */
  private async toggle(unitId: string, scope: ScopeName): Promise<void> {
    const tag = `toggle ${unitId} ${scope}:`;
    this.deps.log(`${tag} received`);
    const data = this.latest;
    const unit = data?.units.find((u) => u.id === unitId);
    if (data === undefined || unit === undefined) {
      this.deps.log(`${tag} refused: no data or no such row`);
      this.note(unitId, 'error', 'This row is out of date. Refresh and try again.');
      return;
    }
    if (this.writes.isBusy(unitId)) {
      this.deps.log(`${tag} refused: row is busy`);
      this.note(unitId, 'error', 'Wait for the current change to finish');
      return;
    }
    const repo = data.repo;
    const { result } = await this.whileBusy(unitId, async () => {
      const written = await toggle(unit, scope, { exec: this.deps.exec, home: this.deps.home, repo });
      this.deps.log(written instanceof Error ? `${tag} failed: ${written.message.split('\n')[0] ?? ''}` : `${tag} wrote ${written.on ? 'on' : 'off'}`);
      if (!this.disposed) await this.reload(false);
      return written;
    });
    const after = this.latest?.units.find((u) => u.id === unitId);
    this.deps.log(`${tag} reloaded: before ${JSON.stringify(unit.segments)} after ${JSON.stringify(after?.segments)}`);
    if (result instanceof Error) {
      this.note(unitId, 'error', result.message);
      void vscode.window.showErrorMessage(result.message);
      return;
    }
    this.note(unitId, 'ok', `Turned ${result.on ? 'on' : 'off'} in ${scope} · ${this.where(scope, repo)}`);
  }

  /** The unit and its plugin id, when Add, Move or Clear may change it now. Shows the refusal otherwise. */
  private target(unitId: string, needsInstalled: boolean, dialogRepo?: string | null): { unit: DataMessage['units'][number]; id: string; repo: string | null } | undefined {
    const data = this.latest;
    const unit = data?.units.find((u) => u.id === unitId);
    if (data === undefined || unit === undefined || this.writes.isBusy(unitId)) return undefined;
    const id = dialogRepo === undefined ? pluginTarget(unit, needsInstalled) : (sameDialogRepo(dialogRepo, data.repo) ?? pluginTarget(unit, needsInstalled));
    if (id instanceof Error) {
      void vscode.window.showErrorMessage(id.message);
      return undefined;
    }
    return { unit, id, repo: data.repo };
  }

  private where(scope: ScopeName, repo: string | null): string {
    return scope === 'user' || repo === null ? 'all repositories' : basename(repo);
  }

  /** Installs a plugin that is not installed yet, at the scope the confirm showed. */
  private async add(unitId: string, scope: ScopeName, dialogRepo: string | null): Promise<void> {
    const t = this.target(unitId, false, dialogRepo);
    if (t === undefined) return;
    if (t.unit.installed) {
      void vscode.window.showErrorMessage(`${t.unit.name} is already installed. Use Move to change its scope.`);
      return;
    }
    const { result } = await this.whileBusy(unitId, () => addPlugin(t.id, scope, { exec: this.deps.exec, home: this.deps.home, repo: t.repo }));
    if (!this.disposed) await this.reload(false);
    if (result instanceof Error) void vscode.window.showErrorMessage(`Could not install ${t.unit.name}: ${result.message}`);
    else void vscode.window.showInformationMessage(`Installed ${t.unit.name} in ${scope} · ${this.where(scope, t.repo)}`);
  }

  /** Installs at `to`, then uninstalls at `from`, in the chosen repository. */
  private async move(unitId: string, from: ScopeName, to: ScopeName, dialogRepo: string | null): Promise<void> {
    const t = this.target(unitId, true, dialogRepo);
    if (t === undefined) return;
    const { result } = await this.whileBusy(unitId, () => movePlugin(t.id, from, to, { exec: this.deps.exec, home: this.deps.home, repo: t.repo }));
    if (!this.disposed) await this.reload(false);
    if (result instanceof Error) void vscode.window.showErrorMessage(`Move ${t.unit.name}: ${result.message}`);
    else void vscode.window.showInformationMessage(`Moved ${t.unit.name} from ${from} to ${to} · ${this.where(to, t.repo)}`);
  }

  /** Answers the webview with every place the plugin is in, across known repositories, with what Clear runs there. */
  private async findPlaces(unitId: string): Promise<void> {
    const t = this.target(unitId, true);
    if (t === undefined) {
      this.send({ type: 'places', unitId, places: [], notes: ['Clear is not available for this item now'] });
      return;
    }
    const found = await this.clearable.fetch(unitId, () => places(t.id, { exec: this.deps.exec, home: this.deps.home, repos: this.repoList(this.lastRepo) }));
    // Dropped after a reset: the data message that came with it closes the list in the webview.
    if (found === undefined || this.disposed) return;
    this.send({ type: 'places', unitId, places: found.places.map((p) => ({ ...p, action: clearAction(t.id, p, this.deps.home) })), notes: found.notes });
  }

  /** Clears the checked places. Only places this host computed count; anything else the webview sends is dropped. */
  private async clear(unitId: string, picked: readonly PlaceRef[]): Promise<void> {
    const t = this.target(unitId, true);
    if (t === undefined) return;
    const chosen = this.clearable.take(unitId, picked);
    if (chosen instanceof Error) {
      void vscode.window.showErrorMessage(chosen.message);
      return;
    }
    const { result } = await this.whileBusy(unitId, () => clearPlaces(t.id, chosen, { exec: this.deps.exec, home: this.deps.home }));
    if (!this.disposed) await this.reload(false);
    const lines = resultLines(result);
    // On failure a modal keeps one line per place; a toast would join them.
    if (result.some((r) => r.error !== undefined)) void vscode.window.showErrorMessage(`Clear ${t.unit.name}: some places failed`, { modal: true, detail: lines.join('\n') });
    else void vscode.window.showInformationMessage(`Cleared ${t.unit.name}: ${lines.join(' · ')}`);
  }

  private html(root: vscode.Uri): string {
    const webview = this.panel.webview;
    const nonce = randomBytes(16).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(root, 'context.js'));
    // No inline styles or scripts: styles come from a constructable stylesheet inside the script.
    const csp = [`default-src 'none'`, `img-src ${webview.cspSource}`, `style-src ${webview.cspSource}`, `font-src ${webview.cspSource}`, `script-src 'nonce-${nonce}'`].join('; ');
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Context</title>
</head>
<body>
<script type="module" nonce="${nonce}" src="${script.toString()}"></script>
</body>
</html>`;
  }

  dispose(): void {
    if (CatalogPanel.current === this) CatalogPanel.current = undefined;
    this.disposed = true;
    this.generation++;
    for (const d of this.disposables.splice(0)) d.dispose();
    this.panel.dispose();
  }
}
