import { randomBytes } from 'node:crypto';
import { basename, join } from 'node:path';
import { userPlaces, type Exec, type ScopeName, type UserPlaces } from '@herd/claude-cli';
import { type Target, type Usage } from '@herd/context-model';
import { parseFromWebview, type FromWebview, type ToWebview } from '@herd/webview-context';
import * as vscode from 'vscode';
import { openDocs } from '../docs-open.js';
import { addPlugin, linkToOpen, pluginTarget, sameDialogRepo, scopeErrors, setSegment, WriteTracker } from './actions.js';
import { dataMessage, noteText, projectsFolderText, userFileText, type DataMessage } from './data-message.js';
import { load } from './loader.js';
import { chooseRepo, herdRepos } from './repos.js';
import type { CatalogStore } from './store.js';
import { applyUndo, RowRecords, undoMapFor, undoPlan } from './undo.js';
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
  /** Writes in flight. A second change to a busy unit is ignored. */
  private readonly writes = new WriteTracker();
  /** Failed plugin details for this session, by `id@version`. Refresh clears it. */
  private readonly failedDetails = new Map<string, Error>();
  /** Each row's scope values before its first change in this panel, for Undo. Refresh and a change of repository keep it. */
  private readonly records = new RowRecords();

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
    const repo = this.repoNow();
    this.lastRepo = repo;
    const { store, now } = this.deps;
    const current = (): boolean => generation === this.generation;
    const publish = (result: { units: DataMessage['units']; notes: readonly string[]; refreshedAt: number }, keepUndo?: DataMessage['undo']): void => {
      if (current()) this.sendData(result, repo, keepUndo);
    };
    void herdRepos(this.deps.env).then((roots) => {
      if (!current()) return;
      this.herd = roots;
      if (this.latest !== undefined) this.sendData(this.latest, repo, this.latest.undo);
    });
    void this.refreshUsage(current, repo);
    try {
      const result = await load({
        exec: this.deps.exec,
        user: this.user(),
        repo,
        cache: store.detailsCache(),
        failedDetails: this.failedDetails,
        availableCache: store.availableCache(),
        now,
        favorites: store.favorites(),
        forceRefresh: force,
        onProgress: (progress) => { publish(progress); },
      });
      // The memento holds the new value at once, and sendData re-reads store.favorites() on every send,
      // so this publish already shows the moved favorites.
      store.migrateFavorites(result.units.map((u) => u.id));
      publish(result);
    } catch (error) {
      publish({ units: this.latest?.units ?? [], notes: [`Catalog: ${error instanceof Error ? error.message : String(error)}`], refreshedAt: now() }, this.latest?.undo ?? {});
    }
  }

  /** Reads usage (Herd, else the stored import) and resends the data when it changed. */
  private async refreshUsage(current: () => boolean, repo: string | null): Promise<void> {
    const usage = await readUsage(this.deps.env, this.deps.store, this.deps.now());
    if (!current() || this.disposed) return;
    this.usage = usage;
    if (this.latest !== undefined) this.sendData(this.latest, repo, this.latest.undo);
  }

  /** Asks first. Then reads the session files once, stores the counts and shows them. */
  private async importUsage(): Promise<void> {
    if (this.importing) return;
    this.importing = true;
    try {
      const user = this.user();
      const picked = await vscode.window.showWarningMessage(
        `Read your Claude session files under ${projectsFolderText(user)} once to count past skill, agent and MCP use? The files stay on this machine.`,
        { modal: true },
        'Import',
      );
      if (picked !== 'Import') return;
      const now = this.deps.now();
      const counts = await importTranscripts(join(user.configDir, 'projects'), importSince(now));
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

  /** `keepUndo`: pass the previous undo map for any data that is not freshly loaded (see `undoMapFor`). Favorites are read from the store on every send, so one toggled while details load is kept. */
  private sendData(result: { units: DataMessage['units']; notes: readonly string[]; refreshedAt: number }, repo: string | null, keepUndo?: DataMessage['undo']): void {
    const importedAt = this.usage?.partial === true ? this.deps.store.usageImport()?.importedAt : undefined;
    const user = this.user();
    const errors = scopeErrors(user, repo);
    const userFile = userFileText(user);
    this.send(dataMessage({ ...result, favorites: this.deps.store.favorites(), usage: this.usage, repos: this.repoList(repo), repo, importedAt, scopeErrors: errors, undo: undoMapFor(this.records, result.units, repo, errors, keepUndo, userFile), userFile }));
  }

  /** Where Claude Code keeps user files: the home folder, and `CLAUDE_CONFIG_DIR` from the environment the panel was given. */
  private user(): UserPlaces {
    return userPlaces(this.deps.home, this.deps.env['CLAUDE_CONFIG_DIR']);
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
      case 'set':
        await this.set(message.unitId, message.scope, message.target, message.repo);
        return;
      case 'undo':
        await this.undo(message.unitId, message.repo);
        return;
      case 'add':
        await this.add(message.unitId, message.scope, message.repo);
        return;
      case 'import-usage':
        await this.importUsage();
        return;
      case 'open-link': {
        const url = this.latest === undefined ? undefined : linkToOpen(this.latest.units, message.unitId);
        if (url !== undefined) void vscode.env.openExternal(vscode.Uri.parse(url));
        return;
      }
      case 'open-docs':
        openDocs(message.section, (url) => { void vscode.env.openExternal(vscode.Uri.parse(url)); });
        return;
      case 'dropped':
        this.deps.log(`webview dropped a ${message.messageType} message`);
        return;
    }
  }

  /** Posts busy for the unit while `work` runs. Returns the write number with the result. */
  private async whileBusy<T>(unitId: string, work: () => Promise<T>): Promise<{ result: T; write: number }> {
    const write = this.writes.begin(unitId);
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

  /** Sets one scope to a value and reloads, both while the row shows "saving…". The result shows on the row. */
  private async set(unitId: string, scope: ScopeName, target: Target, pickRepo: string | null): Promise<void> {
    const tag = `set ${unitId} ${scope} ${target}:`;
    this.deps.log(`${tag} received`);
    const data = this.latest;
    const unit = data?.units.find((u) => u.id === unitId);
    if (data === undefined || unit === undefined) {
      this.deps.log(`${tag} refused: no data or no such row`);
      this.note(unitId, 'error', 'This row is out of date. Refresh and try again.');
      return;
    }
    const stale = sameDialogRepo(pickRepo, data.repo);
    if (stale !== undefined) {
      this.deps.log(`${tag} refused: ${stale.message}`);
      this.note(unitId, 'error', stale.message);
      return;
    }
    if (this.writes.isBusy(unitId)) {
      this.deps.log(`${tag} refused: row is busy`);
      this.note(unitId, 'error', 'Wait for the current change to finish');
      return;
    }
    const repo = data.repo;
    const { result } = await this.whileBusy(unitId, async () => {
      const written = setSegment(unit, scope, target, { exec: this.deps.exec, user: this.user(), repo });
      if (!(written instanceof Error)) this.records.remember(unit, scope, repo);
      this.deps.log(written instanceof Error ? `${tag} refused: ${written.message.split('\n')[0] ?? ''}` : `${tag} wrote`);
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
    this.note(unitId, 'ok', noteText(unit, scope, target));
  }

  /** Puts every changed scope of a row back to its value before the first change, then reloads, all while the row shows "saving…". */
  private async undo(unitId: string, dialogRepo: string | null): Promise<void> {
    const tag = `undo ${unitId}:`;
    this.deps.log(`${tag} received`);
    const data = this.latest;
    const unit = data?.units.find((u) => u.id === unitId);
    if (data === undefined || unit === undefined) {
      this.deps.log(`${tag} refused: no data or no such row`);
      this.note(unitId, 'error', 'This row is out of date. Refresh and try again.');
      return;
    }
    const stale = sameDialogRepo(dialogRepo, data.repo);
    if (stale !== undefined) {
      this.deps.log(`${tag} refused: ${stale.message}`);
      this.note(unitId, 'error', stale.message);
      return;
    }
    if (this.writes.isBusy(unitId)) {
      this.deps.log(`${tag} refused: row is busy`);
      this.note(unitId, 'error', 'Wait for the current change to finish');
      return;
    }
    const repo = data.repo;
    // The plan comes from the host's own record and the same snapshot setSegment gets, never from the message.
    // Planning drops no record: only a fresh load does (see undoMapFor), so old data here cannot lose one.
    const plan = undoPlan(this.records, unit, repo, data.scopeErrors, data.userFile);
    if (plan.length === 0) {
      this.deps.log(`${tag} nothing to restore`);
      this.note(unitId, 'error', 'Nothing to restore for this row.');
      return;
    }
    const { result } = await this.whileBusy(unitId, async () => {
      const applied = applyUndo(plan, (scope, target) => {
        const written = setSegment(unit, scope, target, { exec: this.deps.exec, user: this.user(), repo });
        this.deps.log(written instanceof Error ? `${tag} ${scope} refused: ${written.message.split('\n')[0] ?? ''}` : `${tag} wrote ${scope} ${target}`);
        return written;
      });
      if (!this.disposed) await this.reload(false);
      return applied;
    });
    for (const f of result.failed) this.deps.log(`${tag} not restored ${f.scope}: ${f.message.split('\n')[0] ?? ''}`);
    this.note(unitId, result.note.kind, result.note.text);
    if (result.note.kind === 'error') void vscode.window.showErrorMessage(result.note.text);
  }

  /** The unit and its plugin id, when Add may change it now. Shows the refusal otherwise. */
  private target(unitId: string, dialogRepo: string | null): { unit: DataMessage['units'][number]; id: string; repo: string | null } | undefined {
    const data = this.latest;
    const unit = data?.units.find((u) => u.id === unitId);
    if (data === undefined || unit === undefined || this.writes.isBusy(unitId)) return undefined;
    const id = sameDialogRepo(dialogRepo, data.repo) ?? pluginTarget(unit);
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
    const t = this.target(unitId, dialogRepo);
    if (t === undefined) return;
    if (t.unit.installed) {
      void vscode.window.showErrorMessage(`${t.unit.name} is already installed.`);
      return;
    }
    const { result } = await this.whileBusy(unitId, () => addPlugin(t.id, scope, { exec: this.deps.exec, user: this.user(), repo: t.repo }));
    // Only an install that worked changes where the plugin lives. Forget before the reload, so it shows no Undo.
    if (!(result instanceof Error)) this.records.forget(t.unit);
    if (!this.disposed) await this.reload(false);
    if (result instanceof Error) void vscode.window.showErrorMessage(`Could not install ${t.unit.name}: ${result.message}`);
    else void vscode.window.showInformationMessage(`Installed ${t.unit.name} in ${scope} · ${this.where(scope, t.repo)}`);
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
