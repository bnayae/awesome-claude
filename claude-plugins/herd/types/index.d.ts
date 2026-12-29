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
/** The message of an undo while the owner edits it, kept while the pane redraws. One at a time. */
export type HerdAnswerForm = {
  /** The answer that it is for. None: no box is open. */
  readonly key?: string;
  readonly text: string;
  readonly note?: 'copied' | 'notCopied' | 'notSent';
};
/** The rule form's text, exactly as typed, kept while the pane redraws or a save is refused. */
export type HerdAutoDraft = {
  /** The rule it edits, with the values the form opened with: a save sends only what the owner changed against them. None for a new rule. */
  readonly from?: {
    readonly scope: 'user' | 'project' | 'local';
    readonly id: string;
    readonly when: string;
    readonly action: 'approve' | 'decide';
    /** Empty: no how. */
    readonly how: string;
    /** Empty: the default wait. */
    readonly wait: string;
    /** Empty: the rule has no level, so it counts as strict. */
    readonly sensitivity: 'strict' | 'balanced' | 'relaxed' | '';
    /** Empty: no note. */
    readonly note: string;
    readonly enabled: boolean;
  };
  readonly scope: 'user' | 'project' | 'local';
  readonly id: string;
  readonly when: string;
  readonly action: 'approve' | 'decide';
  /** Sent only while `action` is `decide`. */
  readonly how: string;
  /** Seconds, as typed. Empty: the default wait. */
  readonly wait: string;
  /** Empty: the owner picked none, so none is saved. */
  readonly sensitivity: 'strict' | 'balanced' | 'relaxed' | '';
  readonly note: string;
  readonly enabled: boolean;
};
/** The automation rules pane. */
export type HerdAutoUi = {
  /** A call to the service runs: no other one starts. */
  readonly busy: boolean;
  /** The id of the newest call. Only that call may store its list and end the busy state. None before the first call. */
  readonly call?: number;
  readonly problem?: { readonly kind: 'old' | 'down' | 'refused'; readonly text: string };
  /** Set: the form is shown. */
  readonly draft?: HerdAutoDraft;
  /** The rule a delete question is open for. While this or `confirm` is set, no form opens and no other act on a rule starts. */
  readonly deleting?: { readonly scope: 'user' | 'project' | 'local'; readonly id: string };
  /** A change (as JSON) that would also turn on `rules`, waiting for the owner's answer. The next list drops it, so it is only ever about the list that is drawn. */
  readonly confirm?: { readonly request: string; readonly rules: readonly { readonly scope: string; readonly id: string }[] };
};

declare module 'claude-code' {
  interface PluginState {
    herd: {
      /** The last `GET /snapshot` body, as text (parsed while drawing). */
      snapshot: string;
      connection: HerdConnection;
      ui: Shaped<HerdModUi>;
      /** The poll loop that owns polling; a reloaded module starts a new one and the old one stops. */
      loop: string;
      /** The loop that asks the service for undos and chat answers, as `loop`. */
      undoLoop: string;
      /** The id of the main session's turn that runs. Empty: none. Kept here because a reload forgets the module's own variables. */
      mainTurn: string;
      /** When the mod last tried to start the service (ms), to try at most once a minute. */
      lastStart: number;
      /** True once /herd opened the pane in this session: polls every 2 s instead of 10 s. */
      paneOpened: boolean;
      vscode: HerdVsCode;
      /** This session's tasks, for the status line under the prompt. */
      sessionTasks: HerdSessionTasks;
      answerForm: HerdAnswerForm;
      autoUi: Shaped<HerdAutoUi>;
      /** The last automation rules list the service sent, as text (parsed while drawing); empty before the first one. */
      autoView: string;
    };
  }
}
