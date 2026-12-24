// The Herd mod's state contract (spec 5.3): values the pane draws from, kept by the host per session.

export type HerdConnection = { readonly status: 'ok' | 'starting' | 'down'; readonly reason?: string };
export type HerdModUi = {
  readonly order: 'needs' | 'near' | 'started' | 'active';
  readonly expanded: readonly string[];
  /** As in the agent tab. Optional: a value stored by an older mod has none, and reads as the default. */
  readonly grouping?: 'repo' | 'flat';
  /** Repository groups folded shut, by repo name. */
  readonly collapsed?: readonly string[];
  /** Sessions whose done tasks are unfolded, by session id. Optional: a value stored by an older mod has none, and every fold reads as closed. */
  readonly doneOpen?: readonly string[];
};
export type HerdTaskStatus = 'pending' | 'in_progress' | 'completed';
/** This session's own tasks, as its task tools reported them: TodoWrite's whole list, and TaskCreate/TaskUpdate by id. */
export type HerdSessionTasks = { readonly todos: readonly HerdTaskStatus[]; readonly tasks: Readonly<Record<string, HerdTaskStatus>> };
export type HerdVsCode = { readonly checked: boolean; readonly code: boolean; readonly extension: boolean };

declare module 'claude-code' {
  interface PluginState {
    herd: {
      /** The last `GET /snapshot` body, as text (parsed while drawing). */
      snapshot: string;
      connection: HerdConnection;
      ui: Shaped<HerdModUi>;
      /** The poll loop that owns polling; a reloaded module starts a new one and the old one stops. */
      loop: string;
      /** When the mod last tried to start the service (ms), to try at most once a minute. */
      lastStart: number;
      /** True once /herd opened the pane in this session: polls every 2 s instead of 10 s. */
      paneOpened: boolean;
      vscode: HerdVsCode;
      /** This session's tasks, for the status line under the prompt. */
      sessionTasks: HerdSessionTasks;
    };
  }
}
