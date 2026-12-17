import type { HerdState } from '@herd/model';

/** How long "Monitor in browser" waits for the service to start and connect. */
export const CONNECT_WAIT_MS = 5_000;

/**
 * The local page to open for an agent. The agent's session comes from the host's own state (a
 * running agent, or an ended one in history) and the page URL from the service's `pages`, never
 * from the webview message. The URL is checked again: plain http on localhost (or 127.0.0.1 when
 * the service could not hold ::1), no credentials, and the path is that session's page. Returns the
 * parsed form that was checked. Null when there is none or it fails the rule.
 */
export function pageUrlToOpen(state: HerdState | undefined, pages: Readonly<Record<string, string>>, agentId: string): string | null {
  const sessionId = (state?.agents[agentId] ?? state?.history.find((h) => h.id === agentId))?.sessionId;
  if (sessionId === undefined) return null;
  const raw = pages[sessionId];
  if (raw === undefined) return null;
  const url = URL.parse(raw);
  if (url === null) return null;
  const ok = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1') && url.username === '' && url.password === '' && url.pathname === `/m/${encodeURIComponent(sessionId)}`;
  return ok ? url.href : null;
}

/** The VS Code command that opens a URL in the integrated browser (a browser tab, not an iframe). */
export const INTEGRATED_BROWSER_OPEN = 'workbench.action.browser.open';

/**
 * Arguments of `INTEGRATED_BROWSER_OPEN` for a checked page URL: open it, or bring back a tab already on that session's
 * page. The filter is the URL without its ticket query, so a tab opened before (now without the ticket) still matches.
 */
export function integratedBrowserArgs(url: string): { readonly url: string; readonly reuseUrlFilter: string } {
  const parsed = new URL(url);
  return { url, reuseUrlFilter: `${parsed.origin}${parsed.pathname}` };
}

export interface MonitorDeps {
  /** Starts the service when it is down; true once connected, false after `timeoutMs`. */
  readonly connect: (timeoutMs: number) => Promise<boolean>;
  readonly state: () => HerdState | undefined;
  readonly pages: () => Readonly<Record<string, string>>;
  readonly open: (url: string) => void;
  readonly warn: (text: string) => void;
}

/** "Monitor in browser": makes sure the service runs, then opens the agent's session page. */
export async function openMonitor(deps: MonitorDeps, agentId: string): Promise<void> {
  if (!(await deps.connect(CONNECT_WAIT_MS))) {
    deps.warn('Herd service is not running.');
    return;
  }
  // Read after the wait: a fresh connection brings fresh state and pages.
  const url = pageUrlToOpen(deps.state(), deps.pages(), agentId);
  if (url === null) {
    // Connected but no page: the running service predates session pages.
    deps.warn('No Herd page for this session. Update the Herd Claude plugin, then try again.');
    return;
  }
  deps.open(url);
}
