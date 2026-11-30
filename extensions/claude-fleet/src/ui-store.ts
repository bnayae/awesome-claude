import { DEFAULT_UI, parseHostMessage, type UiState } from '@fleet/webview-agent-view';
import type * as vscode from 'vscode';

const KEY = 'fleet.agentView.ui';

/** Header choices, pinned and expanded ribbons, per window (spec 6.3). */
export class UiStore {
  constructor(private readonly memento: vscode.Memento) {}

  get(): UiState {
    const parsed = parseHostMessage({ type: 'ui', ui: this.memento.get<unknown>(KEY) });
    return parsed?.type === 'ui' ? parsed.ui : DEFAULT_UI;
  }

  set(ui: UiState): Thenable<void> {
    return this.memento.update(KEY, ui);
  }
}
