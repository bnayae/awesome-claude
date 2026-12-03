// The Fleet mod's state contract (spec 5.3): values the pane draws from, kept by the host per session.

export type HerdConnection = { readonly status: 'ok' | 'starting' | 'down'; readonly reason?: string };
export type HerdModUi = { readonly order: 'needs' | 'near' | 'started' | 'active'; readonly expanded: readonly string[] };
export type HerdVsCode = { readonly checked: boolean; readonly code: boolean; readonly extension: boolean };

declare module 'claude-code' {
  interface PluginState {
    fleet: {
      /** The last `GET /snapshot` body, as text (parsed while drawing). */
      snapshot: string;
      connection: HerdConnection;
      ui: Shaped<HerdModUi>;
      /** The poll loop that owns polling; a reloaded module starts a new one and the old one stops. */
      loop: string;
      /** When the mod last tried to start the service (ms), to try at most once a minute. */
      lastStart: number;
      /** True once /fleet opened the pane in this session: polls every 2 s instead of 10 s. */
      paneOpened: boolean;
      vscode: HerdVsCode;
    };
  }
}
