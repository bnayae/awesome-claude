import type { HerdState } from '@herd/model';

/**
 * The local page to open for an agent. The agent's session comes from the host's own state and the
 * page URL from the service's `pages`, never from the webview message. The URL is checked again:
 * plain http on localhost (or 127.0.0.1 when the service could not hold ::1), no credentials, and the path is that session's page. Returns the parsed
 * form that was checked. Null when there is none or it fails the rule.
 */
export function pageUrlToOpen(state: HerdState | undefined, pages: Readonly<Record<string, string>>, agentId: string): string | null {
  const sessionId = state?.agents[agentId]?.sessionId;
  if (sessionId === undefined) return null;
  const raw = pages[sessionId];
  if (raw === undefined) return null;
  const url = URL.parse(raw);
  if (url === null) return null;
  const ok = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1') && url.username === '' && url.password === '' && url.pathname === `/m/${encodeURIComponent(sessionId)}`;
  return ok ? url.href : null;
}
