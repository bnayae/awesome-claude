import { randomBytes } from 'node:crypto';
import type { Exec } from '@fleet/claude-cli';
import { parseFromWebview, type FromWebview, type ToWebview } from '@fleet/webview-context';
import * as vscode from 'vscode';
import { load } from './loader.js';
import { fleetRepos } from './repos.js';
import type { CatalogStore } from './store.js';

export const CATALOG_VIEW_TYPE = 'context.catalog';

export interface PanelDeps {
  readonly extensionUri: vscode.Uri;
  readonly store: CatalogStore;
  readonly exec: Exec;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly now: () => number;
}

export type DataMessage = Extract<ToWebview, { type: 'data' }>;

/** The workspace folder of the active editor, else the first workspace folder. */
function workspaceRepo(): string | null {
  const active = vscode.window.activeTextEditor?.document.uri;
  const folder = (active === undefined ? undefined : vscode.workspace.getWorkspaceFolder(active)) ?? vscode.workspace.workspaceFolders?.[0];
  return folder?.uri.fsPath ?? null;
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
  private fleet: readonly string[] = [];
  private latest: DataMessage | undefined;
  private lastRepo: string | null = null;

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
        if (message !== null) void this.onMessage(message);
      }),
      vscode.window.onDidChangeActiveTextEditor(() => {
        if (this.choice === undefined && workspaceRepo() !== this.lastRepo) void this.reload(false);
      }),
    );
    void this.reload(false);
  }

  /** Reads everything again. `force` also re-reads the available-plugin list. */
  async reload(force: boolean): Promise<void> {
    const generation = ++this.generation;
    const repo = this.choice === undefined ? workspaceRepo() : this.choice;
    this.lastRepo = repo;
    const { store, now } = this.deps;
    const current = (): boolean => generation === this.generation;
    const publish = (result: { units: DataMessage['units']; notes: readonly string[]; refreshedAt: number }): void => {
      if (current()) this.sendData(result, repo);
    };
    void fleetRepos(this.deps.env).then((roots) => {
      if (!current()) return;
      this.fleet = roots;
      if (this.latest !== undefined) this.sendData(this.latest, repo);
    });
    try {
      const result = await load({
        exec: this.deps.exec,
        home: this.deps.home,
        repo,
        cache: store.detailsCache(),
        availableCache: store.availableCache(),
        now,
        favorites: store.favorites(),
        forceRefresh: force,
        onProgress: publish,
      });
      publish(result);
    } catch (error) {
      publish({ units: this.latest?.units ?? [], notes: [`Catalog: ${error instanceof Error ? error.message : String(error)}`], refreshedAt: now() });
    }
  }

  private repoList(repo: string | null): string[] {
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    return [...new Set([...folders, ...this.deps.store.repos(), ...this.fleet, ...(repo === null ? [] : [repo])])];
  }

  private sendData(result: { units: DataMessage['units']; notes: readonly string[]; refreshedAt: number }, repo: string | null): void {
    this.send({ type: 'data', units: result.units, usage: null, repos: this.repoList(repo), repo, notes: result.notes, refreshedAt: result.refreshedAt });
  }

  private send(message: ToWebview): void {
    if (message.type === 'data') this.latest = message;
    if (this.ready || message.type === 'ui') void this.panel.webview.postMessage(message);
  }

  private async onMessage(message: FromWebview): Promise<void> {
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
      case 'add':
      case 'move':
      case 'clear':
      case 'import-usage':
        // Read-only until the write tasks.
        return;
    }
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
    this.generation++;
    for (const d of this.disposables.splice(0)) d.dispose();
    this.panel.dispose();
  }
}
