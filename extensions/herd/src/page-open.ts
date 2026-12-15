import { CHROME_NOT_FOUND, isMonitorUrl, type Agent, type HerdState } from '@herd/model';

/**
 * How long the sidebar waits for the service to open Chrome. Above the service's 5 s run limit: a cold
 * Chrome start answers only at that mark, and a shorter wait would open Chrome and the fallback both.
 */
export const OPEN_PAGE_TIMEOUT_MS = 8_000;

/** `HerdConnection.openPage` answers with these before it asks the service. */
export const SERVICE_TOO_OLD = 'Herd service too old to open Chrome';
export const NOT_CONNECTED = 'Herd service not connected';

/**
 * Nothing was opened and nothing will be, so opening the link the normal way cannot open it twice. A
 * timeout or a failed run is not here: Chrome may still open.
 */
const FALLS_BACK: ReadonlySet<string> = new Set([CHROME_NOT_FOUND, SERVICE_TOO_OLD, NOT_CONNECTED]);

export interface PageOpenDeps {
  readonly openPage: (sessionId: string, choice: { readonly profile?: string; readonly remember?: boolean }, timeoutMs: number) => Promise<{ readonly ok: boolean; readonly message?: string }>;
  readonly state: () => HerdState | undefined;
  /** Opens a URL the normal way (`vscode.env.openExternal`). */
  readonly open: (url: string) => void;
  readonly warn: (text: string) => void;
}

/**
 * "Task page on claude.ai ↗" with a Chrome profile: the service opens it. When it cannot (no Chrome, an
 * older service, no connection), the link opens the normal way; any failure, an unknown session too, is shown once. The fallback
 * URL comes from the host's own state and is checked again, never from the webview.
 */
export async function openClaudePage(deps: PageOpenDeps, agentId: string, choice: { readonly profile?: string; readonly remember?: boolean }): Promise<void> {
  const session = (): Agent | undefined => {
    const s = deps.state();
    const agent = s?.agents[agentId] ?? s?.history.find((h) => h.id === agentId);
    return agent?.kind === 'session' ? agent : undefined;
  };
  if (session() === undefined) {
    deps.warn('Herd: session not found.');
    return;
  }
  const result = await deps.openPage(agentId, choice, OPEN_PAGE_TIMEOUT_MS);
  if (result.ok) return;
  const message = result.message ?? 'could not open Chrome';
  // Read after the wait: the state may have moved on.
  const url = session()?.monitorUrl;
  if (FALLS_BACK.has(message) && url !== undefined && isMonitorUrl(url)) {
    deps.open(url);
    deps.warn(`Herd: ${message}. Opened the claude.ai page in your default browser.`);
    return;
  }
  deps.warn(`Herd: ${message}.`);
}
