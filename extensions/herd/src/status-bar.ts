import { buildView, type ArchivedEntry, type StateSettings } from '@herd/model';
import * as vscode from 'vscode';
import type { HerdCore } from './core.js';

/**
 * Moment 1 (spec 6.1): `✻ N running`, and `? N needs you` on a warning background only above zero.
 * Hidden until the service first connects. Archived sessions are not counted, as in the agent view.
 */
export class HerdStatusBar implements vscode.Disposable {
  private readonly running = vscode.window.createStatusBarItem('herd.running', vscode.StatusBarAlignment.Left, 50);
  private readonly needsYou = vscode.window.createStatusBarItem('herd.needsYou', vscode.StatusBarAlignment.Left, 49);
  private readonly subscriptions: vscode.Disposable[];
  /** The API has no "is visible" getter, so the shown texts are kept here. */
  private visible: string[] = [];

  constructor(
    private readonly core: HerdCore,
    private readonly settings: () => StateSettings,
    private readonly archived: () => Readonly<Record<string, ArchivedEntry>> = () => ({}),
    archivedChanged?: vscode.Event<void>,
  ) {
    this.running.name = 'Herd: running agents';
    this.running.command = 'herd.openAgents';
    this.running.tooltip = 'Herd: open the agent view';
    this.needsYou.name = 'Herd: agents that need you';
    this.needsYou.command = 'herd.openFirstWaiting';
    this.needsYou.tooltip = 'Herd: open the first agent that waits for you';
    this.needsYou.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    const recount = (): void => {
      this.update();
    };
    this.subscriptions = [core.onDidChange(recount), ...(archivedChanged === undefined ? [] : [archivedChanged(recount)])];
    this.update();
  }

  /** Recomputes the counts; also called every few seconds so "quiet" and "needs you" stay true. */
  update(): void {
    const state = this.core.viewState();
    if (state === undefined) {
      this.running.hide();
      this.needsYou.hide();
      this.visible = [];
      return;
    }
    const counts = buildView(state, { mode: 'agents', grouping: 'flat', order: 'needs', filter: '', pinned: new Set(), settings: this.settings(), archived: this.archived() }, Date.now()).counts;
    this.running.text = `✻ ${String(counts.running)} running`;
    this.running.show();
    this.needsYou.text = `? ${String(counts.needsYou)} needs you`;
    if (counts.needsYou > 0) this.needsYou.show();
    else this.needsYou.hide();
    this.visible = counts.needsYou > 0 ? [this.running.text, this.needsYou.text] : [this.running.text];
  }

  /** Visible texts, for the extension tests. */
  texts(): string[] {
    return [...this.visible];
  }

  dispose(): void {
    for (const s of this.subscriptions) s.dispose();
    this.running.dispose();
    this.needsYou.dispose();
  }
}
